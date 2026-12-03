// SO / JWSO status by day (ADR-325) — display helpers only. Every figure is the
// server's; these turn loaded days into rows, week headings, ranges and cell text.

import {
  ORDER_STATUS_FIGURE_KEYS,
  type OrderKind,
  type OrderStatusFigures,
  type OrderStatusSummary,
  type SoJwsoStatusDay,
  SO_JWSO_STATUS_MAX_DAYS,
  sfPresetRange,
} from '@innovic/shared';
import { addDaysLocal, daysBetweenLocal, fmtDate, fmtTime } from '@/lib/date';
import { fmtQty } from '@/lib/qty-format';

/** Every day, or only the newest shown day of each Mon–Sun week. */
export const DAYS_MODES = ['all', 'weekEnd'] as const;
export type DaysMode = (typeof DAYS_MODES)[number];

/** Both kinds, or only SO / only JWSO — on the list, the day page, Excel and print. */
export const SHOW_KINDS = ['all', 'SO', 'JWSO'] as const;
export type ShowKind = (typeof SHOW_KINDS)[number];

export const SHOW_OPTIONS: { value: ShowKind; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'SO', label: 'SO' },
  { value: 'JWSO', label: 'JWSO' },
];

/** The Home view keeps its Show choice per browser tab under this key; the day
 *  page opened from Home writes it too, so Back returns to the same Show. */
export const HOME_SHOW_KEY = 'so-jwso-home:show';

/** Is this kind shown under the Show filter? */
export function showsKind(show: ShowKind, kind: OrderKind): boolean {
  return show === 'all' || show === kind;
}

export interface DaysRange {
  from: string;
  to: string;
  mode: DaysMode;
  show: ShowKind;
}

export const QUICK_RANGES = [
  { key: 'thisWeek', label: 'This week' },
  { key: 'lastWeek', label: 'Last week' },
  { key: 'last15', label: 'Last 15 days' },
  { key: 'last30', label: 'Last 30 days' },
] as const;
export type QuickRangeKey = (typeof QUICK_RANGES)[number]['key'];

/** A quick range as From → To, never past today (IST). */
export function quickRange(key: QuickRangeKey, today: string): { from: string; to: string } {
  switch (key) {
    case 'thisWeek':
      return { from: sfPresetRange('thisWeek', today)[0], to: today };
    case 'lastWeek': {
      const [from, to] = sfPresetRange('lastWeek', today);
      return { from, to };
    }
    case 'last15':
      return { from: addDaysLocal(today, -14), to: today };
    case 'last30':
      return { from: addDaysLocal(today, -29), to: today };
  }
}

/** The range in the address (or the default: This week, every day), with To
 *  held at today — the server refuses a day that has not come yet. */
export function resolveRange(
  s: {
    from?: string | undefined;
    to?: string | undefined;
    mode?: DaysMode | undefined;
    show?: ShowKind | undefined;
  },
  today: string,
): DaysRange {
  const def = quickRange('thisWeek', today);
  const from = s.from && s.from <= today ? s.from : def.from;
  const to = s.to && s.to <= today ? s.to : today;
  return { from, to, mode: s.mode ?? 'all', show: s.show ?? 'all' };
}

