// JWSO lines of one day: the Route Card buttons (ADR-356). New / Duplicate is
// the shared rcPendingLines; this only filters, orders and counts for the buttons.

import { type JwsoLineRow, type RcPendingLine, itemRevKey } from '@innovic/shared';

export const RC_CHOICES = ['all', 'pending', 'new', 'duplicate'] as const;
export type RcChoice = (typeof RC_CHOICES)[number];
export type RcPendingMap = ReadonlyMap<string, RcPendingLine>;

export function rcOptions(rc: RcPendingMap): { value: RcChoice; label: string }[] {
  const dup = [...rc.values()].filter((l) => l.firstLine).length;
  return [
    { value: 'all', label: 'All' },
    { value: 'pending', label: `RC Pending (${rc.size})` },
    { value: 'new', label: `New Pending (${rc.size - dup})` },
    { value: 'duplicate', label: `Duplicate (${dup})` },
  ];
}

export function rcCountText(r: JwsoLineRow, rc: RcPendingMap): 'New' | 'Duplicate' | null {
  const line = rc.get(r.jwLineId);
  if (!line) return null;
  return line.firstLine ? 'Duplicate' : 'New';
}

/** "IN-JW-00038 L4", "SO-517 L4": the order and our line no. of the first line. */
export function duplicateOfText(r: JwsoLineRow, rc: RcPendingMap): string | null {
  const first = rc.get(r.jwLineId)?.firstLine;
  if (!first) return null;
  return first.lineNo == null ? first.jwCode : `${first.jwCode} L${first.lineNo}`;
}

/** The rows of one button. All keeps the page order; the others put one
 *  Item + Rev together (New on top), the most repeated first. */
export function rcRows(
  rows: readonly JwsoLineRow[],
  choice: RcChoice,
  rc: RcPendingMap,
): JwsoLineRow[] {
  if (choice === 'all') return [...rows];
  const shown = rows.filter((r) => {
    const text = rcCountText(r, rc);
    return text !== null && (choice === 'pending' || (choice === 'new') === (text === 'New'));
  });
  const repeats = new Map<string, number>();
  for (const { firstLine } of rc.values()) {
    if (firstLine)
      repeats.set(itemRevKey(firstLine), (repeats.get(itemRevKey(firstLine)) ?? 0) + 1);
  }
  const at = new Map([...rc.keys()].map((id, i) => [id, i]));
  return shown.sort((a, b) => {
    const [ka, kb] = [itemRevKey(a), itemRevKey(b)];
    return (
      (repeats.get(kb) ?? 0) - (repeats.get(ka) ?? 0) ||
      ka.localeCompare(kb) ||
      (at.get(a.jwLineId) ?? 0) - (at.get(b.jwLineId) ?? 0)
    );
  });
}
