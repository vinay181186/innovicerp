// Assembly Tracker list (PL-5 + PL-5b). All Equipment SOs with assembled /
// dispatched counts + status badge. Click-through to the per-SO tracker.
//
// PL-5b parity port (renderAssemblyTracker L28738–28787):
//   - 5 status tiles (Total / Waiting / Ready / Assembling / Done) above table
//   - Search input + status filter dropdown
//   - Due Date column
// Legacy renders ONE screen: an accordion of per-SO cards. The port splits it —
// this list is legacy's collapsed card header (L28782–28787); the expanded body
// (L28788–28884) is /assemblies/$soId. Both map to renderAssemblyTracker in
// docs/page-registry.yaml. See docs/PARITY/assytracker.md §0/§8 for that DELTA.
//
// Port additions with NO legacy counterpart (kept deliberately, not parity):
//   - red/bold Due when overdue (legacy L28785 prints the date unstyled)
//   - active-tile indicator + click-to-toggle (legacy tiles only set the filter)
//   - Dispatched column (legacy shows it only in the expanded body, L28795)
//
// PHASE 4 GROUP 5 — moved off the plain `.innovic-table` onto the ruled sheet.
// Canonical LIST composition (design-ref/README.md "Uniformity rule"):
//   ListHeader(+StatStrip) → Panel/DataTable → ListFooter
// The five hand-built KPI tiles became ONE StatStrip, the local Toolbar became
// ListHeader's search + tools, the <table>/<thead> became DataTable, the three
// `.empty-state` / spinner panels became DataTable's own states + PageState,
// and the status chip became <StatusBadge kind="assembly">, whose map carries
// these exact four colours so this list and /assemblies/$soId cannot drift.
//
// What did NOT change: the route and its (absent) search params — status and
// search have never been in the URL and still are not; the same
// `useAssembliesList` fetch (the endpoint takes no limit / offset and returns
// every equipment SO, so the footer is in scroll-count mode with no cap and
// there is no pager to keep); the same client-side filter + search over
// soCode / customerName / bomCode / bomName / partName; the same tile-toggle
// behaviour; the same badge text; the same overdue rule
// (dueDate < today && status !== 'done'); the same columns in the same order;
// the same two empty-state sentences. This screen has no permission gate and
// still has none.

import type { AssemblyListItem } from '@innovic/shared';
import { Link, createRoute, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { authenticatedRoute } from '@/routes/_authenticated';
import { StatusBadge } from '@/ui/core';
import { DataTable, Panel, StatStrip, type DataTableColumn } from '@/ui/data';
import { Select } from '@/ui/forms';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';
import { useAssembliesList } from '../api';

export const assemblyListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'assemblies',
  component: AssemblyListPage,
});

type StatusKey = AssemblyListItem['status'];
type FilterKey = 'all' | StatusKey;

// Legacy badge text (L28778–28781). The waiting variant's "— <ready>/<total>"
// component counter used to be dropped because the list payload carried no
// readiness figures; listAssemblies now computes them (batched), so it reads
// exactly as legacy does. The COLOURS live in StatusBadge's `assembly` map
// (green / cyan / teal / amber, legacy L28778–28781); only the text is here.
function statusBadgeLabel(row: AssemblyListItem): string {
  switch (row.status) {
    case 'ready':
      return 'ALL READY ✓';
    case 'assembling':
      return `Assembling ${row.assembledQty}/${row.orderQty}`;
    case 'done':
      return `Done ✓ ${row.assembledQty}/${row.orderQty}`;
    case 'waiting':
      return row.totalCount > 0 ? `Waiting — ${row.readyCount}/${row.totalCount}` : 'Waiting';
  }
}

// Tile order matches legacy L28747–28749. `--teal` is the token; the old code
// wrote `var(--teal, #14b8a6)` with a hex fallback, which the house rules ban
// and which was never needed — tokens.css has declared --teal all along.
const TILES: Array<{ key: FilterKey; label: string; color: string }> = [
  { key: 'all', label: 'Total', color: 'var(--blue)' },
  { key: 'waiting', label: 'Waiting', color: 'var(--amber)' },
  { key: 'ready', label: 'Ready', color: 'var(--green)' },
  { key: 'assembling', label: 'Assembling', color: 'var(--cyan)' },
  { key: 'done', label: 'Done', color: 'var(--teal)' },
];

const FILTERS: Array<{ value: FilterKey; label: string }> = [
  { value: 'all', label: 'All Status' },
  { value: 'waiting', label: 'Waiting' },
  { value: 'ready', label: 'Ready' },
  { value: 'assembling', label: 'Assembling' },
  { value: 'done', label: 'Done' },
];

