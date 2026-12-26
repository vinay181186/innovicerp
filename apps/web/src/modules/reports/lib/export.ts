// Every report of the Reports page (ADR-361): print / PDF on the report sheet
// (ADR-338) and Excel as the table on screen (ADR-339), named by ADR-355. All
// three hold every row, with the filters, column filters, sort and Columns ▾
// of the screen. No look is decided here: this only hands over the rows.

import {
  type ReportColumn,
  type ReportDefinition,
  type ReportRow,
  type RunReportResponse,
  type TableLayout,
  columnAlign,
} from '@innovic/shared';
import { fmtDate, fmtDateTime } from '@/lib/date';
import type { ReportFilter, ReportSection, ReportSheet } from '@/lib/print/report-sheet';
import { reportFileName, shortRange } from '@/lib/report-file-name';
import { statusText } from '@/lib/status-text';
import { visibleColumnIds } from '@/lib/use-table-layout';
import type { DataTableColumn } from '@/ui/data';
import type { LookTable } from '@/ui/data/excel-look';
import { exportLayoutInputs } from '@/ui/data/list-export';
import { plural } from './plural';
import { ROW_NO_ID, buildReportColumns, formatTotals, reportColumnKind } from './report-columns';
import { formatCell } from './report-format';

/** Above this a print is dozens of pages and slow to lay out: filter first. */
export const PRINT_MAX_ROWS = 1000;

export interface ReportView {
  definition: Pick<ReportDefinition, 'title' | 'filters' | 'rowLink'>;
  /** The report's columns, without the hidden id of its link. */
  columns: ReportColumn[];
  /** The whole result: every row, not a page. */
  data: RunReportResponse;
  filters: Readonly<Record<string, string>>;
  /** The column filters that are on, by column key. */
  colFilters: Readonly<Record<string, string>>;
  /** The user's saved Columns ▾. */
  layout: TableLayout | null | undefined;
}

type FilterField = ReportDefinition['filters'][number];

const filterWords = (f: FilterField, value: string): string =>
  f.kind === 'date' ? fmtDate(value) : f.kind === 'enum' ? statusText(value) : value;

const filtersOn = (v: ReportView): { field: FilterField; value: string }[] =>
  v.definition.filters.flatMap((field) => {
    const value = v.filters[field.key]?.trim();
    return value ? [{ field, value }] : [];
  });

/** The filters in words, as they stand on the print and in the Excel. */
export function reportFiltersInWords(v: ReportView): ReportFilter[] {
  const cols = v.columns.flatMap((c) => {
    const term = v.colFilters[c.key]?.trim();
    return term ? [`${c.label}: ${term}`] : [];
  });
  return [
    ...filtersOn(v).map(({ field, value }) => ({
      label: field.label,
      value: filterWords(field, value),
    })),
    ...(cols.length > 0 ? [{ label: 'Column filter', value: cols.join(', ') }] : []),
    { label: 'As on', value: fmtDateTime(v.data.generatedAt) },
    ...(v.data.note ? [{ label: 'Note', value: v.data.note }] : []),
  ];
}

/** "JC Operation Qty Status - Incoming QC - 26-12-2026". */
export function reportExportName(v: ReportView): string {
  const on = filtersOn(v);
  const dates = on.filter((x) => x.field.kind === 'date');
  const from = dates.find((x) => x.field.key.startsWith('from'));
  const to = dates.find((x) => x.field.key.startsWith('to'));
  const range = from && to ? shortRange(from.value, to.value) : null;
  return reportFileName(
    v.definition.title,
    on.flatMap((x) => {
      if (range && x === from) return [range];
      if (range && x === to) return [];
      const words = filterWords(x.field, x.value);
      // One date alone says which end it is: "PO Date From 01-12-2026".
      return [x.field.kind === 'date' ? `${x.field.label} ${words}` : words];
    }),
  );
}

/** The columns on screen in the user's order, 'Sr No' first; the heading is the
 *  full name, and a long text is written out instead of its Show / Hide. */
function shownColumns(v: ReportView): DataTableColumn<ReportRow>[] {
  const totals = formatTotals(v.columns, new Map(Object.entries(v.data.totals ?? {})));
  const all = buildReportColumns({
    columns: v.columns,
    numericKeys: new Set(v.data.numericKeys ?? []),
    rowLink: v.definition.rowLink,
    firstRowNo: 1,
    totals,
  }).map((c) => ({
    ...c,
    header: c.label,
    ...(totals.size > 0
      ? { total: c.id === ROW_NO_ID ? 'Total' : (totals.get(c.id ?? '') ?? '') }
      : {}),
  }));
  const { ids, defaults } = exportLayoutInputs(all);
  return visibleColumnIds(v.layout, ids, defaults).flatMap((id) => all[ids.indexOf(id)] ?? []);
}

/** Print / PDF: one row per record, one Total row. */
export function reportPrintSheet(v: ReportView): ReportSheet {
  const byKey = new Map(v.columns.map((c) => [c.key, c]));
  const numericKeys = new Set(v.data.numericKeys ?? []);
  const cols = shownColumns(v).map((shown) => {
    const col = byKey.get(shown.id ?? '');
    const kind = col ? reportColumnKind(col, numericKeys.has(col.key)) : 'num';
    const align = columnAlign({
      heading: shown.label ?? '',
      numeric: kind === 'num',
      fixed: kind === 'date' || kind === 'badge',
    });
    return {
      head: {
        label: shown.label ?? '',
        ctr: align === 'center',
        right: align === 'right',
        whole: kind === 'num' || col?.type === 'date',
      },
      cell: (r: ReportRow, i: number) => ({
        text: col ? formatCell(col, r[col.key]) : String(i + 1),
        bold: col?.key === 'item_code',
      }),
      total: col && typeof shown.total === 'string' ? shown.total : '',
    };
  });
  const section: ReportSection = {
    columns: cols.map((c) => c.head),
    parts: [{ blocks: [{ lines: v.data.rows.map((r, i) => [cols.map((c) => c.cell(r, i))]) }] }],
    ...(cols.some((c) => c.total !== '')
      ? { total: { label: 'Total', cells: cols.map((c) => c.total) } }
      : {}),
  };
  return {
    title: v.definition.title,
    fileName: reportExportName(v),
    filters: reportFiltersInWords(v),
    count: plural(v.data.rows.length, 'row'),
    sections: [section],
  };
}

/** Excel: the table on screen. */
export function reportLook(v: ReportView): LookTable<ReportRow, never> {
  return {
    sheet: v.definition.title,
    title: v.definition.title,
    facts: [...reportFiltersInWords(v), { label: '', value: plural(v.data.rows.length, 'row') }],
    columns: shownColumns(v),
    rows: v.data.rows,
    classes: { 'rpt-link': { color: '--blue', bold: true }, 'rpt-muted': { color: '--text3' } },
  };
}
