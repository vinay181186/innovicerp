// SO / JWSO status by day (ADR-325) — Excel and print. Both write exactly what
// the screen shows: the server's figures, "—" / an empty cell where no copy was
// saved (never 0). Print is the Innovic Sheet (sheet-print.ts), as Day Log.

import {
  type Company,
  type OrderStatusFigures,
  type OrderStatusRow,
  type OrderStatusSummary,
  type SoJwsoStatusDayDetail,
  ORDER_STATUS_FIGURE_KEYS,
  ORDER_STATUS_FIGURE_LABELS,
} from '@innovic/shared';
import { fmtDate, fmtDateTime } from '@/lib/date';
import { type ExcelCell, postExportLog, writeWorkbook } from '@/lib/excel-export';
import { buildDocCompany } from '@/lib/print/company';
import { fmtQty } from '@/lib/qty-format';
import { esc } from '@/lib/print/doc-print';
import { openSheetHtmlWindow, sheetLetterheadHtml } from '@/lib/print/sheet-print';
import type { TableView } from '@/ui/data';
import {
  type DayRow,
  type DaysRange,
  type ShowKind,
  dateWithDay,
  figureText,
  figureValue,
  sourceNote,
  sumFigure,
  weekdayShort,
} from './days';

export const REPORT_TITLE = 'SO / JWSO Status';
const FIG_HEADS = ORDER_STATUS_FIGURE_KEYS.map((k) => ORDER_STATUS_FIGURE_LABELS[k]);

/** " · SO only" / " · JWSO only" — nothing when both are shown. */
function showText(show: ShowKind): string {
  return show === 'all' ? '' : ` · ${show} only`;
}

export function rangeText(r: DaysRange): string {
  return `${fmtDate(r.from)} to ${fmtDate(r.to)} · ${r.mode === 'weekEnd' ? 'Week end only' : 'Every day'}${showText(r.show)}`;
}

export function dayTitle(date: string): string {
  return `SO / JWSO status on ${weekdayShort(date)} ${fmtDate(date)}`;
}

const figCells = (f: OrderStatusFigures | null): ExcelCell[] =>
  ORDER_STATUS_FIGURE_KEYS.map((k) => figureValue(f, k));

/* ---------- Excel ---------- */

/** The days list → one sheet "SO JWSO by day". False when the user cancelled. */
export async function exportDaysExcel(rows: readonly DayRow[], range: DaysRange): Promise<boolean> {
  const data: ExcelCell[][] = rows.map((r) => [
    dateWithDay(r.date),
    r.kind,
    r.summary?.orders ?? null,
    ...figCells(r.summary),
  ]);
  const saved = await writeWorkbook(REPORT_TITLE, [
    {
      name: 'SO JWSO by day',
      title: [REPORT_TITLE, rangeText(range)],
      header: ['Date', 'Type', 'Orders', ...FIG_HEADS],
      rows: data,
    },
  ]);
  if (!saved) return false;
  void postExportLog({
    listTitle: REPORT_TITLE,
    rowCount: data.length,
    filterSummary: rangeText(range),
  });
  return true;
}

/** One day table as on screen (ADR-336): its ▾ filtered rows, in order. */
export interface ShownOrders {
  rows: readonly OrderStatusRow[];
  /** The server's total; null while a filter leaves rows out (rows are summed). */
  total: OrderStatusSummary | null;
  filterText: string;
}

/** The tables on screen; null = Show hides that kind. */
export interface DayTables {
  so: ShownOrders | null;
  jwso: ShownOrders | null;
}

/** `view` is null when the table is not drawn: then the page's own rows. */
export function shownOrders(
  view: TableView<OrderStatusRow> | null,
  rows: readonly OrderStatusRow[],
  total: OrderStatusSummary | null,
): ShownOrders {
  if (!view) return { rows, total, filterText: '' };
  return {
    rows: view.rows,
    total: view.filtered ? null : total,
    filterText: view.filterText,
  };
}

function orderSheet(
  name: string,
  noHead: string,
  { rows, total, filterText }: ShownOrders,
  dayLines: string[],
) {
  const title = filterText ? [...dayLines, filterText] : dayLines;
  const body: ExcelCell[][] = rows.map((r, i) => [i + 1, r.orderCode, ...figCells(r)]);
  if (rows.length > 0) {
    const sums = ORDER_STATUS_FIGURE_KEYS.map((k) =>
      total ? total[k] : sumFigure(rows, (x) => x, k),
    );
    body.push(['Total', null, ...sums]);
  }
  return { name, title, header: ['Sr No', noHead, ...FIG_HEADS], rows: body };
}

/** One day → sheets "SO wise summary" and "JWSO wise summary" (only the one
 *  Show picks). */
export async function exportDayExcel(
  d: SoJwsoStatusDayDetail,
  show: ShowKind,
  { so, jwso }: DayTables,
): Promise<boolean> {
  const title = [dayTitle(d.date), sourceLine(d)];
  const saved = await writeWorkbook(`${REPORT_TITLE} ${d.date}`, [
    ...(so ? [orderSheet('SO wise summary', 'SO No.', so, title)] : []),
    ...(jwso ? [orderSheet('JWSO wise summary', 'JWSO No.', jwso, title)] : []),
  ]);
  if (!saved) return false;
  const words = [
    `${fmtDate(d.date)} · ${sourceNote(d)}${showText(show)}`,
    so?.filterText ? `SO table: ${so.filterText}` : '',
    jwso?.filterText ? `JWSO table: ${jwso.filterText}` : '',
  ];
  void postExportLog({
    listTitle: REPORT_TITLE,
    rowCount: so?.rows.length ?? 0,
    lineCount: jwso?.rows.length ?? 0,
    filterSummary: words.filter(Boolean).join(' · ').slice(0, 500),
  });
  return true;
}

