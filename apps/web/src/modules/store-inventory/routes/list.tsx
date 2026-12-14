// Store / Inventory (PL-SI-1) — per-item current stock dashboard.
// Mirrors legacy renderStore (HTML L24803). KPI strip + filter + per-item table
// with Physical / Reserved / Available, Min Qty, On PO, At Vendor, Mfg Pending,
// + actions: ± Adjust (modal), Min Qty (modal).
//
// PHASE 4 GROUP 5 — migrated off the legacy plain `.innovic-table` onto the
// ruled sheet, with modules/invoices/routes/list.tsx and
// modules/clients/routes/list.tsx as the reference. The composition is the
// canonical one and nothing else:
//
//   <TabStrip>              🏬 Inventory | 📖 Stock Ledger
//   <ListHeader>            title · count · SearchInput · primary (+ StatStrip)
//   <Panel><DataTable>      THE ruled sheet — loading + empty are its own states
//   <ListFooter>            count line · 💡 hint
//   <PageState>             load failure
//   <Modal>                 ± Adjust · Min Qty · + Manual Receipt
//
// Everything this file used to draw by hand — the tab strip, the section header,
// the search box, the <table>/<thead>, the loading / error / colSpan-empty rows,
// the UOM `.tag` span, the overlay boxes, the raw `.form-grid` + `.innovic-input`
// markup, the hand-rolled item dropdown, the red error div — now comes from ui/.
// What is left here is the DATA and the RULES.
//
// WHAT DID NOT CHANGE: the route (no search params — tab, filter and search all
// stay local state, so a reload lands on Inventory / all / empty search exactly
// as before), the un-debounced `search` straight into the query, the
// `item_create` → `perms.edit` gate on all three writes (± Adjust, Min Qty and
// Manual Receipt post through the same adjust-stock endpoint, so a saved balance
// can only be restated by an L3+ hand), the absence of a view gate (this screen
// has never had one — adding it would hide the page from accounts that can read
// it today), the Reserved drill-down, the single un-paged fetch, and every qty
// colour rule below.
//
// QTY COLOURS ARE LOAD-BEARING (ADR-180) and are carried over value for value:
//   Physical  green when > 0 · red at exactly 0 · muted when negative
//   Reserved  purple, underlined and clickable when > 0 · quiet — when 0
//   Available cyan when > 0 · muted at 0 or below
//   On PO blue · At Vendor orange · Mfg Pending amber, each muted at 0
// They are NOT a StatusBadge map: these are quantities, not statuses, and the
// colour says which BUCKET the pieces are in, so each one stays an explicit
// token on the number it belongs to.
//
// The low-stock row keeps its red wash, now as `tr.row-low` — a `<tr>`
// background cannot survive the sheet's per-cell cream/white alternation, so the
// rule uses the same inset-shadow technique as `.row-selected`
// (styles/innovic-theme.css) and the `--red3` token in place of the screen's
// hand-written rgba().
//
// Two legacy features are still NOT ported (reported as parity gaps):
//   - per-row History button (legacy L24847/24953) — needs a per-item txn
//     fetch; /store-transactions cannot filter by item from the URL today.
//   - Recent Store Transactions panel (legacy L24903) — not on this payload.

import type {
  AdjustStockInput,
  ListStoreInventoryResponse,
  SetMinStockInput,
  StoreInventoryRow,
} from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { StockLedger } from '@/modules/store-transactions/components/stock-ledger';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Button, Tag } from '@/ui/core';
import { DataTable, Panel, StatStrip, type DataTableColumn, type StatStripItem } from '@/ui/data';
import { Banner, Modal } from '@/ui/feedback';
import { FormField, FormGrid, Input, SearchableSelect, Select } from '@/ui/forms';
import { ListFooter, ListHeader, PageState, RowActions } from '@/ui/layout';
import { TabStrip } from '@/ui/navigation';
import { useAdjustStock, useSetMinStock, useStoreInventory } from '../api';
import { ReservationDrilldown } from '../components/reservation-drilldown';

type FilterKey = 'all' | 'low' | 'zero';

const TABS = [
  { key: 'inventory', label: '🏬 Inventory' },
  { key: 'ledger', label: '📖 Stock Ledger' },
];