function AssemblyListPage(): React.JSX.Element {
  const navigate = useNavigate();
  const { data, isLoading, isFetching, isError, error } = useAssembliesList();
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState<string>('');

  const today = new Date().toISOString().slice(0, 10);

  const counts = useMemo(() => {
    const c: Record<FilterKey, number> = { all: 0, waiting: 0, ready: 0, assembling: 0, done: 0 };
    if (data) {
      c.all = data.items.length;
      for (const it of data.items) c[it.status]++;
    }
    return c;
  }, [data]);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.items.filter((it) => {
      if (filter !== 'all' && it.status !== filter) return false;
      if (q) {
        // Legacy matches on soNo + customer + partName + BOM NAME (L28768).
        // bomName was not in the payload before, so a search for the BOM by
        // name silently matched nothing.
        const hay =
          `${it.soCode} ${it.customerName ?? ''} ${it.bomCode ?? ''} ${it.bomName ?? ''} ${it.partName ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, filter, search]);

  // Widths sum to 100 — this register has no Action column (it never had one:
  // the row's only action is opening its tracker).
  const columns: DataTableColumn<AssemblyListItem>[] = [
    {
      header: 'Sr No',
      width: '5%',
      className: 'text3',
      nowrap: true,
      render: (_row, idx) => idx + 1,
    },
    {
      header: 'SO No.',
      width: '13%',
      className: 'td-code',
      nowrap: true,
      // A real <Link>, so the SO number keeps ctrl-click / middle-click / "open
      // in new tab". stopPropagation sits on the link, not the cell, so a click
      // anywhere else in the cell still opens the row.
      render: (row) => (
        <Link
          to="/assemblies/$soId"
          params={{ soId: row.soId }}
          style={{ color: 'inherit', textDecoration: 'none' }}
          onClick={(e) => e.stopPropagation()}
        >
          {row.soCode}
        </Link>
      ),
    },
    {
      header: 'Customer',
      width: '20%',
      align: 'left',
      className: 'fw-700',
      ellipsis: true,
      title: (row) => row.customerName ?? '',
      render: (row) => row.customerName ?? '—',
    },
    {
      header: 'BOM No.',
      width: '18%',
      // Legacy prints "BOM: <bomNo> Rev <n>" plus the BOM NAME in the card
      // title (L28784-28785). Two lines on purpose — the code is the fact, the
      // name is the caption — so this cell is the one that does not nowrap.
      render: (row) => (
        <>
          <span className="td-code">
            {row.bomCode ?? '—'}
            {/* Loose != null on purpose: web and API deploy independently, so
                for a few minutes the old API returns no bomRevision at all.
                Strict !== null would print "Rev undefined". */}
            {row.bomRevision != null ? ` BOM Rev ${row.bomRevision}` : ''}
          </span>
          {row.bomName ? (
            <div className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
              {row.bomName}
            </div>
          ) : null}
        </>
      ),
      title: (row) => row.bomName ?? '',
    },
    {
      header: 'Due Date',
      width: '10%',
      nowrap: true,
      render: (row) => {
        const overdue = row.dueDate !== null && row.dueDate < today && row.status !== 'done';
        return (
          <span
            className={overdue ? 'fw-700' : undefined}
            style={overdue ? { color: 'var(--red)' } : undefined}
          >
            {row.dueDate ?? '—'}
          </span>
        );
      },
    },
    { header: 'Required', width: '7%', className: 'mono fw-700', nowrap: true, key: 'orderQty' },
    {
      header: 'Assembled',
      width: '8%',
      className: 'mono fw-700',
      nowrap: true,
      render: (row) => <span style={{ color: 'var(--green2)' }}>{row.assembledQty}</span>,
    },
    {
      header: 'Dispatched',
      width: '8%',
      className: 'mono fw-700',
      nowrap: true,
      render: (row) => <span style={{ color: 'var(--cyan)' }}>{row.dispatchedQty}</span>,
    },
    {
      header: 'Assembly Status',
      width: '11%',
      nowrap: true,
      render: (row) => (
        <StatusBadge kind="assembly" status={row.status} label={statusBadgeLabel(row)} />
      ),
    },
  ];

  return (
    <div>
      <ListHeader
        icon="🔧"
        title="Assembly Tracker"
        count={data ? filtered.length : undefined}
        noun="assembly order"
        filterNote={filter === 'all' ? undefined : filter}
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search SO, customer, item…"
        updating={isFetching && !isLoading}
        tools={
          <Select
            aria-label="Assembly Status"
            fieldWidth="md"
            value={filter}
            options={FILTERS}
            onChange={(e) => setFilter(e.target.value as FilterKey)}
          />
        }
      >
        {/* Five separate KPI tiles became ONE StatStrip (design-ref README,
            "Uniformity rule"). Each cell still sets — and un-sets — the same
            filter it always did; the active one is underlined in its own colour
            instead of ringed, which is the standard active marker. */}
        <StatStrip
          items={TILES.map((t) => ({
            key: t.key,
            label: t.label,
            count: counts[t.key],
            color: t.color,
            active: filter === t.key,
            onClick: () => setFilter(filter === t.key ? 'all' : t.key),
          }))}
        />
      </ListHeader>

      {isError ? (
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'Failed to load assemblies'}
        />
      ) : (
        <Panel bodyPadding="none">
          <DataTable
            columns={columns}
            rows={filtered}
            loading={isLoading}
            rowKey={(row) => row.soId}
            onRowClick={(row) =>
              void navigate({ to: '/assemblies/$soId', params: { soId: row.soId } })
            }
            // The two sentences are unchanged, and still chosen the same way:
            // an empty REGISTER tells you how to get one, an empty FILTER tells
            // you it is the filter.
            emptyText={
              data && data.items.length > 0
                ? 'No results match your filter.'
                : 'No equipment assembly orders found. Create an Equipment SO with a linked BOM to see assembly tracking here.'
            }
          />
        </Panel>
      )}

      {data ? (
        <ListFooter
          total={data.items.length}
          shown={filtered.length}
          noun="assembly order"
          hint="Click a row to open its per-SO assembly tracker · click a count above to filter by status."
        />
      ) : null}
    </div>
  );
}
