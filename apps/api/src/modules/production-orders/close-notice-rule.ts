// ADR-344: when is a "ready to close" message due? Pure, no database.
//   Partly finished → the first finished pieces, then again only after a part
//                     close once there are pieces nobody was told about.
//   Fully finished  → once per PRO Qty (a changed PRO Qty is a new target).
// "Pieces nobody was told about": more finished than at the newest notice, or
// everything was closed since then (cleared), so what is available is new. The
// second test matters after a reversal: 8 told, 3 reversed, 5 closed, then 2
// more finish → 7 finished, still news.
// A reversed qty that comes back without a close is not announced twice: the
// first message asks again by itself (the bell reads the live figures).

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
  /** Nothing was left to close at some moment after this notice. */
  cleared: boolean;
}

/** `told` = the order's notices, newest first. */
export function dueNotice(
  order: Omit<ReadyOrder, 'id'>,
  told: readonly ToldNotice[],
): ProCloseNoticeKind | null {
  const status = productionOrderJcFinishStatus({
    orderQty: order.orderQty,
    jcFinishedQty: order.finishedQty,
  });
  if (status === 'not_finished') return null;
  const newest = told[0];
  if (!newest) return status;
  const closedSince = order.stockReceivedQty !== newest.stockReceivedQty;
  if (closedSince && newest.cleared) return status;
  if (status === 'fully_finished') {
    return told.some((t) => t.kind === status && t.orderQty === order.orderQty) ? null : status;
  }
  return closedSince && order.finishedQty > newest.finishedQty ? status : null;
}
