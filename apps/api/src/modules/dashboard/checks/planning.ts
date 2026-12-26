// ADR-264 — Planning checks.
//   plan_so_unplanned — one row per SO / JWSO LINE not fully planned (the
//                       label says "lines", so the count is lines, not
//                       orders). Same rule and exclusions as the ADR-250
//                       so_to_plan list (personal/rows-planning.ts
//                       soToPlanSql): SO lines read lib/so-line-coverage.ts
//                       (ADR-185/221), JWSO lines own plans + direct
//                       order-less cards for the line's item; a line
//                       cancelled, closed short or deleted, or on a header
//                       that is not open, wants nothing more. soToPlanSql
//                       groups by order, so the per-line SQL is written here
//                       with the same shared coverage fragments (SO and
//                       JWSO, lib/so-line-coverage.ts).
//                       Qty = To Plan, date = the line's Due Date,
//                       reference = Client PO No.
//   plan_pgrn_received — ADR-279: the JWSO half of plan_so_unplanned, only the
//                       lines whose customer material has come in (the Party
//                       GRN receive cap's committed qty > 0, partyCommittedQtySql).
//                       A subset of the check above, so it
//                       stays out of the menu badge (service.ts). The Planning
//                       list's grnPlanPending filter selects the same lines.
//                       Qty = To Plan, x2 / x3 = committed / order qty.
//   plan_rev_link     — ADR-359: a Drawing Rev on screen with no Drawing
//                       Register link behind it (line or its plan).
//   plan_rc_approval  — personal/rows-route-card.ts rcPendingSql (new Route
//                       Cards Pending Approval); its date is the card's
//                       Created On (IST day), the status reads its age.
//   prod_rc_pending   — production.ts PLAN_RC_PENDING_CHECK (plan available,
//                       Route Card missing / waiting approval), shown here.

import { type SQL, sql } from 'drizzle-orm';
import {
  jwLineDirectJcRaw,
  jwLinePlannedRaw,
  soLineDirectJcRaw,
  soLinePlannedRaw,
} from '../../../lib/so-line-coverage';
import { partyCommittedQtySql } from '../../party-grn/service';
import { createdKey } from '../../../lib/list-order';
import { rcPendingSql } from '../personal/rows-route-card';
import { PLAN_RC_PENDING_CHECK } from './production';
import { nextStep } from './next-step';
import { orderHref } from './sales';
import type { CheckCtx, CheckDef } from './types';

/** What a check adds to the JWSO to-plan line rule: its x2 / x3, one more join
 *  and one more condition. */
interface JwToPlanExtra {
  x2x3: SQL;
  join: SQL;
  where: SQL;
}

const JW_TO_PLAN_PLAIN: JwToPlanExtra = {
  x2x3: sql`NULL::text AS x2, NULL::text AS x3`,
  join: sql``,
  where: sql``,
};

/** JWSO lines not fully planned, one row per line — the JW half of
 *  soLinesUnplannedSql; every check of these lines reads this one rule. */
function jwLinesToPlanSql(c: CheckCtx, extra: JwToPlanExtra = JW_TO_PLAN_PLAIN): SQL {
  return sql`
    SELECT jwl.id::text AS row_key, jw.id, jw.code, 'jw'::text AS kind,
           jw.jw_date::text AS doc_date, jwl.due_date::text AS due_date,
           ${createdKey('jw.created_at')} AS sort_key,
           COALESCE(cl.name, jw.customer_name)::text AS party,
           COALESCE(i.code, jwl.item_code_text)::text AS item_code,
           jwl.part_name::text AS item_name,
           ln.to_plan::numeric AS qty, jwl.uom::text AS uom,
           NULL::numeric AS amount, jw.created_by::text AS created_by,
           (CASE WHEN jwl.due_date < ${c.today}::date THEN 1 ELSE 0 END)::int AS is_late,
           NULLIF(btrim(jw.client_po_no), '')::text AS x1, ${extra.x2x3}
    FROM public.job_work_order_lines jwl
    JOIN public.job_work_orders jw
      ON jw.id = jwl.job_work_order_id AND jw.deleted_at IS NULL AND jw.status = 'open'
    CROSS JOIN LATERAL (SELECT ${sql.raw(jwLinePlannedRaw('jwl'))} AS planned,
                               ${sql.raw(jwLineDirectJcRaw('jwl'))} AS direct) cov
    CROSS JOIN LATERAL (SELECT GREATEST(jwl.order_qty
             - LEAST((cov.planned + cov.direct)::numeric, jwl.order_qty), 0) AS to_plan) ln
    ${extra.join}
    LEFT JOIN public.items i ON i.id = jwl.item_id
    LEFT JOIN public.clients cl ON cl.id = jw.client_id AND cl.deleted_at IS NULL
    WHERE jw.company_id = ${c.cid}::uuid AND jwl.deleted_at IS NULL
      AND jwl.status <> 'cancelled' AND jwl.short_closed_at IS NULL
      AND ln.to_plan > 0 ${extra.where}`;
}

