// QC Hold (ADR-340) — the small rules and words the three QC entry pop-ups
// share, so they cannot drift apart.

import { type QcHold, qcHoldQtyOf, qcInspectableQty } from '@innovic/shared';
import { fmtDateTime } from '@/lib/date';

/** Shown where the entry boxes are switched off because every piece is held. */
export const ALL_ON_QC_HOLD = 'All QC Pending pieces are on QC Hold. Release the QC Hold first.';

/** A hold alone is not an inspection (ADR-340), so the server keeps no QC
 *  Remarks or report for it. Say so rather than lose what was typed. */
export const HOLD_ONLY_KEEPS_NO_REMARKS =
  'Remarks and a QC report are saved only with Accepted or Deviated pieces. Write the note in Hold Reason.';

/** A row's open holds. An API still on the version before QC Hold sends no
 *  field at all (web and API do not deploy in the same second), and a screen
 *  must never crash on that. */
export function openQcHolds(row: { qcHolds?: readonly QcHold[] | undefined }): readonly QcHold[] {
  return row.qcHolds ?? [];
}

/** "2 · Certificate awaited · held by A. Shah · 21-12-2026 02:35 PM" (IST). */
export function qcHoldText(h: QcHold): string {
  return `${h.holdQty} · ${h.qcHoldReason} · held by ${h.qcHeldByName ?? '—'} · ${fmtDateTime(h.qcHeldAt)}`;
}

/** The over-limit message: names the open hold when that is what lowers it. */
export function overQcLimitText(
  total: number,
  qcPending: number,
  holds: readonly QcHold[],
): string {
  const held = qcHoldQtyOf(holds);
  const max =
    held > 0
      ? `${qcInspectableQty(qcPending, holds)} (QC Pending ${qcPending} less QC Hold ${held})`
      : `QC Pending (${qcPending})`;
  return `Accepted + Deviated + Hold Qty (${total}) cannot be more than ${max}.`;
}
