// JWSO Line / Qty Status (ADR-333) — print (the Innovic Sheet, sheet-print.ts)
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
import { fmtDate, fmtDateTime } from '@/lib/date';
import { type ExcelCell, type ExcelSheet, postExportLog, writeWorkbook } from '@/lib/excel-export';
import { buildDocCompany } from '@/lib/print/company';
import { esc } from '@/lib/print/doc-print';
import {
  openSheetHtmlWindow,
  SHEET_LANDSCAPE_STYLE,
  sheetLetterheadHtml,
} from '@/lib/print/sheet-print';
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

const PRINT_STYLE = `
  table.jls{width:100%;border-collapse:collapse;font-size:7.5pt}
  table.jls th,table.jls td{border:1px solid var(--paper-rule);padding:0.8mm 1.2mm;vertical-align:top;text-align:left}
  table.jls th{font-family:var(--f-label);font-weight:700;background:var(--paper-band)}
  table.jls .ctr{text-align:center;font-variant-numeric:tabular-nums}
  table.jls tr.tot td{font-weight:700}
  h3.jls-h{font-size:10pt;margin:4mm 0 1.5mm}
  p.jls-foot{margin:2mm 0 0;font-size:8.5pt}
`;

function sheet(
  company: Company | null | undefined,
  title: string,
  sub: string,
  body: string,
): string {
  const letterhead = sheetLetterheadHtml({ name: buildDocCompany(company).name, title });
  return `<article class="sheet">${letterhead}
    <p class="jls-foot">${esc(sub)}</p>
    ${body}
    <p class="jls-foot">Printed ${esc(fmtDateTime(new Date().toISOString()))} · Innovic ERP</p>
  </article>`;
}

function dayTable<K extends string>(
  heading: string,
  heads: readonly JwsoLineHead<K>[],
  days: readonly JwsoLineStatusDay[],
  get: (d: JwsoLineStatusDay) => Record<K, number>,
): string {
  const head = `<tr><th class="ctr">Sr No</th><th class="ctr">Date</th>${heads
    .map((h) => `<th class="ctr">${esc(h.label)}</th>`)
    .join('')}</tr>`;
  const body = days
    .map(
      (d, i) =>
        `<tr><td class="ctr">${i + 1}</td><td class="ctr">${esc(fmtDate(d.date))}</td>${heads
          .map((h) => {
            const v = get(d)[h.key];
            return `<td class="ctr">${esc(h.key === 'pctCompleted' ? `${v}%` : fmtQty(v, '0'))}</td>`;
          })
          .join('')}</tr>`,
    )
    .join('');
  return `<h3 class="jls-h">${esc(heading)}</h3><table class="jls"><tbody>${head}${body}</tbody></table>`;
}

function pctTable(
  heading: string,
  unit: string,
  total: string,
  rows: readonly JwsoPctRow[],
): string {
  const body = rows
    .map(
      (r) =>
        `<tr${r.isTotal ? ' class="tot"' : ''}><td>${esc(r.label)}</td><td class="ctr">${esc(fmtQty(r.figure, '0'))}</td><td class="ctr">${esc(r.pct.toFixed(1))}%</td></tr>`,
    )
    .join('');
  return `<h3 class="jls-h">${esc(heading)}</h3><table class="jls"><tbody><tr><th>${esc(unit)} Head</th><th class="ctr">${esc(unit)}</th><th class="ctr">% of ${esc(total)}</th></tr>${body}</tbody></table>`;
}

/** The days page as shown. False when the print could not open. */
export function printDays(
  days: readonly JwsoLineStatusDay[],
  range: LineRange,
  pct: { date: string; lines: JwsoPctRow[]; qty: JwsoPctRow[] } | null,
  company: Company | null | undefined,
): boolean {
  let body: string;
  if (range.summary && pct) {
    body =
      pctTable(
        `% Summary · Lines · as on ${fmtDate(pct.date)}`,
        'Lines',
        'Total Lines',
        pct.lines,
      ) + pctTable(`% Summary · Qty · as on ${fmtDate(pct.date)}`, 'Qty', 'Order Qty', pct.qty);
  } else {
    const n = `${days.length} day${days.length === 1 ? '' : 's'}`;
    body =
      (range.table !== 'qty'
        ? dayTable(
            `Line-wise · count of JWSO lines · ${n}`,
            JWSO_LINE_WISE_HEADS,
            days,
            (d) => d.lineWise,
          )
        : '') +
      (range.table !== 'line'
        ? dayTable(`Qty-wise · pieces · ${n}`, JWSO_QTY_WISE_HEADS, days, (d) => d.qtyWise)
        : '');
  }
  const html = sheet(company, REPORT_TITLE, rangeText(range), body);
  const name = `${REPORT_TITLE} ${range.from} to ${range.to}`;
  return openSheetHtmlWindow(name, html, PRINT_STYLE, undefined, name);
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
}

