// Reads for Cancel decision on a JOB CARD NC (jc-disposition-undo.ts): the NC
// with its op / card / child card, the Use As Is put-back row, and the
// next-op figures (copied from op-entry/reverse-op-log.ts, which owns them).

import { opSrNo } from '@innovic/shared';
import { sql } from 'drizzle-orm';
import type { opLog } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';

export const isJobCardNc = (nc: {
  jcOpId: string | null;
  partyGrnLineId: string | null;
  grnLineId: string | null;
}): boolean => nc.jcOpId != null && nc.partyGrnLineId == null && nc.grnLineId == null;

export interface JcNc {
  id: string;
  code: string;
  status: string;
  disposition: string | null;
  jcOpId: string;
  clearedQty: number;
  failedQty: number;
  rejectedQty: number;
  childJobCardId: string | null;
  childCode: string | null;
  childDead: boolean;
  opSeq: number;
  operation: string | null;
  jobCardId: string;
  jcCode: string;
  jcDead: boolean;
  jcClosed: boolean;
  jcComputed: string | null;
  lastOpSeq: number | null;
  recoveryKind: string | null;
  sourceSoLineId: string | null;
  sourceJwLineId: string | null;
}

export async function readJcNc(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
): Promise<JcNc | null> {
  const rows = (await tx.execute(sql`
    SELECT nc.id, nc.code, nc.status::text AS status, nc.disposition::text AS disposition,
           nc.jc_op_id AS "jcOpId",
           nc.cleared_qty::float8 AS "clearedQty", nc.failed_qty::float8 AS "failedQty",
           nc.rejected_qty::float8 AS "rejectedQty",
           nc.child_job_card_id AS "childJobCardId", cjc.code AS "childCode",
           (cjc.id IS NOT NULL AND (cjc.deleted_at IS NOT NULL OR cjc.cancelled_at IS NOT NULL))
             AS "childDead",
           jo.op_seq AS "opSeq", jo.operation, jo.job_card_id AS "jobCardId", jc.code AS "jcCode",
           (jc.deleted_at IS NOT NULL OR jc.cancelled_at IS NOT NULL) AS "jcDead",
           (jc.closed_at IS NOT NULL) AS "jcClosed",
           (SELECT s.computed_status::text FROM public.v_jc_status s
             WHERE s.job_card_id = jc.id) AS "jcComputed",
           (SELECT MAX(o2.op_seq) FROM public.jc_ops o2
             WHERE o2.job_card_id = jc.id AND o2.deleted_at IS NULL)::int AS "lastOpSeq",
           jc.recovery_kind::text AS "recoveryKind",
           jc.source_so_line_id AS "sourceSoLineId", jc.source_jw_line_id AS "sourceJwLineId"
      FROM public.nc_register nc
      JOIN public.jc_ops jo ON jo.id = nc.jc_op_id
      JOIN public.job_cards jc ON jc.id = jo.job_card_id
      LEFT JOIN public.job_cards cjc ON cjc.id = nc.child_job_card_id
     WHERE nc.id = ${ncId}::uuid AND nc.company_id = ${companyId}::uuid
  `)) as unknown as JcNc[];
  const r = rows[0];
  if (!r) return null;
  return {
    ...r,
    clearedQty: Number(r.clearedQty),
    failedQty: Number(r.failedQty),
    rejectedQty: Number(r.rejectedQty),
    opSeq: Number(r.opSeq),
    lastOpSeq: r.lastOpSeq == null ? null : Number(r.lastOpSeq),
  };
}

/** "IN-JC-26-00005 Op 30 DIR" */
export const place = (nc: JcNc): string =>
  `${nc.jcCode} Op ${opSrNo(nc.opSeq)}${nc.operation?.trim() ? ` ${nc.operation.trim()}` : ''}`;

export const cardLabel = (nc: JcNc): string =>
  nc.disposition === 'repair' ? 'Repair Job Card' : 'Rework Job Card';

export interface PutBackRow {
  id: string;
  logNo: string;
  logType: 'qc' | 'complete';
  shift: (typeof opLog.$inferInsert)['shift'];
  qty: number;
  operatorId: string | null;
  operatorName: string | null;
  machineId: string | null;
  machineCodeText: string | null;
  isTpi: boolean;
}

