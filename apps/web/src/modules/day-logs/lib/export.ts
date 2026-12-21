// Day Log → CSV / Excel, and the table models the print reuses, so the
// screen's export, its print and its file carry the same columns.
//
// CSV goes through the reports module's rowsToCsv / downloadCsv; Excel loads
// SheetJS (xlsx, the existing dependency) only when asked, as op-log does.

import type {
  DayLogDetail,
  DayLogFile,
  DayLogPendingRow,
  DayLogPersonDay,
  DayLogPersonDayEntry,
  TeamDayLogRow,
} from '@innovic/shared';
import { fmt12, fmtDuration } from '@innovic/shared';
import type * as Xlsx from 'xlsx';
import { downloadCsv, rowsToCsv } from '@/modules/reports/lib/csv';
import { fmtDate } from '@/lib/date';
import { dayLogFileHref } from './files';
import { istStamp, weekday } from './format';
import { sortEntries } from './sheet';
import { postExportLog } from '@/lib/excel-export';

export interface ExportTable {
  /** Column keys deliberately avoid a `status` / `type` suffix: rowsToCsv
   *  re-labels such columns as report codes. */
  columns: { key: string; label: string }[];
  rows: Record<string, string>[];
  /** Excel only: row by row, a cell's link by column key. */
  links?: Record<string, string>[];
}

/** The table with File 1, File 2 … at the end, as many as its fullest row needs
 *  (none without files). A CSV holds the names; Excel links each (ADR-341).
 *  `files`: each row's, in row order. */
function withFiles(t: ExportTable, files: readonly (readonly DayLogFile[])[]): ExportTable {
  const most = Math.max(0, ...files.map((f) => f.length));
  const byColumn = (list: readonly DayLogFile[], value: (f: DayLogFile) => string) =>
    Object.fromEntries(list.map((f, i) => [`file_${i + 1}`, value(f)]));
  return {
    columns: [
      ...t.columns,
      ...Array.from({ length: most }, (_, i) => ({ key: `file_${i + 1}`, label: `File ${i + 1}` })),
    ],
    rows: t.rows.map((r, i) => ({ ...r, ...byColumn(files[i] ?? [], (f) => f.fileName) })),
    links: files.map((list) => byColumn(list, dayLogFileHref)),
  };
}

/** My Day Log: Sr No · Log Date · Log Time · Start Time · Stop Time · Working
 *  Hours · SO / JWSO · Working On (full text, never cut). */
export const DAY_COLUMNS = [
  { key: 'sr_no', label: 'Sr No' },
  { key: 'log_date', label: 'Log Date' },
  { key: 'log_time', label: 'Log Time' },
  { key: 'start_time', label: 'Start Time' },
  { key: 'stop_time', label: 'Stop Time' },
  { key: 'work_hours', label: 'Working Hours' },
  { key: 'order_code', label: 'SO / JWSO' },
  { key: 'work', label: 'Working On' },
];

/** Column keys the print centres (numbers, dates, times); the rest print left. */
export const DAY_CENTRE_KEYS = [
  'sr_no',
  'log_date',
  'log_time',
  'start_time',
  'stop_time',
  'work_hours',
] as const;

/** What the print reads: the eight columns, never the files'. */
export function dayPrintTable(day: DayLogDetail): ExportTable {
  const rows = sortEntries(day.entries).map((e, i) => ({
    sr_no: String(i + 1),
    log_date: istStamp(e.loggedAt).date,
    log_time: istStamp(e.loggedAt).time,
    start_time: fmt12(e.fromTime),
    stop_time: e.toTime ? fmt12(e.toTime) : '',
    work_hours: fmtDuration(e.minutes),
    order_code: e.order?.code ?? '',
    work: e.description,
  }));
  return { columns: DAY_COLUMNS, rows };
}

/** My Day Log's CSV / Excel: the print's columns, then the files. */
export function dayTable(day: DayLogDetail): ExportTable {
  const files = sortEntries(day.entries).map((e) => e.files);
  return withFiles(dayPrintTable(day), files);
}

/** Team Day Logs › a person, one day: Sr No · Log Date · Log Time · Start Time ·
 *  Stop Time · Working Hours · (Super Admin: Entry Rev No · Entry Rev Date · Entry
 *  Rev Time ·) SO / JWSO · Working On. `entries` = the ones shown, in order. */
export function personDayTable(
  p: DayLogPersonDay,
  entries: readonly DayLogPersonDayEntry[],
): ExportTable {
  const rev = p.isSuperAdmin
    ? [
        { key: 'entry_rev_no', label: 'Entry Rev No' },
        { key: 'entry_rev_date', label: 'Entry Rev Date' },
        { key: 'entry_rev_time', label: 'Entry Rev Time' },
      ]
    : [];
  const revAt = DAY_COLUMNS.findIndex((c) => c.key === 'order_code');
  const columns = [...DAY_COLUMNS.slice(0, revAt), ...rev, ...DAY_COLUMNS.slice(revAt)];
  const rows = entries.map((e) => {
    const at = e.entryRevNo ? istStamp(e.entryRevisedAt) : null;
    return {
      sr_no: String(e.srNo),
      log_date: istStamp(e.loggedAt).date,
      log_time: istStamp(e.loggedAt).time,
      start_time: fmt12(e.fromTime),
      stop_time: e.toTime ? fmt12(e.toTime) : '',
      work_hours: fmtDuration(e.minutes),
      entry_rev_no: e.entryRevNo === null ? '' : String(e.entryRevNo),
      entry_rev_date: at?.date ?? '',
      entry_rev_time: at?.time ?? '',
      order_code: e.order?.code ?? '',
      work: e.description,
    };
  });
  const files = entries.map((e) => e.files);
  return withFiles({ columns, rows }, files);
}

