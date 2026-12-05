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
} from '@innovic/shared';
import { fmtDate, fmtDateTime } from '@/lib/date';
import { buildDocCompany } from '@/lib/print/company';
import { esc } from '@/lib/print/doc-print';
import { openSheetHtmlWindow, sheetLetterheadHtml } from '@/lib/print/sheet-print';
import { fmtQty } from '@/lib/qty-format';
import type { DataTableColumn } from '@/ui/data';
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

/** One day's lines as shown (stage / search / sort applied), with the Total row. */
export function printDay<T>(
  date: string,
  sub: string,
  columns: readonly DataTableColumn<T>[],
  rows: readonly T[],
  company: Company | null | undefined,
  /** Printed text of a column whose sort value is not what the sheet shows
   *  (Created On as a date, Item Code as CODE/REV), by column id. */
  textOf: Readonly<Record<string, (r: T) => string>> = {},
): boolean {
  const label = (c: DataTableColumn<T>): string =>
    c.label ?? (typeof c.header === 'string' ? c.header : '');
  // ADR-280: the one alignment rule, as on screen.
  const ctr = (c: DataTableColumn<T>) =>
    columnAlign({
      heading: label(c),
      numeric: c.kind === 'num',
      fixed: c.kind === 'badge' || c.kind === 'date',
    }) !== 'left';
  const text = (c: DataTableColumn<T>, r: T, i: number): string => {
    const own = c.id ? textOf[c.id] : undefined;
    return own ? own(r) : (cellText(c, r, i) ?? '');
  };
  const head = `<tr>${columns
    .map((c) => `<th${ctr(c) ? ' class="ctr"' : ''}>${esc(label(c))}</th>`)
    .join('')}</tr>`;
  const body = rows
    .map(
      (r, i) =>
        `<tr>${columns
          .map((c) => `<td${ctr(c) ? ' class="ctr"' : ''}>${esc(text(c, r, i))}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  const tot =
    rows.length > 0
      ? `<tr class="tot">${columns
          .map((c, i) => {
            const t = i === 0 ? 'Total' : typeof c.total === 'function' ? c.total([...rows]) : '';
            return `<td${ctr(c) ? ' class="ctr"' : ''}>${esc(String(t ?? ''))}</td>`;
          })
          .join('')}</tr>`
      : '';
  const html = sheet(
    company,
    dayTitle(date),
    sub,
    `<table class="jls"><tbody>${head}${body}${tot}</tbody></table>`,
  );
  const name = `${REPORT_TITLE} ${date}`;
  return openSheetHtmlWindow(name, html, PRINT_STYLE, undefined, name);
}
