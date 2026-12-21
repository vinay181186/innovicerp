// "Ready to close" notices (ADR-344, owner 2026-12-21): the people who may
// close a Production Order hear when its Job Card has finished pieces. One
// pro_close_notices row per person per stage feeds the bell AND the pop-up.

import type { JcFinishStatus } from '../enums/production-order-status';

/** The two JC Finish Statuses (ADR-342) that are worth a message. */
export const PRO_CLOSE_NOTICE_KINDS = [
  'partly_finished',
  'fully_finished',
] as const satisfies readonly JcFinishStatus[];
export type ProCloseNoticeKind = (typeof PRO_CLOSE_NOTICE_KINDS)[number];

export interface ProCloseFigures {
  orderQty: number;
  finishedQty: number;
  /** Available to Close right now (productionOrderAvailableToClose). */
  availableToClose: number;
}

/** The words after the order's number, the same in the bell and the pop-up.
 *  Nothing left to close → only the fact, no call to act. */
export function proCloseNoticeText(f: ProCloseFigures): string {
  const full = f.finishedQty >= f.orderQty;
  const fact = full ? `all ${f.orderQty} finished` : `${f.finishedQty} of ${f.orderQty} finished`;
  if (f.availableToClose <= 0) return fact;
  if (!full) {
    return `${fact}. Close ${f.availableToClose} now, or Finish Short if no more will be made.`;
  }
  return f.availableToClose >= f.orderQty
    ? `${fact}. Ready to close.`
    : `${fact}. Close the last ${f.availableToClose} now.`;
}
