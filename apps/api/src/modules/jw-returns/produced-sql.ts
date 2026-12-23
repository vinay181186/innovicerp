// THE one rule for "how many pieces of a JWSO line are produced" (ADR-079,
// assembly lines 0086). Read by the JW Return guard and form (service.ts) and
// by the Home list "Ready in stock – pending dispatch" (ADR-347).

import { type SQL, sql } from 'drizzle-orm';

/**
 * Produced = terminal QC-accepted qty summed over the JW line's Job Cards.
 *
 * ASSEMBLY lines (source_bom_master_id set, migration 0086) roll up
 * differently, for the same reason customer dispatch does (ADR-109): the BOM
 * cascade hangs every child JC off the PARENT line, so summing them adds
 * unrelated components together — 5 of C1 plus 4 of C2 is not 9 of anything,
 * it is 4 assemblies with one C1 stranded. The parent is a phantom nobody ever
 * machines. So:
 *
 *   produced = MIN over components of FLOOR(componentProduced / qtyPerSet)
 *
 * No purchase branch is needed here: a BOM containing bought parts is refused
 * on a job-work order outright (assertBomUsableForJobWork).
 *
 * One row per JWSO line `l` matching `where`: line_id, produced.
 */
export function producedByJwLineSql(where: SQL): SQL {
  return sql`
    SELECT
      l.id AS line_id,
      CASE
        WHEN l.source_bom_master_id IS NOT NULL THEN COALESCE(bom.produced, 0)
        ELSE COALESCE(own.produced, 0)
      END AS produced
    FROM public.job_work_order_lines l
    LEFT JOIN LATERAL (
      SELECT COALESCE(SUM(x.eff), 0) AS produced FROM (
        SELECT DISTINCT ON (jc.id)
          CASE
            WHEN vs.op_type = 'qc' OR vs.qc_required THEN vs.qc_accepted_qty
            WHEN vs.op_type = 'outsource' THEN COALESCE((
              SELECT SUM(grl.qc_accepted_qty) FROM public.goods_receipt_note_lines grl
              WHERE grl.purchase_order_line_id = jo.outsource_po_line_id AND grl.deleted_at IS NULL), 0)
            ELSE vs.completed_qty
          END AS eff
        FROM public.job_cards jc
        JOIN public.v_jc_op_status vs ON vs.job_card_id = jc.id
        LEFT JOIN public.jc_ops jo ON jo.job_card_id = jc.id AND jo.op_seq = vs.op_seq AND jo.deleted_at IS NULL
        WHERE jc.source_jw_line_id = l.id AND jc.deleted_at IS NULL
        ORDER BY jc.id, vs.op_seq DESC
      ) x
    ) own ON TRUE
    LEFT JOIN LATERAL (
      SELECT COALESCE(MIN(FLOOR(comp.eff / bml.qty_per_set)), 0) AS produced
      FROM public.bom_master_lines bml
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(y.eff), 0) AS eff FROM (
          SELECT DISTINCT ON (jc.id)
            CASE
              WHEN vs.op_type = 'qc' OR vs.qc_required THEN vs.qc_accepted_qty
              WHEN vs.op_type = 'outsource' THEN COALESCE((
                SELECT SUM(grl.qc_accepted_qty) FROM public.goods_receipt_note_lines grl
                WHERE grl.purchase_order_line_id = jo2.outsource_po_line_id AND grl.deleted_at IS NULL), 0)
              ELSE vs.completed_qty
            END AS eff
          FROM public.job_cards jc
          JOIN public.v_jc_op_status vs ON vs.job_card_id = jc.id
          LEFT JOIN public.jc_ops jo2 ON jo2.job_card_id = jc.id AND jo2.op_seq = vs.op_seq AND jo2.deleted_at IS NULL
          WHERE jc.source_jw_line_id = l.id
            AND jc.item_id = bml.child_item_id
            AND jc.deleted_at IS NULL
          ORDER BY jc.id, vs.op_seq DESC
        ) y
      ) comp ON TRUE
      WHERE bml.bom_master_id = l.source_bom_master_id
        AND bml.company_id = l.company_id
        AND bml.deleted_at IS NULL
        AND bml.qty_per_set > 0
    ) bom ON TRUE
    WHERE ${where}`;
}
