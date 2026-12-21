// The gate every QC decision on a Job Card operation passes — Submit QC / TPI /
// Op Entry's QC form (service.ts submitQcLog) and a hold-only save
// (qc-holds/place-op-hold.ts, ADR-340). Moved out of submitQcLog so the two can
// never check different things.

import { and, eq, sql } from 'drizzle-orm';
import { jcOps } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { assertJcOpWorkable } from '../../lib/jc-op-hold';
import { assertProductionOrderNotShortClosed } from '../../lib/production-order-stop';
import { assertJobCardNotPendingCancel } from '../job-cards/cancel';
import { assertInspectable, openHoldQtyTx } from '../qc-holds/service';

/** Row-lock one op, live only (ADR-235). Serialises two entries on the same
 *  op (the over-production / over-inspection races) AND a Job Card cancel,
 *  which locks every live op of the card first: an entry that waited behind a
 *  committed cancel finds no live row and is refused. */
export async function lockLiveJcOp(tx: DbTransaction, jcOpId: string): Promise<void> {
  const locked = (await tx.execute(
    sql`SELECT 1 FROM public.jc_ops WHERE id = ${jcOpId}::uuid AND deleted_at IS NULL FOR UPDATE`,
  )) as unknown as unknown[];
  if (locked.length === 0) {
    throw new ConflictError(
      "This operation's Job Card was cancelled or moved to Trash. Refresh the page.",
    );
  }
}

/** Load the op, refuse when no QC may be recorded on it, and lock it. */
export async function openQcOpForEntry(tx: DbTransaction, companyId: string, jcOpId: string) {
  // Load op + qc_required + qc_call_date in one go (loadJcOp doesn't carry
  // qcRequired or qcCallDate; rather than bloat its signature, query inline).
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
    .where(and(eq(jcOps.id, jcOpId), eq(jcOps.companyId, companyId)))
    .limit(1);
  const op = opRows[0];
  if (!op) throw new NotFoundError('Operation not found. Refresh the page and try again.');
  // ADR-182 — no inspection may be recorded on a short-closed order's card.
  await assertProductionOrderNotShortClosed(tx, op.jobCardId);

  const isQcBearing = op.opType === 'qc' || op.qcRequired;
  if (!isQcBearing) {
    throw new ValidationError('This operation has no QC step. Use Complete on Op Entry instead.');
  }

  // Serialize concurrent QC logs on the SAME op (over-inspection race).
  // The same row lock also orders this entry against a Job Card routing
  // edit: updateJobCardTx rewrites every kept op row (the op_seq park step)
  // and the approval replay locks every op FOR UPDATE first, so once this
  // returns no routing change on this card is half-done, and the "last op"
  // read of submitQcLog sees the committed routing (§20.3). No job_cards lock
  // on purpose: two QC entries on one card would both hold it shared and then
  // both try to update it (finishJc / cascade) — a deadlock (ADR-220).
  await lockLiveJcOp(tx, jcOpId);
  // ADR-340 — again under the lock: a short close locks the card's ops before
  // it looks for open QC Holds, so one that committed while we waited is seen.
  await assertProductionOrderNotShortClosed(tx, op.jobCardId);
  await assertJobCardNotPendingCancel(tx, op.jobCardId); // ADR-235
  await assertJcOpWorkable(tx, companyId, jcOpId); // ADR-291 hold / Rev not released
  return op;
}

/** accepted + deviated + new hold <= QC Pending − open Hold Qty (ADR-340).
 *  Call after openQcOpForEntry — the figures are read under its lock. */
export async function assertFitsOpQcPending(
  tx: DbTransaction,
  companyId: string,
  jcOpId: string,
  q: { inspected: number; newHold: number },
): Promise<void> {
  // qc_pending lives in v_jc_op_status — same view that drives the UI.
  const pendingRows = (await tx.execute(sql`
    SELECT qc_pending FROM public.v_jc_op_status WHERE jc_op_id = ${jcOpId}::uuid
  `)) as unknown as Array<{ qc_pending: number }>;
  const qcPending = Number(pendingRows[0]?.qc_pending ?? 0);
  if (qcPending <= 0) {
    throw new ValidationError('Nothing is QC Pending on this operation.');
  }
  const held = await openHoldQtyTx(tx, companyId, { kind: 'jc_op', id: jcOpId });
  assertInspectable({ pending: qcPending, held, ...q });
  // ADR-103: NO client-material gate on QC. Client-supplied material never
  // goes through inspection — a Party GRN is followed straight by an issue,
  // and Incoming QC has no connection to party_grn at all. The gate belongs
  // on production (submitOpLog / startOp), which is already capped at the
  // issued qty; QC here only ever sees what production already produced, so
  // capping it again would double-count the same restriction.
  if (q.inspected > qcPending) {
    throw new ValidationError(
      `Accepted + Deviated (${q.inspected}) cannot be more than QC Pending (${qcPending}).`,
    );
  }
}
