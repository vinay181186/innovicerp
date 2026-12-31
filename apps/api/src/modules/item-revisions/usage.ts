// ADR-370 — what still uses one Item + Drawing Rev (GET /item-revisions/:id/usage).
// The Mark Obsolete dialog shows it, and release.ts reads it again under the
// Rev's row lock before it marks the Rev Obsolete.
//
// Open documents only. "Open" is never decided here:
//   order lines — the Drawing Register's own list of done statuses
//                 (register.ts "Open lines"), and not closed short; drafts count;
//   may the Rev still change — readLineRevRules (ADR-352);
//   plans       — planDerivedStatusSql; a plan with its own operations (Full
//                 Outsource too) is finished with its Job Card; a Buy plan with
//                 its PR raised, or any plan whose order line is done, needs
//                 nothing more from the Rev;
//   Multi-Level Plans — a part still To Raise (raisedByNodeSql, the reader the
//                 plan's own screen and its cap use);
//   PROs        — not closed / short_closed; a cancelled one is soft-deleted;
//   Job Cards   — v_jc_status and closed_at, rework and repair cards too.
// No locks are taken here.

import { type RevUsage, type RevUsageDoc, type RevUsageKind } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { plans } from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { requireFormAccess } from '../../lib/access';
import { AuthorizationError, NotFoundError } from '../../lib/errors';
import { readLatestVerifiedRevs } from '../../lib/item-revision';
import { planDerivedStatusSql } from '../../lib/plan-order-coverage';
import { raisedByNodeSql } from '../ml-plan/order-reads';
import { type LineKind, readLineRevRules } from './line-rev';

const DONE = sql`('closed', 'dispatched', 'cancelled')`;

/** An order line that can still be worked on (aliases: l the line, h its order). */
const LINE_OPEN = sql`l.deleted_at IS NULL AND h.deleted_at IS NULL
       AND h.status::text NOT IN ${DONE} AND l.status::text NOT IN ${DONE}
       AND l.short_closed_at IS NULL`;

/** The document has no such order line, or that line is still open. */
const ownLineOpen = (kind: LineKind, lineId: SQL): SQL => {
  const so = kind === 'so';
  return sql`(${lineId} IS NULL OR EXISTS (
         SELECT 1 FROM public.${sql.raw(so ? 'sales_order_lines' : 'job_work_order_lines')} l
           JOIN public.${sql.raw(so ? 'sales_orders' : 'job_work_orders')} h
             ON h.id = l.${sql.raw(so ? 'sales_order_id' : 'job_work_order_id')}
          WHERE l.id = ${lineId} AND ${LINE_OPEN}))`;
};

interface UsageRow {
  kind: RevUsageKind;
  id: string;
  code: string;
  lineNo: number | null;
  /** An order line's own id, or the order line the document is for. */
  lineId: string | null;
}

const openLinesSql = (kind: LineKind, co: SQL, rev: SQL): SQL => {
  const so = kind === 'so';
  const lines = sql.raw(so ? 'sales_order_lines' : 'job_work_order_lines');
  const orders = sql.raw(so ? 'sales_orders' : 'job_work_orders');
  const orderCol = sql.raw(so ? 'sales_order_id' : 'job_work_order_id');
  return sql`
    SELECT ${kind}::text AS kind, h.id, h.code, l.line_no AS "lineNo", l.id AS "lineId"
      FROM public.${lines} l JOIN public.${orders} h ON h.id = l.${orderCol}
     WHERE l.item_revision_id = ${rev} AND l.company_id = ${co}
       AND ${LINE_OPEN}`;
};

/** A Job Card that is finished (aliases: job_cards, v_jc_status). */
const jcDone = (jc: string, js: string): SQL =>
  sql.raw(
    `(${jc}.closed_at IS NOT NULL OR COALESCE(${js}.computed_status, 'open') IN ('complete', 'closed'))`,
  );

const byCodeThenLine = (a: RevUsageDoc, b: RevUsageDoc): number =>
  a.code.localeCompare(b.code, 'en', { numeric: true }) ||
  (a.lineNo ?? 0) - (b.lineNo ?? 0) ||
  a.kind.localeCompare(b.kind);