export const storeInventoryRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'store-inventory',
  component: StoreInventoryPage,
});

function StoreInventoryPage(): React.JSX.Element {
  // Tier-driven, per department (Store). Was admin/manager on `users.role`.
  // Every write on this screen — ± Adjust, Min Qty and Manual Receipt, which
  // posts through the same adjust-stock endpoint — moves a saved balance, so
  // all three sit on `edit`: an L2 Data Entry hand cannot restate stock.
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'item_create');
  const canEdit = perms.edit;
  // Inventory | Stock Ledger tabs — Stock Ledger is the former standalone screen.
  const [tab, setTab] = useState<'inventory' | 'ledger'>('inventory');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [adjustRow, setAdjustRow] = useState<StoreInventoryRow | null>(null);
  const [minRow, setMinRow] = useState<StoreInventoryRow | null>(null);
  const [showManualReceipt, setShowManualReceipt] = useState(false);
  // ADR-180 — which item's Reserved number was clicked (the drill-down).
  const [reservedRow, setReservedRow] = useState<StoreInventoryRow | null>(null);

  const { data, isLoading, isFetching, isError, error } = useStoreInventory({
    filter,
    search: search.trim() || undefined,
  });

  const rows = data?.rows ?? [];

  // Widths are `%` and must sum to 100 WITH the Action column, so the sheet
  // never scrolls sideways. Two sets, because the Action column only exists for
  // a hand that may write: 88 + 12 with it, 100 on their own without it.
  const W = canEdit
    ? {
        code: '10%',
        name: '15%',
        material: '9%',
        uom: '5%',
        physical: '8%',
        reserved: '8%',
        available: '8%',
        min: '6%',
        onPo: '6%',
        atVendor: '7%',
        mfg: '6%',
      }
    : {
        code: '11%',
        name: '18%',
        material: '11%',
        uom: '6%',
        physical: '9%',
        reserved: '9%',
        available: '9%',
        min: '6%',
        onPo: '6%',
        atVendor: '8%',
        mfg: '7%',
      };

  const columns: DataTableColumn<StoreInventoryRow>[] = [
    {
      header: 'Item Code',
      width: W.code,
      className: 'td-code',
      nowrap: true,
      // Item codes are the main thing on a store row: mono 700 (from .td-code
      // inside the sheet) in the item-code purple, never the faint --text3.
      render: (row) => <span style={{ color: 'var(--purple)' }}>{row.itemCode}</span>,
    },
    {
      header: 'Item Name',
      width: W.name,
      align: 'left',
      className: 'fw-700',
      ellipsis: true,
      key: 'itemName',
    },
    {
      header: 'Material',
      width: W.material,
      className: 'text2',
      ellipsis: true,
      render: (row) => row.material ?? '—',
      title: (row) => row.material ?? '',
    },
    {
      header: 'UOM',
      width: W.uom,
      nowrap: true,
      render: (row) => <Tag tone="neutral">{row.uom}</Tag>,
    },
    // ADR-180 — three numbers, three columns, always in this order:
    // Physical − Reserved = Available.
    {
      header: (
        <span title="On the shelf, reserved or not. Reserving never changes it.">Physical</span>
      ),
      width: W.physical,
      headColor: 'var(--green)',
      nowrap: true,
      render: (row) => (
        <>
          <span
            className="mono fw-700"
            style={{
              color:
                row.inStock > 0
                  ? 'var(--green)'
                  : row.inStock === 0
                    ? 'var(--red)'
                    : 'var(--text3)',
            }}
          >
            {row.inStock}
          </span>
          {row.lowStock ? (
            <div className="fw-700" style={{ fontSize: 'var(--fs-xs)', color: 'var(--red)' }}>
              ⚠ LOW
            </div>
          ) : null}
        </>
      ),
    },
    {
      header: (
        <span title="Promised to SO lines but still on the shelf — click a number to see where">
          Reserved
        </span>
      ),
      width: W.reserved,
      headColor: 'var(--purple)',
      nowrap: true,
      // Reserved opens the list of SO lines holding this item's stock. It is a
      // dialog, not a route, so it stays a <button>.
      render: (row) =>
        row.reservedQty > 0 ? (
          <button
            type="button"
            className="mono fw-700"
            onClick={() => setReservedRow(row)}
            title="See which SO lines are holding this stock"
            style={{
              background: 'none',
              border: 'none',
              padding: 0,
              font: 'inherit',
              fontWeight: 700,
              color: 'var(--purple)',
              textDecoration: 'underline',
              cursor: 'pointer',
            }}
          >
            {row.reservedQty}
          </button>
        ) : (
          <span className="mono text3">—</span>
        ),
    },
    {
      header: (
        <span title="Physical − Reserved: what a new order may still be promised">Available</span>
      ),
      width: W.available,
      headColor: 'var(--cyan)',
      nowrap: true,
      render: (row) => (
        <span
          className="mono fw-700"
          style={{ color: row.availableQty > 0 ? 'var(--cyan)' : 'var(--text3)' }}
          title="Physical − Reserved"
        >
          {row.availableQty}
        </span>
      ),
    },
    {
      header: 'Min Qty',
      width: W.min,
      className: 'mono text3',
      nowrap: true,
      render: (row) => row.minQty || '—',
    },
    {
      header: 'On PO',
      width: W.onPo,
      headColor: 'var(--blue)',
      nowrap: true,
      render: (row) => (
        <span className="mono" style={{ color: row.onPoQty > 0 ? 'var(--blue)' : 'var(--text3)' }}>
          {row.onPoQty || '—'}
        </span>
      ),
    },
    {
      header: 'At Vendor',
      width: W.atVendor,
      headColor: 'var(--orange)',
      nowrap: true,
      render: (row) => (
        <span
          className="mono"
          style={{ color: row.atVendorQty > 0 ? 'var(--orange)' : 'var(--text3)' }}
        >
          {row.atVendorQty || '—'}
        </span>
      ),
      title: (row) =>
        row.atVendorQty > 0 ? `${row.atVendorQty} pcs out at an OSP vendor — not on the shelf` : '',
    },
    {
      header: 'Mfg Pending',
      width: W.mfg,
      headColor: 'var(--amber)',
      nowrap: true,
      render: (row) => (
        <span
          className="mono"
          style={{ color: row.mfgPendingQty > 0 ? 'var(--amber)' : 'var(--text3)' }}
        >
          {row.mfgPendingQty || '—'}
        </span>
      ),
    },
  ];

  // Legacy L24876-24891 rendered these as a grid of KPI cards. Counts above a
  // list are ONE StatStrip (design-ref README, "Uniformity rule"); the two
  // ADR-180 totals (Reserved, Available) are plain totals, so they render as
  // <div>s and are not announced as controls. All / Low / Zero DO filter.
  const stats: StatStripItem[] = data ? buildStats(data.summary, filter, setFilter) : [];

  return (
    <div>
      <TabStrip
        label="Store view"
        tabs={TABS}
        activeKey={tab}
        onChange={(k) => setTab(k === 'ledger' ? 'ledger' : 'inventory')}
      />

      {tab === 'ledger' ? (
        <StockLedger />
      ) : (
        <>
          <ListHeader
            icon="🏬"
            title="Store / Inventory"
            count={data ? rows.length : undefined}
            noun="item"
            filterNote={filter === 'all' ? undefined : filter}
            search={search}
            onSearch={setSearch}
            searchPlaceholder="Search item code, name, material, UOM…"
            updating={!isLoading && isFetching}
            primary={
              canEdit ? (
                <Button variant="primary" onClick={() => setShowManualReceipt(true)}>
                  + Manual Receipt
                </Button>
              ) : null
            }
          >
            {stats.length > 0 ? <StatStrip items={stats} /> : null}
          </ListHeader>

          {isError ? (
            <PageState
              state="error"
              message={error instanceof Error ? error.message : 'Failed to load inventory'}
            />
          ) : (
            <>
              <Panel
                title="Stock Levels"
                bodyPadding="none"
                actions={
                  filter === 'all' ? null : (
                    <Button size="sm" variant="ghost" onClick={() => setFilter('all')}>
                      Show All
                    </Button>
                  )
                }
              >
                <DataTable
                  columns={columns}
                  rows={rows}
                  loading={isLoading}
                  rowKey={(row) => row.itemId}
                  emptyText="No items in master"
                  // The low-stock red wash. See the note at the top of the file
                  // for why it is a class and not a <tr> background.
                  rowClassName={(row) => (row.lowStock ? 'row-low' : undefined)}
                  rowActionsWidth="12%"
                  rowActions={
                    canEdit
                      ? (row) => (
                          // Neither action is navigation — both open a dialog —
                          // so they sit in RowActions' `extra` slot rather than
                          // becoming fake View / Edit links.
                          <RowActions
                            extra={
                              <>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setAdjustRow(row)}
                                  title="Adjust stock"
                                >
                                  ± Adjust
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => setMinRow(row)}
                                  title="Set the low-stock alert level"
                                >
                                  Min Qty
                                </Button>
                              </>
                            }
                          />
                        )
                      : undefined
                  }
                />
              </Panel>

              {data ? (
                <ListFooter
                  total={rows.length}
                  noun="item"
                  hint="Stock is automatically updated via GRN (inward) and Dispatch (outward). Use ± Adjust for manual corrections. Reserving stock for an order does NOT change Physical — it only moves pieces from Available to Reserved. Click a Reserved number to see which orders are holding it."
                />
              ) : null}
            </>
          )}

          {adjustRow ? <AdjustModal row={adjustRow} onClose={() => setAdjustRow(null)} /> : null}
          {minRow ? <SetMinModal row={minRow} onClose={() => setMinRow(null)} /> : null}
          {showManualReceipt ? (
            <ManualReceiveModal onClose={() => setShowManualReceipt(false)} rows={rows} />
          ) : null}
          {reservedRow ? (
            <ReservationDrilldown
              itemId={reservedRow.itemId}
              itemCode={reservedRow.itemCode}
              itemName={reservedRow.itemName}
              onClose={() => setReservedRow(null)}
            />
          ) : null}
        </>
      )}
    </div>
  );
}

