// ADR-347 — Sales check "Ready in stock – pending dispatch": SO + JWSO lines
// whose pieces are on the shelf and still owed to the customer.
//
//   still wanted — SO line:   order_qty − dispatched_qty
//                  JWSO line: least of (produced − returned_qty) and
//                  (order_qty − returned_qty), the two limits a JW Return
//                  checks (jw-returns/produced-sql.ts), and never more than the
//                  Drawing Rev buckets it may leave from hold.
//   Ready Qty    — the line's own booking first, then the item's FREE stock
//                  (v_item_stock_availability), as New Dispatch works it out
//                  (customer-dispatches loadDispatchable availableQty).
//
// One shelf, many lines: free pieces go to the earliest Due Date first (no Due
// Date last, then the older order), so a piece is never shown on two lines.
// Pieces made but not in stock (Production Order not closed) are not ready.
//
// Orders: every status but draft / cancelled (lib/so-accepts-work.ts) — a
// 'closed' order is PRODUCED, not shipped. Lines cancelled, closed short or
// deleted are left out, and so is a line with no item (it has no stock).

import { type SQL, sql } from 'drizzle-orm';
import { createdKey } from '../../../lib/list-order';
import { BLANK_REV_KEY } from '../../../lib/stock-reservation';
import { producedByJwLineSql } from '../../jw-returns/produced-sql';
import type { CheckCtx } from './types';

/** Pieces a JWSO line `l` may take from its Rev buckets: its own Rev, its Job
 *  Cards' Revs, and the blank (no Rev) bucket. */
const JW_REV_STOCK = sql`COALESCE((
  SELECT SUM(GREATEST(b.on_hand_qty, 0)) FROM public.item_rev_stock_balances b
  WHERE b.company_id = l.company_id AND b.item_id = l.item_id
    AND (b.rev_key = ${BLANK_REV_KEY}::uuid OR b.rev_key = l.item_revision_id
      OR b.rev_key IN (SELECT jc.item_revision_id FROM public.job_cards jc
                       WHERE jc.source_jw_line_id = l.id AND jc.deleted_at IS NULL))), 0)`;

/** Whole sets the shelf can make up for an assembly JWSO line `l`: a return
 *  takes the COMPONENTS out, the parent has no stock of its own. */
const JW_BOM_SETS = sql`(
  SELECT MIN(FLOOR(GREATEST(COALESCE(ca.available_qty, 0), 0) / bml.qty_per_set))
  FROM public.bom_master_lines bml
  LEFT JOIN public.v_item_stock_availability ca
    ON ca.company_id = bml.company_id AND ca.item_id = bml.child_item_id
  WHERE bml.bom_master_id = l.source_bom_master_id AND bml.company_id = l.company_id
    AND bml.deleted_at IS NULL AND bml.qty_per_set > 0)`;

export function readyDispatchSql(c: CheckCtx): SQL {
  const jwLineOpen = sql`l.company_id = ${c.cid}::uuid AND l.deleted_at IS NULL
      AND l.status <> 'cancelled' AND l.short_closed_at IS NULL
      AND l.order_qty > l.returned_qty`;
  return sql`
    WITH held AS (
      SELECT r.so_line_id, SUM(r.qty - r.consumed_qty - r.released_qty)::numeric AS qty
      FROM public.so_stock_reservations r
      WHERE r.company_id = ${c.cid}::uuid AND r.deleted_at IS NULL
        AND r.status IN ('active', 'partially_consumed')
      GROUP BY r.so_line_id
    ), made AS MATERIALIZED (${producedByJwLineSql(jwLineOpen)}
    ), want AS (
      SELECT 'so'::text AS kind, sol.id AS line_id, sol.line_no, sol.item_id, sol.item_code_text,
             sol.part_name, sol.uom::text AS uom, sol.due_date, so.id AS order_id, so.code,
             so.so_date AS order_date, so.created_at, so.created_by, so.client_id,
             so.customer_name, so.client_po_no,
             (sol.order_qty - sol.dispatched_qty)::numeric AS want, NULL::numeric AS bom_sets
      FROM public.sales_order_lines sol
      JOIN public.sales_orders so
        ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
       AND so.status NOT IN ('draft', 'cancelled')
      WHERE sol.company_id = ${c.cid}::uuid AND sol.deleted_at IS NULL
        AND sol.status <> 'cancelled' AND sol.short_closed_at IS NULL
        AND sol.order_qty > sol.dispatched_qty AND sol.item_id IS NOT NULL
      UNION ALL
      SELECT 'jw'::text, l.id, l.line_no, l.item_id, l.item_code_text,
             l.part_name, l.uom::text, l.due_date, jw.id, jw.code,
             jw.jw_date, jw.created_at, jw.created_by, jw.client_id,
             jw.customer_name, jw.client_po_no,
             LEAST(FLOOR(made.produced) - l.returned_qty, l.order_qty - l.returned_qty,
                   CASE WHEN l.source_bom_master_id IS NULL THEN ${JW_REV_STOCK} END)::numeric,
             CASE WHEN l.source_bom_master_id IS NOT NULL THEN COALESCE(${JW_BOM_SETS}, 0) END
      FROM public.job_work_order_lines l
      JOIN made ON made.line_id = l.id AND made.produced > l.returned_qty
      JOIN public.job_work_orders jw
        ON jw.id = l.job_work_order_id AND jw.deleted_at IS NULL
       AND jw.status NOT IN ('draft', 'cancelled')
      WHERE l.item_id IS NOT NULL
    ), own AS (
      SELECT w.*, COALESCE(a.available_qty, 0) AS free,
             CASE WHEN w.bom_sets IS NOT NULL THEN 0
                  ELSE GREATEST(LEAST(w.want, COALESCE(held.qty, 0), COALESCE(a.physical_qty, 0)), 0)
             END AS own
      FROM want w
      LEFT JOIN held ON held.so_line_id = w.line_id
      LEFT JOIN public.v_item_stock_availability a
        ON a.company_id = ${c.cid}::uuid AND a.item_id = w.item_id
      WHERE w.want > 0
    ), ready AS (
      SELECT o.*, FLOOR(CASE
          WHEN o.bom_sets IS NOT NULL THEN LEAST(o.want, o.bom_sets)
          ELSE o.own + GREATEST(0, LEAST(o.want - o.own, o.free - COALESCE(
                 SUM(CASE WHEN o.bom_sets IS NULL THEN o.want - o.own ELSE 0 END) OVER (
                   PARTITION BY o.item_id
                   ORDER BY o.due_date NULLS LAST, o.created_at, o.line_no, o.line_id
                   ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)))
        END) AS ready_qty
      FROM own o
    )
    SELECT r.line_id::text AS row_key, r.order_id AS id, r.code, r.kind,
           r.order_date::text AS doc_date, r.due_date::text AS due_date,
           ${createdKey('r.created_at')} AS sort_key,
           COALESCE(cl.name, r.customer_name)::text AS party,
           COALESCE(i.code, r.item_code_text)::text AS item_code,
           r.part_name::text AS item_name,
           r.ready_qty::numeric AS qty, r.uom, NULL::numeric AS amount,
           r.created_by::text AS created_by,
           (CASE WHEN r.due_date < ${c.today}::date THEN 1 ELSE 0 END)::int AS is_late,
           NULLIF(btrim(r.client_po_no), '')::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM ready r
    LEFT JOIN public.items i ON i.id = r.item_id
    LEFT JOIN public.clients cl ON cl.id = r.client_id AND cl.deleted_at IS NULL
    WHERE r.ready_qty > 0`;
}
