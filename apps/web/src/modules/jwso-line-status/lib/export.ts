// JWSO Line / Qty Status (ADR-333) — print (the report sheet, ADR-338)
// of what the page shows: the day table(s), or the two % Summary panels, or one
// day's lines. Every figure is the server's. No weekday text (owner 05-12).

import {
  type Company,
  columnAlign,
  JWSO_LINE_WISE_HEADS,
  JWSO_QTY_WISE_HEADS,
  type JwsoLineHead,
  type JwsoLineStatusDay,
  type JwsoPctRow,
  QTY_DECIMALS,
  type TableLayout,
} from '@innovic/shared';
import { fmtDate } from '@/lib/date';
import { type ExcelCell, type ExcelSheet, postExportLog, writeWorkbook } from '@/lib/excel-export';
import {
  groupInOrder,
  openReportSheet,
  type ReportFilter,
  type ReportSection,
  type ReportSheet,
} from '@/lib/print/report-sheet';
import { fmtQty } from '@/lib/qty-format';
import { visibleColumnIds } from '@/lib/use-table-layout';
import {
  type DataTableColumn,
  type ExportColumn,
  exportCell,
  exportLayoutInputs,
  selectExportColumns,
} from '@/ui/data';
import { cellText } from '@/ui/data/sort-filter/cell-text';
import type { LineRange } from './days';

export const REPORT_TITLE = 'JWSO Line / Qty Status';

export function dayTitle(date: string): string {
  return `JWSO lines on ${fmtDate(date)}`;
}

export function rangeText(r: { from: string; to: string }): string {
  return `${fmtDate(r.from)} to ${fmtDate(r.to)}`;
}

/** Sr No · Date · one figure per heading, under the same bands as on screen. */
function daySection<K extends string>(
  title: string,
  heads: readonly JwsoLineHead<K>[],
  days: readonly JwsoLineStatusDay[],
  get: (d: JwsoLineStatusDay) => Record<K, number>,
): ReportSection {
  return {
    title,
    columns: [
      { label: 'Sr No', ctr: true, whole: true },
      { label: 'Date', ctr: true, whole: true },
      ...heads.map((h) => ({ label: h.label, group: h.block, ctr: true, whole: true })),
    ],
    parts: [
      {
        blocks: [
          {
            lines: days.map((d, i) => [
              [
                { text: String(i + 1) },
                { text: fmtDate(d.date) },
                ...heads.map((h) => {
                  const v = get(d)[h.key];
                  return { text: h.key === 'pctCompleted' ? `${v}%` : fmtQty(v, '0') };
                }),
              ],
            ]),
          },
        ],
      },
    ],
  };
}

function pctSection(
  title: string,
  unit: string,
  total: string,
  rows: readonly JwsoPctRow[],
): ReportSection {
  return {
    title,
    columns: [
      { label: `${unit} Head` },
      { label: unit, ctr: true, whole: true },
      { label: `% of ${total}`, ctr: true, whole: true },
    ],
    parts: [
      {
        blocks: [
          {
            lines: rows.map((r) => [
              [
                { text: r.label, bold: r.isTotal },
                { text: fmtQty(r.figure, '0'), bold: r.isTotal },
                { text: `${r.pct.toFixed(1)}%`, bold: r.isTotal },
              ],
            ]),
          },
        ],
      },
    ],
  };
}

