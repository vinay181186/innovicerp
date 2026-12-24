// ADR-350: when is Store told that a released Job Card has material to issue?
// Pure, no database.
//   never told                          → yes
//   nothing was left since the last one → yes (cleared: this is new work)
//   more material than the last one     → yes
// "More" compares available + already issued, so a part issue (available
// drops, issued rises) is never news.

export interface ReadyCard {
  id: string;
  /** Available to Issue (dashboard/checks/jc-issue.ts). */
  qty: number;
  /** Already issued to this card, net of returns. */
  issued: number;
}

export interface ToldCard {
  totalQty: number;
  cleared: boolean;
}

/** `newest` = the card's newest notice, or undefined. */
export function jcIssueNoticeDue(
  card: Pick<ReadyCard, 'qty' | 'issued'>,
  newest: ToldCard | undefined,
): boolean {
  if (card.qty <= 0) return false;
  if (!newest || newest.cleared) return true;
  return card.qty + card.issued > newest.totalQty;
}