// ONE strip, one row — the shared <StatStrip>, not a grid of cards. The two
// ADR-180 totals (Reserved, Available) join the four that were already here;
// a 4-column card grid would have pushed them onto a second row.
function buildStats(
  summary: ListStoreInventoryResponse['summary'],
  filter: FilterKey,
  setFilter: (k: FilterKey) => void,
): StatStripItem[] {
  return [
    {
      key: 'all',
      label: 'Total Items',
      count: summary.totalItems,
      color: 'var(--cyan)',
      sub: `${summary.totalStockPieces} physical pieces in store`,
      active: filter === 'all',
      onClick: () => setFilter('all'),
    },
    {
      key: 'reserved',
      label: 'Reserved Pieces',
      count: summary.totalReservedPieces,
      color: 'var(--purple)',
      sub: 'Promised to SO lines, still on the shelf',
      title: 'Total pieces held by active reservations',
    },
    {
      key: 'available',
      label: 'Available Pieces',
      count: summary.totalAvailablePieces,
      color: 'var(--green)',
      sub: 'Physical − Reserved',
      title: 'What a new order may still be promised',
    },
    {
      key: 'inStock',
      label: 'Items in Stock',
      count: summary.itemsInStockCount,
      color: 'var(--green)',
    },
    {
      key: 'low',
      label: 'Low Stock Alert',
      count: summary.lowStockCount,
      color: 'var(--red)',
      sub: 'Below minimum level',
      active: filter === 'low',
      onClick: () => setFilter(filter === 'low' ? 'all' : 'low'),
    },
    {
      key: 'zero',
      label: 'Zero Stock',
      count: summary.zeroStockCount,
      color: 'var(--amber)',
      active: filter === 'zero',
      onClick: () => setFilter(filter === 'zero' ? 'all' : 'zero'),
    },
  ];
}

