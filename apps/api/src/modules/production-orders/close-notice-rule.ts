// ADR-344: when is a "ready to close" message due? Pure, no database.
//   Fully finished  → once per PRO Qty (a changed PRO Qty is a new target).
//   Partly finished → the first finished pieces, then again only after a part
//                     close when more pieces are finished. Not every entry.
// A reversed qty that comes back is not announced twice: the first message
// asks to close again by itself (the bell reads the live figures).

import { type ProCloseNoticeKind, productionOrderJcFinishStatus } from '@innovic/shared';

/** A running order with Available to Close > 0. */
export interface ReadyOrder {
  id: string;
  orderQty: number;
  finishedQty: number;
  stockReceivedQty: number;
}

export interface ToldNotice {
  kind: ProCloseNoticeKind;
  orderQty: number;
  finishedQty: number;
  stockReceivedQty: number;
}

export function dueNotice(
  order: Omit<ReadyOrder, 'id'>,
  told: readonly ToldNotice[],
): ProCloseNoticeKind | null {
  const status = productionOrderJcFinishStatus({
    orderQty: order.orderQty,
    jcFinishedQty: order.finishedQty,
  });
  if (status === 'not_finished') return null;
  if (status === 'fully_finished') {
    return told.some((t) => t.kind === status && t.orderQty === order.orderQty) ? null : status;
  }
  if (told.length === 0) return status;
  const newPieces = told.every((t) => order.finishedQty > t.finishedQty);
  const closedSince = told.every((t) => order.stockReceivedQty > t.stockReceivedQty);
  return newPieces && closedSince ? status : null;
}
