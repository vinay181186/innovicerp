// Customer Material Issue (ADR-079 — job-work cycle completion) — folded in as
// the "Issue" tab of the Party Material screen (formerly standalone
// /party-material-issues). Issues client-supplied ("party") material to a Job
// Card for in-house machining; debits the separate party stock, never own-stock
// store_transactions.
//
// ADR-199 conversion (table standard 2026-10-01): the hand-written
// `.innovic-table` is now the shared FIT table (<DataTable tableKey={
// partyMaterialIssues}>). Columns, the ▸ Remarks expand and both modals live in
// sibling files so every file clears the 400-line rule (this one was 724). Data,
// filters, the server-side search and the mutations are unchanged.

import { Icon } from '@/ui/core';
import {
  type ListPartyMaterialIssuesQuery,
  type PartyMaterialIssueListItem,
} from '@innovic/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { normalizeSearchTerm } from '@/components/shared/search-match';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { LIST_PAGE_SIZE, pageOffset, useClampPage } from '@/lib/list-paging';
import { CancelDocDialog } from '@/modules/cancel-requests/components/cancel-doc-dialog';
import { OrderSfFilter } from '@/modules/order-options/components/order-sf-filter';
import { DataTable, Panel, ROW_TINT } from '@/ui/data';
import { useServerSortFilter } from '@/ui/data/sort-filter/server-state';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';
import { usePartyMaterialIssuesList } from '../api';
import { NewPartyMaterialIssueModal } from './new-party-material-issue-modal';
import { isIssueCancelled, partyMaterialIssueColumns } from './party-material-issue-columns';
import { PartyMaterialIssueExpand } from './party-material-issue-expand';
import { ReturnToStoreModal } from './return-to-store-modal';
import { pmiExportSpec } from '../lib/export';

// ADR-201: 25 issues a page with Prev / Next (the page lives in this tab's
// state — the tab has no route of its own). The search box and the column ▾
// Sort & Filter run on the server over the whole book; any change of them
// goes back to page 1.

