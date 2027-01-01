// SO / JWSO Sales Report (ADR-354) — print / PDF (the report sheet, ADR-338) and
// Excel (the table on screen, ADR-339), both over the rows on screen.

import {
  SALES_DEFAULT_PRO,
  SALES_PERIOD_LABEL,
  SALES_PRO_CHOICE_LABEL,
  SALES_PRO_STATE_LABEL,
  SALES_REPORT_PAGES,
  SALES_WEEK_LABEL,
  type SalesReportFilter,
  type SalesReportKind,
  type SalesReportRow,
  type TableLayout,
  salesFilterRange,
  salesMonthLabel,
  salesOverdueDays,
  salesPendingQty,
  salesPeriodRange,
  salesPlannedLate,
  salesProState,
  salesTotalPrice,
  salesWeek,
  totalSalesReport,
} from '@innovic/shared';
import { fmtDate, fmtDateTime } from '@/lib/date';
import { firstWord, reportFileName, shortRange } from '@/lib/report-file-name';
import type { ReportCell, ReportColumn, ReportFilter, ReportSheet } from '@/lib/print/report-sheet';
import { visibleColumnIds } from '@/lib/use-table-layout';
import type { LookTable } from '@/ui/data/excel-look';
import { exportLayoutInputs } from '@/ui/data/list-export';
import { monthText, priceText, qtyText, salesReportColumns } from '../components/columns';

export interface SalesReportView {
  kind: SalesReportKind;
  /** The rows on screen, in their order. */
  rows: readonly SalesReportRow[];
  filter: SalesReportFilter;
  /** Name of the picked customer. */
  customerName?: string | undefined;
  /** The ▾ column filters in words, '' when none. */
  columnFilter: string;
  /** The reader may see prices, so the Price switch is on the page. */
  priceVisible: boolean;
  showPrice: boolean;
  today: string;
}

export const linesText = (n: number): string => `${n} ${n === 1 ? 'line' : 'lines'}`;

/** Every filter of the page in words. */
export function salesReportFilters(v: SalesReportView, asOn = fmtDate(v.today)): ReportFilter[] {
  const { filter: f } = v;
  const range = salesFilterRange(f, v.today);
  const term = f.search?.trim();
  return [
    { label: 'Customer', value: f.customer ? (v.customerName ?? '—') : 'All', main: !!f.customer },
    // A picked month is used instead of the period.
    f.month
      ? { label: 'PRO Target Month', value: salesMonthLabel(f.month) }
      : { label: 'Period', value: SALES_PERIOD_LABEL[f.period] },
    ...(range && !f.month
      ? [
          {
            label: 'Planned End Date',
            value: range.from
              ? `${fmtDate(range.from)} to ${fmtDate(range.to)}`
              : `up to ${fmtDate(range.to)}`,
          },
        ]
      : []),
    ...(f.week ? [{ label: 'Week', value: SALES_WEEK_LABEL[f.week] }] : []),
    { label: 'PRO Status', value: SALES_PRO_CHOICE_LABEL[f.pro] },
    ...(v.priceVisible
      ? [{ label: 'Price', value: v.showPrice ? 'With Price' : 'Without Price' }]
      : []),
    ...(term ? [{ label: 'Search', value: term }] : []),
    ...(v.columnFilter ? [{ label: 'Column filter', value: v.columnFilter }] : []),
    { label: 'As on', value: asOn },
  ];
}

/** File name of the print, PDF and Excel (ADR-355): how the page opens is
 *  title and period; a picked month takes the period's place; other choices
 *  are added. */
export function salesReportFileName(v: SalesReportView): string {
  const { filter: f } = v;
  const range = salesFilterRange(f, v.today);
  const own = salesPeriodRange(f.period, v.today);
  const typed = !!range?.from && (range.from !== own?.from || range.to !== own?.to);
  const period = typed ? shortRange(range.from!, range.to) : SALES_PERIOD_LABEL[f.period];
  return reportFileName(
    SALES_REPORT_PAGES[v.kind].title,
    [
      f.customer && firstWord(v.customerName),
      f.month ? salesMonthLabel(f.month) : period,
      f.week,
      f.pro !== SALES_DEFAULT_PRO &&
        (f.pro === 'all' ? 'All PRO Status' : SALES_PRO_CHOICE_LABEL[f.pro]),
      v.priceVisible && !v.showPrice && 'No Price',
    ],
    v.today,
  );
}

interface PrintColumn extends ReportColumn {
  cell: (r: SalesReportRow, index: number) => ReportCell;
  total?: string | undefined;
}

