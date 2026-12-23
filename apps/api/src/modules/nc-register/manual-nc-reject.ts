// ADR-346 Part A — a manual NC takes its Deviated pieces off the operation it
// names, the same way a QC / production entry with a reject does.
//
// Before this, Report NC only inserted the nc_register row. v_jc_op_status
// learns rejects ONLY from op_log.reject_qty, so the pieces stayed in QC
// Pending / Available and QC could accept them again (NC-00020: 1 deviated,
// then 10 of 10 accepted). Now, in the NC's own transaction:
//   - QC op       → op_log 'qc' row, qty 0, reject_qty n  (QC Pending − n)
//   - process op  → op_log 'complete' row, qty 0, reject_qty n (Available − n)
// and the NC points at that row (nc_register.qc_log_id), exactly like an
// auto-NC points at the entry that raised it. Every reader (QC register,
// Available, Next op, JC status) then nets the pieces by itself (§20.1 — the
// reject column keeps ONE meaning; no new writer of qc_pending).
//
// §20.3 — the cap is read under the op's row lock (lockLiveJcOp), the same
// lock submitQcLog / writeProductionLog take, so a manual NC and a QC accept
// racing for the last piece serialise and exactly one wins.

import { opSrNo } from '@innovic/shared';
import { and, eq, sql } from 'drizzle-orm';
import { jcOps, opLog } from '../../db/schema';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { NotFoundError, ValidationError } from '../../lib/errors';
import { nextOpLogNo } from '../../lib/op-log-no';
import { assertJobCardNotPendingCancel } from '../job-cards/cancel';
import { assertFitsOpQcPending, lockLiveJcOp } from '../op-entry/qc-op-gate';
import { loadMaterialCap } from '../op-entry/service';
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

/** Cap + post the reject; returns the op_log id the NC must carry as qc_log_id.
 *  Runs inside createNcRegister's transaction, BEFORE the NC insert. */
export async function postManualNcRejectTx(
  tx: DbTransaction,
  companyId: string,
  input: ManualNcReject,
  user: AuthContext,
): Promise<string> {
  if (!Number.isInteger(input.qty)) {
    throw new ValidationError('Deviated Qty on a Job Card operation must be whole pieces.');
  }
  const opRows = await tx
    .select({ opSeq: jcOps.opSeq, opType: jcOps.opType, operation: jcOps.operation })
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
  const isQc = op.opType === 'qc';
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
  return inserted[0]!.id;
}
