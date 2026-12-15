// Customer JWSO Status (ADR-336) — the documents of every live JWSO line:
// its plans, Route Cards, Production Orders and Job Cards. No figure is made
// here except a JC's own completed qty, which comes from the ADR-333 JC facts.
//
// Level: JWSO line › plan › Production Order + Job Card.
//
// Document   | counted                                  | left out
// -----------|------------------------------------------|---------------------------------
// plan       | plans on jw_line_id                      | deleted, cancelled
// Route Card | the STRICT card of the plan's Item + Rev | deleted cards; plans whose
//            | (routeCardForItemRevSql)                 | operations are not from a card
// PRO        | production_orders on the counted plans   | deleted, cancelled
// Job Card   | liveJcIdsSql (ADR-333)                   | deleted, cancelled, rework/repair
//
// Every statement is keyed on the company + the live-lines subquery, so the
// parameter count never grows with data (§6.6).

import type {
  CjsJobCard,
  CjsPlan,
  CjsProductionOrder,
  CjsRouteCard,
  CjsWork,
  CustomerJwsoLine,
  JwsoLineRow,
} from '@innovic/shared';
import { sql } from 'drizzle-orm';
import type { DbTransaction } from '../../db/with-user-context';
import { routeCardForItemRevSql } from '../../lib/route-card-for-rev';
import type { JcFact } from '../jwso-line-status/day-rules';
import { liveJcIdsSql, liveLineIdsSql } from '../jwso-line-status/figures';

interface RcCols {
  rcId: string | null;
  rcCode: string | null;
  rcStatus: CjsRouteCard['status'] | null;
}

export interface LineMetaRow extends RcCols {
  lineId: string;
  clientId: string | null;
  clientCode: string | null;
  jwStatus: string;
  clientPoNo: string | null;
  itemId: string | null;
}

export interface PlanRow extends RcCols {
  id: string;
  lineId: string;
  code: string;
  qty: string | number;
  jcId: string | null;
}

export interface ProRow {
  id: string;
  planId: string;
  code: string;
  status: CjsProductionOrder['status'];
  jcId: string | null;
}

export interface JcDocRow {
  id: string;
  lineId: string;
  code: string;
  status: string;
}

/** Plans, orders and Job Cards each come in document-number order. */
export interface JwsoDocuments {
  meta: LineMetaRow[];
  plans: PlanRow[];
  pros: ProRow[];
  jcs: JcDocRow[];
}

export async function loadJwsoDocuments(
  tx: DbTransaction,
  companyId: string,
): Promise<JwsoDocuments> {
  const c = sql`${companyId}::uuid`;
  const rcCols = sql`rc.id AS "rcId", rc.code AS "rcCode", rc.approval_status AS "rcStatus"`;
  const livePlan = sql`p.company_id = ${c} AND p.jw_line_id IN (${liveLineIdsSql(c)})
       AND p.deleted_at IS NULL AND p.plan_status <> 'cancelled' AND p.cancelled_at IS NULL`;

  const [meta, plans, pros, jcs] = await Promise.all([
    tx.execute(sql`
      SELECT l.id AS "lineId", h.client_id AS "clientId", cl.code AS "clientCode",
             h.status AS "jwStatus", h.client_po_no AS "clientPoNo", l.item_id AS "itemId", ${rcCols}
        FROM public.job_work_order_lines l
        JOIN public.job_work_orders h ON h.id = l.job_work_order_id
        LEFT JOIN public.clients cl ON cl.id = h.client_id
        LEFT JOIN public.route_cards rc ON rc.company_id = ${c}
             AND ${routeCardForItemRevSql('rc', sql`l.item_id`, sql`l.item_revision_id`)}
       WHERE l.id IN (${liveLineIdsSql(c)})`),
    tx.execute(sql`
      SELECT p.id, p.jw_line_id AS "lineId", p.code, p.plan_qty::text AS qty,
             p.jc_id AS "jcId", ${rcCols}
        FROM public.plans p
        LEFT JOIN public.route_cards rc ON rc.company_id = ${c} AND p.ops_source = 'route_card'
             AND ${routeCardForItemRevSql('rc', sql`p.item_id`, sql`p.item_revision_id`)}
       WHERE ${livePlan}
       ORDER BY p.code`),
    tx.execute(sql`
      SELECT po.id, po.plan_id AS "planId", po.code, po.status, po.job_card_id AS "jcId"
        FROM public.production_orders po
       WHERE po.company_id = ${c} AND po.deleted_at IS NULL
         AND po.cancelled_at IS NULL AND po.status <> 'cancelled'
         AND po.plan_id IN (SELECT p.id FROM public.plans p WHERE ${livePlan})
       ORDER BY po.code`),
    tx.execute(sql`
      SELECT j.id, j.source_jw_line_id AS "lineId", j.code, s.computed_status AS status
        FROM public.job_cards j
        JOIN public.v_jc_status s ON s.job_card_id = j.id
       WHERE j.id IN (${liveJcIdsSql(c)})
       ORDER BY j.code`),
  ]);
  return {
    meta: meta as unknown as LineMetaRow[],
    plans: plans as unknown as PlanRow[],
    pros: pros as unknown as ProRow[],
    jcs: jcs as unknown as JcDocRow[],
  };
}