/** One list: a column, its cells and its total are present or absent together. */
function printColumns(v: SalesReportView): PrintColumn[] {
  const t = totalSalesReport(v.rows);
  const num = { ctr: true, whole: true };
  const money = { right: true, whole: true };
  const price: PrintColumn[] = [
    { label: 'Unit Price', ...money, cell: (r) => ({ text: priceText(r.unitPrice) }) },
    {
      label: 'Total Price',
      ...money,
      cell: (r) => ({ text: priceText(salesTotalPrice(r)) }),
      total: priceText(t.totalPrice),
    },
  ];
  return [
    { label: 'Sr No', ...num, cell: (_r, i) => ({ text: String(i + 1) }) },
    { label: 'Customer', whole: true, cell: (r) => ({ text: r.customerName }) },
    { label: `${v.kind} No.`, whole: true, cell: (r) => ({ text: r.orderCode }) },
    { label: `${v.kind} Date`, ...num, cell: (r) => ({ text: fmtDate(r.orderDate) }) },
    { label: 'POL', ...num, cell: (r) => ({ text: r.clientPoLineNo ?? '—' }) },
    { label: 'Item Code', cell: (r) => ({ text: r.itemCode ?? '—', bold: true }) },
    { label: 'Item Name', cell: (r) => ({ text: r.itemName ?? '—' }) },
    {
      label: 'Customer Delivery Date',
      ...num,
      cell: (r) => ({ text: fmtDate(r.customerDeliveryDate) }),
    },
    {
      label: 'Planned End Date',
      ...num,
      // Red on screen; bold shows on a black and white print.
      cell: (r) => ({ text: fmtDate(r.plannedEndDate), bold: salesPlannedLate(r) }),
    },
    { label: 'PRO Target Date', ...num, cell: (r) => ({ text: fmtDate(r.proTargetDate) }) },
    { label: 'Month', ...num, cell: (r) => ({ text: monthText(r) ?? '—' }) },
    { label: 'Week No.', whole: true, cell: (r) => ({ text: salesWeek(r.proTargetDate) ?? '—' }) },
    {
      label: 'Plan Qty',
      ...num,
      cell: (r) => ({ text: qtyText(r.planQty) }),
      total: qtyText(t.planQty),
    },
    {
      label: 'PRO Closed Qty',
      ...num,
      cell: (r) => ({ text: qtyText(r.proClosedQty) }),
      total: qtyText(t.proClosedQty),
    },
    {
      label: 'Pending Qty',
      ...num,
      cell: (r) => ({ text: qtyText(salesPendingQty(r)) }),
      total: qtyText(t.pendingQty),
    },
    ...(v.showPrice ? price : []),
    {
      label: 'Overdue Days',
      ...num,
      cell: (r) => {
        const days = salesOverdueDays(r, v.today);
        return { text: days === null ? '—' : String(days), bold: !!days };
      },
    },
    {
      label: 'PRO Status',
      ...num,
      cell: (r) => ({ text: SALES_PRO_STATE_LABEL[salesProState(r)] }),
    },
  ];
}

/** Print / PDF: one row per line, one Total row. */
export function salesReportSheet(v: SalesReportView): ReportSheet {
  const { title } = SALES_REPORT_PAGES[v.kind];
  const cols = printColumns(v);
  return {
    title,
    fileName: salesReportFileName(v),
    filters: salesReportFilters(v),
    count: linesText(v.rows.length),
    sections: [
      {
        columns: cols.map(({ label, ctr, right, whole }) => ({ label, ctr, right, whole })),
        parts: [{ blocks: [{ lines: v.rows.map((r, i) => [cols.map((c) => c.cell(r, i))]) }] }],
        total: { label: 'Total', cells: cols.map((c) => c.total ?? '') },
      },
    ],
  };
}

/** Excel: the table on screen, with the user's own Columns ▾. */
export function salesReportLook(
  v: SalesReportView,
  layout: TableLayout | null | undefined,
  /** When the figures on screen were read: the page may have been open for hours. */
  readAt: string,
): LookTable<SalesReportRow, never> {
  const { title } = SALES_REPORT_PAGES[v.kind];
  const all = salesReportColumns({ kind: v.kind, showPrice: v.showPrice, today: v.today });
  const { ids, defaults } = exportLayoutInputs(all);
  return {
    sheet: title,
    title,
    facts: [
      ...salesReportFilters(v, fmtDateTime(readAt)).map(({ label, value }) => ({ label, value })),
      { label: '', value: linesText(v.rows.length) },
    ],
    columns: visibleColumnIds(layout, ids, defaults).flatMap((id) => all[ids.indexOf(id)] ?? []),
    rows: [...v.rows],
    classes: { 'cjs-red': { color: '--red2', bold: true } },
  };
}
