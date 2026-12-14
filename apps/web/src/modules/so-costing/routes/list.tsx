// SO Costing list — mirror of legacy renderSOCosting (L17249). Per-SO Material
// + Outsource + Machine-Time cost. Row → detail. Read-only. All money comes
// from so-costing/service.ts (no LIMIT, so no silent cap) — nothing is summed
// in the browser.
//
// PHASE 4 / GROUP 5 — moved off the legacy plain `.innovic-table` onto the
// ruled sheet. The canonical LIST composition (design-ref/README.md
// "Uniformity rule"), and nothing else:
//
//   <ListHeader>        💰 SO Costing · N SOs · SearchInput · ⟳ Updating…
//   <Panel><DataTable>  THE ruled sheet — loading + empty are its own states
//   <ListFooter>        count line + the 💡 hint that used to sit loose below
//   <PageState>         load failure
//
// What this file still owns is the DATA and the RULES: the single `/so-costing`
// fetch, the client-side SO/customer filter, and the server-told `priceVisible`
// column drop. Everything it used to DRAW by hand — the section header, the
// search box, the <table>/<thead>, the colSpan empty row, the loading and error
// blocks, the count-less hint line — now comes from apps/web/src/ui/.
//
// Legacy deltas kept deliberately:
//  - SO No is a <Link>; legacy L17286 makes the whole <tr> clickable via
//    onclick=_soCostDetail. Same destination — see ISSUE-017, which settled
//    this pattern (the link keeps middle-click / open-in-new-tab). The row
//    itself stays NON-clickable, exactly as it was before this migration.
//  - Money renders 2dp via the shared inrFormat; legacy L17291-96 uses
//    toFixed(0) here but toFixed(2) on the detail, so legacy's own list and
//    detail disagree on the same figure. 2dp keeps them consistent.
//
// One deliberate visual change: the five money columns align RIGHT. They were
// centred on the legacy sheet, and the table standard puts money on the right
// edge so figures of different lengths line up on their last digit.

import type { ListSoCostingResponse } from '@innovic/shared';
import { Link, createRoute } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { inrFormat } from '@/lib/print/doc-print';
import { authenticatedRoute } from '@/routes/_authenticated';
import { DataTable, Panel, type DataTableColumn } from '@/ui/data';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';

export const soCostingListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'so-costing',
  component: SoCostingListPage,
});

type SoCostingRow = ListSoCostingResponse['rows'][number];

const money = (v: number | null): string => (v != null && v > 0 ? `₹${inrFormat(v)}` : '—');

