// JWSO / SO Line / Qty Status — Excel: the table(s) on screen, as they look
// (ADR-339): the day tables or the % Summary, and one day's lines. The columns
// and the band are the screen's own; ui/data/excel-look.ts draws them.

import type { JwsoLineRow, JwsoPctRow, TableLayout } from '@innovic/shared';
import { fmtDate, fmtDateTime } from '@/lib/date';
import { postExportLog } from '@/lib/excel-export';
import type { ReportFilter } from '@/lib/print/report-sheet';
import { visibleColumnIds } from '@/lib/use-table-layout';
import type { DataTableColumn } from '@/ui/data';
import type { DataTableHeadGroup } from '@/ui/data/data-table-types';
import { type LookSheet, type LookTable, exportLook, lookSheet } from '@/ui/data/excel-look';
import { exportLayoutInputs } from '@/ui/data/list-export';
import { dayFigureColumns, pctColumns } from '../components/columns';
import { type LineRange, TABLE_OPTIONS, headBand, headBlocks } from './days';
import { dayFileName, daysFileName, dayTitle, rangeText } from './export';
import { JWSO_LINE_REPORT, type LineDay, type LineReport } from './line-report';

/** The band colours of jwso-line-status.css. */
const BAND_COLOR: Record<string, string> = {
  'jls-band-plan': '--blue',
  'jls-band-rm': '--amber2',
  'jls-band-rc': '--purple2',
  'jls-band-prod': '--teal2',
  'jls-band-disp': '--text3',
};
const bandColor = (g: DataTableHeadGroup): string =>
  (g.className ?? '').split(' ').flatMap((c) => BAND_COLOR[c] ?? [])[0] ?? '--blue2';

const CLASSES = {
  'jls-red': { color: '--red2', bold: true },
  'jls-short': { color: '--orange2' },
};

/** The user's saved Columns ▾ of a table. */
type Layout = TableLayout | null | undefined;

/** The columns on screen in the user's order, each under its band. The table
 *  itself draws the blue link of the column that opens the row: named here. */
function shownTable<T>(
  columns: DataTableColumn<T>[],
  band: readonly DataTableHeadGroup[],
  layout: Layout,
  defaultHidden: string[] = [],
): Pick<LookTable<T, never>, 'columns' | 'band' | 'classes' | 'ruleClass'> {
  const bands = band.flatMap((g) => {
    const one = { label: typeof g.label === 'string' ? g.label : '', color: bandColor(g) };
    return Array.from({ length: g.span }, () => one);
  });
  const { ids, defaults } = exportLayoutInputs(columns, defaultHidden);
  const shown = visibleColumnIds(layout, ids, defaults).map((id) => ids.indexOf(id));
  return {
    columns: shown.map((i) => {
      const c = columns[i]!;
      return c.opensRow ? { ...c, className: `${c.className ?? ''} dt-open` } : c;
    }),
    band: band.length > 0 ? shown.map((i) => bands[i]) : undefined,
    classes: CLASSES,
    ruleClass: 'jls-grp',
  };
}

/* ---------- The days page ---------- */

export interface DaysLook {
  /** Left out = JWSO. */
  report?: LineReport;
  range: LineRange;
  days: LineDay[];
  /** The latest day's % Summary. */
  pct: { date: string; lines: JwsoPctRow[]; qty: JwsoPctRow[] } | null;
  layoutOf: (tableKey: string) => Layout;
  /** When today's live figures were read; null when today is not in the range. */
  readAt: string | null;
}