/** The days page as shown: the day table(s), or the two % Summary panels. */
export function daysSheet(
  days: readonly JwsoLineStatusDay[],
  range: LineRange,
  pct: { date: string; lines: JwsoPctRow[]; qty: JwsoPctRow[] } | null,
): ReportSheet {
  const asOn = range.summary ? pct : null;
  const sections = asOn
    ? [
        pctSection('% Summary · Lines', 'Lines', 'Total Lines', asOn.lines),
        pctSection('% Summary · Qty', 'Qty', 'Order Qty', asOn.qty),
      ]
    : [
        ...(range.table !== 'qty'
          ? [
              daySection(
                'Line-wise · count of JWSO lines',
                JWSO_LINE_WISE_HEADS,
                days,
                (d) => d.lineWise,
              ),
            ]
          : []),
        ...(range.table !== 'line'
          ? [daySection('Qty-wise · pieces', JWSO_QTY_WISE_HEADS, days, (d) => d.qtyWise)]
          : []),
      ];
  return {
    title: REPORT_TITLE,
    fileName: `${REPORT_TITLE} ${range.from} to ${range.to}`,
    filters: [
      { label: 'From', value: fmtDate(range.from) },
      { label: 'To', value: fmtDate(range.to) },
      ...(asOn ? [{ label: 'As on', value: fmtDate(asOn.date) }] : []),
    ],
    count: asOn ? '% Summary' : `${days.length} day${days.length === 1 ? '' : 's'}`,
    sections,
    portrait: !!asOn,
  };
}

/** Opens the days page in the Preview box. False when the print could not open. */
export function printDays(
  days: readonly JwsoLineStatusDay[],
  range: LineRange,
  pct: { date: string; lines: JwsoPctRow[]; qty: JwsoPctRow[] } | null,
  company: Company | null | undefined,
): boolean {
  return openReportSheet(daysSheet(days, range, pct), company);
}

/* ---------- one day's lines: exactly what the table shows (ADR-336) ---------- */

/** What the day page's buttons write: the rows on screen, in the columns the
 *  user has on (Columns ▾), with the filters in words. */
export interface DayLinesShown<T> {
  date: string;
  /** "36 of 173 lines · Customer: SMS India Private Limited". */
  sub: string;
  columns: ExportColumn<T>[];
  rows: readonly T[];
  /** Text of a column whose sort value is not what the sheet shows
   *  (Item Code as CODE/REV), by column id. */
  textOf: Readonly<Record<string, (r: T) => string>>;
  /** What only the print needs: filters, heading rows, bands. */
  print: DayLinesPrint<T>;
}

export interface DayLinesPrint<T> {
  /** The filters that are on, after the date. */
  filters: readonly ReportFilter[];
  /** "36 of 173 lines". */
  count: string;
  /** The band of a column, by id ("Plan"). */
  bandOf: Readonly<Record<string, string>>;
  /** Figures still short, red on screen: bold on paper. */
  isShort: (r: T, columnId: string) => boolean;
  /** The JWSO of a row: its key and its number. */
  jwso: (r: T) => { id: string; code: string };
}

/** Columns that print as heading rows (customer, JWSO) instead of boxes; the
 *  row number goes with them. */
const HEADING_IDS = new Set(['sr_no', 'so_no', 'created_on', 'customer', 'created_by']);

/** The columns on screen, in their order — the rule of every list Export. */
export function shownColumns<T>(
  columns: DataTableColumn<T>[],
  defaultHidden: string[],
  saved: TableLayout | null | undefined,
): ExportColumn<T>[] {
  const { ids, defaults } = exportLayoutInputs(columns, defaultHidden);
  return selectExportColumns(columns, visibleColumnIds(saved, ids, defaults));
}