/** "Live" or "Saved at 11:50 PM". */
export function sourceLine(d: {
  source: SoJwsoStatusDayDetail['source'];
  takenAt: string | null;
}): string {
  const note = sourceNote(d);
  if (d.source === 'saved') return note.replace('saved', 'Saved at');
  return note.charAt(0).toUpperCase() + note.slice(1);
}

/* ---------- Print ---------- */

const PRINT_STYLE = `
  table.sjs{width:100%;border-collapse:collapse;font-size:8.5pt}
  table.sjs th,table.sjs td{border:1px solid var(--paper-rule);padding:1mm 1.4mm;vertical-align:top;text-align:left}
  table.sjs th{font-family:var(--f-label);font-weight:700;background:var(--paper-band)}
  table.sjs .ctr{text-align:center;font-variant-numeric:tabular-nums}
  table.sjs tr.tot td{font-weight:700}
  h3.sjs-h{font-size:10.5pt;margin:4mm 0 1.5mm}
  p.sjs-foot{margin:2mm 0 0;font-size:8.5pt}
`;

const numTds = (f: OrderStatusFigures | null): string =>
  ORDER_STATUS_FIGURE_KEYS.map((k) => `<td class="ctr">${esc(figureText(f, k))}</td>`).join('');

const headRow = (lead: string[]): string =>
  `<tr>${lead.map((h, i) => `<th${i === 0 ? ' class="ctr"' : ''}>${esc(h)}</th>`).join('')}${FIG_HEADS.map((h) => `<th class="ctr">${esc(h)}</th>`).join('')}</tr>`;

function sheet(
  company: Company | null | undefined,
  title: string,
  sub: string,
  body: string,
): string {
  const letterhead = sheetLetterheadHtml({ name: buildDocCompany(company).name, title });
  return `<article class="sheet">${letterhead}
    <p class="sjs-foot">${esc(sub)}</p>
    ${body}
    <p class="sjs-foot">Printed ${esc(fmtDateTime(new Date().toISOString()))} · Innovic ERP</p>
  </article>`;
}

/** The days list, as on screen. False when the pop-up was blocked. */
export function printDays(
  rows: readonly DayRow[],
  range: DaysRange,
  company: Company | null | undefined,
): boolean {
  const body = rows
    .map((r) => {
      const dateCell = r.first ? dateWithDay(r.date) : '';
      const orders = r.summary ? String(r.summary.orders) : '—';
      return `<tr><td class="ctr">${esc(dateCell)}</td><td>${esc(r.kind)}</td><td class="ctr">${esc(orders)}</td>${numTds(r.summary)}</tr>`;
    })
    .join('');
  const html = sheet(
    company,
    REPORT_TITLE,
    rangeText(range),
    `<table class="sjs"><tbody>${headRow(['Date', 'Type', 'Orders'])}${body}</tbody></table>`,
  );
  const name = `${REPORT_TITLE} ${range.from} to ${range.to}`;
  return openSheetHtmlWindow(name, html, PRINT_STYLE, undefined, name);
}

function orderTable(
  kind: 'SO' | 'JWSO',
  heading: string,
  noHead: string,
  { rows, total, filterText }: ShownOrders,
): string {
  const body = rows
    .map((r, i) => `<tr><td class="ctr">${i + 1}</td><td>${esc(r.orderCode)}</td>${numTds(r)}</tr>`)
    .join('');
  // The server's total; summed from the rows when filtered or not sent.
  const tot =
    rows.length > 0
      ? `<tr class="tot"><td colspan="2">Total</td>${ORDER_STATUS_FIGURE_KEYS.map(
          (k) =>
            `<td class="ctr">${esc(total ? figureText(total, k) : fmtQty(sumFigure(rows, (x) => x, k)))}</td>`,
        ).join('')}</tr>`
      : '';
  const count = `${rows.length} ${kind}${rows.length === 1 ? '' : 's'}`;
  return `<h3 class="sjs-h">${esc([heading, count, filterText].filter(Boolean).join(' · '))}</h3>
    <table class="sjs"><tbody>${headRow(['Sr No', noHead])}${body}${tot}</tbody></table>`;
}

/** One day: the SO table, then the JWSO table (only the one Show picks). */
export function printDay(
  d: SoJwsoStatusDayDetail,
  company: Company | null | undefined,
  show: ShowKind,
  { so, jwso }: DayTables,
): boolean {
  const html = sheet(
    company,
    dayTitle(d.date),
    `${sourceLine(d)}${showText(show)}`,
    (so ? orderTable('SO', 'SO wise summary', 'SO No.', so) : '') +
      (jwso ? orderTable('JWSO', 'JWSO wise summary', 'JWSO No.', jwso) : ''),
  );
  const name = `${REPORT_TITLE} ${d.date}`;
  return openSheetHtmlWindow(name, html, PRINT_STYLE, undefined, name);
}