const cardOf = (r: RcCols): CjsRouteCard | null =>
  r.rcId && r.rcCode && r.rcStatus ? { id: r.rcId, code: r.rcCode, status: r.rcStatus } : null;

function groupBy<T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const arr = out.get(key(r));
    if (arr) arr.push(r);
    else out.set(key(r), [r]);
  }
  return out;
}

/** Pure fold (unit-tested): the ADR-333 rows plus their documents, same order.
 *  Each live JC of a line appears exactly once: under its Production Order,
 *  else on the plan that names it, else in otherWork. A line with no meta row
 *  (changed between the two reads) is left out. */
export function foldJwsoDocuments(
  rows: readonly JwsoLineRow[],
  docs: JwsoDocuments,
  jcFacts: readonly JcFact[],
): CustomerJwsoLine[] {
  const metaByLine = new Map(docs.meta.map((m) => [m.lineId, m]));
  const factByJc = new Map(jcFacts.map((f) => [f.jcId, f]));
  const plansByLine = groupBy(docs.plans, (p) => p.lineId);
  const prosByPlan = groupBy(docs.pros, (p) => p.planId);
  const jcsByLine = groupBy(docs.jcs, (j) => j.lineId);

  const jobCard = (j: JcDocRow): CjsJobCard => {
    const f = factByJc.get(j.id);
    return {
      id: j.id,
      code: j.code,
      status: j.status,
      completedQty: f?.ownItem ? Math.min(Math.max(f.doneQty, 0), f.orderQty) : null,
    };
  };

  const out: CustomerJwsoLine[] = [];
  for (const row of rows) {
    const meta = metaByLine.get(row.jwLineId);
    if (!meta) continue;
    // The line's JCs not placed yet; taking one removes it.
    const left = new Map((jcsByLine.get(row.jwLineId) ?? []).map((j) => [j.id, j]));
    const take = (id: string | null): CjsJobCard | null => {
      const j = id ? left.get(id) : undefined;
      if (!j) return null;
      left.delete(j.id);
      return jobCard(j);
    };

    const linePlans = plansByLine.get(row.jwLineId) ?? [];
    // Every order takes its JC first, so a plan's own jc_id never claims a JC
    // that belongs to another plan's order.
    const plans = linePlans.map(
      (p): CjsPlan => ({
        id: p.id,
        code: p.code,
        qty: Number(p.qty),
        rc: cardOf(p),
        work: (prosByPlan.get(p.id) ?? []).map(
          (o): CjsWork => ({
            pro: { id: o.id, code: o.code, status: o.status },
            jc: take(o.jcId),
          }),
        ),
      }),
    );
    linePlans.forEach((p, i) => {
      const jc = take(p.jcId);
      if (jc) plans[i]!.work.push({ pro: null, jc });
    });

    out.push({
      ...row,
      clientId: meta.clientId,
      clientCode: meta.clientCode,
      itemId: meta.itemId,
      jwStatus: meta.jwStatus,
      clientPoNo: meta.clientPoNo,
      lineRc: cardOf(meta),
      plans,
      otherWork: [...left.values()].map((j) => ({ pro: null, jc: jobCard(j) })),
    });
  }
  return out;
}
