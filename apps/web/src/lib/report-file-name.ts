// The one rule for the file name of a filtered report (ADR-355): PDF, browser
// "Save as PDF" and Excel all use it, so two files with different filters never
// share a name. "SO Sales Report - Current Week - No Price - 25-12-2026".

import { fmtDate, todayIst } from '@/lib/date';

/** Characters Windows refuses in a file name. */
const REFUSED = /[\\/:*?"<>|]+/g;
/** A part longer than this is cut, so the date at the end is never lost. */
const MAX_PART = 40;

/** Text as a file name can hold it. */
export const fileText = (s: string): string => s.replace(REFUSED, ' ').replace(/\s+/g, ' ').trim();

/** "Elecon Engineering Co.Ltd." → "Elecon"; "M/s Shakti Works" → "Shakti". */
export function firstWord(name: string | null | undefined): string {
  const words = fileText((name ?? '').replace(/^\s*m\/s\.?\s+/i, '')).split(' ');
  return (words[0] ?? '').replace(/[.,;]+$/, '');
}

/** "27-12 to 02-01"; one day stands once. */
export function shortRange(from: string, to: string): string {
  const day = (d: string): string => fmtDate(d).slice(0, 5);
  return from === to ? day(from) : `${day(from)} to ${day(to)}`;
}

/**
 * `Title - what was picked - date`. Pass only the filters that differ from how
 * the page opens; empty parts are left out. `date` is the day of the figures
 * for a one-day report, else today.
 */
export function reportFileName(
  title: string,
  picked: readonly (string | false | null | undefined)[] = [],
  date: string = todayIst(),
): string {
  const parts = [title, ...picked]
    .map((p) => (p ? fileText(p).slice(0, MAX_PART).trim() : ''))
    .filter(Boolean);
  return [...parts, fmtDate(date)].join(' - ');
}
