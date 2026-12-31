// ADR-369 — why a Planning line cannot take a new Plan, and the approval state
// of its Route Card. Read by GET /so-planning/:id for SO and JWSO lines.
//
// planBlockedReason repeats the refusals of plans/service.ts createPlanInTx for
// a route_card plan on the line's OWN item, in the order it checks them, using
// the same message helpers. Qty is left out, and so are Buy lines and equipment
// lines (see the contract comment on planningLineSchema). A new refusal in
// createPlanInTx that does not depend on qty belongs here too.
//
// Queries: one for the line facts, plus one for Multi-Level Plans on an SO, plus
// one for the latest Verified Revs when a line is on an Obsolete Rev.

import {
  isRevWorkAllowed,
  itemRevLabel,
  normalizeRevStatus,
  type PlanningLine,
  revNotReleasedMessage,
} from '@innovic/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { DbTransaction } from '../../db/with-user-context';
import { AppError } from '../../lib/errors';
import { readLatestVerifiedRevs } from '../../lib/item-revision';
import { assertJwLineOpenForWork, type LockedJwLine } from '../../lib/jw-line-state';
import { routeCardForItemRevSql } from '../../lib/route-card-for-rev';
import { assertSoAcceptsWork } from '../../lib/so-accepts-work';
import { lineHasMlPlanMessage, readLiveMlPlansOnLines } from '../ml-plan/guards';
import {
  buyItemPlanMessage,
  customerSuppliedPartMessage,
  PLAN_NEEDS_ITEM_MESSAGE,
  soLineClosedShortMessage,
} from '../plans/service';

export type LinePlanFacts = Pick<PlanningLine, 'planBlockedReason' | 'routeCardApprovalStatus'>;

export const NO_LINE_PLAN_FACTS: LinePlanFacts = {
  planBlockedReason: null,
  routeCardApprovalStatus: null,
};

/** One line's item facts, as createPlanInTx reads them. */
interface ItemFacts {
  id: string;
  itemId: string | null;
  /** Item Master code, also when the item is in Trash. */
  masterCode: string | null;
  /** The code the Planning screen shows and sends. */
  shownCode: string | null;
  itemType: string | null;
  rev: string | null;
  revStatus: string | null;
  rcPlanType: string | null;
  rcApprovalStatus: PlanningLine['routeCardApprovalStatus'];
}
interface SoLineFacts extends ItemFacts {
  soStatus: string;
  soCode: string;
  lineNo: number;
  shortClosed: boolean;
}
type JwLineFacts = ItemFacts & LockedJwLine;

const itemFactColumns = (): SQL => sql`
  l.id, l.item_id AS "itemId", i.code AS "masterCode",
  COALESCE(CASE WHEN i.deleted_at IS NULL THEN i.code END, l.item_code_text) AS "shownCode",
  i.item_type::text AS "itemType", ir.rev, ir.release_status AS "revStatus",
  rc.plan_type::text AS "rcPlanType", rc.approval_status AS "rcApprovalStatus"`;

/** The item, the line's own Drawing Rev (its stored link, not the screen's) and
 *  the STRICT Route Card of that Item + Rev — the card a PRO would use. */
const itemFactJoins = (): SQL => sql`
  LEFT JOIN public.items i ON i.id = l.item_id AND i.company_id = l.company_id
  LEFT JOIN public.item_revisions ir ON ir.id = l.item_revision_id AND ir.company_id = l.company_id
  LEFT JOIN public.route_cards rc ON rc.company_id = l.company_id
    AND ${routeCardForItemRevSql('rc', sql`l.item_id`, sql`l.item_revision_id`)}`;

/** The words an existing assert refuses with, or null when it passes. */
function refusalOf(check: () => void): string | null {
  try {
    check();
    return null;
  } catch (e) {
    if (e instanceof AppError) return e.message;
    throw e;
  }
}

/** Latest Verified Rev label by item id, read once for the lines whose Rev
 *  refuses work (ADR-370); no query when there is none. */
