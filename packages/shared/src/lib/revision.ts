// Drawing revision on an SO / JWSO line (ADR-178).
//
// The revision is the customer's drawing revision for that ordered item — it
// is typed on the order line, snapshotted into the drawing history and shown
// as CODE/REV on every downstream document. Two rules (user, 2026-09-22):
//
//   1. Letters are always CAPITAL: "b" is stored and shown as "B".
//   2. It may go up or down (B → A, 3 → 2) while nothing is made or bought
//      from the line — the rule is item-revisions/line-rev.ts (ADR-352).
//      Letters order as letters (A < B < … < Z < AA), numbers as numbers
//      (2 < 10); a different KIND ("1" and "A") cannot be ordered.
//
// Values are short: letters and digits, optionally with '.', '-' or '/'
// (e.g. "A", "R1", "1.2"). Anything else is refused by the input schema.

export const REVISION_PATTERN = /^[A-Z0-9][A-Z0-9./-]{0,31}$/;

/** Trim + upper-case. The one place the capital-letter rule is written. */
export function normalizeRevision(raw: string): string {
  return raw.trim().toUpperCase();
}

/** ADR-359 — a plan whose order line shows a Drawing Rev but which has lost its
 *  Drawing Register link. Saving the order puts the link back. */
export const REV_LINK_MISSING_MESSAGE =
  'Drawing Rev link is missing on this plan — open its SO / JWSO in Edit, check the Drawing Rev and save it, then try again.';

type RevisionKind = 'letters' | 'number' | 'other';

function kindOf(rev: string): RevisionKind {
  if (/^[A-Z]+$/.test(rev)) return 'letters';
  if (/^\d+$/.test(rev)) return 'number';
  return 'other';
}

/** "A" → 1, "Z" → 26, "AA" → 27 (spreadsheet-column order). */
function lettersRank(rev: string): number {
  let n = 0;
  for (const ch of rev) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}

/**
 * Compare two normalized revisions of the SAME kind.
 * Returns <0, 0, >0 like a comparator, or null when the two cannot be ordered
 * (different kinds, or a free-form value such as "R1").
 */
export function compareRevision(a: string, b: string): number | null {
  const ka = kindOf(a);
  const kb = kindOf(b);
  if (ka !== kb || ka === 'other') {
    // "R1" vs "R2": same prefix, digits differ → still orderable.
    const m1 = /^([A-Z./-]*)(\d+)$/.exec(a);
    const m2 = /^([A-Z./-]*)(\d+)$/.exec(b);
    if (m1 && m2 && m1[1] === m2[1]) return Number(m1[2]) - Number(m2[2]);
    return null;
  }
  if (ka === 'letters') return lettersRank(a) - lettersRank(b);
  return Number(a) - Number(b);
}

/** ADR-289 — minimum length of the reason asked when a line's Drawing Rev
 *  changes, and when a drawing is replaced. One place for form and server. */
export const REV_CHANGE_REASON_MIN = 5;
