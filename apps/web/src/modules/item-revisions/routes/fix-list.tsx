// Drawing Rev Fix List (Phase D, owner model 2026-10-31) — the hand-fix work
// left by moving to "one drawing per Item + Drawing Rev":
//
//   Route Cards    old cards of make items with no Drawing Rev; a new
//                  Production Order cannot use one until its Rev is set.
//   Order Lines    live SO / JWSO lines of an item whose live lines carry more
//                  than one Rev, or a suspicious Rev "0".
//   Old Stock      stock of make items in the blank (no-Rev) bucket; "Set Rev"
//                  moves it onto an Item + Rev.
//
// One read (GET /item-revisions/fix-list) answers all three; the lists are
// bounded fix lists, not registers, so they are shown whole. Each list
// empties itself as the team fixes rows. The API has no search parameter, but
// the lists are whole in the browser, so the box searches every row of the tab.

import type { FixListLine, FixListRouteCard, FixListStock } from '@innovic/shared';
import { Link, createRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';
import { oneOf, usePersistentState } from '@/lib/use-persistent-state';
import { matchesSearchTerm } from '@/components/shared/search-match';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { authenticatedRoute } from '@/routes/_authenticated';
import { DataTable, Panel, useTableView } from '@/ui/data';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';
import { TabStrip } from '@/ui/navigation';
import { useItemRevisionFixList } from '../api';
import {
  lineColumns,
  routeCardColumns,
  routeCardRowMenu,
  stockColumns,
  stockRowMenu,
} from '../components/fix-list-columns';
import { SetStockRevDialog } from '../components/set-stock-rev-dialog';
import {
  fixListExportSpec,
  withFixLineExportValues,
  withFixRouteCardExportValues,
} from '../lib/export';

export const drawingRevFixListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'drawing-rev-fix-list',
  component: DrawingRevFixListPage,
});

type TabKey = 'route-cards' | 'lines' | 'stock';