function SoCostingListPage(): React.JSX.Element {
  const { data, isLoading, isFetching, isError, error } = useQuery<ListSoCostingResponse>({
    queryKey: ['so-costing'],
    queryFn: () => apiFetch<ListSoCostingResponse>('/so-costing'),
    staleTime: 30_000,
  });
  const [search, setSearch] = useState('');

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) =>
      s ? `${r.soNo} ${r.customer ?? ''}`.toLowerCase().includes(s) : true,
    );
  }, [data?.rows, search]);

  // Money hidden for L1 Viewers: the API nulls every cost, so the 5 value
  // columns are dropped (Cost Center stays).
  // Told by the server, not inferred from a null money field: a null also means
  // "no value yet", so probing it hid money from users entitled to see it.
  const priceHidden = data ? !data.priceVisible : false;

  const total = data?.rows.length ?? 0;

  // Widths are `%` and sum to 100 under `table-layout: fixed`, so the sheet
  // never scrolls sideways — in BOTH shapes, because dropping five columns for
  // an L1 viewer has to re-budget the five that are left rather than leave a
  // 50%-wide gap. Centred by the standard; the customer and the cost centre are
  // free text so they sit left and ellipsize, and every money column sits right.
  const columns = useMemo<DataTableColumn<SoCostingRow>[]>(() => {
    const moneyColumns: DataTableColumn<SoCostingRow>[] = priceHidden
      ? []
      : [
          {
            header: 'Material',
            width: '9%',
            align: 'right',
            className: 'mono',
            nowrap: true,
            headColor: 'var(--blue)',
            render: (r) => <span style={{ color: 'var(--blue)' }}>{money(r.materialCost)}</span>,
          },
          {
            header: 'Outsource',
            width: '8%',
            align: 'right',
            className: 'mono',
            nowrap: true,
            headColor: 'var(--amber)',
            render: (r) => <span style={{ color: 'var(--amber)' }}>{money(r.outsourceCost)}</span>,
          },
          {
            header: 'Machine Time',
            width: '9%',
            align: 'right',
            className: 'mono',
            nowrap: true,
            headColor: 'var(--cyan)',
            render: (r) => <span style={{ color: 'var(--cyan)' }}>{money(r.machineTimeCost)}</span>,
          },
          {
            header: 'Total Cost',
            width: '8%',
            align: 'right',
            className: 'mono fw-700',
            nowrap: true,
            headColor: 'var(--green)',
            render: (r) => <span style={{ color: 'var(--green)' }}>{money(r.totalCost)}</span>,
          },
        ];

    return [
      {
        header: 'SO No.',
        width: priceHidden ? '16%' : '10%',
        className: 'td-code',
        nowrap: true,
        // A real <Link>, so the SO number can still be ctrl / middle-clicked
        // into a new tab. The row itself has no click handler, so nothing
        // needs stopPropagation here.
        render: (r) => (
          <Link to="/so-costing/$id" params={{ id: r.soId }} style={{ textDecoration: 'none' }}>
            {r.soNo}
          </Link>
        ),
      },
      {
        header: 'Customer',
        width: priceHidden ? '34%' : '18%',
        align: 'left',
        className: 'fw-700',
        ellipsis: true,
        render: (r) => r.customer ?? '—',
        title: (r) => r.customer ?? '',
      },
      {
        header: 'Lines',
        width: priceHidden ? '10%' : '6%',
        nowrap: true,
        key: 'lineCount',
      },
      {
        header: 'Total Qty',
        width: priceHidden ? '14%' : '8%',
        className: 'mono fw-700',
        nowrap: true,
        key: 'totalQty',
      },
      ...(priceHidden
        ? []
        : [
            {
              header: 'SO Value',
              width: '10%',
              align: 'right' as const,
              className: 'mono',
              nowrap: true,
              headColor: 'var(--green)',
              render: (r: SoCostingRow) => (
                <span style={{ color: 'var(--green)' }}>{money(r.soValue)}</span>
              ),
            },
          ]),
      {
        header: 'Cost Centre',
        width: priceHidden ? '26%' : '14%',
        align: 'left',
        ellipsis: true,
        // --teal2, not the solid --teal: the solid accents are FILLS and fail
        // 4.5:1 as text. The old `var(--teal, #0d9488)` also smuggled a raw hex
        // in as a fallback for a token that does exist.
        render: (r) => (
          <span style={{ color: 'var(--teal2)' }}>
            {r.costCenter
              ? `${r.costCenter}${r.costCenterName ? ` — ${r.costCenterName}` : ''}`
              : '—'}
          </span>
        ),
        title: (r) =>
          r.costCenter ? `${r.costCenter}${r.costCenterName ? ` — ${r.costCenterName}` : ''}` : '',
      },
      ...moneyColumns,
    ];
  }, [priceHidden]);

  return (
    <div>
      <ListHeader
        icon="💰"
        title="SO Costing"
        count={total}
        noun="SO"
        nounPlural="SOs"
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search SO, customer…"
        updating={isFetching && !isLoading}
      />

      {isError || (!isLoading && !data) ? (
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'Failed to load'}
        />
      ) : (
        <>
          <Panel bodyPadding="none">
            <DataTable
              columns={columns}
              rows={rows}
              loading={isLoading}
              rowKey={(r) => r.soId}
              emptyText="No SOs found"
            />
          </Panel>
          <ListFooter
            total={total}
            shown={rows.length}
            noun="SO"
            nounPlural="SOs"
            hint="Click an SO for the line-level breakdown. Material = with-material POs, Outsource = job-work/OSP POs, Machine Time = cycle-time × completed × machine rate."
          />
        </>
      )}
    </div>
  );
}
