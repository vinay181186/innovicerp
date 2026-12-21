// ADR-342 — the finished qty of a Job Card, and the SQL twins of
// productionOrderJcFinishStatus and productionOrderAvailableToClose
// (@innovic/shared enums/production-order-status.ts). CHANGE BOTH TOGETHER.
//
// Worked out, never stored. The TS side is what every API response returns
// (service.ts toListItem); the twins exist only for SQL that has to sort,
// filter or count on the figures: sf-columns.ts (the drizzle table) and the
// Home check prod_pro_close (raw alias `pro`). Each takes the row's columns as
// SQL, so one rule text serves both.

import type { JcFinishStatus } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';

/** What one op has finished: QC-accepted for a QC / qc_required op, completed
 *  otherwise. `vos` = v_jc_op_status. */
const OP_FINISHED_QTY = sql.raw(`CASE WHEN vos.op_type = 'qc' OR vos.qc_required
              THEN vos.qc_accepted_qty ELSE vos.completed_qty END`);

/** Output of a JC's LAST live op — the SAME expression job-cards/service.ts
 *  uses for `lastOpCompletedQty`: qc_accepted_qty for a QC / qc_required op,
 *  completed_qty otherwise. `jcId` is any SQL expression yielding the JC's id.
 *  This is the number Close credits. */
export function lastOpFinishedQtySql(jcId: SQL): SQL<number> {
  return sql<number>`COALESCE((
  SELECT ${OP_FINISHED_QTY}
  FROM public.v_jc_op_status vos
  WHERE vos.job_card_id = ${jcId}
  ORDER BY vos.op_seq DESC LIMIT 1
), 0)::int`;
}

/** The same figure for EVERY Job Card of a company in one read of the view:
 *  rows (job_card_id, finished_qty). For a query over many orders — each single
 *  lookup above reads whole tables again. */
export function finishedQtyByJcSql(companyId: string): SQL {
  return sql`SELECT DISTINCT ON (vos.job_card_id) vos.job_card_id,
         (${OP_FINISHED_QTY})::int AS finished_qty
  FROM public.v_jc_op_status vos
  WHERE vos.company_id = ${companyId}::uuid
  ORDER BY vos.job_card_id, vos.op_seq DESC`;
}

/** 0 finished → Not; below the PRO Qty → Partly; the PRO Qty or more → Fully.
 *  OFFSET 0 keeps the planner from copying `jcFinishedQty` (a view read) into
 *  both tests: it is worked out once per row. */
export function proJcFinishStatusSql(row: {
  orderQty: SQL;
  jcFinishedQty: SQL;
}): SQL<JcFinishStatus> {
  return sql<JcFinishStatus>`(SELECT CASE WHEN fin.qty <= 0 THEN 'not_finished'
    WHEN fin.qty >= ${row.orderQty} THEN 'fully_finished'
    ELSE 'partly_finished' END
  FROM (SELECT ${row.jcFinishedQty} AS qty OFFSET 0) fin)`;
}

/** Finished and not yet put into stock; 0 once Closed, Short Closed or
 *  Cancelled. */
export function proAvailableToCloseSql(row: {
  status: SQL;
  cancelledAt: SQL;
  creditedQty: SQL;
  jcFinishedQty: SQL;
}): SQL<number> {
  return sql<number>`(CASE WHEN ${row.cancelledAt} IS NOT NULL OR ${row.status} IN ('closed', 'short_closed')
  THEN 0
  ELSE GREATEST(0, ${row.jcFinishedQty} - COALESCE(${row.creditedQty}, 0)) END)::int`;
}