function DrawingRevFixListPage(): React.JSX.Element {
  const query = useItemRevisionFixList();
  const { data, isLoading, isError, error, isFetching } = query;
  const { data: eff } = useMyAccess();
  // The server checks every write; the screen only hides what this user
  // cannot do. Setting an old card's Rev is a Route Card edit; moving old
  // stock onto a Rev is a store stock write (same tick as ± Adjust).
  const canEditRc = effectiveFormPerms(eff, 'routecard_create').edit;
  // ADR-329 — the approver may also correct a card waiting for approval.
  const canApproveRc = effectiveFormPerms(eff, 'routecard_create').approve;
  const canSetRev = effectiveFormPerms(eff, 'item_create').edit;
  const [tab, setTab] = usePersistentState<TabKey>(
    'fix-list:tab',
    'route-cards',
    oneOf(['route-cards', 'lines', 'stock']),
  );
  const [stockRow, setStockRow] = useState<FixListStock | null>(null);
  const [term, setTerm] = useState('');
  const rcView = useTableView<FixListRouteCard>();
  const lineView = useTableView<FixListLine>();
  const stockView = useTableView<FixListStock>();
  const routeCards = useMemo(() => data?.routeCards ?? [], [data?.routeCards]);
  const lines = useMemo(() => data?.lines ?? [], [data?.lines]);
  const stock = useMemo(() => data?.stock ?? [], [data?.stock]);
  // Every plain field of the row, so a column added later is searched too.
  const shown = <T extends object>(rows: T[]): T[] =>
    rows.filter((r) =>
      matchesSearchTerm(
        Object.values(r).flatMap((v: unknown) =>
          typeof v === 'string' || typeof v === 'number'
            ? [v]
            : Array.isArray(v)
              ? v.filter((x): x is string => typeof x === 'string')
              : [],
        ),
        term,
      ),
    );

  if (hardError(query) || (isError && !data)) {
    return (
      <PageState
        state="error"
        message={error instanceof Error ? error.message : 'Could not load the fix list. Try again.'}
      />
    );
  }

  const total = routeCards.length + lines.length + stock.length;
  // ADR-310 — the shared Export: the open tab's rows after the search box and
  // the ▾ filters (the fix list is one unpaged read). Same columns + tableKey as that tab's table.
  const rcCols = withFixRouteCardExportValues(routeCardColumns(canEditRc, canApproveRc));
  const lineCols = withFixLineExportValues(lineColumns());
  const stockCols = stockColumns();
  const exportSpec =
    tab === 'route-cards'
      ? fixListExportSpec({
          tabLabel: 'Route Cards without Drawing Rev',
          tableKey: TABLE_KEYS.drawingRevFixRouteCards,
          columns: rcCols,
          rows: shown(routeCards),
          viewRef: rcView,
          rowKey: (r) => r.routeCardId,
          search: term,
        })
      : tab === 'lines'
        ? fixListExportSpec({
            tabLabel: 'Order Lines to check',
            tableKey: TABLE_KEYS.drawingRevFixLines,
            columns: lineCols,
            rows: shown(lines),
            viewRef: lineView,
            rowKey: (r) => r.lineId,
            search: term,
          })
        : fixListExportSpec({
            tabLabel: 'Old Stock without Drawing Rev',
            tableKey: TABLE_KEYS.drawingRevFixStock,
            columns: stockCols,
            rows: shown(stock),
            viewRef: stockView,
            rowKey: (r) => r.itemId,
            search: term,
          });

  return (
    <div className="page-fill">
      <RefreshFailedNote show={isError} />
      <ListHeader
        title="Drawing Rev Fix List"
        icon="🛠"
        count={total}
        noun="row to fix"
        nounPlural="rows to fix"
        search={term}
        onSearch={setTerm}
        searchPlaceholder="Search this tab: RC No., item, SO, customer, Drawing Rev…"
        updating={isFetching && !isLoading}
        exportSpec={exportSpec}
      />
      <TabStrip
        label="Drawing Rev Fix List"
        activeKey={tab}
        onChange={(k) => setTab(k as TabKey)}
        tabs={[
          {
            key: 'route-cards',
            label: 'Route Cards without Drawing Rev',
            count: routeCards.length,
          },
          { key: 'lines', label: 'Order Lines to check', count: lines.length },
          { key: 'stock', label: 'Old Stock without Drawing Rev', count: stock.length },
        ]}
      />
      <Panel fill bodyPadding="none">
        {tab === 'route-cards' ? (
          <DataTable
            tableKey={TABLE_KEYS.drawingRevFixRouteCards}
            columns={rcCols}
            rows={shown(routeCards)}
            viewRef={rcView}
            loading={isLoading}
            rowKey={(r) => r.routeCardId}
            rowMenu={(r) => routeCardRowMenu(r, canEditRc, canApproveRc)}
            renderLink={(p) => <Link {...p} />}
            emptyText={
              term.trim() ? 'No Route Cards match.' : 'Every Route Card has its Drawing Rev.'
            }
          />
        ) : tab === 'lines' ? (
          <DataTable
            tableKey={TABLE_KEYS.drawingRevFixLines}
            columns={lineCols}
            rows={shown(lines)}
            viewRef={lineView}
            loading={isLoading}
            rowKey={(r) => r.lineId}
            emptyText={
              term.trim()
                ? 'No order lines match.'
                : 'No order lines with conflicting Drawing Revs or Rev 0.'
            }
          />
        ) : (
          <DataTable
            tableKey={TABLE_KEYS.drawingRevFixStock}
            columns={stockCols}
            rows={shown(stock)}
            viewRef={stockView}
            loading={isLoading}
            rowKey={(r) => r.itemId}
            rowMenu={(r) => stockRowMenu(r, canSetRev, setStockRow)}
            emptyText={
              term.trim() ? 'No old stock lines match.' : 'No old stock without a Drawing Rev.'
            }
          />
        )}
      </Panel>
      <ListFooter total={total} noun="row to fix" nounPlural="rows to fix" />
      {stockRow ? <SetStockRevDialog row={stockRow} onClose={() => setStockRow(null)} /> : null}
    </div>
  );
}
