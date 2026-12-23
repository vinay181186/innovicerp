// ADR-347 — Sales check "Ready in stock – pending dispatch": SO + JWSO lines
// whose pieces are on the shelf and still owed to the customer.
//
//   want      — SO line:   order_qty − dispatched_qty
//               JWSO line: least of (produced − returned_qty) and
//               (order_qty − returned_qty), the two limits a JW Return checks
//               (jw-returns/produced-sql.ts).
//   demand    — what the line takes off the shelf: its own item, or, for an
//               assembly JWSO line, each COMPONENT × qty per set (a return
//               takes the components out; the parent has no stock).
//   Ready Qty — the line's own booking first, then the item's FREE stock
//               (v_item_stock_availability), as New Dispatch works it out
//               (customer-dispatches loadDispatchable availableQty). A JWSO
//               demand is also held to the Drawing Rev buckets it may leave.
//
// One shelf, many lines: booked, free and per-Rev pieces are each given out in
// ONE order — earliest Due Date (none last), then the older order — so a piece
// is never shown on two lines. A line gets less, never more, when in doubt.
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

/** On hand of `item` in the Rev buckets `b` that match `buckets`. */
const revStock = (item: SQL, buckets: SQL): SQL => sql`COALESCE((
  SELECT SUM(GREATEST(b.on_hand_qty, 0)) FROM public.item_rev_stock_balances b
  WHERE b.company_id = w.company_id AND b.item_id = ${item} AND (${buckets})), 0)`;

const BLANK = sql`${BLANK_REV_KEY}::uuid`;

/** Σ of `v` over the lines served before this one, within `part`. */
const before = (v: SQL, part: SQL): SQL => sql`COALESCE(SUM(${v}) OVER (
  PARTITION BY ${part} ORDER BY d.due_date NULLS LAST, d.created_at, d.line_no, d.line_id
  ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)`;