/** One day's lines: the rows and columns on screen, under their customer and JWSO. */
export function dayLinesReport<T>(d: DayLinesShown<T>): ReportSheet {
  const textOf = (c: ExportColumn<T>, r: T, ri: number): string => {
    const own = d.textOf[c.id]?.(r);
    if (own !== undefined) return own;
    // A qty as on screen: never 1.1999999999999997, and grouped like the Total.
    const v = c.col.kind === 'num' ? c.col.exportValue?.(r) : undefined;
    return (typeof v === 'number' ? fmtQty(v, '0') : cellText(c.col, r, ri)) || '—';
  };
  const boxes = d.columns.filter((c) => !HEADING_IDS.has(c.id));
  const shown = (id: string): ExportColumn<T> | undefined => d.columns.find((c) => c.id === id);
  const customer = shown('customer');
  const facts = ['created_on', 'created_by'].flatMap((id) => shown(id) ?? []);
  const customers = groupInOrder(d.rows, (r) => (customer ? textOf(customer, r, 0) : ''));
  const many = customers.length > 1;
  const total = (rows: readonly T[]): string[] =>
    boxes.map(({ col }) =>
      typeof col.total === 'function' ? String(col.total([...rows]) ?? '') : '',
    );
  return {
    title: REPORT_TITLE,
    fileName: `${REPORT_TITLE} ${d.date}`,
    filters: [{ label: 'Date', value: fmtDate(d.date) }, ...d.print.filters],
    count: d.print.count,
    sections: [
      {
        columns: boxes.map(({ id, col, header }) => ({
          label: header,
          group: d.print.bandOf[id],
          // ADR-280: the one alignment rule, as on screen.
          ctr:
            columnAlign({
              heading: header,
              numeric: col.kind === 'num',
              fixed: col.kind === 'badge' || col.kind === 'date',
            }) !== 'left',
          whole: col.kind === 'num' || col.kind === 'badge' || col.kind === 'date',
        })),
        parts: customers.map((own) => {
          const name = customer ? textOf(customer, own[0]!, 0) : undefined;
          return {
            title: name,
            blocks: groupInOrder(own, (r) => d.print.jwso(r).id).map((jw) => ({
              heading: {
                title: d.print.jwso(jw[0]!).code,
                facts: facts.map((c) => `${c.header} ${textOf(c, jw[0]!, 0)}`),
              },
              lines: jw.map((r) => [
                boxes.map((c) => ({
                  text: textOf(c, r, 0),
                  bold: c.id === 'item_code' || d.print.isShort(r, c.id),
                })),
              ]),
            })),
            total: many ? { label: `Total — ${name}`, cells: total(own) } : undefined,
          };
        }),
        total: { label: many ? 'Grand Total' : 'Total', cells: total(d.rows) },
      },
    ],
  };
}

/** Opens the day's lines in the Preview box. False when it could not open. */
export function printDay<T>(d: DayLinesShown<T>, company: Company | null | undefined): boolean {
  return openReportSheet(dayLinesReport(d), company);
}

/** 2.3 − 1.1 is 1.2, not 1.1999999999999997. */
const roundQty = (n: number): number => Number(n.toFixed(QTY_DECIMALS));

/** The same rows and columns as one Excel sheet, with the Total row. */
export function dayLinesSheet<T>(d: DayLinesShown<T>): ExcelSheet {
  const rows = d.rows.map((r, i) =>
    d.columns.map((c): ExcelCell => {
      const own = d.textOf[c.id]?.(r);
      if (own === undefined) {
        const v = exportCell(c, r, i);
        return typeof v === 'number' ? roundQty(v) : v;
      }
      return own === '—' ? null : own; // an empty cell, not a dash
    }),
  );
  const total = d.columns.map((c, i): ExcelCell => {
    if (i === 0) return 'Total';
    if (typeof c.col.total !== 'function') return null;
    return roundQty(rows.reduce((n, r) => n + (typeof r[i] === 'number' ? r[i] : 0), 0));
  });
  return {
    name: 'JWSO lines',
    title: [dayTitle(d.date), d.sub],
    header: d.columns.map((c) => c.header),
    rows: [...rows, total],
  };
}

/** Saves the Excel file. False when the user cancelled Save As. */
export async function exportDayExcel<T>(d: DayLinesShown<T>): Promise<boolean> {
  if ((await writeWorkbook(`JWSO lines ${d.date}`, [dayLinesSheet(d)])) === null) return false;
  void postExportLog({
    listTitle: REPORT_TITLE,
    rowCount: d.rows.length,
    filterSummary: `${fmtDate(d.date)} · ${d.sub}`.slice(0, 500),
  });
  return true;
}