/** The Physical / Reserved / Available line every stock dialog opens with. */
function StockLine({ row }: { row: StoreInventoryRow }): React.JSX.Element {
  return (
    <div
      style={{
        marginBottom: 'var(--sp-3)',
        padding: 'var(--sp-2) var(--sp-3)',
        background: 'var(--bg3)',
        borderRadius: 'var(--radius2)',
      }}
    >
      <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
        Physical Stock:
      </span>
      <span
        className="mono fw-700"
        style={{ fontSize: 'var(--fs-md)', color: 'var(--green)', marginLeft: 'var(--sp-2)' }}
      >
        {row.inStock} {row.uom}
      </span>
      <span className="text3" style={{ fontSize: 'var(--fs-xs)', marginLeft: 'var(--sp-3)' }}>
        Reserved{' '}
        <b className="mono" style={{ color: 'var(--purple)' }}>
          {row.reservedQty}
        </b>{' '}
        · Available{' '}
        <b className="mono" style={{ color: 'var(--cyan)' }}>
          {row.availableQty}
        </b>
      </span>
    </div>
  );
}

function AdjustModal({
  row,
  onClose,
}: {
  row: StoreInventoryRow;
  onClose: () => void;
}): React.JSX.Element {
  const [direction, setDirection] = useState<'add' | 'remove'>('add');
  const [qty, setQty] = useState('');
  const [remarks, setRemarks] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const mut = useAdjustStock();

  const onSave = (): void => {
    setErr(null);
    const q = Number(qty);
    if (!Number.isFinite(q) || q <= 0) {
      setErr('Enter a valid quantity');
      return;
    }
    if (!remarks.trim()) {
      setErr('Enter a reason for the adjustment');
      return;
    }
    const input: AdjustStockInput = {
      itemId: row.itemId,
      direction,
      qty: q,
      remarks: remarks.trim(),
    };
    mut.mutate(input, {
      onSuccess: () => onClose(),
      onError: (e) => setErr(e instanceof Error ? e.message : 'Adjust failed'),
    });
  };

  return (
    <Modal
      title={`± Stock Adjustment — ${row.itemCode} (${row.itemName})`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onSave} loading={mut.isPending}>
            {mut.isPending ? 'Saving…' : 'Adjust'}
          </Button>
        </>
      }
    >
      <StockLine row={row} />
      <FormGrid>
        <FormField label="Adjustment Type" size="md" htmlFor="adj-direction">
          <Select
            id="adj-direction"
            value={direction}
            onChange={(e) => setDirection(e.target.value === 'remove' ? 'remove' : 'add')}
            options={[
              { value: 'add', label: '+ Add Stock' },
              { value: 'remove', label: '- Remove Stock' },
            ]}
          />
        </FormField>
        <FormField label="Quantity" required size="sm" htmlFor="adj-qty">
          <Input
            id="adj-qty"
            type="number"
            min={1}
            mono
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="0"
          />
        </FormField>
        <FormField label="Reason / Remarks" required size="full" htmlFor="adj-remarks">
          <Input
            id="adj-remarks"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Physical count correction, damage, etc."
          />
        </FormField>
      </FormGrid>
      {err ? (
        <Banner tone="error" role="alert" flush>
          {err}
        </Banner>
      ) : null}
    </Modal>
  );
}