export function readyDispatchSql(c: CheckCtx): SQL {
  const jwLineOpen = sql`l.company_id = ${c.cid}::uuid AND l.deleted_at IS NULL
      AND l.status <> 'cancelled' AND l.short_closed_at IS NULL
      AND l.order_qty > l.returned_qty AND l.item_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.job_work_orders h
                  WHERE h.id = l.job_work_order_id AND h.deleted_at IS NULL
                    AND h.status NOT IN ('draft', 'cancelled'))`;
  return sql`
    WITH held AS (
      SELECT r.so_line_id, r.item_id,
             SUM(r.qty - r.consumed_qty - r.released_qty)::numeric AS qty
      FROM public.so_stock_reservations r
      WHERE r.company_id = ${c.cid}::uuid AND r.deleted_at IS NULL
        AND r.status IN ('active', 'partially_consumed')
      GROUP BY r.so_line_id, r.item_id
    ), made AS MATERIALIZED (${producedByJwLineSql(jwLineOpen)}
    ), want AS (
      SELECT 'so'::text AS kind, sol.id AS line_id, sol.line_no, sol.company_id, sol.item_id,
             sol.item_revision_id, NULL::uuid AS bom_id, sol.item_code_text,
             sol.part_name, sol.uom::text AS uom, sol.due_date, so.id AS order_id, so.code,
             so.so_date AS order_date, so.created_at, so.created_by, so.client_id,
             so.customer_name, so.client_po_no,
             (sol.order_qty - sol.dispatched_qty)::numeric AS want
      FROM public.sales_order_lines sol
      JOIN public.sales_orders so
        ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
       AND so.status NOT IN ('draft', 'cancelled')
      WHERE sol.company_id = ${c.cid}::uuid AND sol.deleted_at IS NULL
        AND sol.status <> 'cancelled' AND sol.short_closed_at IS NULL
        AND sol.order_qty > sol.dispatched_qty AND sol.item_id IS NOT NULL
      UNION ALL
      SELECT 'jw'::text, l.id, l.line_no, l.company_id, l.item_id,
             l.item_revision_id, l.source_bom_master_id, l.item_code_text,
             l.part_name, l.uom::text, l.due_date, jw.id, jw.code,
             jw.jw_date, jw.created_at, jw.created_by, jw.client_id,
             jw.customer_name, jw.client_po_no,
             (LEAST(FLOOR(made.produced), l.order_qty) - l.returned_qty)::numeric
      FROM made
      JOIN public.job_work_order_lines l ON l.id = made.line_id
      JOIN public.job_work_orders jw ON jw.id = l.job_work_order_id
      WHERE FLOOR(made.produced) > l.returned_qty
    ), demand AS (
      -- An ordinary line: its own item. A JWSO return leaves from the line's
      -- Rev, its Job Cards' Revs or the blank bucket.
      SELECT w.line_id, w.line_no, w.due_date, w.created_at, w.company_id, w.item_id,
             w.item_revision_id AS rev_id, 1::numeric AS per_set, w.want AS pieces,
             CASE WHEN w.kind = 'jw' THEN ${revStock(
               sql`w.item_id`,
               sql`b.rev_key = ${BLANK} OR b.rev_key = w.item_revision_id
                 OR b.rev_key IN (SELECT jc.item_revision_id FROM public.job_cards jc
                                  WHERE jc.source_jw_line_id = w.line_id AND jc.deleted_at IS NULL)`,
             )} END AS rev_cap
      FROM want w WHERE w.bom_id IS NULL
      UNION ALL
      -- An assembly JWSO line: each component, only from the BOM line's Rev.
      SELECT w.line_id, w.line_no, w.due_date, w.created_at, w.company_id, bml.child_item_id,
             bml.child_item_revision_id, bml.qty_per_set::numeric, w.want * bml.qty_per_set,
             ${revStock(
               sql`bml.child_item_id`,
               sql`b.rev_key = COALESCE(bml.child_item_revision_id, ${BLANK})`,
             )}
      FROM want w
      JOIN public.bom_master_lines bml
        ON bml.bom_master_id = w.bom_id AND bml.company_id = w.company_id
       AND bml.deleted_at IS NULL AND bml.qty_per_set > 0
    ), sized AS (
      SELECT d.*, LEAST(d.pieces, COALESCE(d.rev_cap, d.pieces)) AS need,
             LEAST(d.pieces, COALESCE(d.rev_cap, d.pieces), COALESCE(held.qty, 0)) AS booked,
             COALESCE(a.physical_qty, 0) AS physical, COALESCE(a.available_qty, 0) AS free
      FROM demand d
      LEFT JOIN held ON held.so_line_id = d.line_id AND held.item_id = d.item_id
      LEFT JOIN public.v_item_stock_availability a
        ON a.company_id = d.company_id AND a.item_id = d.item_id
    ), shared AS (
      SELECT d.line_id, d.per_set,
             LEAST(
               GREATEST(0, LEAST(d.booked,
                 d.physical - ${before(sql`d.booked`, sql`d.item_id`)}))
               + GREATEST(0, LEAST(d.need - d.booked,
                   d.free - ${before(sql`d.need - d.booked`, sql`d.item_id`)})),
               CASE WHEN d.rev_cap IS NOT NULL THEN GREATEST(0, d.rev_cap - ${before(
                 sql`CASE WHEN d.rev_cap IS NOT NULL THEN d.need ELSE 0 END`,
                 sql`d.item_id, d.rev_id`,
               )}) END
             ) AS got
      FROM sized d
    ), ready AS (
      SELECT s.line_id, MIN(FLOOR(s.got / s.per_set)) AS qty FROM shared s GROUP BY s.line_id
    )
    SELECT w.line_id::text AS row_key, w.order_id AS id, w.code, w.kind,
           w.order_date::text AS doc_date, w.due_date::text AS due_date,
           ${createdKey('w.created_at')} AS sort_key,
           COALESCE(cl.name, w.customer_name)::text AS party,
           COALESCE(i.code, w.item_code_text)::text AS item_code,
           w.part_name::text AS item_name,
           r.qty::numeric AS qty, w.uom, NULL::numeric AS amount,
           w.created_by::text AS created_by,
           (CASE WHEN w.due_date < ${c.today}::date THEN 1 ELSE 0 END)::int AS is_late,
           NULLIF(btrim(w.client_po_no), '')::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM want w
    JOIN ready r ON r.line_id = w.line_id AND r.qty > 0
    LEFT JOIN public.items i ON i.id = w.item_id
    LEFT JOIN public.clients cl ON cl.id = w.client_id AND cl.deleted_at IS NULL`;
}
