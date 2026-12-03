// The one plain line above a Customer / Vendor edit form's Save button that says
// where the party is used and what a name change reaches (owner plan 2026-12-03,
// "party edit follows to documents"). Vendors import it from here so both edit
// pages word it the same way.
//
//   Used on 12 Sales Orders · 3 Job Work Orders · 1 Tax Invoice. A name change
//   updates Sales Orders and Job Work Orders; issued Tax Invoices keep their old name.
//
// Owner rules: no tile row, no banner box, no narration under the title — so it
// rides in FormActions' `note` slot as small muted text. Nothing at all while
// loading, on error, or when the party is used nowhere.

import type { PartyUsage } from '@innovic/shared';

/** "Sales Order" → "Sales Orders", "Dispatch" → "Dispatches". */
function plural(label: string): string {
  return /(s|x|ch|sh)$/i.test(label) ? `${label}es` : `${label}s`;
}

/** ["A"] → "A"; ["A","B"] → "A and B"; ["A","B","C"] → "A, B and C". */
function joinWords(words: readonly string[]): string {
  if (words.length <= 1) return words[0] ?? '';
  return `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** The sentence(s) for a usage answer, or null when there is nothing to say. */
export function partyUsageText(usage: PartyUsage | undefined): string | null {
  if (!usage || usage.total <= 0) return null;
  const rows = usage.rows.filter((r) => r.count > 0);
  if (rows.length === 0) return null;

  const used = rows.map((r) => `${r.count} ${r.count === 1 ? r.doc : plural(r.doc)}`).join(' · ');
  const follow = rows.filter((r) => !r.keepsIssuedCopy).map((r) => plural(r.doc));
  const keep = rows.filter((r) => r.keepsIssuedCopy).map((r) => plural(r.doc));

  const parts: string[] = [];
  if (follow.length > 0) parts.push(`A name change updates ${joinWords(follow)}`);
  if (keep.length > 0) {
    const kept = `issued ${joinWords(keep)} keep their old name`;
    parts.push(parts.length > 0 ? kept : kept.charAt(0).toUpperCase() + kept.slice(1));
  }
  return `Used on ${used}.${parts.length > 0 ? ` ${parts.join('; ')}.` : ''}`;
}

/** The muted line itself, or null — pass `usage` only when the query succeeded.
 *  A plain function (not a component) so FormActions gets a real null and does
 *  not draw an empty note box. */
export function partyUsageNote(usage: PartyUsage | undefined): React.JSX.Element | null {
  const text = partyUsageText(usage);
  if (!text) return null;
  return (
    <div className="form-help" role="note">
      {text}
    </div>
  );
}