function SetMinModal({
  row,
  onClose,
}: {
  row: StoreInventoryRow;
  onClose: () => void;
}): React.JSX.Element {
  const [val, setVal] = useState(String(row.minQty));
  const [err, setErr] = useState<string | null>(null);
  const mut = useSetMinStock();

  const onSave = (): void => {
    setErr(null);
    const n = Number(val);
    if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) {
      setErr('Enter a non-negative integer');
      return;
    }
    const input: SetMinStockInput = { itemId: row.itemId, minQty: n };
    mut.mutate(input, {
      onSuccess: () => onClose(),
      onError: (e) => setErr(e instanceof Error ? e.message : 'Save failed'),
    });
  };

  return (
    <Modal
      title={`Min Stock — ${row.itemCode} (${row.itemName})`}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onSave} loading={mut.isPending}>
            {mut.isPending ? 'Saving…' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="text3" style={{ fontSize: 'var(--fs-sm)', marginBottom: 'var(--sp-3)' }}>
        Sets the low-stock alert threshold for <b>{row.itemName}</b>. Items show a ⚠ LOW tag when
        current stock ≤ this value. Use 0 to disable.
      </div>
      <FormGrid>
        <FormField label="Min Stock Qty" size="sm" htmlFor="min-qty">
          <Input
            id="min-qty"
            type="number"
            min={0}
            mono
            value={val}
            onChange={(e) => setVal(e.target.value)}
          />
        </FormField>
      </FormGrid>
      {err ? (
        <Banner tone="error" role="alert" flush>
          {err}
        </Banner>
      ) : null}
    </Modal>
  );
}

