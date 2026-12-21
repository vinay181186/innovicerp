// Sort & Filter (ADR-200) — the Production Orders list's sortable / filterable
// fields. Each expression is what listProductionOrders SELECTs / shows for the
// column, written on production_orders alone (snapshots + correlated scalars)
// so it is valid in the count query too, which selects from that table only.
// The item revision and the finished qty are the service's own fragments,
// passed in so the filter and the cell can never read two different things.

import { type SQL, sql } from 'drizzle-orm';

import { productionOrders } from '../../db/schema';
import { createdByNameSql } from '../../lib/created-by-sql';
import type { SfColumnMap } from '../../lib/list-query';
import { proAvailableToCloseSql, proJcFinishStatusSql } from './close-progress';
import { PRO_SHORT_CLOSED_QTY_SQL } from './short-closed-qty';

/** The live Item Master code / name of the order's item (the same read as the
 *  list's join). Correlated, so it is valid in the count query too. */
export const PRO_ITEM_CODE_SQL = sql<string | null>`(
  SELECT i.code FROM public.items i WHERE i.id = ${productionOrders.itemId} LIMIT 1
)`;
export const PRO_ITEM_NAME_SQL = sql<string | null>`(
  SELECT i.name FROM public.items i WHERE i.id = ${productionOrders.itemId} LIMIT 1
)`;

export function productionOrderSfColumns(frags: {
  itemRevision: SQL;
  jcFinishedQty: SQL;
  clientPoLineNo: SQL;
}): SfColumnMap {
  return {
    code: { sql: sql`${productionOrders.code}`, type: 'text' },
    createdOn: {
      sql: sql`(${productionOrders.createdAt} AT TIME ZONE 'Asia/Kolkata')::date`,
      type: 'date',
    },
    // ADR-261 rev — Created By: who entered the order (same row as Created On).
    createdBy: { sql: createdByNameSql(productionOrders.createdBy), type: 'text' },
    // CODE/REV as the cell prints it (itemCodeWithRev).
    itemCode: {
      sql: sql`(COALESCE(${PRO_ITEM_CODE_SQL}, ${productionOrders.itemCodeText}) || COALESCE('/' || NULLIF(btrim(${frags.itemRevision}), ''), ''))`,
      type: 'text',
    },
    itemName: {
      sql: sql`COALESCE(${PRO_ITEM_NAME_SQL}, ${productionOrders.itemNameText})`,
      type: 'text',
    },
    orderQty: { sql: sql`${productionOrders.orderQty}`, type: 'num' },
    jcFinishedQty: { sql: frags.jcFinishedQty, type: 'num' },
    // ADR-342 — the SQL twins of the shared rules toListItem returns.
    jcFinishStatus: {
      // A Cancelled order shows — in this column, so no status matches it.
      sql: sql`(CASE WHEN ${productionOrders.cancelledAt} IS NULL THEN ${proJcFinishStatusSql({
        orderQty: sql`${productionOrders.orderQty}`,
        jcFinishedQty: frags.jcFinishedQty,
      })} END)`,
      type: 'list',
    },
    availableToClose: {
      sql: proAvailableToCloseSql({
        status: sql`${productionOrders.status}`,
        cancelledAt: sql`${productionOrders.cancelledAt}`,
        creditedQty: sql`${productionOrders.creditedQty}`,
        jcFinishedQty: frags.jcFinishedQty,
      }),
      type: 'num',
    },
    // ADR-233 — `Stock Received` (the stored credited_qty), `Lost Qty`, and
    // `Short Closed Qty` worked out by the SQL twin of the shared rule.
    creditedQty: { sql: sql`${productionOrders.creditedQty}`, type: 'num' },
    lostQty: { sql: sql`${productionOrders.lostQty}`, type: 'num' },
    shortClosedQty: { sql: PRO_SHORT_CLOSED_QTY_SQL, type: 'num' },
    shortClosedAt: {
      sql: sql`(${productionOrders.shortClosedAt} AT TIME ZONE 'Asia/Kolkata')::date`,
      type: 'date',
    },
    status: { sql: sql`${productionOrders.status}`, type: 'list' },
    targetDate: { sql: sql`${productionOrders.targetDate}`, type: 'date' },
    planCode: { sql: sql`${productionOrders.planCodeText}`, type: 'text' },
    // SO / JWSO No. as printed: the line number after a slash when there is one.
    sourceCode: {
      sql: sql`(${productionOrders.soCodeText} || COALESCE('/' || NULLIF(${productionOrders.lineNo}, 0)::text, ''))`,
      type: 'text',
    },
    // The bare order No. for the order dropdown: sourceCode adds "/lineNo", so an exact match on it misses line 2+.
    // Live through the plan, the snapshot only as the fallback (CLAUDE.md §18).
    orderCode: {
      sql: sql`COALESCE(
        (SELECT so.code FROM public.plans p
           JOIN public.sales_order_lines sol ON sol.id = p.so_line_id
           JOIN public.sales_orders so ON so.id = sol.sales_order_id
          WHERE p.id = ${productionOrders.planId} LIMIT 1),
        (SELECT jw.code FROM public.plans p
           JOIN public.job_work_order_lines jwl ON jwl.id = p.jw_line_id
           JOIN public.job_work_orders jw ON jw.id = jwl.job_work_order_id
          WHERE p.id = ${productionOrders.planId} LIMIT 1),
        ${productionOrders.soCodeText}
      )`,
      type: 'text',
    },
    // ADR-207 — the Internal SO No., the SAME scalar the list SELECTs
    // (service.ts SO_INTERNAL_NO_SQL): read live through the order's plan → SO
    // line → SO. Keyed on production_orders.plan_id only, so it is valid in the
    // count query, which selects from production_orders alone. Null on a
    // JWSO-sourced order, which has no SO line behind it.
    soInternalNo: {
      sql: sql`(
        SELECT so.internal_so_no
          FROM public.plans p
          JOIN public.sales_order_lines sol ON sol.id = p.so_line_id
          JOIN public.sales_orders so ON so.id = sol.sales_order_id
         WHERE p.id = ${productionOrders.planId} LIMIT 1
      )`,
      type: 'text',
    },
    // ADR-236: SO line's POL, else the JWSO line's — the service's own
    // fragment, keyed on production_orders.plan_id so the count query can use it.
    clientPoLineNo: { sql: frags.clientPoLineNo, type: 'text' },
    jcCode: { sql: sql`${productionOrders.jcCodeText}`, type: 'text' },
  };
}
