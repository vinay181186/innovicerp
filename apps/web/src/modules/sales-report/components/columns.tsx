// SO / JWSO Sales Report (ADR-354) — the table columns: one row per order line.
// The Excel is drawn from these same columns. No Created On here: the owner's
// column set opens with the Customer (approved mockup 25-12-2026).

import {
  SALES_PRO_STATE_LABEL,
  type SalesReportKind,
  type SalesReportRow,
  type SalesReportTotals,
  salesMonth,
  salesMonthLabel,
  salesOverdueDays,
  salesPendingQty,
  salesPlannedLate,
  salesProState,
  salesTotalPrice,
  salesWeek,
  totalSalesReport,
} from '@innovic/shared';
import { fmtDate } from '@/lib/date';
import { inrFormat } from '@/lib/print/doc-print';
import { fmtQty } from '@/lib/qty-format';
import { Badge, StatusBadge } from '@/ui/core';
import { type DataTableColumn, srNoColumn } from '@/ui/data';
import { twoLineHead } from '@/ui/data/two-line-head';

type Col = DataTableColumn<SalesReportRow>;

export const qtyText = (n: number): string => fmtQty(n, '0');
export const priceText = (n: number | null): string => (n === null ? '—' : inrFormat(n));
/** Month of the PRO Target Date in words; null = no PRO. */
export function monthText(r: SalesReportRow): string | null {
  const month = salesMonth(r.proTargetDate);
  return month && salesMonthLabel(month);
}

function qtyCol(
  id: string,
  label: string,
  get: (r: SalesReportRow) => number,
  total: (t: SalesReportTotals) => number,
): Col {
  return {
    id,
    header: twoLineHead(label),
    label,
    kind: 'num',
    nowrap: true,
    render: (r) => qtyText(get(r)),
    filterValue: get,
    total: (rows) => qtyText(total(totalSalesReport(rows))),
  };
}

const PRICE_COLUMNS: Col[] = [
  {
    id: 'unitPrice',
    header: 'Unit Price',
    kind: 'num',
    money: true,
    nowrap: true,
    render: (r) => priceText(r.unitPrice),
    filterValue: (r) => r.unitPrice,
  },
  {
    id: 'totalPrice',
    header: 'Total Price',
    kind: 'num',
    money: true,
    nowrap: true,
    minWidth: 104,
    render: (r) => priceText(salesTotalPrice(r)),
    filterValue: salesTotalPrice,
    total: (rows) => priceText(totalSalesReport(rows).totalPrice),
  },
];

function proStatus(row: SalesReportRow): React.JSX.Element {
  const state = salesProState(row);
  const label = SALES_PRO_STATE_LABEL[state];
  return state === 'none' ? (
    <Badge tone="grey">{label}</Badge>
  ) : (
    <StatusBadge kind="prodorder" status={state} label={label} />
  );
}