/** The unreversed LOG-NC-<code> rows the Use As Is wrote on the NC's op. */
export async function useAsIsRows(
  tx: DbTransaction,
  companyId: string,
  nc: JcNc,
): Promise<PutBackRow[]> {
  const rows = (await tx.execute(sql`
    SELECT l.id, l.log_no AS "logNo", l.log_type::text AS "logType", l.shift::text AS shift,
           l.qty, l.operator_id AS "operatorId", l.operator_name AS "operatorName",
           l.machine_id AS "machineId", l.machine_code_text AS "machineCodeText",
           l.is_tpi AS "isTpi"
      FROM public.op_log l
     WHERE l.jc_op_id = ${nc.jcOpId}::uuid AND l.company_id = ${companyId}::uuid
       AND l.log_no = ${`LOG-NC-${nc.code}`} AND l.reversal_of_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM public.op_log r WHERE r.reversal_of_id = l.id)
  `)) as unknown as PutBackRow[];
  return rows.map((r) => ({ ...r, qty: Number(r.qty) }));
}

// ─── Next-op check (copied from op-entry/reverse-op-log.ts — owned there) ────

export interface OpState {
  opSeq: number;
  opType: string;
  qcRequired: boolean;
  sent: number;
  inputAvail: number;
  completedQty: number;
  qcAccepted: number;
  qcRejected: number;
  ownComplete: number;
  ownProdRejected: number;
}

/** What a later op has already done with the pieces this op passed on. */
export function usedByOp(o: OpState): number {
  if (o.opType === 'qc') return o.qcAccepted + o.qcRejected;
  if (o.opType === 'outsource') return Math.max(o.sent, o.completedQty);
  return o.ownComplete + o.ownProdRejected + o.sent;
}

/** This op and the next one (by op_seq), read through v_jc_op_status. */
export async function loadOpPair(
  tx: DbTransaction,
  jobCardId: string,
  opSeq: number,
): Promise<{ self: OpState | null; next: OpState | null }> {
  const rows = (await tx.execute(sql`
    SELECT o.op_seq AS "opSeq", o.op_type::text AS "opType", o.qc_required AS "qcRequired",
           COALESCE(o.outsource_sent_qty, 0) AS "sent",
           COALESCE(s.input_avail, 0)        AS "inputAvail",
           COALESCE(s.completed_qty, 0)      AS "completedQty",
           COALESCE(s.qc_accepted_qty, 0)    AS "qcAccepted",
           COALESCE(s.qc_rejected_qty, 0)    AS "qcRejected",
           COALESCE((SELECT SUM(l.qty) FROM public.op_log l
                      WHERE l.jc_op_id = o.id AND l.log_type = 'complete'), 0) AS "ownComplete",
           COALESCE((SELECT SUM(l.reject_qty) FROM public.op_log l
                      WHERE l.jc_op_id = o.id AND l.log_type = 'complete'), 0) AS "ownProdRejected"
      FROM public.jc_ops o
      LEFT JOIN public.v_jc_op_status s ON s.jc_op_id = o.id
     WHERE o.job_card_id = ${jobCardId}::uuid AND o.deleted_at IS NULL AND o.op_seq >= ${opSeq}
     ORDER BY o.op_seq
     LIMIT 2
  `)) as unknown as Array<Record<string, unknown>>;
  const toState = (r: Record<string, unknown> | undefined): OpState | null =>
    r
      ? {
          opSeq: Number(r['opSeq']),
          opType: String(r['opType']),
          qcRequired: Boolean(r['qcRequired']),
          sent: Number(r['sent'] ?? 0),
          inputAvail: Number(r['inputAvail'] ?? 0),
          completedQty: Number(r['completedQty'] ?? 0),
          qcAccepted: Number(r['qcAccepted'] ?? 0),
          qcRejected: Number(r['qcRejected'] ?? 0),
          ownComplete: Number(r['ownComplete'] ?? 0),
          ownProdRejected: Number(r['ownProdRejected'] ?? 0),
        }
      : null;
  const self = toState(rows[0]);
  const isSelf = self != null && self.opSeq === opSeq;
  return { self: isSelf ? self : null, next: toState(isSelf ? rows[1] : rows[0]) };
}

/** Today's date and HH:MM in IST. */
export function istNow(): { date: string; time: string } {
  const iso = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}
