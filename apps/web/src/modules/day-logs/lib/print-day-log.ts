// Day Log list prints on the Innovic Sheet (sheet-print.ts: letterhead, Times, one
// table, no box-in-box): the Team Day Logs table and Pending Entries. One person's
// day prints in print-my-day-log.ts or print-day-log-history.ts (ADR-288).

import type { Company, DayLogPendingRow, TeamDayLogRow } from '@innovic/shared';
import { fmtDate, fmtDateTime } from '@/lib/date';
import { buildDocCompany } from '@/lib/print/company';
import { esc } from '@/lib/print/doc-print';
import { openSheetHtmlWindow, sheetLetterheadHtml } from '@/lib/print/sheet-print';
import { pendingTable, teamTable, type ExportTable } from './export';

const DL_STYLE = `
  table.dl{width:100%;border-collapse:collapse;font-size:10pt}
  table.dl th,table.dl td{border:1px solid var(--paper-rule);padding:1.3mm 2.2mm;vertical-align:top;text-align:left;white-space:pre-wrap;overflow-wrap:anywhere}
  table.dl th{font-family:var(--f-label);font-weight:700;background:var(--paper-band)}
  table.dl td.k{font-weight:700;width:18%}
  table.dl .ctr{text-align:center;font-variant-numeric:tabular-nums}
  table.dl .b{font-weight:700}
  p.dl-foot{margin:2mm 0 0;font-size:8.5pt}
`;

function grid(t: ExportTable, centreKeys: readonly string[], boldKeys: readonly string[]): string {
  const head = t.columns
    .map((c) => `<th${centreKeys.includes(c.key) ? ' class="ctr"' : ''}>${esc(c.label)}</th>`)
    .join('');
  const body = t.rows
    .map((r) => {
      const cells = t.columns.map((c) => {
        const cls = [centreKeys.includes(c.key) ? 'ctr' : '', boldKeys.includes(c.key) ? 'b' : '']
          .filter(Boolean)
          .join(' ');
        return `<td${cls ? ` class="${cls}"` : ''}>${esc(r[c.key] ?? '')}</td>`;
      });
      return `<tr>${cells.join('')}</tr>`;
    })
    .join('');
  return `<tr>${head}</tr>${body}`;
}

function wrap(company: Company | null | undefined, title: string, rows: string): string {
  const letterhead = sheetLetterheadHtml({ name: buildDocCompany(company).name, title });
  return `<article class="sheet">${letterhead}
    <table class="dl"><tbody>${rows}</tbody></table>
    <p class="dl-foot">Printed ${esc(fmtDateTime(new Date().toISOString()))} · Innovic ERP</p>
  </article>`;
}

/** The search box and the ▾ filters in one line; '' when neither applies. */
export function filterWords(search: string, filterText: string | undefined): string {
  const term = search.trim();
  return [term ? `Search: ${term}` : '', filterText].filter(Boolean).join(' · ');
}

/** The sheet's top rows: the day, then the filter when one applies. */
function topRows(label: string, day: string, filter: string, columns: number): string {
  const row = (k: string, v: string): string =>
    `<tr><td class="k">${esc(k)}</td><td colspan="${columns - 1}">${esc(v)}</td></tr>`;
  return row(label, fmtDate(day)) + (filter ? row('Filter', filter) : '');
}

export function printPendingEntries(
  today: string,
  rows: readonly DayLogPendingRow[],
  filter: string,
  company: Company | null | undefined,
): boolean {
  const t = pendingTable(rows);
  const head = topRows('As on', today, filter, t.columns.length);
  const html = wrap(
    company,
    'Pending Entries',
    head + grid(t, ['sr_no', 'pending_date', 'week_day', 'days_pending', 'reply_state'], ['user']),
  );
  const name = `Pending Entries ${today}`;
  return openSheetHtmlWindow(name, html, DL_STYLE, undefined, name);
}

export function printTeamDayLogs(
  date: string,
  rows: readonly TeamDayLogRow[],
  filter: string,
  company: Company | null | undefined,
): boolean {
  const t = teamTable(rows);
  const head = topRows('Date', date, filter, t.columns.length);
  const html = wrap(
    company,
    'Team Day Logs',
    head + grid(t, ['first_start', 'last_stop', 'work_hours', 'entries'], ['user']),
  );
  const name = `Team Day Logs ${date}`;
  return openSheetHtmlWindow(name, html, DL_STYLE, undefined, name);
}
