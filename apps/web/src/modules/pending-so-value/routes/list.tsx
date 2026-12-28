// Pending SO Value (PL-PSV-1) — sales revenue / cashflow rollup.
//
// Mirrors legacy renderPendingSOValue (HTML L19272). The ONE Innovic fit table
// (ADR-199, table standard 2026-10-01): one ruled sheet, the first column (SO
// No.) always pinned and carrying the row's ▸. The money totals are the
// engine's column-following totals (showTotals + per-column `total`), so a
// money column moved into ▸ takes its total with it — this replaced the old
// hand-written <tfoot> row. ▸ opens SO Date, Invoiced Value and Received
// (default-hidden columns). The columns, money formatter and row tint live in
// components/psv-columns.tsx. See docs/PARITY/pendingsovalue.md.
//
// ADR-201 (2026-10-02): 25 SOs a page with Prev / Next (page in the URL). The
// SO Filter, the search and Sort & Filter run on the server over every SO; the
// KPI strip and the totals row are the server's totals over every matching SO.

import type {
  PendingSoValueFilter,
  PendingSoValueResponse,
  PendingSoValueRow,
} from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { z } from 'zod';
import { normalizeSearchTerm } from '@/components/shared/search-match';
import { todayIst } from '@/lib/date';
import { LIST_PAGE_SIZE, pageOffset, pageSearchParam, useClampPage } from '@/lib/list-paging';
import { authenticatedRoute } from '@/routes/_authenticated';
import { OrderSfFilter } from '@/modules/order-options/components/order-sf-filter';
import { DataTable, Panel, StatStrip } from '@/ui/data';
import { ReportShell } from '@/ui/data/ReportShell';
import { ClearableSearch, Select, useClearableSearch } from '@/ui/forms';
import { ListFooter } from '@/ui/layout';
import { useServerSortFilter } from '@/ui/data/sort-filter/server-state';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { TEAL, inr, psvColumns, psvRowTint } from '../components/psv-columns';
import { usePendingSoValue } from '../api';

export const pendingSoValueRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'pending-so-value',
  validateSearch: z.object({ page: pageSearchParam }),
  component: PendingSoValuePage,
});

const FILTERS: Array<{ key: PendingSoValueFilter; label: string }> = [
  { key: 'open', label: 'Open' },
  { key: 'all', label: 'All SOs' },
  { key: 'overdue', label: 'Overdue' },
  { key: 'completed', label: 'Closed' },
];
const DEFAULT_FILTER: PendingSoValueFilter = 'open';

const pct = (a: number, b: number): string => (b > 0 ? `${Math.round((a / b) * 100)}%` : '0%');