// `initialSearch` — one-time seed from the host route's ?search param (Global
// Search deep link). It fills the box AND the debounced term, so the first fetch
// already carries it; typing afterwards is local and never touches the URL.
export function PartyMaterialIssueView({
  tabs,
  initialSearch,
}: {
  /** The page's tab strip, drawn under this view's header. */
  tabs?: React.ReactNode;
  initialSearch?: string | undefined;
}): React.JSX.Element {
  // Tier-driven, per department (party_create sits in Store). This view renders
  // as the Issue tab of /party-grn, so it has to gate itself — the host screen
  // passes it no access props. Cancel Issue = Edit OR Approve (ADR-235, the
  // ONE standard Cancel): Edit sends a Cancel Request, Approve decides it.
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'party_create');
  const canIssue = perms.entry;
  const canCancel = perms.edit || perms.approve;
  const [searchInput, setSearchInput] = useState(() => initialSearch ?? '');
  const [term, setTerm] = useState(() => normalizeSearchTerm(initialSearch ?? ''));
  const [showModal, setShowModal] = useState(false);
  const [cancelRow, setCancelRow] = useState<PartyMaterialIssueListItem | null>(null);
  const [returnRow, setReturnRow] = useState<PartyMaterialIssueListItem | null>(null);
  const [page, setPage] = useState(1);

  useEffect(() => {
    // normalizeSearchTerm (shared) — trims and collapses inner spacing so
    // "  IN-PMI  26 " and "IN-PMI 26" are one query, one cache entry, one fetch.
    const next = normalizeSearchTerm(searchInput);
    if (next === term) return;
    const id = window.setTimeout(() => {
      setTerm(next);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput, term]);
  const sf = useServerSortFilter(TABLE_KEYS.partyMaterialIssues, () => setPage(1));

  // The term goes to the SERVER now. It used to filter the downloaded rows in
  // the browser, which only ever searched the capped page the endpoint had
  // sent — past the cap the box quietly hid matching issues. A new term is a
  // new query key, so it refetches from page 1. Only the page on screen loads.
  const query: ListPartyMaterialIssuesQuery = useMemo(
    () => ({
      ...(term ? { search: term } : {}),
      ...(sf.param ? { sf: sf.param } : {}),
      // ADR-235 — Cancelled issues stay on the register, washed.
      includeCancelled: true,
      limit: LIST_PAGE_SIZE,
      offset: pageOffset(page),
    }),
    [term, sf.param, page],
  );

  const { data, isLoading, isFetching, isError, error } = usePartyMaterialIssuesList(query);
  const rows = data?.items ?? [];
  const onPage = useCallback((p: number) => setPage(p), []);
  useClampPage(page, data?.total, onPage);
  const columns = useMemo(() => partyMaterialIssueColumns(pageOffset(page) + 1), [page]);
  // ADR-310 — the shared Export: every row matching the search / filters /
  // Sort & Filter, in the columns the user sees.
  const exportSpec = useMemo(
    () =>
      pmiExportSpec({
        columns,
        tableKey: TABLE_KEYS.partyMaterialIssues,
        search: term || undefined,
        sfParam: sf.param,
        hideMoney: !perms.price,
      }),
    [columns, term, sf.param, perms.price],
  );

  // The rows whose Remarks are open (a row click). No extra fetch: they are on the row.
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const toggleExpand = useCallback((id: string): void => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // "Hide page" (Access Control → Config): once access has loaded, a user whose
  // VIEW was removed for this page sees the no-access panel, not the page. `eff`
  // is undefined only while access loads — don't block then, or every legitimate
  // user flashes this panel on cold load.
  if (eff && !perms.view) {
    return (
      <div>
        {tabs}
        <div className="empty-state" style={{ color: 'var(--amber2)', padding: 40 }}>
          You do not have permission to view Customer Material Issues. Ask an admin.
        </div>
      </div>
    );
  }

  return (
    <div>
      {/* THE list header (ui/layout ListHeader): title · count · search ·
          + New Issue. */}
      <ListHeader
        exportSpec={exportSpec}
        orderFilter={<OrderSfFilter sf={sf} field="jwsoCode" kind="jwso" />}
        title="Customer Material Issue"
        icon="📤"
        count={data?.total}
        noun="issue"
        search={searchInput}
        onSearch={setSearchInput}
        searchPlaceholder="Search Issue No., date, JWSO, Job Card, material, remarks…"
        updating={isFetching && !isLoading}
        onClearFilters={() => {
          sf.clearFilters();
          setSearchInput('');
        }}
        filtersActive={sf.filtering || searchInput !== ''}
        primary={
          canIssue ? (
            <button type="button" className="btn btn-primary" onClick={() => setShowModal(true)}>
              <Icon name="plus" size={14} /> New Issue
            </button>
          ) : null
        }
      >
        {tabs}
      </ListHeader>

      {isError ? (
        <PageState
          state="error"
          message={
            error instanceof Error
              ? error.message
              : 'Could not load party material issues. Try again.'
          }
        />
      ) : (
        // THE shared FIT table (ADR-199). First column (Issue No.) is pinned;
        // there is no detail page for an issue: a row click opens its Remarks
        // under it. Cancelled issues are listed too (ADR-235,
        // includeCancelled) under the cancelled wash, with nothing in their ⋯
        // to act on. Live rows: Return to store (ADR-203, canIssue) and Cancel
        // Issue (canCancel).
        <Panel bodyPadding="none">
          <DataTable
            tableKey={TABLE_KEYS.partyMaterialIssues}
            columns={columns}
            rows={rows}
            rowKey={(it) => it.id}
            loading={isLoading}
            sortFilterServer={sf}
            emptyText={
              term || sf.filtering
                ? 'No Customer Material Issues match.'
                : 'No Customer Material Issues yet.'
            }
            rowClassName={(it) => (isIssueCancelled(it) ? ROW_TINT.cancelled : undefined)}
            renderExpanded={(it) =>
              expanded.has(it.id) ? <PartyMaterialIssueExpand it={it} /> : null
            }
            wholeRowClick
            onRowClick={(it) => toggleExpand(it.id)}
            rowMenu={(it) => [
              {
                // ADR-203: unused material back from the JC into the register
                // (party_create · entry, the same gate as New Issue).
                key: 'return-to-store',
                label: 'Return to store',
                icon: 'arrow-left',
                group: 'workflow',
                hidden: !canIssue || isIssueCancelled(it),
                disabledReason:
                  it.qty - it.returnedToStoreQty <= 0
                    ? 'All of this issue is back in store'
                    : undefined,
                onSelect: () => setReturnRow(it),
              },
              {
                key: 'cancel',
                label: 'Cancel Issue',
                icon: 'x',
                group: 'danger',
                hidden: !canCancel || isIssueCancelled(it),
                onSelect: () => setCancelRow(it),
              },
            ]}
          />
        </Panel>
      )}

      {data ? (
        <ListFooter
          total={data.total}
          noun="issue"
          page={page}
          pageSize={LIST_PAGE_SIZE}
          onPage={onPage}
        />
      ) : null}

      {showModal ? <NewPartyMaterialIssueModal onClose={() => setShowModal(false)} /> : null}
      {cancelRow ? (
        <CancelDocDialog
          docType="party_material_issue"
          docId={cancelRow.id}
          docCode={cancelRow.code}
          onClose={() => setCancelRow(null)}
        />
      ) : null}
      {returnRow && canIssue ? (
        <ReturnToStoreModal row={returnRow} onClose={() => setReturnRow(null)} />
      ) : null}
    </div>
  );
}
