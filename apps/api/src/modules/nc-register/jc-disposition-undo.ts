// Cancel decision on a JOB CARD NC (owner, 24-Dec-2026) — the job-card branch
// of the nc_disposition Cancel Request (disposition-undo.ts). A job card NC =
// jc_op_id set, no Party GRN line, no GRN line.
//
//   scrap        → nothing was posted on the op; the NC reset alone (in
//                  disposition-undo.ts) takes the write-off back.
//   use_as_is    → the LOG-NC-<code> row that put the pieces back on the op is
//                  reversed by ONE row (log_no LOG-NC-<code>-REV, reversal_of_id,
//                  negative qty — the 0282 shape; the 'LOG-NC-' prefix stays so
//                  v_jc_op_status nets it like the row it cancels). Refused on
//                  the card's LAST op (the pieces went to stock) and when the
//                  next op has already used the pieces (checked AFTER the
//                  insert, through the same view — reverse-op-log.ts).
//   rework/repair→ the untouched child card (no entries, no pieces back) is
//                  cancelled by the ONE Job Card cancel writer (cancelJobCardTx)
//                  in this same transaction, after the NC is reset.
// Return to Vendor / Make Fresh and NCs on a rework / repair card: not yet.
//
// Lock order: the NC (caller), then — rework: the child card's ops + card,
// then the NC's op; use_as_is: the NC's op and every later op (op_seq order,
// as reverse-op-log.ts); scrap: the NC's op. Every blocker is re-checked under
// those locks before anything is written (§20.3).

import {
  type CancelBlocker,
  type CancelEffect,
  NC_DISPOSITION_LABELS,
  opSrNo,
} from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { opLog } from '../../db/schema';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { ConflictError, ValidationError } from '../../lib/errors';
import { assertJcOpWorkable, lockAndAssertJcOpsWorkable } from '../../lib/jc-op-hold';
import { labelOf } from '../../lib/status-labels';
import { blockerRefusal } from '../cancel-requests/messages';
import { assertNoPendingCancel } from '../cancel-requests/pending-guard';
import {
  assertJobCardNotPendingCancel,
  cancelJobCardTx,
  jobCardCancelBlockers,
  lockJobCardForCancel,
} from '../job-cards/cancel';
import { assertJobCardQcHoldsFit } from '../qc-holds/service';
import {
  cardLabel,
  istNow,
  type JcNc,
  loadOpPair,
  type OpState,
  place,
  readJcNc,
  useAsIsRows,
  usedByOp,
} from './jc-disposition-undo-reads';

export { isJobCardNc } from './jc-disposition-undo-reads';
import { closedOrderOnChainBlocker, gateMessage, orderLineClosed } from './nc-cancel';

/** The decisions a job card NC can have cancelled today. */
const SUPPORTED = ['scrap', 'use_as_is', 'rework', 'repair'] as const;

const nextOpUsedText = (nc: JcNc, next: OpState, used: number, left: number): string =>
  `the next operation (Op ${opSrNo(next.opSeq)}) has already used ${used} piece(s); taking back ` +
  `the ${nc.clearedQty} used as is would leave it only ${left} — cancel the later entries first`;

// ─── Blockers ───────────────────────────────────────────────────────────────

/** THE refusal rule for a job card NC's Cancel decision — the preview, and
 *  the worker again under its locks. */
export async function jcNcUndoBlockers(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
): Promise<CancelBlocker[]> {
  const nc = await readJcNc(tx, companyId, ncId);
  if (!nc) return [];
  const self = (reason: string): CancelBlocker[] => [
    { docLabel: 'NC', docNo: nc.code, href: `/nc-register/${nc.id}`, reason },
  ];
  const jcRef = (reason: string): CancelBlocker[] => [
    { docLabel: 'Job Card', docNo: nc.jcCode, href: `/job-cards/${nc.jobCardId}`, reason },
  ];
  if (nc.status === 'pending' || !nc.disposition) return self('no decision to cancel');
  const decision = labelOf(NC_DISPOSITION_LABELS, nc.disposition);
  if (!(SUPPORTED as readonly string[]).includes(nc.disposition)) {
    return self(`Cancel decision is not available for ${decision} yet`);
  }
  if (nc.recoveryKind) {
    return self(
      `it was raised on ${nc.recoveryKind === 'repair' ? 'repair' : 'rework'} card ${nc.jcCode} — ` +
        'Cancel decision is not available on a rework / repair card yet',
    );
  }
  if (nc.jcDead) return jcRef('it is cancelled');
  if (nc.jcClosed || nc.jcComputed === 'complete' || nc.jcComputed === 'closed') {
    return jcRef('it is complete — its order line may already be closed');
  }
  if (await orderLineClosed(tx, nc, false)) {
    return self(`the order line for ${nc.jcCode} is closed or cancelled`);
  }
  const po = await closedOrderOnChainBlocker(tx, nc.jobCardId);
  if (po) return [po];
  const jcPending = await gateMessage(() => assertJobCardNotPendingCancel(tx, nc.jobCardId));
  if (jcPending) return jcRef(jcPending);
  const held = await gateMessage(() => assertJcOpWorkable(tx, companyId, nc.jcOpId));
  if (held) return jcRef(held);
  const ncPending = await gateMessage(() => assertNoPendingCancel(tx, 'nc', nc.id));
  if (ncPending) return self(ncPending);

  if (nc.disposition === 'use_as_is') return useAsIsBlockers(tx, companyId, nc, self);
  if (nc.disposition === 'rework' || nc.disposition === 'repair') {
    return recoveryBlockers(tx, companyId, nc, self);
  }
  return [];
}

