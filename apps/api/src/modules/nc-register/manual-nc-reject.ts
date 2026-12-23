// ADR-346 Part A — a manual NC takes its Deviated pieces off the operation it
// names, the same way a QC / production entry with a reject does.
//
// Before this, Report NC only inserted the nc_register row. v_jc_op_status
// learns rejects ONLY from op_log.reject_qty, so the pieces stayed in QC
// Pending / Available and QC could accept them again (NC-00020: 1 deviated,
// then 10 of 10 accepted). Now, in the NC's own transaction:
//   - QC-bearing op (a QC op, or a process op with QC Required — the same
//     rule as openQcOpForEntry) → op_log 'qc' row, qty 0, reject_qty n
//     (QC Pending − n)
//   - other process op → op_log 'complete' row, qty 0, reject_qty n
//     (Available − n)
// and the NC points at that row (nc_register.qc_log_id), exactly like an
// auto-NC points at the entry that raised it. Every reader (QC register,
// Available, Next op, JC status) then nets the pieces by itself (§20.1 — the
// reject column keeps ONE meaning; no new writer of qc_pending).
//
// §20.3 — the cap is read under the op's row lock (lockLiveJcOp), the same
// lock submitQcLog / writeProductionLog take, so a manual NC and a QC accept
// racing for the last piece serialise and exactly one wins.
//
// After the NC row exists, afterManualNcRejectTx runs the SAME follow-on steps
// the real writer runs for that row (§20.1 — one copy, exported from
// op-entry/service.ts): a 'qc' row → afterQcLogTx (recovery cascade, JC
// complete up the chain, qc_call task closed at QC Pending 0); a 'complete'
// row → afterProductionLogTx (running op done, next QC op called, JC
// complete). No auto-NC (this NC is the NC) and no stock credit (accepted 0).

import { opSrNo } from '@innovic/shared';
import { and, eq, sql } from 'drizzle-orm';
import { jcOps, jobCards, opLog } from '../../db/schema';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { nextOpLogNo } from '../../lib/op-log-no';
import { assertJobCardNotPendingCancel } from '../job-cards/cancel';
import { assertFitsOpQcPending, lockLiveJcOp } from '../op-entry/qc-op-gate';
import {
  afterProductionLogTx,
  afterQcLogTx,
  loadMaterialCap,
  stampQcDatesTx,
} from '../op-entry/service';
import { openHoldQtyTx } from '../qc-holds/service';

/** "Op 2 DIR" — the op as the refusals name it. */
function opName(opSeq: number, operation: string | null): string {
  const name = operation?.trim();
  return name ? `Op ${opSrNo(opSeq)} ${name}` : `Op ${opSrNo(opSeq)}`;
}

export interface ManualNcReject {
  jobCardId: string;
  jcOpId: string;
  /** Deviated Qty — whole pieces (op_log counts pieces). */
  qty: number;
  ncCode: string;
  /** NC Date — the entry's log_date. */
  ncDate: string;
  operatorName: string | null;
  machineCodeText: string | null;
}

/** What postManualNcRejectTx wrote — the NC carries qcLogId; the rest feeds
 *  afterManualNcRejectTx. */
export interface PostedManualNcReject {
  qcLogId: string;
  logType: 'qc' | 'complete';
  jobCardId: string;
  jcOpId: string;
  opSeq: number;
  qty: number;
  logDate: string;
}

/** Cap + post the reject; returns the op_log row the NC must carry as qc_log_id.
 *  Runs inside createNcRegister's transaction, BEFORE the NC insert. */
