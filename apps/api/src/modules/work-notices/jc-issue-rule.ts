// ADR-350: when is Store told that a released Job Card has material to issue?
// Pure, no database. The card's total = available + already issued.
//   never told                          → yes
//   total above the lowest since then   → yes (new material came)
// A part issue, a full issue or pieces returned to store move qty between the
// two halves and leave the total alone: never news. Material that goes away (QC
// reversed, sent back to the customer) lowers the base (jc-issue.ts), so what
// comes after it is news.

export interface ReadyCard {
  id: string;
  /** Available to Issue (dashboard/checks/jc-issue.ts). */
  qty: number;
  /** Already issued to this card, net of returns. */
  issued: number;
}

/** `baseQty` = the lowest total since the card's newest notice; undefined =
 *  never told. */
export function jcIssueNoticeDue(
  card: Pick<ReadyCard, 'qty' | 'issued'>,
  baseQty: number | undefined,
): boolean {
  if (card.qty <= 0) return false;
  return baseQty === undefined || card.qty + card.issued > baseQty;
}