/** ADR-279 — JWSO lines not fully planned whose material has come in. Committed
 *  is THE one rule (ADR-247), the same figure GRN Pending reads, so this and the
 *  Planning list's Party GRN Status agree. */
export function jwLinesGrnReceivedSql(c: CheckCtx): SQL {
  return jwLinesToPlanSql(c, {
    x2x3: sql`LEAST(cm.committed, jwl.order_qty)::text AS x2, jwl.order_qty::text AS x3`,
    join: sql`CROSS JOIN LATERAL (SELECT ${partyCommittedQtySql(sql`jwl.id`)} AS committed) cm`,
    where: sql`AND cm.committed > 0`,
  });
}

export function soLinesUnplannedSql(c: CheckCtx): SQL {
  return sql`
    SELECT sol.id::text AS row_key, so.id, so.code, 'so'::text AS kind,
           so.so_date::text AS doc_date, sol.due_date::text AS due_date,
           ${createdKey('so.created_at')} AS sort_key,
           COALESCE(cl.name, so.customer_name)::text AS party,
           COALESCE(i.code, sol.item_code_text)::text AS item_code,
           sol.part_name::text AS item_name,
           ln.to_plan::numeric AS qty, sol.uom::text AS uom,
           NULL::numeric AS amount, so.created_by::text AS created_by,
           (CASE WHEN sol.due_date < ${c.today}::date THEN 1 ELSE 0 END)::int AS is_late,
           NULLIF(btrim(so.client_po_no), '')::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM public.sales_order_lines sol
    JOIN public.sales_orders so
      ON so.id = sol.sales_order_id AND so.deleted_at IS NULL AND so.status = 'open'
    CROSS JOIN LATERAL (SELECT ${sql.raw(soLinePlannedRaw('sol'))} AS planned,
                               ${sql.raw(soLineDirectJcRaw('sol'))} AS direct) cov
    CROSS JOIN LATERAL (SELECT GREATEST(sol.order_qty
             - LEAST((cov.planned + cov.direct)::numeric, sol.order_qty), 0) AS to_plan) ln
    LEFT JOIN public.items i ON i.id = sol.item_id
    LEFT JOIN public.clients cl ON cl.id = so.client_id AND cl.deleted_at IS NULL
    WHERE so.company_id = ${c.cid}::uuid AND sol.deleted_at IS NULL
      AND sol.status <> 'cancelled' AND sol.short_closed_at IS NULL
      AND ln.to_plan > 0
    UNION ALL
    ${jwLinesToPlanSql(c)}`;
}

/** ADR-359 — open order lines of MAKE items that show a Drawing Rev with no link
 *  to the Drawing Register, or whose own plan lost the link. One row per line;
 *  should always be 0 (0286 refuses new ones, saving the order repairs one). A
 *  line whose work began without a Rev keeps no link (relink.ts), so it is left
 *  out. */