export async function postManualNcRejectTx(
  tx: DbTransaction,
  companyId: string,
  input: ManualNcReject,
  user: AuthContext,
): Promise<PostedManualNcReject> {
  if (!Number.isInteger(input.qty)) {
    throw new ValidationError('Deviated Qty on a Job Card operation must be whole pieces.');
  }
  const opRows = await tx
    .select({
      id: jcOps.id,
      jobCardId: jcOps.jobCardId,
      opSeq: jcOps.opSeq,
      opType: jcOps.opType,
      qcRequired: jcOps.qcRequired,
      qcCallDate: jcOps.qcCallDate,
      operation: jcOps.operation,
    })
    .from(jcOps)
    .where(and(eq(jcOps.id, input.jcOpId), eq(jcOps.companyId, companyId)))
    .limit(1);
  const op = opRows[0];
  if (!op) throw new NotFoundError('Operation not found on this JC. Pick it again.');
  const name = opName(op.opSeq, op.operation);
  if (op.opType === 'outsource') {
    throw new ValidationError(
      `${name} is an OSP operation — deviated pieces from the vendor are raised at Incoming QC on its GRN.`,
    );
  }

  // Lock first, then read the cap (§20.3).
  await lockLiveJcOp(tx, input.jcOpId);
  await assertJobCardNotPendingCancel(tx, input.jobCardId); // ADR-235

  const nothingLeft = (): ValidationError =>
    new ValidationError(
      `Nothing left on ${name} to raise an NC against — the pieces already moved on; ` +
        'raise it on the op where they are now.',
    );
  // QC-bearing = the QC gate's own rule (qc-op-gate.ts openQcOpForEntry): the
  // pieces of a QC Required process op sit in QC Pending, not Available.
  const isQc = op.opType === 'qc' || op.qcRequired;
  const statusRows = (await tx.execute(sql`
    SELECT qc_pending AS "qcPending", available
    FROM public.v_jc_op_status WHERE jc_op_id = ${input.jcOpId}::uuid
  `)) as unknown as Array<{ qcPending: number | string; available: number | string }>;
  const s = statusRows[0];

  if (isQc) {
    const qcPending = Number(s?.qcPending ?? 0);
    const held = await openHoldQtyTx(tx, companyId, { kind: 'jc_op', id: input.jcOpId });
    const free = Math.max(0, qcPending - held);
    if (free <= 0) throw nothingLeft();
    if (input.qty > free) {
      const hold = held > 0 ? ` (${held} more on QC Hold)` : '';
      throw new ValidationError(
        `Only ${free} left in QC Pending on ${name}${hold} — Deviated cannot be more.`,
      );
    }
    // The QC gate's own rule, so the two can never drift apart.
    await assertFitsOpQcPending(tx, companyId, input.jcOpId, { inspected: input.qty, newHold: 0 });
    // Same date stamping as a QC entry (qc_attended_date; qc_call_date if blank).
    await stampQcDatesTx(tx, op, input.ncDate, user);
  } else {
    // Same cap as a production entry (op-entry writeProductionLog): Available,
    // less the client-material shortfall on a JWSO card's first op.
    const available = Number(s?.available ?? 0);
    const cap = await loadMaterialCap(tx, { jobCardId: input.jobCardId, opSeq: op.opSeq }, companyId);
    const effective = cap ? Math.max(0, available - cap.shortfall) : available;
    if (effective <= 0) throw nothingLeft();
    if (input.qty > effective) {
      throw new ValidationError(
        `Only ${effective} Available on ${name} — Deviated cannot be more.`,
      );
    }
  }

  const inserted = await tx
    .insert(opLog)
    .values({
      companyId,
      jcOpId: input.jcOpId,
      logNo: nextOpLogNo(),
      logType: isQc ? 'qc' : 'complete',
      logDate: input.ncDate,
      shift: 'general',
      qty: 0,
      rejectQty: input.qty,
      operatorName: input.operatorName,
      machineCodeText: isQc ? null : input.machineCodeText,
      // ADR-185 — every QC row names the login that answers for it.
      qcUserId: isQc ? user.id : null,
      remarks: `Manual NC ${input.ncCode}`,
      createdBy: user.id,
    })
    .returning({ id: opLog.id });
  return {
    qcLogId: inserted[0]!.id,
    logType: isQc ? 'qc' : 'complete',
    jobCardId: op.jobCardId,
    jcOpId: input.jcOpId,
    opSeq: op.opSeq,
    qty: input.qty,
    logDate: input.ncDate,
  };
}

/** The follow-on steps of the reject row — run AFTER the NC row is inserted,
 *  in the same transaction (the op is still locked). */
export async function afterManualNcRejectTx(
  tx: DbTransaction,
  companyId: string,
  posted: PostedManualNcReject,
  user: AuthContext,
): Promise<void> {
  if (posted.logType === 'complete') {
    await afterProductionLogTx(
      tx,
      {
        jcOpId: posted.jcOpId,
        jobCardId: posted.jobCardId,
        opSeq: posted.opSeq,
        logDate: posted.logDate,
      },
      companyId,
      user,
    );
    return;
  }
  const jcRows = await tx
    .select({ code: jobCards.code })
    .from(jobCards)
    .where(eq(jobCards.id, posted.jobCardId))
    .limit(1);
  await afterQcLogTx(
    tx,
    {
      jobCardId: posted.jobCardId,
      jcOpId: posted.jcOpId,
      opSeq: posted.opSeq,
      jcCode: jcRows[0]?.code,
      acceptedQty: 0,
      rejectedQty: posted.qty,
      qcLogId: posted.qcLogId,
      logDate: posted.logDate,
      shift: 'general',
    },
    companyId,
    user,
  );
}