/** Team Day Logs: User · First start · Last stop · Working hours · Entries
 *  (the screen's columns — no Now / Late, owner 2026-10-30). */
export const TEAM_COLUMNS = [
  { key: 'user', label: 'User' },
  { key: 'first_start', label: 'First start' },
  { key: 'last_stop', label: 'Last stop' },
  { key: 'work_hours', label: 'Working hours' },
  { key: 'entries', label: 'Entries' },
];

export function teamTable(rows: readonly TeamDayLogRow[]): ExportTable {
  return {
    columns: TEAM_COLUMNS,
    rows: rows.map((r) => ({
      user: r.userName,
      first_start: r.firstStart ? fmt12(r.firstStart) : '',
      last_stop: r.lastStop ? fmt12(r.lastStop) : '',
      work_hours: fmtDuration(r.workMin),
      entries: String(r.entryCount),
    })),
  };
}

/** Pending Entries' Reply Status: one wording for the screen, print and file. */
export function replyStateText(r: DayLogPendingRow): string {
  if (r.replyCount === 0) return 'Not replied';
  return r.unseenCount > 0 ? 'Replied · Not seen' : 'Replied · Seen';
}

/** Pending Entries: one row per person + date, in the server's order (oldest first). */
export function pendingTable(rows: readonly DayLogPendingRow[]): ExportTable {
  return {
    columns: [
      { key: 'sr_no', label: 'Sr No' },
      { key: 'user', label: 'User' },
      { key: 'dept', label: 'Department' },
      { key: 'pending_date', label: 'Pending Date' },
      { key: 'week_day', label: 'Day' },
      { key: 'days_pending', label: 'Days Pending' },
      { key: 'task_no', label: 'Task No.' },
      { key: 'reply_state', label: 'Reply Status' },
    ],
    rows: rows.map((r, i) => ({
      sr_no: String(i + 1),
      user: r.userName,
      dept: r.deptLabel ?? '',
      pending_date: fmtDate(r.date),
      week_day: weekday(r.date),
      days_pending: String(r.daysPending),
      task_no: r.taskCode ?? '',
      reply_state: replyStateText(r),
    })),
  };
}

/** "User 1" → "user-1" for a file name. */
export function fileSlug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'user'
  );
}

/** A filtered file says so: in its name, in the Activity Log and, in Excel, on
 *  a line above the headings (a CSV stays plain rows). ADR-336. */
const fileBase = (baseName: string, filter: string): string =>
  filter ? `${baseName}-filtered` : baseName;
const logExport = (t: ExportTable, baseName: string, filter: string): void =>
  void postExportLog({
    listTitle: `Day Log · ${baseName}`,
    rowCount: t.rows.length,
    ...(filter ? { filterSummary: filter.slice(0, 500) } : {}),
  });

export function exportCsv(t: ExportTable, baseName: string, filter = ''): void {
  const cols = t.columns.map((c) => ({ ...c, type: 'text' as const }));
  downloadCsv(`${fileBase(baseName, filter)}.csv`, rowsToCsv(cols, t.rows));
  logExport(t, baseName, filter);
}

/** The Excel sheet: the Filter line if any, the headings, the rows and the links. */
export function buildWorksheet(XLSX: typeof Xlsx, t: ExportTable, filter: string): Xlsx.WorkSheet {
  const data = t.rows.map((r) => Object.fromEntries(t.columns.map((c) => [c.label, r[c.key]])));
  const ws = XLSX.utils.aoa_to_sheet(filter ? [[`Filter: ${filter}`], []] : []);
  const headRow = filter ? 2 : 0;
  XLSX.utils.sheet_add_json(ws, data, {
    header: t.columns.map((c) => c.label),
    origin: { r: headRow, c: 0 },
  });
  t.links?.forEach((row, i) =>
    t.columns.forEach(({ key }, c) => {
      const href = row[key];
      const cell = ws[XLSX.utils.encode_cell({ r: headRow + 1 + i, c })] as
        | Xlsx.CellObject
        | undefined;
      if (href && cell) cell.l = { Target: href };
    }),
  );
  return ws;
}

export async function exportXlsx(
  t: ExportTable,
  baseName: string,
  sheet: string,
  filter = '',
): Promise<void> {
  const XLSX = await import('xlsx');
  const ws = buildWorksheet(XLSX, t, filter);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheet);
  XLSX.writeFile(wb, `${fileBase(baseName, filter)}.xlsx`);
  logExport(t, baseName, filter);
}
