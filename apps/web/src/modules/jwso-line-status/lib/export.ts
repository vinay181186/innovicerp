// JWSO Line / Qty Status (ADR-333) and SO Line / Qty Status (ADR-358) — print
// (the report sheet, ADR-338) of what the page shows: the day table(s), or the two % Summary panels, or one
// day's lines. Every figure is the server's. No weekday text (owner 05-12).

import {
  type Company,
  columnAlign,
  type JwsoLineHead,
  type JwsoPctRow,
  type TableLayout,
} from '@innovic/shared';
import { fmtDate } from '@/lib/date';
import {
  groupInOrder,
  openReportSheet,
  type ReportFilter,
  type ReportSection,
  type ReportSheet,
} from '@/lib/print/report-sheet';
import { fmtQty } from '@/lib/qty-format';
import { reportFileName, shortRange } from '@/lib/report-file-name';
import { visibleColumnIds } from '@/lib/use-table-layout';
import {
  type DataTableColumn,
  type ExportColumn,
  exportLayoutInputs,
  selectExportColumns,
} from '@/ui/data';
import { cellText } from '@/ui/data/sort-filter/cell-text';
import type { LineRange } from './days';
import { JWSO_LINE_REPORT, type LineDay, type LineReport } from './line-report';

export function dayTitle(date: string, report: LineReport = JWSO_LINE_REPORT): string {
  return `${report.order} lines on ${fmtDate(date)}`;
}

export function rangeText(r: { from: string; to: string }): string {
  return `${fmtDate(r.from)} to ${fmtDate(r.to)}`;
}

/** File names of the days page and of one day: PDF and Excel (ADR-355). */
export const daysFileName = (r: LineRange, report: LineReport = JWSO_LINE_REPORT): string =>
  reportFileName(report.title, [
    shortRange(r.from, r.to),
    r.summary
      ? '% Summary'
      : r.table !== 'line' && (r.table === 'qty' ? 'Qty-wise' : 'Line and Qty-wise'),
  ]);
export const dayFileName = (date: string, report: LineReport = JWSO_LINE_REPORT): string =>
  reportFileName(report.title, [], date);

/** Sr No · Date · one figure per heading, under the same bands as on screen. */
function daySection(
  title: string,
  heads: readonly JwsoLineHead<string>[],
  days: readonly LineDay[],
  get: (d: LineDay) => Record<string, number>,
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
  days: readonly LineDay[],
  range: LineRange,
  pct: { date: string; lines: JwsoPctRow[]; qty: JwsoPctRow[] } | null,
  report: LineReport = JWSO_LINE_REPORT,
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
                `Line-wise · count of ${report.order} lines`,
                report.heads.line,
                days,
                (d) => d.lineWise,
              ),
            ]
          : []),
        ...(range.table !== 'line'
          ? [daySection('Qty-wise · pieces', report.heads.qty, days, (d) => d.qtyWise)]
          : []),
      ];
  return {
    title: report.title,
    fileName: daysFileName(range, report),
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
  days: readonly LineDay[],
  range: LineRange,
  pct: { date: string; lines: JwsoPctRow[]; qty: JwsoPctRow[] } | null,
  company: Company | null | undefined,
  report: LineReport = JWSO_LINE_REPORT,
): boolean {
  return openReportSheet(daysSheet(days, range, pct, report), company);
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
  /** The JWSO / SO of a row: its key and its number. */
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

/** One day's lines: the rows and columns on screen, under their customer and order. */
export function dayLinesReport<T>(
  d: DayLinesShown<T>,
  report: LineReport = JWSO_LINE_REPORT,
): ReportSheet {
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
    title: report.title,
    fileName: dayFileName(d.date, report),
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
export function printDay<T>(
  d: DayLinesShown<T>,
  company: Company | null | undefined,
  report: LineReport = JWSO_LINE_REPORT,
): boolean {
  return openReportSheet(dayLinesReport(d, report), company);
}