/** Why the range cannot be asked for, or null. */
export function rangeProblem(r: DaysRange): string | null {
  const n = daysBetweenLocal(r.from, r.to);
  if (n === null) return 'Pick a From and a To date.';
  if (n < 0) return 'From must be on or before To.';
  if (n >= SO_JWSO_STATUS_MAX_DAYS) return `Pick at most ${SO_JWSO_STATUS_MAX_DAYS} days.`;
  return null;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function dow(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** `Wed` for `2026-11-25`. */
export function weekdayShort(date: string): string {
  return WEEKDAYS[dow(date)] ?? '';
}

/** The Monday of the Mon–Sun week holding `date`. */
export function mondayOf(date: string): string {
  return addDaysLocal(date, -((dow(date) + 6) % 7));
}

/** "23-11-2026 Mon" — the days list's Date cell. */
export function dateWithDay(date: string): string {
  return `${fmtDate(date)} ${weekdayShort(date)}`;
}

export interface DayRow {
  key: string;
  date: string;
  kind: OrderKind;
  /** The server's day (always one with figures: live or saved). */
  day: SoJwsoStatusDay;
  summary: OrderStatusSummary | null;
  /** The day's first row on screen — it carries the date and opens the day. */
  first: boolean;
  /** The day's last row on screen — the dark line under it ends the day. */
  last: boolean;
  /** Today: the figures are live. */
  live: boolean;
}

/** Orders + the 11 figures equal for SO and for JWSO on both days? (All are
 *  counts of the documents' state — none moves with the date alone.) */
function sameFigures(a: SoJwsoStatusDay, b: SoJwsoStatusDay): boolean {
  const keys = ['orders', ...ORDER_STATUS_FIGURE_KEYS] as const;
  const eq = (x: OrderStatusSummary | null, y: OrderStatusSummary | null): boolean =>
    !!x && !!y && keys.every((k) => x[k] === y[k]);
  return eq(a.so, b.so) && eq(a.jwso, b.jwso);
}

/** The From to ask the server for: one day earlier, so a Sunday on From still
 *  has its Saturday to compare with — unless that would pass the day limit. */
export function fetchFrom(r: DaysRange): string {
  const n = daysBetweenLocal(r.from, r.to);
  return n !== null && n + 2 <= SO_JWSO_STATUS_MAX_DAYS ? addDaysLocal(r.from, -1) : r.from;
}

/** Days newest first → a row per shown kind a day (SO, then JWSO). Owner
 *  03-12-2026 (mockup approved):
 *   - only days with figures — today (live) and past days with a saved copy;
 *     no "no copy saved" rows, no days still to come, no week heading rows;
 *   - a Sunday shows only when entries were made on it: its figures differ
 *     from Saturday's. A Sunday whose Saturday is not loaded (or has no copy)
 *     is kept — there is nothing to compare (the list asks for the day before
 *     From, fetchFrom, so this happens only at the day limit); today always shows;
 *   - Week end only keeps the newest shown day of each Mon–Sun week. */
export function buildDayRows(
  days: readonly SoJwsoStatusDay[],
  range: DaysRange,
  today: string,
): { rows: DayRow[]; dayCount: number } {
  const byDate = new Map(days.map((d) => [d.date, d]));
  const shown = days
    .filter((d) => d.source !== 'none' && d.date >= range.from && d.date <= range.to)
    .filter((d) => {
      if (d.date === today || dow(d.date) !== 0) return true;
      const sat = byDate.get(addDaysLocal(d.date, -1));
      return !sat || sat.source === 'none' || !sameFigures(d, sat);
    })
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const weeksSeen = new Set<string>();
  const kinds = (['SO', 'JWSO'] as const).filter((k) => showsKind(range.show, k));
  const rows: DayRow[] = [];
  let dayCount = 0;
  for (const day of shown) {
    if (range.mode === 'weekEnd') {
      const wk = mondayOf(day.date);
      if (weeksSeen.has(wk)) continue;
      weeksSeen.add(wk);
    }
    dayCount += 1;
    kinds.forEach((kind, i) => {
      rows.push({
        key: `${day.date}-${kind}`,
        date: day.date,
        kind,
        day,
        summary: kind === 'SO' ? day.so : day.jwso,
        first: i === 0,
        last: i === kinds.length - 1,
        live: day.source === 'live',
      });
    });
  }
  return { rows, dayCount };
}

/** "live" · "saved 11:50 PM" · "no copy saved". */
export function sourceNote(day: {
  source: SoJwsoStatusDay['source'];
  takenAt: string | null;
}): string {
  if (day.source === 'live') return 'live';
  if (day.source === 'saved') return day.takenAt ? `saved ${fmtTime(day.takenAt)}` : 'saved';
  return 'no copy saved';
}

/** A figure as the screen shows it; no saved copy → "—", never 0. */
export function figureText(f: OrderStatusFigures | null, k: keyof OrderStatusFigures): string {
  return f ? fmtQty(f[k], '—') : '—';
}

/** A figure for Excel / sorting; no saved copy → empty. */
export function figureValue(
  f: OrderStatusFigures | null,
  k: keyof OrderStatusFigures,
): number | null {
  return f ? f[k] : null;
}

/** Sum of one figure over rows (a totals row). */
export function sumFigure<T>(
  rows: readonly T[],
  get: (r: T) => OrderStatusFigures | null,
  k: keyof OrderStatusFigures,
): number {
  return rows.reduce((n, r) => n + (get(r)?.[k] ?? 0), 0);
}
