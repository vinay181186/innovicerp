// Customer JWSO Status (ADR-337) — print / PDF: the Innovic Sheet
// (sheet-print.ts) on A4 landscape over the lines on screen, one row per
// document row. `table.doc` gives it to the sheet paginator: whole rows per
// page, headings and "Page 1 of 3" on every page.

import { CUSTOMER_JWSO_STATUS_TITLE, type Company, type CustomerJwsoLine } from '@innovic/shared';
import { fmtDateTime, todayIst } from '@/lib/date';
import { buildDocCompany } from '@/lib/print/company';
import { esc } from '@/lib/print/doc-print';
import {
  SHEET_LANDSCAPE_STYLE,
  openSheetHtmlWindow,
  sheetLetterheadHtml,
} from '@/lib/print/sheet-print';
import { PRINT_HEADS, printRows, printTotalRow } from './groups';

const PRINT_STYLE = `
  table.doc{table-layout:fixed;font-size:6.5pt}
  table.doc > tbody > tr > td{padding:.7mm .6mm;overflow-wrap:anywhere}
  table.doc > tbody > tr.hd > td{font-family:var(--f-label);font-weight:700;background:var(--paper-band)}
  table.doc > tbody > tr.sub > td{border:0;padding:1.5mm 0;font-size:9pt}
  table.doc > tbody > tr.tot > td{font-weight:700}
  table.doc .ctr{text-align:center;font-variant-numeric:tabular-nums}
  ${SHEET_LANDSCAPE_STYLE}
`;

/** Document numbers and dates stay on one line; names may wrap. */
const WHOLE = new Set(['JWSO No.', 'Created On', 'Plan No.', 'RC No.', 'PRO No.', 'JC No.']);
const MAX_CHARS = 14;

/** Column widths in % from the text, so every page lines up. Capitals are wide. */
export function printWidths(rows: readonly (readonly string[])[]): number[] {
  const chars = PRINT_HEADS.map((h, i) => {
    const words = (t: string): number => Math.max(0, ...t.split(/\s+/).map((w) => w.length));
    const longest = Math.max(
      ...rows.map((r) => (WHOLE.has(h.label) ? (r[i] ?? '').length : words(r[i] ?? ''))),
      0,
    );
    const body = WHOLE.has(h.label) ? longest * 1.2 : Math.min(MAX_CHARS, longest);
    return 2 + Math.max(words(h.label) * 1.1, body);
  });
  const all = chars.reduce((a, b) => a + b, 0);
  return chars.map((n) => (n / all) * 100);
}

export function customerJwsoHtml(
  lines: readonly CustomerJwsoLine[],
  sub: string,
  company: Company | null | undefined,
  now: Date = new Date(),
): string {
  const rows = printRows(lines);
  const total = printTotalRow(lines);
  const cells = (values: readonly string[]): string =>
    values.map((v, i) => `<td${PRINT_HEADS[i]?.ctr ? ' class="ctr"' : ''}>${esc(v)}</td>`).join('');
  const n = PRINT_HEADS.length;
  const grid = printWidths([...rows, total])
    .map((w) => `<col style="width:${w.toFixed(2)}%">`)
    .join('');
  const letterhead = sheetLetterheadHtml({
    name: buildDocCompany(company).name,
    title: CUSTOMER_JWSO_STATUS_TITLE,
  });
  const foot = `${CUSTOMER_JWSO_STATUS_TITLE} · Printed ${fmtDateTime(now.toISOString())} · Innovic ERP`;
  return `<article class="sheet" data-landscape data-page-foot="${esc(foot)}">
    <table class="doc">
      <colgroup>${grid}</colgroup>
      <thead><tr><th class="lh" colspan="${n}">${letterhead}</th></tr></thead>
      <tfoot><tr><td class="pgfoot" colspan="${n}"><div></div></td></tr></tfoot>
      <tbody><tr class="sub" data-keep-next><td colspan="${n}">${esc(sub)}</td></tr><tr class="hd" data-head-for="cols" data-keep-next>${cells(PRINT_HEADS.map((h) => h.label))}</tr>${rows
        .map((r) => `<tr data-carry-head="cols">${cells(r)}</tr>`)
        .join('')}<tr class="tot" data-carry-head="cols">${cells(total)}</tr></tbody>
    </table>
  </article>`;
}

/** The filtered lines as a print sheet. False when the print could not open. */
export function printCustomerJwso(
  lines: readonly CustomerJwsoLine[],
  sub: string,
  company: Company | null | undefined,
): boolean {
  const name = `${CUSTOMER_JWSO_STATUS_TITLE} ${todayIst()}`;
  return openSheetHtmlWindow(
    name,
    customerJwsoHtml(lines, sub, company),
    PRINT_STYLE,
    undefined,
    name,
  );
}
