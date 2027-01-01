// SO / JWSO Sales Report (ADR-354) — its two queries and the fold.
//
// Level: one row per order line (§26.2).
//
// Lines counted: lines of the company's orders, closed lines included (a closed
//   JWSO line is finished, not delivered). Left out: line or order deleted or
//   cancelled, order still in draft, line short closed, line fully delivered (SO dispatched_qty,
//   JWSO returned_qty, against order_qty).
// Live plan: not deleted, plan_status not cancelled, cancelled_at empty.
// Live PRO: not deleted, not cancelled, on a live plan of the line.
//
// plannedEndDate  latest planned_end_date of the live plans, part plans included
// proTargetDate   latest target_date of the line's live PROs; none = no PRO
// planQty         the line's own planned qty (soLineOwnPlannedRaw / jwLinePlannedRaw)
// proClosedQty    credited qty of the live PROs on the line's own plans
// Part plans count on THE equipment line only (ADR-221), in sets: the least covered
//   PLANNED part decides, capped at the order qty. Planning's own sets figure
//   (soLineEquipmentSetsRaw) is 0 until every part has a plan, customer raw
//   material included, so here it would hide pieces still to be made. Bought
//   parts get no PRO, so they do not count in proClosedQty.
// partsOnly       an equipment line not covered by PROs of its own: closed parts
//                 never make it Fully Closed
//
// Both queries are keyed on the company and the live-lines subquery, so the
// parameter count never grows with data (§6.6).

import {
  itemCodeWithRev,
  type SalesReportKind,
  type SalesReportPro,
  type SalesReportRow,
} from '@innovic/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { DbTransaction } from '../../db/with-user-context';
import {
  isBomPartPlanRaw,
  jwLinePlannedRaw,
  soLineIsEquipmentLineRaw,
  soLineOwnPlannedRaw,
} from '../../lib/so-line-coverage';

export interface LineSqlRow {
  lineId: string;
  orderId: string;
  orderCode: string;
  orderDate: string;
  customerId: string | null;
  customerName: string | null;
  clientPoLineNo: string | null;
  itemCode: string | null;
  itemRev: string | null;
  itemName: string | null;
  lineStatus: string;
  plannedEndDate: string | null;
  customerDeliveryDate: string | null;
  orderQty: string;
  planQty: string;
  proClosedQty: string;
  partsOnly: boolean;
  unitPrice: string;
}

export interface ProSqlRow {
  lineId: string;
  id: string;
  code: string;
  status: SalesReportPro['status'];
  orderQty: number;
  closedQty: number;
  targetDate: string;
}

interface KindSql {
  lines: SQL;
  orders: SQL;
  orderId: SQL;
  orderDate: SQL;
  deliveredQty: SQL;
  planLineId: SQL;
  planQty: SQL;
  closedQty: SQL;
  partsOnly: SQL;
}

const livePlan = sql`p.deleted_at IS NULL AND p.plan_status <> 'cancelled' AND p.cancelled_at IS NULL`;
const livePro = sql`po.deleted_at IS NULL AND po.cancelled_at IS NULL AND po.status <> 'cancelled'`;
const isPartPlan = sql.raw(isBomPartPlanRaw('p'));

/** Σ credited qty of the live PROs on the line's live plans. */
const creditedOn = (plansOfLine: SQL): SQL => sql`COALESCE((
    SELECT SUM(po.credited_qty) FROM public.production_orders po
      JOIN public.plans p ON p.id = po.plan_id
     WHERE ${livePro} AND ${livePlan} AND ${plansOfLine}), 0)`;

/** Sets an SO line's part plans cover: `planQty` is one plan's qty. */
const partSets = (planQty: SQL, plans: SQL): SQL => sql`LEAST(l.order_qty, COALESCE((
    SELECT MIN(FLOOR(part.qty / part.per_set)) FROM (
      SELECT SUM(${planQty})::numeric AS qty,
             (SELECT NULLIF(SUM(bl.qty_per_set), 0) FROM public.bom_master_lines bl
                JOIN public.items bi ON bi.id = bl.child_item_id
               WHERE bl.bom_master_id = p.bom_master_id AND bl.deleted_at IS NULL
                 AND bi.code = p.bom_child_code) AS per_set
        FROM public.plans p
       WHERE p.so_line_id = l.id AND ${livePlan} AND ${isPartPlan} AND ${plans}
       GROUP BY p.bom_master_id, p.bom_child_code) part), 0))`;
const planCredited = sql`COALESCE((SELECT SUM(po.credited_qty) FROM public.production_orders po
              WHERE po.plan_id = p.id AND ${livePro}), 0)`;

const isEquipmentLine = sql.raw(soLineIsEquipmentLineRaw('l'));
const soOwnPlanned = sql.raw(soLineOwnPlannedRaw('l'));
const soOwnCredited = creditedOn(sql`p.so_line_id = l.id AND NOT ${isPartPlan}`);
/** The line's own qty; THE equipment line also counts its part plans' sets. */
const withSets = (own: SQL, sets: SQL): SQL =>
  sql`CASE WHEN ${isEquipmentLine} THEN GREATEST(${own}, ${sets}) ELSE ${own} END`;

/** Plan Qty of an SO line on alias `l` (also read by ADR-358). */
export const soLinePlanQtySql = withSets(soOwnPlanned, partSets(sql`p.plan_qty`, sql`TRUE`));