export function revLinkMissingSql(c: CheckCtx): SQL {
  const half = (kind: 'so' | 'jw'): SQL => {
    const so = kind === 'so';
    const lines = sql.raw(so ? 'sales_order_lines' : 'job_work_order_lines');
    const orders = sql.raw(so ? 'sales_orders' : 'job_work_orders');
    const fk = sql.raw(so ? 'sales_order_id' : 'job_work_order_id');
    const docDate = sql.raw(so ? 'so_date' : 'jw_date');
    const planCol = sql.raw(so ? 'so_line_id' : 'jw_line_id');
    const jcCol = sql.raw(so ? 'source_so_line_id' : 'source_jw_line_id');
    const outQty = sql.raw(so ? 'dispatched_qty' : 'returned_qty');
    return sql`
    SELECT l.id::text AS row_key, h.id, h.code, ${kind}::text AS kind,
           h.${docDate}::text AS doc_date, l.due_date::text AS due_date,
           ${createdKey('h.created_at')} AS sort_key,
           COALESCE(cl.name, h.customer_name)::text AS party,
           i.code::text AS item_code, l.part_name::text AS item_name,
           l.order_qty::numeric AS qty, l.uom::text AS uom,
           NULL::numeric AS amount, h.created_by::text AS created_by,
           (CASE WHEN l.due_date < ${c.today}::date THEN 1 ELSE 0 END)::int AS is_late,
           (i.code || '/' || l.revision)::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM public.${lines} l
    JOIN public.${orders} h ON h.id = l.${fk} AND h.deleted_at IS NULL AND h.status = 'open'
    JOIN public.items i ON i.id = l.item_id AND i.procurement_type = 'make'
    LEFT JOIN public.clients cl ON cl.id = h.client_id AND cl.deleted_at IS NULL
    WHERE h.company_id = ${c.cid}::uuid AND l.deleted_at IS NULL
      AND l.status::text NOT IN ('closed', 'cancelled')
      AND NULLIF(btrim(l.revision), '') IS NOT NULL
      AND ((l.item_revision_id IS NULL
            AND l.${outQty} = 0
            AND NOT EXISTS (SELECT 1 FROM public.job_cards jc
                             WHERE jc.${jcCol} = l.id AND jc.item_id = l.item_id AND jc.deleted_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM public.production_orders po JOIN public.plans pp ON pp.id = po.plan_id
                             WHERE pp.${planCol} = l.id AND pp.item_id = l.item_id
                               AND pp.deleted_at IS NULL AND po.deleted_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM public.so_stock_reservations b
                             WHERE b.so_line_id = l.id AND b.deleted_at IS NULL
                               AND b.status IN ('active', 'partially_consumed')))
        OR EXISTS (
        SELECT 1 FROM public.plans p
         WHERE p.${planCol} = l.id AND p.item_id = l.item_id AND p.deleted_at IS NULL
           AND p.plan_status = 'planned' AND p.item_revision_id IS NULL))`;
  };
  return sql`${half('so')}
    UNION ALL
    ${half('jw')}`;
}

export const PLANNING_CHECKS: readonly CheckDef[] = [
  {
    key: 'plan_so_unplanned',
    dept: 'planning',
    label: 'SO lines not planned',
    head: ['SO No.', 'Client PO No.', 'Due Date'],
    href: '/planning',
    query: soLinesUnplannedSql,
    docHref: orderHref,
    // ADR-312: Planning with this order and line open (as plan_pgrn_received).
    actionHref: nextStep(
      'plan_create',
      'entry',
      (r) => `/planning?soId=${r.id}&planLine=${r.rowKey}`,
    ),
    refCode: (r) => r.x1,
    dated: true,
  },
  {
    key: 'plan_pgrn_received',
    dept: 'planning',
    label: 'Party GRN received, plan pending',
    head: ['JWSO No.', 'Client PO No.', 'Due Date'],
    href: '/planning?src=jw&grnPlanPending=1',
    query: jwLinesGrnReceivedSql,
    docHref: (r) => `/planning?soId=${r.id}&planLine=${r.rowKey}`,
    refCode: (r) => r.x1,
    dated: true,
    statusText: (r) => `Received ${r.x2} of ${r.x3}`,
  },
  {
    key: 'plan_rev_link',
    dept: 'planning',
    label: 'Drawing Rev link missing',
    head: ['SO No.', 'Drawing Rev', 'Due Date'],
    href: '/planning',
    query: revLinkMissingSql,
    docHref: orderHref,
    refCode: (r) => r.x1,
    dated: true,
    statusText: () => 'Link missing',
  },
  {
    key: 'plan_rc_approval',
    dept: 'planning',
    label: 'Route Card waiting approval',
    // A new card has no parent document: the reference column stays empty.
    head: ['RC No.', '—', 'Created On'],
    href: '/route-cards',
    query: (c) => rcPendingSql(c.cid, {}),
    docHref: (r) => `/route-cards/${r.id}`,
    dated: false,
    // rcPendingSql's qty is the card's op count, not a quantity.
    noQty: true,
  },
  // ADR-264 phase 2: moved here from Production (same key, same SQL —
  // production.ts planRcPendingSql).
  PLAN_RC_PENDING_CHECK,
];
