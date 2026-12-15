// Customer JWSO Status (ADR-337) — print / PDF: the Innovic Sheet
// (sheet-print.ts) over the lines on screen, one row per document row.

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

// 21 columns: the sheet turns landscape. The page margin stays 0 (sheet-print.ts);
// the `gap` rows keep white paper above and below the table on every printed page.
const PRINT_STYLE = `
  table.cjs{width:100%;border-collapse:collapse;font-size:7pt}
  table.cjs th,table.cjs td{border:1px solid var(--paper-rule);padding:0.6mm 0.8mm;vertical-align:top;text-align:left}
  table.cjs th{font-family:var(--f-label);font-weight:700;background:var(--paper-band)}
  table.cjs .ctr{text-align:center;font-variant-numeric:tabular-nums}
  table.cjs tr.tot td{font-weight:700}
  table.cjs tr.gap{display:none}
  table.cjs tr.gap td{border:0;padding:0;height:6mm}
  p.cjs-foot{margin:2mm 0;font-size:8.5pt}
  @media print{table.cjs tr.gap{display:table-row}}
  ${SHEET_LANDSCAPE_STYLE}
`;

function cells(tag: 'th' | 'td', values: readonly string[]): string {
  return values
    .map((v, i) => `<${tag}${PRINT_HEADS[i]?.ctr ? ' class="ctr"' : ''}>${esc(v)}</${tag}>`)
    .join('');
}

/** The filtered lines as a print sheet. False when the print could not open. */
export function printCustomerJwso(
  lines: readonly CustomerJwsoLine[],
  sub: string,
  company: Company | null | undefined,
): boolean {
  const gap = `<tr class="gap"><td colspan="${PRINT_HEADS.length}"></td></tr>`;
  const labels = PRINT_HEADS.map((h) => h.label);
  const body = printRows(lines)
    .map((r) => `<tr>${cells('td', r)}</tr>`)
    .join('');
  const html = `<article class="sheet" data-landscape>${sheetLetterheadHtml({
    name: buildDocCompany(company).name,
    title: CUSTOMER_JWSO_STATUS_TITLE,
  })}
    <p class="cjs-foot">${esc(sub)}</p>
    <table class="cjs"><thead>${gap}<tr>${cells('th', labels)}</tr></thead><tfoot>${gap}</tfoot>
      <tbody>${body}<tr class="tot">${cells('td', printTotalRow(lines))}</tr></tbody></table>
    <p class="cjs-foot">Printed ${esc(fmtDateTime(new Date().toISOString()))} · Innovic ERP</p>
  </article>`;
  const name = `${CUSTOMER_JWSO_STATUS_TITLE} ${todayIst()}`;
  return openSheetHtmlWindow(name, html, PRINT_STYLE, undefined, name);
}