/** The columns on screen, in their order — the rule of every list Export. */
export function shownColumns<T>(
  columns: DataTableColumn<T>[],
  defaultHidden: string[],
  saved: TableLayout | null | undefined,
): ExportColumn<T>[] {
  const { ids, defaults } = exportLayoutInputs(columns, defaultHidden);
  return selectExportColumns(columns, visibleColumnIds(saved, ids, defaults));
}

const LINES_STYLE = `
  table.doc{table-layout:fixed;font-size:7.5pt}
  table.doc > tbody > tr > td{padding:.8mm 1mm;overflow-wrap:anywhere}
  table.doc > tbody > tr.hd > td{font-family:var(--f-label);font-weight:700;background:var(--paper-band)}
  table.doc > tbody > tr.sub > td{border:0;padding:1.5mm 0;font-size:9pt}
  table.doc > tbody > tr.tot > td{font-weight:700}
  table.doc .ctr{text-align:center;font-variant-numeric:tabular-nums}
  ${SHEET_LANDSCAPE_STYLE}
`;

/** Longest text a column is widened for; longer words wrap inside the cell. */
const MAX_CHARS = 24;
const longestWord = (t: string): number => Math.max(0, ...t.split(/\s+/).map((w) => w.length));

/** The sheet as HTML: A4 on its side, headings and "Page 1 of 3" on every page. */
export function dayLinesHtml<T>(
  d: DayLinesShown<T>,
  company: Company | null | undefined,
  now: Date = new Date(),
): string {
  const cols = d.columns;
  // ADR-280: the one alignment rule, as on screen.
  const ctr = cols.map(
    ({ col, header }) =>
      columnAlign({
        heading: header,
        numeric: col.kind === 'num',
        fixed: col.kind === 'badge' || col.kind === 'date',
      }) !== 'left',
  );
  const cell = (tag: string, i: number): string => `<td${ctr[i] ? ' class="ctr"' : ''}>${tag}</td>`;
  const body = d.rows.map((r, ri) =>
    cols.map((c) => {
      const own = d.textOf[c.id]?.(r);
      if (own !== undefined) return own;
      // A qty as on screen: never 1.1999999999999997, and grouped like the Total.
      const v = c.col.kind === 'num' ? c.col.exportValue?.(r) : undefined;
      return typeof v === 'number' ? fmtQty(v, '0') : (cellText(c.col, r, ri) ?? '');
    }),
  );
  // Fixed widths from the text, so every page of a long list lines up.
  const chars = cols.map(
    (c, i) =>
      2 +
      Math.max(
        longestWord(c.header) + 1,
        i === 0 ? 'Total'.length + 1 : 0,
        ...body.map((b) => Math.min(MAX_CHARS, (b[i] ?? '').length)),
      ),
  );
  const all = chars.reduce((a, b) => a + b, 0);
  const grid = chars.map((n) => `<col style="width:${((n / all) * 100).toFixed(2)}%">`).join('');
  const head = `<tr class="hd" data-head-for="cols" data-keep-next>${cols
    .map((c, i) => cell(esc(c.header), i))
    .join('')}</tr>`;
  const rows = body
    .map((b) => `<tr data-carry-head="cols">${b.map((t, i) => cell(esc(t), i)).join('')}</tr>`)
    .join('');
  const total = `<tr class="tot" data-carry-head="cols">${cols
    .map(({ col }, i) => {
      const t = i === 0 ? 'Total' : typeof col.total === 'function' ? col.total([...d.rows]) : '';
      return cell(esc(String(t ?? '')), i);
    })
    .join('')}</tr>`;
  const n = cols.length;
  const letterhead = sheetLetterheadHtml({
    name: buildDocCompany(company).name,
    title: dayTitle(d.date),
  });
  const foot = `${REPORT_TITLE} · Printed ${fmtDateTime(now.toISOString())} · Innovic ERP`;
  return `<article class="sheet" data-landscape data-page-foot="${esc(foot)}">
    <table class="doc">
      <colgroup>${grid}</colgroup>
      <thead><tr><th class="lh" colspan="${n}">${letterhead}</th></tr></thead>
      <tfoot><tr><td class="pgfoot" colspan="${n}"><div></div></td></tr></tfoot>
      <tbody><tr class="sub" data-keep-next><td colspan="${n}">${esc(d.sub)}</td></tr>${head}${rows}${total}</tbody>
    </table>
  </article>`;
}

/** Opens the day's lines in the Preview box. False when it could not open. */
export function printDay<T>(d: DayLinesShown<T>, company: Company | null | undefined): boolean {
  const name = `${REPORT_TITLE} ${d.date}`;
  return openSheetHtmlWindow(name, dayLinesHtml(d, company), LINES_STYLE, undefined, name);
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