async function useAsIsBlockers(
  tx: DbTransaction,
  companyId: string,
  nc: JcNc,
  self: (reason: string) => CancelBlocker[],
): Promise<CancelBlocker[]> {
  if (nc.lastOpSeq != null && nc.lastOpSeq === nc.opSeq) {
    return self(
      `it was used as is on the last operation of ${nc.jcCode} — the pieces went on to stock, ` +
        'so Cancel decision is not available there',
    );
  }
  const rows = await useAsIsRows(tx, companyId, nc);
  if (rows.length !== 1 || rows[0]!.qty !== nc.clearedQty) {
    return self(
      `its entry LOG-NC-${nc.code} on ${place(nc)} does not match the ${nc.clearedQty} used as is ` +
        '— report this to the administrator',
    );
  }
  // Preview estimate: the next op loses the pieces this op passed on. The
  // worker checks the real figures after its insert.
  // A 'complete' put-back on an op with its own QC step waits in that QC —
  // it never reached the next op, so the next op loses nothing.
  const { self: thisOp, next } = await loadOpPair(tx, nc.jobCardId, nc.opSeq);
  const stopsAtOwnQc = rows[0]!.logType === 'complete' && Boolean(thisOp?.qcRequired);
  if (next && !stopsAtOwnQc) {
    const used = usedByOp(next);
    const left = next.inputAvail - nc.clearedQty;
    if (used > left) return self(nextOpUsedText(nc, next, used, Math.max(0, left)));
  }
  return [];
}

async function recoveryBlockers(
  tx: DbTransaction,
  companyId: string,
  nc: JcNc,
  self: (reason: string) => CancelBlocker[],
): Promise<CancelBlocker[]> {
  const label = cardLabel(nc);
  if (!nc.childJobCardId) {
    return self(`no ${label} is linked to it — report this to the administrator`);
  }
  const childRef = (reason: string): CancelBlocker[] => [
    {
      docLabel: label,
      docNo: nc.childCode ?? label,
      href: `/job-cards/${nc.childJobCardId}`,
      reason,
    },
  ];
  if (nc.childDead) return childRef('it is already cancelled — report this to the administrator');
  if (nc.clearedQty > 0 || nc.failedQty > 0) {
    return childRef(
      `${nc.clearedQty + nc.failedQty} piece(s) already came back from it — ` +
        'Cancel decision is only for a card nothing came back from',
    );
  }
  const logged = (await tx.execute(sql`
    SELECT COUNT(*)::int AS n FROM public.op_log l
      JOIN public.jc_ops o ON o.id = l.jc_op_id
     WHERE o.job_card_id = ${nc.childJobCardId}::uuid
  `)) as unknown as Array<{ n: number }>;
  if (Number(logged[0]?.n ?? 0) > 0) {
    return childRef('work was recorded on it — Cancel decision is only for a card with no entries');
  }
  const childPending = await gateMessage(() =>
    assertJobCardNotPendingCancel(tx, nc.childJobCardId!),
  );
  if (childPending) return childRef(childPending);
  // The card's own cancel rule — except the line that names THIS NC as the
  // decision that raised it (that decision is exactly what is being cancelled).
  const cardBlockers = await jobCardCancelBlockers(tx, companyId, nc.childJobCardId);
  return cardBlockers.filter((b) => !(b.docLabel === 'NC' && b.docNo === nc.code));
}

// ─── Effects ────────────────────────────────────────────────────────────────

export async function jcNcUndoEffects(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
): Promise<CancelEffect[]> {
  const nc = await readJcNc(tx, companyId, ncId);
  if (!nc || !nc.disposition) return [];
  const out: CancelEffect[] = [];
  if (nc.disposition === 'use_as_is' && nc.clearedQty > 0) {
    out.push({
      kind: 'reopen',
      text: `${place(nc)} — ${nc.clearedQty} used as is taken back; the next operation's Available goes down`,
      qty: -nc.clearedQty,
    });
  } else if (nc.disposition === 'scrap') {
    out.push({
      kind: 'note',
      text: `${place(nc)} — the ${nc.rejectedQty} scrapped are no longer written off`,
      qty: null,
    });
  } else if ((nc.disposition === 'rework' || nc.disposition === 'repair') && nc.childCode) {
    out.push({
      kind: 'note',
      text: `${cardLabel(nc).replace(' Job Card', ' card')} ${nc.childCode} is cancelled`,
      qty: null,
    });
  }
  return out;
}