export function salesReportColumns({
  kind,
  showPrice,
  today,
}: {
  kind: SalesReportKind;
  /** False: the two price columns do not exist, so nothing can pick or filter them. */
  showPrice: boolean;
  today: string;
}): Col[] {
  return [
    srNoColumn<SalesReportRow>(1),
    {
      id: 'customer',
      header: 'Customer',
      kind: 'text',
      render: (r) => r.customerName,
      filterValue: (r) => r.customerName,
      title: (r) => r.customerName,
    },
    {
      id: 'order',
      header: `${kind} No.`,
      kind: 'code',
      nowrap: true,
      opensRow: true,
      render: (r) => r.orderCode,
      filterValue: (r) => r.orderCode,
    },
    {
      id: 'orderDate',
      header: `${kind} Date`,
      kind: 'date',
      nowrap: true,
      render: (r) => fmtDate(r.orderDate),
      filterValue: (r) => r.orderDate,
    },
    {
      id: 'pol',
      header: 'POL',
      kind: 'code',
      nowrap: true,
      render: (r) => r.clientPoLineNo ?? '—',
      filterValue: (r) => r.clientPoLineNo,
    },
    {
      id: 'itemCode',
      header: 'Item Code',
      kind: 'code',
      nowrap: true,
      render: (r) => <span className="mono fw-700">{r.itemCode ?? '—'}</span>,
      filterValue: (r) => r.itemCode,
    },
    {
      id: 'itemName',
      header: 'Item Name',
      kind: 'text',
      render: (r) => r.itemName ?? '—',
      filterValue: (r) => r.itemName,
      title: (r) => r.itemName ?? '',
    },
    {
      id: 'customerDeliveryDate',
      header: twoLineHead('Customer Delivery Date'),
      label: 'Customer Delivery Date',
      kind: 'date',
      nowrap: true,
      render: (r) => fmtDate(r.customerDeliveryDate),
      filterValue: (r) => r.customerDeliveryDate,
    },
    {
      id: 'plannedEndDate',
      header: twoLineHead('Planned End Date'),
      label: 'Planned End Date',
      kind: 'date',
      nowrap: true,
      render: (r) =>
        salesPlannedLate(r) ? (
          <span className="cjs-red">{fmtDate(r.plannedEndDate)}</span>
        ) : (
          fmtDate(r.plannedEndDate)
        ),
      filterValue: (r) => r.plannedEndDate,
      title: (r) => (salesPlannedLate(r) ? 'After the Customer Delivery Date' : ''),
    },
    {
      id: 'proTargetDate',
      header: twoLineHead('PRO Target Date'),
      label: 'PRO Target Date',
      kind: 'date',
      nowrap: true,
      render: (r) => fmtDate(r.proTargetDate),
      filterValue: (r) => r.proTargetDate,
    },
    {
      id: 'month',
      header: 'Month',
      // Centred like a date, but not `date`: Excel would turn "Dec 2026" into 01-12-2026.
      kind: 'badge',
      nowrap: true,
      render: (r) => monthText(r) ?? '—',
      filterValue: monthText,
      title: () => 'Month of the PRO Target Date',
    },
    {
      id: 'weekNo',
      header: twoLineHead('Week No.'),
      label: 'Week No.',
      kind: 'code',
      nowrap: true,
      render: (r) => salesWeek(r.proTargetDate) ?? '—',
      filterValue: (r) => salesWeek(r.proTargetDate),
      title: () => 'Week of the PRO Target Date',
    },
    {
      id: 'orderQty',
      header: twoLineHead('Order Qty'),
      label: 'Order Qty',
      kind: 'num',
      nowrap: true,
      hiddenByDefault: true,
      render: (r) => qtyText(r.orderQty),
      filterValue: (r) => r.orderQty,
    },
    qtyCol(
      'planQty',
      'Plan Qty',
      (r) => r.planQty,
      (t) => t.planQty,
    ),
    qtyCol(
      'proClosedQty',
      'PRO Closed Qty',
      (r) => r.proClosedQty,
      (t) => t.proClosedQty,
    ),
    qtyCol('pendingQty', 'Pending Qty', salesPendingQty, (t) => t.pendingQty),
    ...(showPrice ? PRICE_COLUMNS : []),
    {
      id: 'overdueDays',
      header: twoLineHead('Overdue Days'),
      label: 'Overdue Days',
      kind: 'num',
      nowrap: true,
      render: (r) => {
        const days = salesOverdueDays(r, today);
        if (days === null) return '—';
        return days > 0 ? <span className="cjs-red">{days}</span> : '0';
      },
      filterValue: (r) => salesOverdueDays(r, today),
    },
    {
      id: 'proStatus',
      header: 'PRO Status',
      kind: 'badge',
      nowrap: true,
      render: proStatus,
      filterValue: (r) => SALES_PRO_STATE_LABEL[salesProState(r)],
      title: (r) =>
        r.pros
          .map((p) => `${p.code}: ${qtyText(p.closedQty)} of ${qtyText(p.orderQty)} closed`)
          .join('\n') || 'No Production Order yet',
    },
  ];
}