/** The sheets of the days page: the table(s) picked, or the two % panels. */
export function daysLooks(d: DaysLook): LookSheet[] {
  const { range, pct, report = JWSO_LINE_REPORT } = d;
  const { heads, tableKeys } = report;
  const when = [
    { label: 'From', value: fmtDate(range.from) },
    { label: 'To', value: fmtDate(range.to) },
  ];
  if (range.summary && pct) {
    const panel = (unit: 'Lines' | 'Qty', of: string, key: string, rows: JwsoPctRow[]) =>
      lookSheet<JwsoPctRow, never>({
        ...shownTable(pctColumns(unit, of), [], d.layoutOf(key)),
        sheet: `% Summary ${unit}`,
        title: report.title,
        facts: [
          { label: '', value: `% Summary · ${unit}` },
          { label: 'As on', value: fmtDate(pct.date) },
        ],
        rows,
        strong: (r) => r.isTotal,
      });
    return [
      panel('Lines', 'Total Lines', tableKeys.pctLines, pct.lines),
      panel('Qty', 'Order Qty', tableKeys.pctQty, pct.qty),
    ];
  }
  const table = (
    name: string,
    unit: string,
    columns: DataTableColumn<LineDay>[],
    band: DataTableHeadGroup[],
    key: string,
  ) =>
    lookSheet<LineDay, never>({
      ...shownTable(columns, band, d.layoutOf(key)),
      sheet: name,
      title: report.title,
      facts: [
        { label: name, value: unit },
        ...when,
        ...(d.readAt ? [{ label: 'As on', value: fmtDateTime(d.readAt) }] : []),
        { label: '', value: `${d.days.length} day${d.days.length === 1 ? '' : 's'}` },
      ],
      rows: d.days,
      strong: (_r, i) => i === 0, // the newest day
      endsGroup: () => true,
    });
  return [
    ...(range.table !== 'qty'
      ? [
          table(
            'Line-wise',
            `count of ${report.order} lines`,
            dayFigureColumns(heads.line, (x) => x.lineWise),
            headBand(2, headBlocks(heads.line)),
            tableKeys.lineDays,
          ),
        ]
      : []),
    ...(range.table !== 'line'
      ? [
          table(
            'Qty-wise',
            'pieces',
            dayFigureColumns(heads.qty, (x) => x.qtyWise),
            headBand(2, headBlocks(heads.qty)),
            tableKeys.qtyDays,
          ),
        ]
      : []),
  ];
}

/** Saves the days page as Excel. A cancelled Save box writes no log. */
export async function exportDaysExcel(d: DaysLook): Promise<void> {
  const { range, report = JWSO_LINE_REPORT } = d;
  if ((await exportLook(daysFileName(range, report), daysLooks(d))) === null) return;
  const table = TABLE_OPTIONS.find((o) => o.value === range.table)?.label ?? '';
  void postExportLog({
    listTitle: report.title,
    rowCount: d.days.length,
    filterSummary: `${rangeText(range)} · ${range.summary ? '% Summary' : table}`,
  });
}

/* ---------- One day's lines ---------- */

export interface DayLook {
  /** Left out = JWSO. */
  report?: LineReport;
  date: string;
  /** The table's columns, band and first hidden columns, as given to it. */
  columns: DataTableColumn<JwsoLineRow>[];
  band: readonly DataTableHeadGroup[];
  defaultHidden: string[];
  /** The user's saved Columns ▾. */
  layout: Layout;
  /** The rows on screen, in their order. */
  rows: JwsoLineRow[];
  filters: readonly ReportFilter[];
  /** "36 of 173 lines". */
  count: string;
  /** When today's live figures were read; null on a past day (a saved copy). */
  readAt: string | null;
}

export function dayLook(d: DayLook): LookTable<JwsoLineRow, never> {
  const { report = JWSO_LINE_REPORT } = d;
  const table = shownTable(d.columns, d.band, d.layout, d.defaultHidden);
  return {
    ...table,
    sheet: `${report.order} lines`,
    title: dayTitle(d.date, report),
    facts: [
      ...d.filters,
      ...(d.readAt ? [{ label: 'As on', value: fmtDateTime(d.readAt) }] : []),
      { label: '', value: d.count },
    ],
    // As on screen: "Total" stands in the first column.
    columns: table.columns.map((c, at) => (at === 0 ? { ...c, total: 'Total' } : c)),
    rows: d.rows,
  };
}

/** Saves the Excel file. A cancelled Save box writes no log. */
export async function exportDayExcel(d: DayLook, words: string): Promise<void> {
  const { report = JWSO_LINE_REPORT } = d;
  const saved = await exportLook(dayFileName(d.date, report), [lookSheet(dayLook(d))]);
  if (saved === null) return;
  void postExportLog({
    listTitle: report.title,
    rowCount: d.rows.length,
    filterSummary: `${fmtDate(d.date)} · ${words}`.slice(0, 500),
  });
}
