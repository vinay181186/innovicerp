// SO / JWSO status by day — Excel: the tables on screen, as they look
// (ADR-339). The columns are the screen's own; ui/data/excel-look.ts draws them.

import type { OrderStatusRow, SoJwsoStatusDayDetail, TableLayout } from '@innovic/shared';
import { fmtDate } from '@/lib/date';
import { postExportLog } from '@/lib/excel-export';
import { visibleColumnIds } from '@/lib/use-table-layout';
import type { DataTableColumn } from '@/ui/data';
import { type LookTable, exportLook, lookSheet } from '@/ui/data/excel-look';
import { exportLayoutInputs } from '@/ui/data/list-export';
import { daysColumns, orderColumns } from '../components/columns';
import {
  type DayRow,
  type DaysRange,
  type ShowKind,
  SHOW_OPTIONS,
  dateWithDay,
  sourceNote,
} from './days';
import {
  type DayTables,
  REPORT_TITLE,
  type ShownOrders,
  dayFileName,
  dayTitle,
  daysFileName,
  daysModeText,
  rangeText,
  showText,
  sourceLine,
} from './export';

/** The user's saved Columns ▾ of a table. */
type Layout = TableLayout | null | undefined;

const showFact = (show: ShowKind) => ({
  label: 'Show',
  value: SHOW_OPTIONS.find((o) => o.value === show)?.label ?? show,
});

/** The columns on screen, in the user's order. The table itself draws the blue
 *  link of the column that opens the row, so it is named here. */
function shownColumns<T>(all: DataTableColumn<T>[], layout: Layout): DataTableColumn<T>[] {
  const { ids, defaults } = exportLayoutInputs(all);
  return visibleColumnIds(layout, ids, defaults).map((id) => {
    const c = all[ids.indexOf(id)]!;
    return c.opensRow ? { ...c, className: 'dt-open' } : c;
  });
}

/** The days list: one sheet. */
export function daysLook(
  rows: DayRow[],
  range: DaysRange,
  layout: Layout,
): LookTable<DayRow, never> {
  return {
    sheet: 'SO JWSO by day',
    title: REPORT_TITLE,
    facts: [
      { label: 'From', value: fmtDate(range.from) },
      { label: 'To', value: fmtDate(range.to) },
      { label: 'Days', value: daysModeText(range.mode) },
      showFact(range.show),
    ],
    columns: shownColumns(daysColumns(), layout),
    rows,
    endsGroup: (r) => r.last,
    classes: { 'sjs-live': { color: '--green2', bold: true } },
  };
}

/** One table of the day page: one sheet. */
export function orderLook(
  kind: 'SO' | 'JWSO',
  d: SoJwsoStatusDayDetail,
  show: ShowKind,
  { rows, filterText }: ShownOrders,
  layout: Layout,
): LookTable<OrderStatusRow, never> {
  const all = (kind === 'SO' ? d.soRows : d.jwsoRows).length;
  const n = rows.length;
  // As on screen: "Total" stands in the first column; an empty table has no Total row.
  const columns = shownColumns(orderColumns(`${kind} No.`), layout).map((c, i) => ({
    ...c,
    total: n === 0 ? undefined : i === 0 ? 'Total' : c.total,
  }));
  return {
    sheet: kind,
    title: dayTitle(d.date),
    facts: [
      { label: 'Date', value: dateWithDay(d.date) },
      { label: '', value: sourceLine(d) },
      showFact(show),
      ...(filterText ? [{ label: 'Filter', value: filterText }] : []),
      { label: '', value: `${n < all ? `${n} of ${all}` : n} ${kind}${all === 1 ? '' : 's'}` },
    ],
    columns,
    rows: [...rows],
  };
}

/** The days list, as on screen. A cancelled Save box writes no log. */
export async function exportDaysExcel(
  rows: DayRow[],
  range: DaysRange,
  layout: Layout,
): Promise<void> {
  const saved = await exportLook(daysFileName(range), [lookSheet(daysLook(rows, range, layout))]);
  if (saved === null) return;
  void postExportLog({
    listTitle: REPORT_TITLE,
    rowCount: rows.length,
    filterSummary: rangeText(range),
  });
}

/** One day: the sheets SO and JWSO (only the one Show picks). */
export async function exportDayExcel(
  d: SoJwsoStatusDayDetail,
  show: ShowKind,
  { so, jwso }: DayTables,
  layouts: { so: Layout; jwso: Layout },
): Promise<void> {
  const saved = await exportLook(dayFileName(d.date, show), [
    ...(so ? [lookSheet(orderLook('SO', d, show, so, layouts.so))] : []),
    ...(jwso ? [lookSheet(orderLook('JWSO', d, show, jwso, layouts.jwso))] : []),
  ]);
  if (saved === null) return;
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
}
