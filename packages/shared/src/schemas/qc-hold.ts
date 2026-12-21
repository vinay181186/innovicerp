// QC Hold (ADR-340, owner 2026-12-21) — the third QC decision beside Accepted
// and Deviated. Held pieces STAY in QC Pending: they enter no stock, move to no
// next operation and raise no NC. While a hold is open its qty cannot be
// accepted or deviated:
//
//   can inspect now = QC Pending − Hold Qty
//
// Release QC Hold (QC Entry right on that QC screen, L6 included) puts the
// pieces back to be inspected as usual. Not the Job Card operation `On hold`
// (ADR-291), which stops the whole operation.

import { z } from 'zod';

/** One OPEN (not released) hold on a GRN line, Party GRN line or QC operation. */
export const qcHoldSchema = z.object({
  id: z.string().uuid(),
  /** Hold Qty — decimal only on a KGS / MTR GRN line. */
  holdQty: z.number().positive(),
  qcHoldReason: z.string(),
  /** UTC ISO timestamp. */
  qcHeldAt: z.string(),
  qcHeldByName: z.string().nullable(),
});
export type QcHold = z.infer<typeof qcHoldSchema>;

/** Read field on every row that has a QC Pending qty: its open holds, oldest first. */
export const qcHoldsField = z.array(qcHoldSchema).default([]);

const round3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Hold Qty of a line / operation — the sum of its open holds. */
export function qcHoldQtyOf(holds: readonly Pick<QcHold, 'holdQty'>[]): number {
  return round3(holds.reduce((sum, h) => sum + h.holdQty, 0));
}

/** What may be accepted, deviated or newly held now: QC Pending − Hold Qty. */
export function qcInspectableQty(
  qcPending: number,
  holds: readonly Pick<QcHold, 'holdQty'>[],
): number {
  return Math.max(0, round3(qcPending - qcHoldQtyOf(holds)));
}

const holdReason = z.string().trim().max(500);

/** The two optional boxes the QC save inputs carry (whole pieces vs KGS / MTR
 *  is the server's UOM rule, as for Accepted). */
export const qcHoldInputFields = {
  holdQty: z.number().nonnegative().multipleOf(0.001).optional(),
  holdReason: holdReason.optional(),
};

/** True when a Hold Qty is given with a reason, or none is given. */
export function qcHoldReasonGiven(v: {
  holdQty?: number | undefined;
  holdReason?: string | undefined;
}): boolean {
  return (v.holdQty ?? 0) === 0 || (v.holdReason ?? '').length > 0;
}
export const QC_HOLD_REASON_ISSUE = {
  message: 'A Hold Reason is required when any quantity is held',
  path: ['holdReason'],
};

/** POST /qc-holds — hold pieces of a QC operation without accepting or
 *  deviating any (qc_submit · entry). A save that also accepts / deviates sends
 *  holdQty on the QC save itself, so it all saves together. */
export const placeQcOpHoldInputSchema = z.object({
  jcOpId: z.string().uuid(),
  holdQty: z.number().int().positive(),
  holdReason: holdReason.min(1, 'Hold Reason is required.'),
});
export type PlaceQcOpHoldInput = z.infer<typeof placeQcOpHoldInputSchema>;

/** POST /qc-holds/release — release the picked holds, all or none. 409 when one
 *  was already released, naming who released it. */
export const releaseQcHoldsInputSchema = z.object({
  holdIds: z.array(z.string().uuid()).min(1).max(100),
  releaseNote: z.string().trim().min(1, 'Release Note is required.').max(500),
});
export type ReleaseQcHoldsInput = z.infer<typeof releaseQcHoldsInputSchema>;

export interface QcHoldsResult {
  ok: true;
}