// ─── Worker ─────────────────────────────────────────────────────────────────

async function recheckUnderLock(tx: DbTransaction, companyId: string, nc: JcNc): Promise<void> {
  const blockers = await jcNcUndoBlockers(tx, companyId, nc.id);
  if (blockers.length > 0) throw new ConflictError(blockerRefusal(nc.code, blockers), { blockers });
}

/**
 * The job-card part of Cancel decision, in the approver's transaction, with
 * the NC already locked by the caller. `reset` writes the NC back to NC Raised
 * (conditional on the status + decision read under the NC lock); it runs here
 * so the child card is cancelled only after the NC no longer points at it.
 * Returns the sentence the caller adds to the NC's activity row.
 */
export async function undoJobCardNcTx(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
  reason: string,
  user: AuthContext,
  reset: (clearChild: boolean) => Promise<void>,
): Promise<string> {
  const nc = await readJcNc(tx, companyId, ncId);
  if (!nc) throw new ConflictError('NC not found. Refresh the page.');

  if (nc.disposition === 'use_as_is') {
    // Same row lock the production / QC writers take, on this op AND every
    // later one, so nobody logs against the next op while it is checked.
    await tx.execute(sql`
      SELECT 1 FROM public.jc_ops
       WHERE job_card_id = ${nc.jobCardId}::uuid AND company_id = ${companyId}::uuid
         AND op_seq >= ${nc.opSeq}
       ORDER BY op_seq
       FOR UPDATE
    `);
    await recheckUnderLock(tx, companyId, nc);
    const row = (await useAsIsRows(tx, companyId, nc))[0]!;
    const now = istNow();
    await tx.insert(opLog).values({
      companyId,
      jcOpId: nc.jcOpId,
      // 'LOG-NC-' prefix kept: v_jc_op_status nets re-injects by it (0282).
      logNo: `${row.logNo}-REV`,
      logType: row.logType,
      logDate: now.date,
      shift: row.shift,
      qty: -row.qty,
      rejectQty: 0,
      operatorId: row.operatorId,
      operatorName: row.operatorName,
      machineId: row.machineId,
      machineCodeText: row.machineCodeText,
      qcUserId: row.logType === 'qc' ? user.id : null,
      startTime: now.time,
      remarks: `Cancels ${row.logNo}: decision (Use As Is) of ${nc.code} cancelled — ${reason}`,
      isTpi: row.isTpi,
      reportRequired: false,
      reversalOfId: row.id,
      reversalReason: reason,
      createdBy: user.id,
    });
    // Recalculated state, read AFTER the insert through the same view.
    const { self, next } = await loadOpPair(tx, nc.jobCardId, nc.opSeq);
    if (self && row.logType === 'complete' && self.qcRequired) {
      const inspected = self.qcAccepted + self.qcRejected;
      if (inspected > self.completedQty) {
        throw new ValidationError(
          `QC on ${place(nc)} has already inspected ${inspected} piece(s); taking back the ` +
            `${nc.clearedQty} used as is would leave only ${self.completedQty} done. ` +
            'Cancel the QC entry first.',
        );
      }
    }
    if (next) {
      const used = usedByOp(next);
      if (used > next.inputAvail) {
        throw new ValidationError(
          `${nc.code}: ${nextOpUsedText(nc, next, used, next.inputAvail)}.`,
        );
      }
    }
    await assertJobCardQcHoldsFit(tx, companyId, nc.jobCardId); // ADR-340
    await reset(false);
    return `${place(nc)} — ${nc.clearedQty} used as is taken back (entry ${row.logNo}-REV)`;
  }

  if (nc.disposition === 'rework' || nc.disposition === 'repair') {
    const childId = nc.childJobCardId;
    if (!childId) {
      await recheckUnderLock(tx, companyId, nc); // names the missing card
      throw new ConflictError(`NC ${nc.code} changed a moment ago. Refresh the page.`);
    }
    await lockJobCardForCancel(tx, companyId, childId, true);
    await recheckUnderLock(tx, companyId, nc);
    await lockAndAssertJcOpsWorkable(tx, companyId, [nc.jcOpId]);
    await reset(true);
    await cancelJobCardTx(
      tx,
      companyId,
      childId,
      `Decision (${labelOf(NC_DISPOSITION_LABELS, nc.disposition)}) of ${nc.code} cancelled — ${reason}`,
      user,
    );
    return `${cardLabel(nc)} ${nc.childCode ?? ''} cancelled`.replace(/\s+/g, ' ').trim();
  }

  // scrap
  await lockAndAssertJcOpsWorkable(tx, companyId, [nc.jcOpId]);
  await recheckUnderLock(tx, companyId, nc);
  await reset(false);
  return `${place(nc)} — ${nc.rejectedQty} no longer written off`;
}
