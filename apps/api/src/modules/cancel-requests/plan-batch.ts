// ADR-373 — Cancel Plans: cancel many Plans of ONE SO / JWSO in one save, all
// or none. Every Plan goes through the standard Cancel Request (one request row
// and its own Activity Log entries); this file only locks, checks what the user
// saw and collects the refusals.
//
// LOCK ORDER: the Plans, in id order, in one statement. No other row is locked
// before them. The Rev change of an order line updates its Plans in no fixed order;
// if the two ever meet, the database stops one and the user is asked to try again.

import type {
  CancelBlocker,
  CancelPlansInput,
  CancelPlansRefusal,
  CancelPlansResult,
  PlanCancelChecksResponse,
} from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { requireFormAccess } from '../../lib/access';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { planCancelBlockersByPlan } from '../plans/cancel';
import { planCancelHandler } from '../plans/cancel-handler';
import { alreadyPendingMessage, stagedEditMessage } from './messages';
import { requireCompany, selectRows } from './rows';
import { requestCancelInTx } from './service';

/** "PLN-00012 cannot be cancelled: it has Production Order IN-PRO-00031." Short,
 *  because one box can show many; it does not say "cancel it first", which is
 *  impossible for a Short Closed order. */
export function planBlockedText(planCode: string, blockers: readonly CancelBlocker[]): string {
  const docs = blockers.map((b) => `${b.docLabel} ${b.docNo}`).join(', ');
  return `${planCode} cannot be cancelled: it has ${docs}.`;
}

/** The blockers the standard cancel refused with, if that is why it refused. */
function blockersOf(e: ConflictError | ValidationError | NotFoundError): CancelBlocker[] {
  const details = e.details as { blockers?: CancelBlocker[] } | undefined;
  return details?.blockers ?? [];
}

/** Is `orderId` an SO or a JWSO of this company? 404 when it is neither. */
async function readOrderKind(
  tx: DbTransaction,
  companyId: string,
  orderId: string,
): Promise<'so' | 'jw'> {
  const rows = (await tx.execute(sql`
    SELECT 'so' AS kind FROM public.sales_orders
    WHERE id = ${orderId}::uuid AND company_id = ${companyId}::uuid AND deleted_at IS NULL
    UNION ALL
    SELECT 'jw' AS kind FROM public.job_work_orders
    WHERE id = ${orderId}::uuid AND company_id = ${companyId}::uuid AND deleted_at IS NULL
  `)) as unknown as Array<{ kind: 'so' | 'jw' }>;
  const order = rows[0];
  if (!order) throw new NotFoundError('Sales Order / JWSO not found. Refresh the page.');
  return order.kind;
}

/** Every live Plan of the order, each with the reason it cannot be cancelled now. */
export async function getPlanCancelChecks(
  orderId: string,
  user: AuthContext,
): Promise<PlanCancelChecksResponse> {
  await requireFormAccess(user, 'plan_create', 'view');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const kind = await readOrderKind(tx, companyId, orderId);
    // The lines the Planning page of the order shows: not deleted, not cancelled.
    const line =
      kind === 'so'
        ? sql`JOIN public.sales_order_lines l
                ON l.id = p.so_line_id AND l.sales_order_id = ${orderId}::uuid`
        : sql`JOIN public.job_work_order_lines l
                ON l.id = p.jw_line_id AND l.job_work_order_id = ${orderId}::uuid`;
    const rows = (await tx.execute(sql`
      SELECT p.id, p.code, p.plan_qty AS "planQty"
      FROM public.plans p
      ${line}
      WHERE p.company_id = ${companyId}::uuid
        AND p.deleted_at IS NULL AND p.plan_status <> 'cancelled'
        AND l.deleted_at IS NULL AND l.status <> 'cancelled'
      ORDER BY l.line_no, p.code
    `)) as unknown as Array<{ id: string; code: string; planQty: number }>;
    if (rows.length === 0) return { plans: [] };

    const ids = rows.map((r) => r.id);
    const idArray = sql`${sql.param(ids)}::uuid[]`;
    const pending = new Map(
      (
        await selectRows(
          tx,
          companyId,
          sql`AND cr.doc_type = 'plan' AND cr.status = 'pending' AND cr.doc_id = ANY(${idArray})`,
        )
      ).map((r) => [r.docId, r.requestedByName]),
    );
    const staged = new Set(
      (
        (await tx.execute(sql`
          SELECT entity_id AS "planId" FROM public.document_edit_requests
          WHERE company_id = ${companyId}::uuid AND entity = ${planCancelHandler.editEntity ?? null}
            AND entity_id = ANY(${idArray}) AND status = 'pending' AND deleted_at IS NULL
        `)) as unknown as Array<{ planId: string }>
      ).map((r) => r.planId),
    );
    const blockers = await planCancelBlockersByPlan(tx, companyId, ids);

    // Same order and same words as the save refuses with.
    const reasonFor = (id: string, code: string): string | null => {
      if (pending.has(id)) return alreadyPendingMessage(code, pending.get(id) ?? null);
      if (staged.has(id)) return stagedEditMessage(code);
      const found = blockers.get(id) ?? [];
      return found.length > 0 ? planBlockedText(code, found) : null;
    };
    return {
      plans: rows.map((r) => ({
        planId: r.id,
        planCode: r.code,
        planQty: Number(r.planQty),
        blockedReason: reasonFor(r.id, r.code),
      })),
    };
  });
}