export async function readRevUsage(
  tx: DbTransaction,
  companyId: string,
  revId: string,
): Promise<RevUsage> {
  const co = sql`${companyId}::uuid`;
  const rev = sql`${revId}::uuid`;
  const [head] = (await tx.execute(sql`
    SELECT item_id AS "itemId" FROM public.item_revisions
     WHERE id = ${rev} AND company_id = ${co} AND deleted_at IS NULL`)) as unknown as Array<{
    itemId: string;
  }>;
  if (!head) throw new NotFoundError('Drawing Rev not found');

  const rows = (await tx.execute(sql`
    ${openLinesSql('so', co, rev)}
    UNION ALL
    ${openLinesSql('jw', co, rev)}
    UNION ALL
    -- A BOM edit removes (BOM Master) or soft-deletes (Multi-Level) the old
    -- lines, so the live rows are the current BOM.
    SELECT 'bom', h.id, h.bom_no, l.line_no, NULL::uuid
      FROM public.bom_master_lines l JOIN public.bom_masters h ON h.id = l.bom_master_id
     WHERE l.child_item_revision_id = ${rev} AND l.company_id = ${co}
       AND l.deleted_at IS NULL AND h.deleted_at IS NULL
    UNION ALL
    SELECT 'ml_bom', h.id, h.code, l.line_no, NULL::uuid
      FROM public.ml_bom_lines l JOIN public.ml_boms h ON h.id = l.ml_bom_id
     WHERE l.child_item_revision_id = ${rev} AND l.company_id = ${co}
       AND l.deleted_at IS NULL AND h.deleted_at IS NULL
    UNION ALL
    SELECT 'plan', plans.id, plans.code, NULL::int, COALESCE(plans.so_line_id, plans.jw_line_id)
      FROM public.plans
     WHERE plans.item_revision_id = ${rev} AND plans.company_id = ${co}
       AND plans.deleted_at IS NULL AND plans.plan_status NOT IN ('cancelled', 'complete')
       AND ${ownLineOpen('so', sql`plans.so_line_id`)}
       AND ${ownLineOpen('jw', sql`plans.jw_line_id`)}
       AND NOT (plans.plan_type::text = 'direct_purchase' AND EXISTS (
             SELECT 1 FROM public.purchase_requests bpr
              WHERE bpr.id = plans.dp_pr_id AND bpr.deleted_at IS NULL
                AND bpr.status::text <> 'cancelled'))
       AND CASE WHEN ${plans.opsSource} = 'route_card'
                THEN ${planDerivedStatusSql()} IS DISTINCT FROM 'production_complete'
                ELSE NOT EXISTS (
                  SELECT 1 FROM public.job_cards pj
                    LEFT JOIN public.v_jc_status ps ON ps.job_card_id = pj.id
                   WHERE pj.id = plans.jc_id AND pj.deleted_at IS NULL AND ${jcDone('pj', 'ps')})
           END
    UNION ALL
    SELECT DISTINCT 'ml_plan', mp.id, mp.code, NULL::int, mp.so_line_id
      FROM public.ml_plan_nodes n
      JOIN public.ml_plans mp ON mp.id = n.ml_plan_id
      LEFT JOIN (${raisedByNodeSql(
        companyId,
        sql`SELECT rn.id FROM public.ml_plan_nodes rn
             WHERE rn.item_revision_id = ${rev} AND rn.company_id = ${co}`,
      )}) made ON made.node_id = n.id
     WHERE n.item_revision_id = ${rev} AND n.company_id = ${co} AND n.deleted_at IS NULL
       AND mp.deleted_at IS NULL AND mp.status <> 'cancelled'
       AND n.net_need_qty > COALESCE(made.raised::numeric, 0)
       AND ${ownLineOpen('so', sql`mp.so_line_id`)}
    UNION ALL
    SELECT 'pro', po.id, po.code, NULL::int, COALESCE(p.so_line_id, p.jw_line_id)
      FROM public.production_orders po JOIN public.plans p ON p.id = po.plan_id
     WHERE po.item_revision_id = ${rev} AND po.company_id = ${co} AND po.deleted_at IS NULL
       AND po.status NOT IN ('closed', 'short_closed')
    UNION ALL
    SELECT 'jc', jc.id, jc.code, NULL::int, COALESCE(jc.source_so_line_id, jc.source_jw_line_id)
      FROM public.job_cards jc LEFT JOIN public.v_jc_status js ON js.job_card_id = jc.id
     WHERE jc.item_revision_id = ${rev} AND jc.company_id = ${co} AND jc.deleted_at IS NULL
       AND NOT ${jcDone('jc', 'js')}`)) as unknown as UsageRow[];

  const lineIds = (kind: LineKind): string[] =>
    rows.flatMap((r) => (r.kind === kind && r.lineId ? [r.lineId] : []));
  const soRules = await readLineRevRules(tx, companyId, 'so', lineIds('so'));
  const jwRules = await readLineRevRules(tx, companyId, 'jw', lineIds('jw'));
  const listed = new Set([...lineIds('so'), ...lineIds('jw')]);

  const mustMove: RevUsageDoc[] = [];
  const inWork: RevUsageDoc[] = [];
  for (const r of rows) {
    const doc: RevUsageDoc = {
      kind: r.kind,
      id: r.id,
      code: r.code,
      lineNo: r.lineNo == null ? null : Number(r.lineNo),
    };
    if (r.kind === 'so' || r.kind === 'jw') {
      const rule = (r.kind === 'so' ? soRules : jwRules).get(r.lineId ?? '')?.rule;
      (rule === 'blocked' ? inWork : mustMove).push(doc);
    } else if (r.kind === 'bom' || r.kind === 'ml_bom') {
      mustMove.push(doc);
    } else if (!r.lineId || !listed.has(r.lineId)) {
      inWork.push(doc);
    }
  }

  const latest = (await readLatestVerifiedRevs(tx, companyId, [head.itemId])).get(head.itemId);
  return {
    latestVerifiedLabel: latest && latest.id !== revId ? latest.label : null,
    mustMove: mustMove.sort(byCodeThenLine),
    inWork: inWork.sort(byCodeThenLine),
  };
}

/** GET /item-revisions/:id/usage — Drawing Register View. */
export async function getRevUsage(id: string, user: AuthContext): Promise<RevUsage> {
  await requireFormAccess(user, 'drawingreg_create', 'view');
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  const companyId = user.companyId;
  return withUserContext(user, (tx) => readRevUsage(tx, companyId, id));
}