// Legacy storeReceiveManual (HTML L24981) — manual stock IN entry. Today the
// underlying ledger writes `source_type='manual_adjust'` via the existing
// AdjustStock service; the "Source" dropdown + Ref No fields shown in the
// legacy modal are stored only on the local input here and folded into the
// remarks string (a DELTA to track separately — adding source/ref to
// store_transactions requires a backend schema bump).
function ManualReceiveModal({
  onClose,
  rows,
}: {
  onClose: () => void;
  rows: StoreInventoryRow[];
}): React.JSX.Element {
  const [itemId, setItemId] = useState<string | null>(null);
  const [qty, setQty] = useState('');
  const [source, setSource] = useState('Production');
  const [refNo, setRefNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const mut = useAdjustStock();

  const selected = useMemo(() => rows.find((r) => r.itemId === itemId) ?? null, [rows, itemId]);
  // The picker is the shared SearchableSelect over the rows already on screen —
  // no second fetch, and no `onSearch`, because this list is fully in memory.
  // `searchText` carries the material so typing a material still finds the row,
  // exactly as the hand-rolled dropdown's code|name|material filter did.
  const options = useMemo(
    () =>
      rows.map((r) => ({
        id: r.itemId,
        code: r.itemCode,
        name: r.itemName,
        searchText: r.material,
      })),
    [rows],
  );

  const onSave = (): void => {
    setErr(null);
    if (!itemId) {
      setErr('Select an item');
      return;
    }
    const q = Number(qty);
    if (!Number.isFinite(q) || q <= 0) {
      setErr('Enter a valid quantity');
      return;
    }
    const composedRemarks = [
      `Manual receipt · source=${source}`,
      refNo.trim() ? `ref=${refNo.trim()}` : null,
      remarks.trim() || null,
    ]
      .filter(Boolean)
      .join(' · ');

    const input: AdjustStockInput = {
      itemId,
      direction: 'add',
      qty: q,
      remarks: composedRemarks,
    };
    mut.mutate(input, {
      onSuccess: () => onClose(),
      onError: (e) => setErr(e instanceof Error ? e.message : 'Failed to record receipt'),
    });
  };

  return (
    <Modal
      title="+ Manual Stock Receipt"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={onSave} loading={mut.isPending}>
            {mut.isPending ? 'Saving…' : 'Receive'}
          </Button>
        </>
      }
    >
      <FormGrid>
        <FormField
          label="Item"
          required
          size="lg"
          htmlFor="mr-item"
          // The per-option "· stock N uom" line the old dropdown printed, moved
          // under the field so it survives the picked state too.
          help={
            selected
              ? `Physical ${selected.inStock} ${selected.uom} · Reserved ${selected.reservedQty} · Available ${selected.availableQty}`
              : undefined
          }
        >
          <SearchableSelect
            id="mr-item"
            value={itemId}
            onChange={setItemId}
            options={options}
            placeholder="🔍 Type item code, name or material…"
          />
        </FormField>
        <FormField label="Quantity" required size="sm" htmlFor="mr-qty">
          <Input
            id="mr-qty"
            type="number"
            min={1}
            mono
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="0"
          />
        </FormField>
        <FormField label="Source" size="md" htmlFor="mr-source">
          <Select
            id="mr-source"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            options={['Production', 'Purchase', 'Return', 'Other']}
          />
        </FormField>
        <FormField label="Reference No." size="md" htmlFor="mr-ref">
          <Input
            id="mr-ref"
            value={refNo}
            onChange={(e) => setRefNo(e.target.value)}
            placeholder="JC / PO / GRN number"
          />
        </FormField>
        <FormField label="Remarks" size="full" htmlFor="mr-remarks">
          <Input
            id="mr-remarks"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Optional notes"
          />
        </FormField>
      </FormGrid>
      {err ? (
        <Banner tone="error" role="alert" flush>
          {err}
        </Banner>
      ) : null}
    </Modal>
  );
}
