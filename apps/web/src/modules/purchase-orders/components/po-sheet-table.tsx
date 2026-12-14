// Purchase Orders — List View, the ruled sheet.
//
// PHASE 4 (group 5): the hand-written <table>/<colgroup>/<thead> and the 2×2
// `jc-row-acts` button grid are gone; this is now <DataTable> inside a
// <Panel bodyPadding="none">, the same sheet every other register draws.
// The 💡 hint that used to sit under the table moved to the route's
// <ListFooter> — that is the one place the hint and the count line live
// (ui/data/DataTable.tsx, "WHAT THIS COMPONENT DOES NOT OWN").
//
// Split out of routes/list.tsx to keep that file reviewable (CLAUDE.md §12).
//
// One row per PO, one column per thing the card already shows: PO No. + date,
// type chip, vendor, PR ref, lines, total / received / pending qty, value,
// status, and the SAME row actions with the SAME gates as the card — the route
// builds the cluster once and hands it to both views, so the two can never
// disagree. Nothing here reads a field the card does not, except Value, which
// is `totalAmount` off the list payload — the API nulls it when the viewer's
// access hides prices, and that null renders as "—".

import { type PurchaseOrderListItem } from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { useMemo, type ReactNode } from 'react';
import { Badge, StatusBadge } from '@/ui/core';
import { DataTable, Panel, type DataTableColumn } from '@/ui/data';

// Whole rupees, Indian grouping — the same shape the Invoices list uses.
const inr = (v: number): string => `₹${Math.round(v).toLocaleString('en-IN')}`;

export function PoSheetTable({
  rows,
  loading,
  emptyText,
  onOpen,
  rowActions,
}: {
  rows: PurchaseOrderListItem[];
  loading: boolean;
  emptyText: string;
  /** Row click → PO detail page. Same handler the card's bands use. */
  onOpen: (id: string) => void;
  /** The route's shared action cluster — same buttons, same gates, as the card. */
  rowActions: (po: PurchaseOrderListItem) => ReactNode;
}): React.JSX.Element {
  // Widths are `%` and must sum to 100 WITH the Action column
  // (rowActionsWidth below): 4+11+5+16+10+5+7+7+7+7+7 = 86, + 14 = 100, so the
  // sheet never scrolls sideways. Carried over unchanged from the hand-written
  // <colgroup> this replaces. Centred by the standard; only Vendor is
  // left-aligned so the names share one edge, and Value is right-aligned
  // because it is money.
  const columns = useMemo<DataTableColumn<PurchaseOrderListItem>[]>(
    () => [
      { header: 'Sr No', width: '4%', className: 'text3', nowrap: true, render: (_po, i) => i + 1 },
      {
        header: 'PO No.',
        width: '11%',
        nowrap: true,
        // A real <Link>, so the code can be ctrl/middle-clicked into a new tab.
        // stopPropagation sits on the link, not the cell, so clicking the rest
        // of the cell still opens the row.
        render: (po) => (
          <>
            <Link
              to="/purchase-orders/$id"
              params={{ id: po.id }}
              className="td-code"
              style={{ color: 'var(--blue)', fontWeight: 800 }}
              title="Open the PO detail page"
              onClick={(e) => e.stopPropagation()}
            >
              {po.code}
            </Link>
            {/* The PO date as a second line, not a column — the widths above
                already add up and the date belongs to the number. */}
            <div className="mono text3" style={{ fontSize: 'var(--fs-xs)' }}>
              {po.poDate}
            </div>
          </>
        ),
      },
      {
        header: 'PO Type',
        width: '5%',
        nowrap: true,
        // Same chip the card shows — amber JW, teal SVC, blue MAT.
        render: (po) =>
          po.poType === 'job_work' ? (
            <Badge tone="amber">JW</Badge>
          ) : po.poType === 'service' ? (
            <Badge tone="teal">SVC</Badge>
          ) : (
            <Badge tone="blue">MAT</Badge>
          ),
      },
      {
        header: 'Vendor',
        width: '16%',
        align: 'left',
        className: 'fw-700',
        ellipsis: true,
        render: (po) => po.vendorName ?? po.vendorCodeText ?? '—',
        title: (po) => po.vendorName ?? po.vendorCodeText ?? '',
      },
      {
        header: 'PR Ref',
        width: '10%',
        className: 'mono fw-700',
        nowrap: true,
        render: (po) => <span style={{ color: 'var(--purple)' }}>{po.prCodeText ?? '—'}</span>,
      },
      { header: 'Lines', width: '5%', className: 'mono', nowrap: true, key: 'lineCount' },
      { header: 'Total Qty', width: '7%', className: 'mono fw-700', nowrap: true, key: 'totalQty' },
      {
        header: 'Received',
        width: '7%',
        className: 'mono fw-700',
        nowrap: true,
        headColor: 'var(--green)',
        render: (po) => (
          <span style={{ color: po.receivedQty > 0 ? 'var(--green)' : 'var(--text3)' }}>
            {po.receivedQty}
          </span>
        ),
      },
      {
        header: 'Pending',
        width: '7%',
        className: 'mono fw-700',
        nowrap: true,
        render: (po) => {
          const pending = po.totalQty - po.receivedQty;
          return (
            <span style={{ color: pending > 0 ? 'var(--amber)' : 'var(--green)' }}>{pending}</span>
          );
        },
      },
      {
        header: 'Value',
        width: '7%',
        align: 'right',
        className: 'mono',
        nowrap: true,
        // null = prices hidden for this viewer (API-side), NOT "no value yet".
        render: (po) =>
          po.totalAmount == null ? <span className="text3">—</span> : inr(po.totalAmount),
      },
      {
        header: 'PO Status',
        width: '7%',
        nowrap: true,
        // kind="po", whose map (draft grey · open blue · partial / qc_pending
        // amber · closed green · cancelled grey) is the SAME map the local
        // po-status-badge.tsx carries, checked value by value — nothing about
        // what a colour means has changed.
        render: (po) => <StatusBadge kind="po" status={po.status} />,
      },
    ],
    [],
  );

  return (
    <Panel bodyPadding="none">
      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        emptyText={emptyText}
        rowKey={(po) => po.id}
        onRowClick={(po) => onOpen(po.id)}
        rowActionsWidth="14%"
        rowActions={rowActions}
      />
    </Panel>
  );
}
