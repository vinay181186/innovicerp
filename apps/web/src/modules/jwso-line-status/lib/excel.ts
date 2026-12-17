// JWSO Line / Qty Status, one day — Excel: the lines table on screen, as it
// looks (ADR-339). The columns and the band are the screen's own;
// ui/data/excel-look.ts draws them.

import type { JwsoLineRow, TableLayout } from '@innovic/shared';
import { fmtDate, fmtDateTime } from '@/lib/date';
import { postExportLog } from '@/lib/excel-export';
import type { ReportFilter } from '@/lib/print/report-sheet';
import { visibleColumnIds } from '@/lib/use-table-layout';
import type { DataTableColumn } from '@/ui/data';
import type { DataTableHeadGroup } from '@/ui/data/data-table-types';
import { type LookTable, exportLook, lookSheet } from '@/ui/data/excel-look';
import { exportLayoutInputs } from '@/ui/data/list-export';
import { REPORT_TITLE, dayTitle } from './export';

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

export interface DayLook {
  date: string;
  /** The table's columns, band and first hidden columns, as given to it. */
  columns: DataTableColumn<JwsoLineRow>[];
  band: readonly DataTableHeadGroup[];
  defaultHidden: string[];
  /** The user's saved Columns ▾. */
  layout: TableLayout | null | undefined;
  /** The rows on screen, in their order. */
  rows: JwsoLineRow[];
  filters: readonly ReportFilter[];
  /** "36 of 173 lines". */
  count: string;
  /** When today's live figures were read; null on a past day (a saved copy). */
  readAt: string | null;
}

export function dayLook(d: DayLook): LookTable<JwsoLineRow, never> {
  const bands = d.band.flatMap((g) => {
    const band = { label: typeof g.label === 'string' ? g.label : '', color: bandColor(g) };
    return Array.from({ length: g.span }, () => band);
  });
  const { ids, defaults } = exportLayoutInputs(d.columns, d.defaultHidden);
  const shown = visibleColumnIds(d.layout, ids, defaults).map((id) => ids.indexOf(id));
  return {
    sheet: 'JWSO lines',
    title: dayTitle(d.date),
    facts: [
      ...d.filters,
      ...(d.readAt ? [{ label: 'As on', value: fmtDateTime(d.readAt) }] : []),
      { label: '', value: d.count },
    ],
    // As on screen: "Total" stands in the first column.
    columns: shown.map((i, at) => ({
      ...d.columns[i]!,
      ...(at === 0 ? { total: 'Total' } : {}),
    })),
    band: shown.map((i) => bands[i]),
    rows: d.rows,
    classes: {
      'jls-red': { color: '--red2', bold: true },
      'jls-short': { color: '--orange2' },
    },
    ruleClass: 'jls-grp',
  };
}

/** Saves the Excel file. A cancelled Save box writes no log. */
export async function exportDayExcel(d: DayLook, words: string): Promise<void> {
  const saved = await exportLook(`JWSO lines ${d.date}`, [lookSheet(dayLook(d))]);
  if (saved === null) return;
  void postExportLog({
    listTitle: REPORT_TITLE,
    rowCount: d.rows.length,
    filterSummary: `${fmtDate(d.date)} · ${words}`.slice(0, 500),
  });
}