interface LockedPlan {
  id: string;
  code: string;
  planQty: number;
  cancelled: boolean;
  onOrder: boolean;
}

/** Lock every ticked Plan at once, in id order. Refuses nothing. */
async function lockPlans(
  tx: DbTransaction,
  companyId: string,
  orderId: string,
  ids: string[],
): Promise<Map<string, LockedPlan>> {
  const rows = (await tx.execute(sql`
    SELECT p.id, p.code, p.plan_qty AS "planQty",
           p.plan_status = 'cancelled' AS cancelled,
           COALESCE(sol.sales_order_id = ${orderId}::uuid, false)
             OR COALESCE(jwl.job_work_order_id = ${orderId}::uuid, false) AS "onOrder"
    FROM public.plans p
    LEFT JOIN public.sales_order_lines sol ON sol.id = p.so_line_id
    LEFT JOIN public.job_work_order_lines jwl ON jwl.id = p.jw_line_id
    WHERE p.id = ANY(${sql.param(ids)}::uuid[]) AND p.company_id = ${companyId}::uuid
      AND p.deleted_at IS NULL
    ORDER BY p.id
    FOR UPDATE OF p
  `)) as unknown as LockedPlan[];
  return new Map(rows.map((r) => [r.id, { ...r, planQty: Number(r.planQty) }]));
}

/** "PLN-00012: <reason>", or the reason alone when it already names the Plan. */
function refusalText(r: CancelPlansRefusal): string {
  const text =
    !r.planCode || r.reason.includes(r.planCode) ? r.reason : `${r.planCode}: ${r.reason}`;
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** Cancel the ticked Plans of one order with one reason. One refused = none cancelled. */
export async function cancelPlans(
  orderId: string,
  input: CancelPlansInput,
  user: AuthContext,
): Promise<CancelPlansResult> {
  await requireFormAccess(user, 'plan_create', 'edit');
  await requireFormAccess(user, 'plan_create', 'approve');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    await readOrderKind(tx, companyId, orderId);
    const locked = await lockPlans(
      tx,
      companyId,
      orderId,
      input.plans.map((p) => p.id),
    );
    // One time for the whole save: Home shows the group as one message.
    const decidedAt = new Date();
    const cancelled: CancelPlansResult['cancelled'] = [];
    const refused: CancelPlansRefusal[] = [];

    for (const want of input.plans) {
      const plan = locked.get(want.id);
      const refuse = (reason: string): void => {
        refused.push({ planId: want.id, planCode: plan?.code ?? null, reason });
      };
      if (!plan) {
        refuse('A ticked Plan was not found. Refresh the page.');
        continue;
      }
      if (!plan.onOrder) {
        refuse(`${plan.code} is not on this order.`);
        continue;
      }
      // An already cancelled Plan is refused below, with the standard message.
      if (!plan.cancelled && plan.planQty !== want.planQty) {
        refuse(`Plan Qty is now ${plan.planQty}, it was ${want.planQty}. Check it and save again.`);
        continue;
      }
      try {
        // Own savepoint, so the next Plan is still checked after a refusal.
        await tx.transaction((sp) =>
          requestCancelInTx(
            sp as DbTransaction,
            companyId,
            {
              docType: 'plan',
              docId: plan.id,
              reason: input.reason,
              approveNow: true,
              decidedAt,
            },
            user,
          ),
        );
        cancelled.push({ id: plan.id, code: plan.code });
      } catch (e) {
        const isRefusal =
          e instanceof ValidationError || e instanceof ConflictError || e instanceof NotFoundError;
        if (!isRefusal) throw e;
        const blockers = blockersOf(e);
        refuse(blockers.length > 0 ? planBlockedText(plan.code, blockers) : e.message);
      }
    }

    if (refused.length > 0) {
      // One line each: the box shows the message as it is.
      const sentences = [...new Set(refused.map(refusalText))];
      throw new ConflictError(['Nothing was cancelled.', ...sentences].join('\n'), refused);
    }
    return { cancelled };
  });
}