async function readLatestLabels(
  tx: DbTransaction,
  companyId: string,
  facts: readonly ItemFacts[],
): Promise<Map<string, string>> {
  const itemIds = facts.flatMap((f) =>
    f.itemId && f.rev !== null && !isRevWorkAllowed(normalizeRevStatus(f.revStatus))
      ? [f.itemId]
      : [],
  );
  const latest = await readLatestVerifiedRevs(tx, companyId, itemIds);
  return new Map([...latest].map(([itemId, r]) => [itemId, r.label]));
}

function itemRefusal(
  f: ItemFacts,
  mlPlanCode: string | null,
  latestLabels: ReadonlyMap<string, string>,
): string | null {
  if (f.itemType === 'party_supplied_material') {
    return customerSuppliedPartMessage(f.masterCode ?? '');
  }
  if (mlPlanCode) return lineHasMlPlanMessage(mlPlanCode);
  if (f.itemId && f.rev !== null) {
    const status = normalizeRevStatus(f.revStatus);
    if (!isRevWorkAllowed(status)) {
      return revNotReleasedMessage(
        itemRevLabel(f.masterCode, f.rev),
        status,
        latestLabels.get(f.itemId),
      );
    }
  }
  if (!f.itemId) return PLAN_NEEDS_ITEM_MESSAGE;
  if (f.rcPlanType === 'direct_purchase') return buyItemPlanMessage(f.shownCode);
  return null;
}

/** Both facts for every given line of ONE SO ('so') or JWSO ('jw'), by line id. */
export async function readLinePlanFacts(
  tx: DbTransaction,
  companyId: string,
  source: 'so' | 'jw',
  lineIds: readonly string[],
): Promise<Map<string, LinePlanFacts>> {
  const out = new Map<string, LinePlanFacts>();
  if (lineIds.length === 0) return out;
  const ids = sql`${sql.param([...lineIds])}::uuid[]`;

  if (source === 'so') {
    const mlPlans = await readLiveMlPlansOnLines(tx, companyId, lineIds);
    const rows = (await tx.execute(sql`
      SELECT ${itemFactColumns()}, so.status::text AS "soStatus", so.code AS "soCode",
             l.line_no AS "lineNo", l.short_closed_at IS NOT NULL AS "shortClosed"
        FROM public.sales_order_lines l
        JOIN public.sales_orders so ON so.id = l.sales_order_id
        ${itemFactJoins()}
       WHERE l.id = ANY(${ids}) AND l.company_id = ${companyId}::uuid AND l.deleted_at IS NULL
    `)) as unknown as SoLineFacts[];
    const latest = await readLatestLabels(tx, companyId, rows);
    for (const f of rows) {
      out.set(f.id, {
        planBlockedReason:
          itemRefusal(f, mlPlans.get(f.id)?.code ?? null, latest) ??
          refusalOf(() => assertSoAcceptsWork(f.soStatus, f.soCode, 'it cannot be planned')) ??
          (f.shortClosed ? soLineClosedShortMessage(f.soCode, f.lineNo) : null),
        routeCardApprovalStatus: f.rcApprovalStatus,
      });
    }
    return out;
  }

  // The columns of lib/jw-line-state.ts lockJwLine, read without its lock.
  const rows = (await tx.execute(sql`
    SELECT ${itemFactColumns()}, l.job_work_order_id AS "jobWorkOrderId", l.line_no AS "lineNo",
           l.rm_item_id AS "rmItemId", l.party_material_id AS "partyMaterialId",
           l.order_qty AS "orderQty", l.returned_qty AS "returnedQty",
           l.invoiced_qty AS "invoicedQty", l.status::text AS status,
           l.short_closed_at AS "shortClosedAt",
           jw.code AS "jwCode", jw.status::text AS "jwStatus", jw.client_id AS "clientId"
      FROM public.job_work_order_lines l
      JOIN public.job_work_orders jw ON jw.id = l.job_work_order_id
      ${itemFactJoins()}
     WHERE l.id = ANY(${ids}) AND l.company_id = ${companyId}::uuid AND l.deleted_at IS NULL
  `)) as unknown as JwLineFacts[];
  const latest = await readLatestLabels(tx, companyId, rows);
  for (const f of rows) {
    out.set(f.id, {
      planBlockedReason:
        itemRefusal(f, null, latest) ?? refusalOf(() => assertJwLineOpenForWork(f, 'plan it')),
      routeCardApprovalStatus: f.rcApprovalStatus,
    });
  }
  return out;
}
