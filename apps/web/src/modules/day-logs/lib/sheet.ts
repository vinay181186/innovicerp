// The SIMPLE My Day Log sheet (owner final 2026-10-27): the new rows the user
// types before Save, and the small helpers the sheet's rows share. A row is
// Start * · Stop * · SO / JWSO · Working on *. The rule check is the shared
// addDayLogEntriesInputSchema (the same one the server runs); the server
// still answers "Row N: …" for anything only it can see (overlap, after now).

import type {
  AddDayLogEntriesInput,
  DayLogEntry,
  DayLogFileInput,
  DayLogOrder,
  DayLogSheetRow,
} from '@innovic/shared';
import { addDayLogEntriesInputSchema, fmt12, hhmmToMin, parseTime } from '@innovic/shared';
import type { PickedFile } from './files';

/** A new row, not saved yet. `desc` is Working on. */
export interface Draft {
  key: number;
  start: string;
  stop: string;
  desc: string;
  order: DayLogOrder | null;
  /** Picked or pasted in Working On; sent on Save (ADR-341). */
  files: PickedFile[];
  /** The Start it was opened with (the previous Stop) — alone it is not "typed". */
  auto: string;
}

let nextKey = 1;

/** A new empty row; `start` prefills Start (the previous row's Stop). */
export function blankDraft(start = ''): Draft {
  return { key: nextKey++, start, stop: '', desc: '', order: null, files: [], auto: start };
}

/** The Start a new row gets: the given Stop when it is a time, else ''. */
export function startFrom(stop: string | null | undefined): string {
  const t = stop ? parseTime(stop) : null;
  return t ? fmt12(t) : '';
}

/** Saved entries in Start Time order (Sr No order). */
export function sortEntries<T extends Pick<DayLogEntry, 'fromTime'>>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => a.fromTime.localeCompare(b.fromTime));
}

/** The user has typed or picked something in this row (a prefilled Start
 *  alone does not count). */
export function isFilled(d: Draft): boolean {
  const start = d.start.trim() && d.start !== d.auto;
  return Boolean(start || d.stop.trim() || d.desc.trim() || d.order || d.files.length);
}

/** Minutes between two typed times, or null while either is not a time yet. */
export function spanMinutes(start: string, stop: string): number | null {
  const a = parseTime(start);
  const b = parseTime(stop);
  if (!a || !b) return null;
  const m = hhmmToMin(b) - hhmmToMin(a);
  return m > 0 ? m : null;
}

/** The batch body's row for a draft (times already checked by checkDrafts);
 *  `files` = its files once uploaded. */
export function toSheetRow(d: Draft, files: DayLogFileInput[] = []): DayLogSheetRow {
  return {
    startTime: parseTime(d.start) ?? '',
    stopTime: parseTime(d.stop) ?? '',
    description: d.desc.trim(),
    orderType: d.order?.type ?? null,
    orderId: d.order?.id ?? null,
    ...(files.length ? { files } : {}),
  };
}

/** The first row the shared rules refuse, as { index, text }; null = all fine. */
export function checkDrafts(
  date: string,
  rows: readonly Draft[],
): { index: number; text: string } | null {
  for (let i = 0; i < rows.length; i += 1) {
    const d = rows[i]!;
    // A file alone is not an entry: say so before anything else.
    if (d.files.length && !d.desc.trim()) return { index: i, text: 'Write what you worked on' };
    if (!parseTime(d.start))
      return { index: i, text: 'Start time is compulsory — type 930 or pick it.' };
    if (!parseTime(d.stop))
      return { index: i, text: 'Stop time is compulsory — type 1030 or pick it.' };
  }
  const body: AddDayLogEntriesInput = { date, rows: rows.map((d) => toSheetRow(d)) };
  const check = addDayLogEntriesInputSchema.safeParse(body);
  if (check.success) return null;
  const issue = check.error.issues[0];
  const index = typeof issue?.path[1] === 'number' ? issue.path[1] : 0;
  return { index, text: issue?.message ?? 'Check the row.' };
}

/** "Row 2: Stop must be after …" → { row: 2, text: "Stop must be after …" }. */
export function rowError(message: string): { row: number; text: string } | null {
  const m = /^Row (\d+):\s*(.*)$/s.exec(message);
  return m ? { row: Number(m[1]), text: m[2] ?? message } : null;
}

/** "10:30 AM–11:15 AM". */
export function spanText(from: string, to: string | null): string {
  return `${fmt12(from)}–${fmt12(to)}`;
}