const KIND_SQL: Record<SalesReportKind, KindSql> = {
  SO: {
    lines: sql`public.sales_order_lines`,
    orders: sql`public.sales_orders`,
    orderId: sql`l.sales_order_id`,
    orderDate: sql`h.so_date`,
    deliveredQty: sql`l.dispatched_qty`,
    planLineId: sql`p.so_line_id`,
    planQty: soLinePlanQtySql,
    closedQty: withSets(
      soOwnCredited,
      partSets(planCredited, sql`p.plan_type <> 'direct_purchase'`),
    ),
    partsOnly: sql`(${isEquipmentLine} AND ${soOwnCredited} < l.order_qty)`,
  },
  JWSO: {
    lines: sql`public.job_work_order_lines`,
    orders: sql`public.job_work_orders`,
    orderId: sql`l.job_work_order_id`,
    orderDate: sql`h.jw_date`,
    deliveredQty: sql`l.returned_qty`,
    planLineId: sql`p.jw_line_id`,
    planQty: sql.raw(jwLinePlannedRaw('l')),
    closedQty: creditedOn(sql`p.jw_line_id = l.id`),
    partsOnly: sql`FALSE`,
  },
};

export async function loadSalesReport(
  tx: DbTransaction,
  companyId: string,
  kind: SalesReportKind,
): Promise<{ lines: LineSqlRow[]; pros: ProSqlRow[] }> {
  const k = KIND_SQL[kind];
  const c = sql`${companyId}::uuid`;
  const fromLiveLines = sql`
        FROM ${k.lines} l
        JOIN ${k.orders} h ON h.id = ${k.orderId}`;
  const isLiveLine = sql`h.company_id = ${c} AND h.deleted_at IS NULL
         AND h.status::text NOT IN ('draft', 'cancelled') AND h.cancelled_at IS NULL
         AND l.deleted_at IS NULL AND l.status <> 'cancelled'
         AND l.short_closed_at IS NULL AND ${k.deliveredQty} < l.order_qty`;

  const [lines, pros] = await Promise.all([
    tx.execute(sql`
      SELECT l.id AS "lineId", h.id AS "orderId", h.code AS "orderCode",
             ${k.orderDate}::text AS "orderDate",
             h.client_id AS "customerId", COALESCE(cl.name, h.customer_name) AS "customerName",
             l.client_po_line_no AS "clientPoLineNo",
             COALESCE(i.code, l.item_code_text) AS "itemCode", COALESCE(NULLIF(btrim(ir.rev), ''), l.revision) AS "itemRev",
             COALESCE(i.name, l.part_name) AS "itemName", l.status AS "lineStatus",
             (SELECT MAX(p.planned_end_date) FROM public.plans p
               WHERE ${k.planLineId} = l.id AND ${livePlan})::text AS "plannedEndDate",
             l.due_date::text AS "customerDeliveryDate", l.order_qty::text AS "orderQty",
             (${k.planQty})::text AS "planQty", (${k.closedQty})::text AS "proClosedQty",
             ${k.partsOnly} AS "partsOnly",
             l.rate::text AS "unitPrice"
        ${fromLiveLines}
        LEFT JOIN public.clients cl ON cl.id = h.client_id
        LEFT JOIN public.items i ON i.id = l.item_id
        LEFT JOIN public.item_revisions ir ON ir.id = l.item_revision_id AND ir.deleted_at IS NULL
       WHERE ${isLiveLine}
       ORDER BY h.code, l.client_po_line_no, l.line_no`),
    tx.execute(sql`
      SELECT ${k.planLineId} AS "lineId", po.id, po.code, po.status,
             po.order_qty AS "orderQty", COALESCE(po.credited_qty, 0) AS "closedQty",
             po.target_date::text AS "targetDate"
        FROM public.production_orders po
        JOIN public.plans p ON p.id = po.plan_id
       WHERE po.company_id = ${c} AND ${livePro}
         AND ${livePlan} AND ${k.planLineId} IN (SELECT l.id ${fromLiveLines} WHERE ${isLiveLine})
       ORDER BY po.code`),
  ]);
  return {
    lines: lines as unknown as LineSqlRow[],
    pros: pros as unknown as ProSqlRow[],
  };
}

/** Pure fold (unit-tested): the lines in their own order, each with its PROs. */
export function foldSalesReport(
  lines: readonly LineSqlRow[],
  pros: readonly ProSqlRow[],
  priceVisible: boolean,
): SalesReportRow[] {
  const prosByLine = new Map<string, SalesReportPro[]>();
  const targetByLine = new Map<string, string>();
  for (const { lineId, targetDate, ...pro } of pros) {
    // yyyy-mm-dd, so the later text is the later day.
    if (targetDate > (targetByLine.get(lineId) ?? '')) targetByLine.set(lineId, targetDate);
    const arr = prosByLine.get(lineId);
    if (arr) arr.push(pro);
    else prosByLine.set(lineId, [pro]);
  }
  return lines.map(({ itemRev, ...l }) => ({
    ...l,
    customerName: l.customerName ?? '',
    proTargetDate: targetByLine.get(l.lineId) ?? null,
    itemCode: itemCodeWithRev(l.itemCode, itemRev, '') || null,
    orderQty: Number(l.orderQty),
    planQty: Number(l.planQty),
    proClosedQty: Number(l.proClosedQty),
    unitPrice: priceVisible ? Number(l.unitPrice) : null,
    pros: prosByLine.get(l.lineId) ?? [],
  }));
}
