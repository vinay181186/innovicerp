// ADR-349 — Store check "JC released – item to issue pending": open JWSO Job
// Cards whose customer RM is in store and still to issue. One row per card.
//
// The figures are the write caps of party-material-issues/service.ts
// createPartyMaterialIssue, set-based here. Change one → change both:
//   line balance — register.ts jwLineRegister: accepted − net issued − good
//                  pieces returned to the customer.
//   card want    — JC Qty − register.ts jcMaterial().netIssued.
//   open for work — lib/jw-line-state.ts assertJwLineOpenForWork, and no
//                  recovery card (its material went to the original card).
//
// Available to Issue = least of the card's want and what the line still has
// after the OLDER cards of the same line took theirs, so a piece is never
// shown on two cards. Received Qty is the line's Party GRN receipts, before QC.

import { type SQL, sql } from 'drizzle-orm';
import { jcOpenSql } from '../../../lib/jc-open-sql';
import { createdKey } from '../../../lib/list-order';
import type { CheckCtx } from './types';

export function jcToIssueSql(c: CheckCtx): SQL {
  const cid = sql`${c.cid}::uuid`;
  return sql`
    WITH card AS MATERIALIZED (
      SELECT jc.id AS jc_id, jc.order_qty, jc.created_at, l.id AS line_id
      FROM public.job_cards jc
      JOIN public.job_work_order_lines l
        ON l.id = jc.source_jw_line_id AND l.company_id = jc.company_id
       AND l.deleted_at IS NULL AND l.status = 'open' AND l.short_closed_at IS NULL
      JOIN public.job_work_orders jw
        ON jw.id = l.job_work_order_id AND jw.company_id = jc.company_id
       AND jw.deleted_at IS NULL AND jw.status <> 'cancelled'
      JOIN public.party_materials pm
        ON pm.id = l.party_material_id AND pm.company_id = jc.company_id
       AND pm.deleted_at IS NULL
      WHERE jc.company_id = ${cid} AND ${jcOpenSql('jc')} AND jc.recovery_kind IS NULL
    ), grn AS (
      SELECT pgl.jw_line_id, SUM(pgl.received_qty) AS received, SUM(pgl.accepted_qty) AS accepted
      FROM public.party_grn_lines pgl
      JOIN public.party_grn pg ON pg.id = pgl.party_grn_id AND pg.deleted_at IS NULL
      WHERE pgl.company_id = ${cid} AND pgl.deleted_at IS NULL
        AND pgl.jw_line_id IN (SELECT line_id FROM card)
      GROUP BY pgl.jw_line_id
    ), line_issue AS (
      SELECT mi.jw_line_id, SUM(mi.qty - mi.returned_to_store_qty) AS qty
      FROM public.party_material_issues mi
      WHERE mi.company_id = ${cid} AND mi.deleted_at IS NULL
        AND mi.jw_line_id IN (SELECT line_id FROM card)
      GROUP BY mi.jw_line_id
    ), good_return AS (
      SELECT cl.jw_line_id, SUM(cl.qty) AS qty
      FROM public.customer_material_return_lines cl
      JOIN public.customer_material_returns r
        ON r.id = cl.return_id AND r.deleted_at IS NULL AND r.status <> 'cancelled'
      WHERE cl.company_id = ${cid} AND cl.deleted_at IS NULL AND cl.kind = 'good'
        AND cl.jw_line_id IN (SELECT line_id FROM card)
      GROUP BY cl.jw_line_id
    ), jc_issue AS (
      SELECT mi.job_card_id, SUM(mi.qty - mi.returned_to_store_qty) AS qty
      FROM public.party_material_issues mi
      WHERE mi.company_id = ${cid} AND mi.deleted_at IS NULL
        AND mi.job_card_id IN (SELECT jc_id FROM card)
      GROUP BY mi.job_card_id
    ), sized AS (
      SELECT card.jc_id, card.line_id, card.created_at, grn.received,
             COALESCE(ji.qty, 0) AS jc_issued,
             card.order_qty - COALESCE(ji.qty, 0) AS want,
             grn.accepted - COALESCE(li.qty, 0) - COALESCE(gr.qty, 0) AS balance
      FROM card
      -- No live Party GRN on the line = nothing in store.
      JOIN grn ON grn.jw_line_id = card.line_id
      LEFT JOIN line_issue li ON li.jw_line_id = card.line_id
      LEFT JOIN good_return gr ON gr.jw_line_id = card.line_id
      LEFT JOIN jc_issue ji ON ji.job_card_id = card.jc_id
      WHERE card.order_qty > COALESCE(ji.qty, 0)
    ), shared AS (
      SELECT s.jc_id, s.received, s.jc_issued,
             LEAST(s.want, GREATEST(0, s.balance - COALESCE(SUM(s.want) OVER (
               PARTITION BY s.line_id ORDER BY s.created_at, s.jc_id
               ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0))) AS available
      FROM sized s
    )
    SELECT jc.id::text AS row_key, jc.id, jc.code, 'jc'::text AS kind,
           jc.jc_date::text AS doc_date, NULL::text AS due_date,
           ${createdKey('jc.created_at')} AS sort_key,
           COALESCE(cl.name, jw.customer_name)::text AS party,
           -- The live -RM item code; PM-#### only as fallback (as store_jwso_grn).
           COALESCE(ri.code, pm.item_code_text, pm.code, l.item_code_text)::text AS item_code,
           COALESCE(pm.name, l.part_name)::text AS item_name,
           sh.available::numeric AS qty, COALESCE(pm.uom, l.uom::text)::text AS uom,
           NULL::numeric AS amount, jc.created_by::text AS created_by, 0::int AS is_late,
           jw.code::text AS x1, jw.id::text AS x2, NULL::text AS x3,
           json_build_object('lineNo', l.line_no, 'jcQty', jc.order_qty,
                             'receivedQty', sh.received, 'issuedQty', sh.jc_issued) AS extra
    FROM shared sh
    JOIN public.job_cards jc ON jc.id = sh.jc_id
    JOIN public.job_work_order_lines l ON l.id = jc.source_jw_line_id
    JOIN public.job_work_orders jw ON jw.id = l.job_work_order_id
    JOIN public.party_materials pm ON pm.id = l.party_material_id
    LEFT JOIN public.items ri ON ri.id = pm.item_id
    LEFT JOIN public.clients cl ON cl.id = jw.client_id AND cl.deleted_at IS NULL
    WHERE sh.available > 0`;
}