function PendingSoValuePage(): React.JSX.Element {
  const [filter, setFilter] = useState<PendingSoValueFilter>(DEFAULT_FILTER);
  const [search, setSearch] = useState<string>('');
  const term = normalizeSearchTerm(search);
  const box = useClearableSearch();
  const navigate = pendingSoValueRoute.useNavigate();
  const { page } = pendingSoValueRoute.useSearch();
  const gotoPage = useCallback(
    (p: number): void => {
      void navigate({ search: { page: p }, replace: true });
    },
    [navigate],
  );
  // The search goes to the server 300 ms after typing stops → page 1.
  const applySearch = (text: string): void => {
    setSearch(text);
    if (normalizeSearchTerm(text) !== term) gotoPage(1);
  };
  const sf = useServerSortFilter(TABLE_KEYS.pendingSoValue, () => gotoPage(1));
  const { data, isLoading, isError, error } = usePendingSoValue({
    filter,
    search: term || undefined,
    sf: sf.param,
    limit: LIST_PAGE_SIZE,
    offset: pageOffset(page),
  });
  useClampPage(page, data?.total, gotoPage);
  const rows = data?.rows ?? [];

  // Money hidden for L1 Viewers: the API nulls every value on this report, so
  // the KPI strip, the money columns and the totals row are dropped. Told by
  // the server, not inferred from a null money field.
  const priceHidden = !!data && !data.priceVisible;
  const today = todayIst();
  const columns = useMemo(
    () => psvColumns(priceHidden, today, data?.totals, pageOffset(page) + 1),
    [priceHidden, today, data?.totals, page],
  );
  const defaultHidden = priceHidden ? ['so_date'] : ['so_date', 'invoiced_value', 'received_value'];

  const emptyText =
    term || sf.filtering
      ? 'No SOs match.'
      : `No SOs in ${FILTERS.find((f) => f.key === filter)?.label ?? 'this filter'}.`;

  return (
    <ReportShell
      fill
      title="Pending SO Value"
      filters={
        <>
          <ClearableSearch
            {...box.props}
            id="psv-search"
            label="Search"
            placeholder="Search SO No., customer…"
            debounceMs={300}
            value={search}
            onChange={applySearch}
          />
          {/* Clear remounts the picker, dropping a half-typed order. */}
          <OrderSfFilter key={box.props.resetKey} sf={sf} field="soCode" kind="so" />
          <Select
            id="psv-filter"
            aria-label="SO Filter"
            title="SO Filter"
            value={filter}
            options={FILTERS.map((f) => ({ value: f.key, label: `SO Filter: ${f.label}` }))}
            onChange={(e) => {
              setFilter(e.target.value as PendingSoValueFilter);
              gotoPage(1);
            }}
          />
        </>
      }
      clearDisabled={filter === DEFAULT_FILTER && !search && !box.typed && !sf.filtering}
      onClear={() => {
        box.reset();
        setFilter(DEFAULT_FILTER);
        setSearch('');
        sf.clearFilters();
        gotoPage(1);
      }}
      kpis={data && !priceHidden ? <KpiStrip totals={data.totals} /> : undefined}
      footer={
        data ? (
          <ListFooter
            total={data.total}
            noun="SO"
            page={page}
            pageSize={LIST_PAGE_SIZE}
            onPage={gotoPage}
          />
        ) : null
      }
    >
      {isError ? (
        <div className="panel">
          <div className="panel-body">
            <div className="empty-state" style={{ color: 'var(--red2)' }}>
              {error instanceof Error
                ? error.message
                : 'Could not load pending SO value. Try again.'}
            </div>
          </div>
        </div>
      ) : (
        <Panel fill bodyPadding="none">
          <DataTable<PendingSoValueRow>
            tableKey={TABLE_KEYS.pendingSoValue}
            columns={columns}
            rows={rows}
            rowKey={(r) => r.soId}
            loading={isLoading}
            sortFilterServer={sf}
            empty={emptyText}
            defaultHidden={defaultHidden}
            // The engine's column-following totals replace the old hand-written
            // <tfoot>: each money column's `total` (the SERVER's sum over every
            // matching SO) sits under its own column and moves with it into ▸.
            // No totals row for a Viewer (no money).
            showTotals={!priceHidden}
            totalsLabel="Total"
            rowClassName={(r) => psvRowTint(r, today)}
            onRowClick={(r) => void navigate({ to: '/sales-orders/$id', params: { id: r.soId } })}
          />
        </Panel>
      )}
    </ReportShell>
  );
}

function KpiStrip({ totals }: { totals: PendingSoValueResponse['totals'] }): React.JSX.Element {
  const o = Number(totals.orderValue);
  const d = Number(totals.dispatchedValue);
  const p = Number(totals.pendingValue);
  const i = Number(totals.invoicedValue);
  const out = Number(totals.outstandingValue);
  return (
    <StatStrip
      items={[
        {
          key: 'order',
          label: 'Order Value',
          count: inr(totals.orderValue),
          color: 'var(--cyan)',
          sub: `${totals.soCount} SOs`,
        },
        {
          key: 'dispatched',
          label: 'Dispatched Value',
          count: inr(totals.dispatchedValue),
          color: 'var(--green2)',
          sub: pct(d, o),
        },
        {
          key: 'pending',
          label: 'Value to Dispatch',
          count: inr(totals.pendingValue),
          color: 'var(--amber2)',
          sub: pct(p, o),
        },
        {
          key: 'invoiced',
          label: 'Invoiced Value',
          count: inr(totals.invoicedValue),
          color: TEAL,
          sub: `${pct(i, d)} of dispatched`,
        },
        {
          key: 'received',
          label: 'Received',
          count: inr(totals.receivedValue),
          color: 'var(--green2)',
          sub: `${pct(Number(totals.receivedValue), i)} of invoiced`,
        },
        {
          key: 'outstanding',
          label: 'Outstanding Amount',
          count: inr(totals.outstandingValue),
          color: out > 0 ? 'var(--red)' : 'var(--green)',
          sub: `${pct(out, i)} of invoiced`,
        },
      ]}
    />
  );
}
