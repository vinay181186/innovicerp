// Purchase Orders list (UI-003-04). Ports legacy renderPurchaseOrders L25209.
//
// PHASE 4 (group 5) — composed from apps/web/src/ui/, following the group-1
// reference implementation (modules/clients/routes/list.tsx) and the screen the
// design system itself was built from:
//
//   <ListHeader>            title · count · SearchInput · status / type selects
//                           · ⟳ Updating… · + New PO · ☰ List / ▦ Card
//   filter chip row         "Filtered: open" + Show All
//   <PoSheetTable>          LIST VIEW — the ruled sheet (Panel + DataTable)
//   … or the card list      CARD VIEW — the same anatomy, kit primitives inside
//   <ListFooter>            count line · 💡 hint
//   <PageState>             no-access, load failure, and the card view's states
//
// NO KPI strip: this register has never had one (ISSUE-030 — legacy's stat-card
// filter row was deliberately not ported) and the design reference for this
// screen shows none either.
//
// Gone from this file: the hand-built sticky band, the bare <input>, the two
// raw <select>s, the three hand-written loading / error / empty panels, the
// local QtyBox, the local status badge, the emoji row-action buttons and the
// hand-written count line. What stays is the DATA and the RULES.
//
// WHAT DID NOT CHANGE:
//   · the route and its four search params (`search`, `status`, `poType`,
//     `page`), the 300ms debounce on the URL write, normalizeSearchTerm, every
//     filter writing page: 1;
//   · ONE fetch capped at 200, offset 0 — no Prev/Next. `page` stays in
//     validateSearch (a deep link may still carry it) but nothing pages on it,
//     exactly as before, so the footer is the scroll-count line;
//   · the permission expressions: + New PO = entry (L2 and up), Edit and
//     Create DC = edit (L3 and up); Edit hidden on a closed PO; DC only where
//     the PO sends material out (job work OR service) and is past draft;
//     Assign Task hidden on a closed / cancelled PO and self-gated inside;
//   · the List / Card choice remembered per browser in a try/catch;
//   · the card's accent bar (green closed · red cancelled · blue otherwise).
//
// PO STATUS COLOURS are now <StatusBadge kind="po">, whose map (draft grey ·
// open blue · partial / qc_pending amber · closed green · cancelled grey) is
// the SAME map the local po-status-badge.tsx carries, checked value by value.
// That file stays: the PO detail page still imports it, and that is another
// screen's migration.
//
// Legacy deltas kept deliberately (see docs/ISSUES.md ISSUE-030):
//  - The CARD shows no "Value" (legacy L25256): when it was built the list
//    payload carried no amount. The list payload now has `totalAmount`
//    (migration 0078, nulled when the viewer may not see prices), so the sheet
//    shows it; the card stays as it was.
//  - "PR ref" occupies legacy's SO/JW slot: the payload has `prCodeText` but no
//    SO/JW back-reference (legacy reads first.soRefId → CASCADE.findOrder).
//  - No "PO Creation Pending — Approved PRs" panel (L25315-25331). ISSUE-030.
//  - No expand-to-lines (L25276-25303) — the list payload has no lines — and so
//    the tip line at L25358 that advertises it is not shipped either (trap 1,
//    ISSUE-017).
//  - No Approve/Reject/Print row actions: see ISSUE-030. Both live on the
//    detail page, one click away via View.
//  - Search placeholder does not list columns (trap 1 — legacy's "Search PO,
//    vendor, item…" box is a client-side filter over rendered rows; ours is a
//    server-side match). The API now matches PO code, PR ref, vendor code AND
//    vendor name, status, PO type, PO date and the item code / item name on the
//    lines — too many to name in a 240px box, and a listed-columns placeholder
//    goes stale the moment the API widens again, so it stays generic.

import {
  type ListPurchaseOrdersQuery,
  PO_STATUSES,
  PO_TYPES,
  poSendsMaterialOut,
  type PoStatus,
  type PoType,
  type PurchaseOrderListItem,
} from '@innovic/shared';
import { Link, createRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { normalizeSearchTerm } from '@/components/shared/search-match';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { AssignTaskButton } from '@/modules/tasks/components/assign-task-button';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Badge, Button, Icon, StatusBadge } from '@/ui/core';
import { QtyStrip } from '@/ui/data';
import { Select } from '@/ui/forms';
import { ListFooter, ListHeader, PageState, RowActions, ViewToggle } from '@/ui/layout';
import { usePurchaseOrdersList } from '../api';
import { PoSheetTable } from '../components/po-sheet-table';

// No pagination — mirror the SO/WO list: one fetch, scroll (no Prev/Next). The
// PO list-query cap is 200; the count line flags a rare larger set.
const LIST_LIMIT = 200;

// Where the List / Card choice is remembered (per browser).
const VIEW_STORAGE_KEY = 'po-list-view';

const listSearchSchema = z.object({
  search: z.string().optional(),
  status: z.enum(PO_STATUSES).optional(),
  poType: z.enum(PO_TYPES).optional(),
  page: z.coerce.number().int().positive().default(1),
});

export const purchaseOrdersListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'purchase-orders',
  validateSearch: listSearchSchema,
  component: PurchaseOrdersListPage,
});

/** Left accent bar — green closed, red cancelled, blue otherwise. */
function accentFor(po: PurchaseOrderListItem): string {
  if (po.status === 'closed') return 'var(--green)';
  if (po.status === 'cancelled') return 'var(--red)';
  return 'var(--blue)';
}

function PurchaseOrdersListPage(): React.JSX.Element {
  const search = purchaseOrdersListRoute.useSearch();
  const navigate = purchaseOrdersListRoute.useNavigate();

  const [searchInput, setSearchInput] = useState(search.search ?? '');
  useEffect(() => {
    setSearchInput(search.search ?? '');
  }, [search.search]);

  // List View (the sheet) vs Card View (the original cards). List is the
  // default; the choice is remembered per browser, wrapped in try/catch so a
  // locked-down browser (no localStorage) still renders.
  const [view, setView] = useState<'list' | 'card'>(() => {
    try {
      return localStorage.getItem(VIEW_STORAGE_KEY) === 'card' ? 'card' : 'list';
    } catch {
      return 'list';
    }
  });
  const changeView = (next: 'list' | 'card'): void => {
    setView(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, next);
    } catch {
      // ignore — persistence is best-effort
    }
  };

  useEffect(() => {
    // normalizeSearchTerm (shared) — trims and collapses inner spacing so
    // "  IN-PO  26 " and "IN-PO 26" are one query, one cache entry, one URL.
    //
    // The debounce stays HERE, not on <ListHeader>'s SearchInput: what is being
    // delayed is the URL write, and the box must show the keystroke at once.
    const trimmed = normalizeSearchTerm(searchInput);
    const next = trimmed === '' ? undefined : trimmed;
    if (next === search.search) return;
    const id = window.setTimeout(() => {
      void navigate({ search: (prev) => ({ ...prev, search: next, page: 1 }), replace: true });
    }, 300);
    return () => window.clearTimeout(id);
  }, [searchInput, search.search, navigate]);

  const query: ListPurchaseOrdersQuery = useMemo(
    () => ({
      search: search.search,
      status: search.status,
      poType: search.poType,
      limit: LIST_LIMIT,
      offset: 0,
    }),
    [search.search, search.status, search.poType],
  );

  const { data, isLoading, isFetching, isError, error } = usePurchaseOrdersList(query);
  // Tier-driven, per department (po_create sits in Purchase). Replaces the old
  // admin-or-manager flag, which collapsed all seven tiers into two and gave a
  // manager the same rights everywhere.
  //   + New PO          -> entry (L2 Data Entry and up)
  //   Edit / Create DC  -> edit  (L3 Editor and up; L2 creates but cannot alter)
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'po_create');
  const canAdd = perms.entry;
  const canEdit = perms.edit;

  const total = data?.total ?? 0;
  const rows = data?.items ?? [];

  // Legacy L25347-25348: when a filter is on, the header names it and a
  // "Show All" button clears it. Legacy's `_poFlt` is set by the stat cards;
  // ours by the status / type selects, which drive the same table.
  const activeFilter = [search.status, search.poType]
    .filter((v): v is PoStatus | PoType => Boolean(v))
    .map((v) => v.replaceAll('_', ' '))
    .join(', ');

  const openPo = (id: string): void => {
    void navigate({ to: '/purchase-orders/$id', params: { id } });
  };

  /** The row actions, in the sheet's order: View · Edit · DC · Assign. ONE
   *  definition for both views — `labelled` draws the card's text buttons
   *  instead of the sheet's icons, so the gates cannot drift apart. There is
   *  no Delete on this register (a PO is cancelled on its detail page). */
  const rowActions = (po: PurchaseOrderListItem, labelled: boolean): ReactNode => (
    <RowActions
      labelled={labelled}
      // View and Edit are ROUTES, so they stay real links — ctrl-click /
      // middle-click / "open in new tab" keep working.
      viewTo={`/purchase-orders/${po.id}`}
      editTo={canEdit && po.status !== 'closed' ? `/purchase-orders/${po.id}/edit` : undefined}
      renderLink={(p) => <Link {...p} />}
      extra={
        <>
          {/* Job Work AND Service both send material out — same DC lane. */}
          {canEdit && poSendsMaterialOut(po.poType) && po.status !== 'draft' ? (
            <Link
              to="/delivery-challans/new"
              search={{ poId: po.id }}
              className={`btn btn-ghost btn-sm${labelled ? '' : ' btn-icon'}`}
              title="Create DC"
              onClick={(e) => e.stopPropagation()}
            >
              {labelled ? 'Create DC' : <Icon name="package" size={13} />}
            </Link>
          ) : null}
          {po.status !== 'closed' && po.status !== 'cancelled' ? (
            <AssignTaskButton
              linkedRef={{
                type: 'purchase_order',
                id: po.id,
                display: `PO ${po.code}`,
                navPage: `/purchase-orders/${po.id}`,
              }}
              suggestedTitle={`Follow up ${po.code}`}
              {...(labelled ? {} : { className: 'btn btn-ghost btn-sm btn-icon', label: '' })}
            />
          ) : null}
        </>
      }
    />
  );

  // "Hide page" (Access Control → Config): once access has loaded, a user
  // whose VIEW was removed for this page sees the no-access panel, not the
  // page. `eff` is undefined only while access is still loading — don't block
  // then, or every legitimate user flashes this panel on cold load.
  if (eff && !perms.view) {
    return <PageState as="page" state="noaccess" />;
  }

  return (
    <div>
      {/* The frozen header band: title, count, search, the two filter selects,
          + New PO and the view switch stay pinned while the rows scroll
          underneath. */}
      <ListHeader
        title="Purchase Orders"
        icon="🛒"
        count={total}
        noun="purchase order"
        filterNote={activeFilter || undefined}
        search={searchInput}
        onSearch={setSearchInput}
        searchPlaceholder="Search this list…"
        updating={isFetching && !isLoading}
        tools={
          <>
            <Select
              aria-label="Filter by PO status"
              value={search.status ?? ''}
              options={[
                { value: '', label: 'All statuses' },
                ...PO_STATUSES.map((s) => ({ value: s, label: s.replaceAll('_', ' ') })),
              ]}
              onChange={(e) => {
                const v = e.target.value as PoStatus | '';
                void navigate({
                  search: (prev) => ({ ...prev, status: v === '' ? undefined : v, page: 1 }),
                  replace: true,
                });
              }}
            />
            <Select
              aria-label="Filter by PO type"
              value={search.poType ?? ''}
              options={[
                { value: '', label: 'All types' },
                ...PO_TYPES.map((t) => ({ value: t, label: t.replaceAll('_', ' ') })),
              ]}
              onChange={(e) => {
                const v = e.target.value as PoType | '';
                void navigate({
                  search: (prev) => ({ ...prev, poType: v === '' ? undefined : v, page: 1 }),
                  replace: true,
                });
              }}
            />
            <ViewToggle value={view} onChange={changeView} />
          </>
        }
        primary={
          canAdd ? (
            <Link to="/purchase-orders/from-pr" className="btn btn-primary">
              <Icon name="plus" size={14} /> New PO
            </Link>
          ) : null
        }
      />

      {/* The filter chip row — what is filtered, and the one button that
          clears both selects at once. */}
      {activeFilter ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--sp-2)',
            marginBottom: 'var(--panel-gap)',
            fontSize: 'var(--fs-sm)',
          }}
        >
          <span className="text3">Filtered:</span>
          <Badge tone="amber">{activeFilter}</Badge>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void navigate({
                search: (prev) => ({ ...prev, status: undefined, poType: undefined, page: 1 }),
                replace: true,
              })
            }
          >
            Show All
          </Button>
        </div>
      ) : null}

      {isError ? (
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'Failed to load purchase orders'}
        />
      ) : view === 'list' ? (
        // ── LIST VIEW (the ruled sheet) ──────────────────────────────────────
        <PoSheetTable
          rows={rows}
          loading={isLoading}
          emptyText="No purchase orders yet"
          onOpen={openPo}
          rowActions={(po) => rowActions(po, false)}
        />
      ) : isLoading ? (
        <PageState state="loading" />
      ) : rows.length === 0 ? (
        <PageState state="empty" message="No purchase orders yet" />
      ) : (
        // ── CARD VIEW (the original anatomy; kit primitives inside) ──────────
        rows.map((po) => {
          const pending = po.totalQty - po.receivedQty;
          return (
            <div
              key={po.id}
              className="panel"
              style={{
                display: 'flex',
                overflow: 'hidden',
                padding: 0,
                marginBottom: 'var(--panel-gap)',
                // The 4px left accent bar — the same one <Panel accent> draws;
                // spelled here because this card is a flex row, not a Panel.
                borderLeft: `var(--sp-1) solid ${accentFor(po)}`,
              }}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* Band 1: identity + type + status + actions */}
                <div
                  onClick={() => openPo(po.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--sp-2)',
                    flexWrap: 'wrap',
                    padding: 'var(--sp-2) var(--sp-4)',
                    cursor: 'pointer',
                  }}
                >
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
                  {po.poType === 'job_work' ? (
                    <Badge tone="amber">JW</Badge>
                  ) : po.poType === 'service' ? (
                    <Badge tone="teal">SVC</Badge>
                  ) : (
                    <Badge tone="blue">MAT</Badge>
                  )}
                  <span className="fw-700" style={{ fontSize: 'var(--fs-sm)' }}>
                    {po.vendorName ?? po.vendorCodeText ?? '—'}
                  </span>
                  <StatusBadge kind="po" status={po.status} />
                  <span style={{ flex: 1 }} />
                  {rowActions(po, true)}
                </div>
                {/* Band 2: metric strip + meta line */}
                <div
                  onClick={() => openPo(po.id)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--sp-3)',
                    flexWrap: 'wrap',
                    padding: '0 var(--sp-4) var(--sp-2)',
                    cursor: 'pointer',
                  }}
                >
                  <QtyStrip
                    items={[
                      { label: 'Total Qty', value: po.totalQty },
                      {
                        label: 'Received',
                        value: po.receivedQty,
                        color: po.receivedQty > 0 ? 'var(--green)' : 'var(--text3)',
                      },
                      {
                        label: 'Pending',
                        value: pending,
                        color: pending > 0 ? 'var(--red)' : 'var(--green)',
                      },
                      { label: 'Lines', value: po.lineCount },
                    ]}
                  />
                  <div
                    className="mono text3"
                    style={{
                      fontSize: 'var(--fs-xs)',
                      display: 'flex',
                      gap: 'var(--sp-1)',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                    }}
                  >
                    <span className="text2">{po.poDate}</span>
                    <span>·</span>
                    <span>
                      PR{' '}
                      <span className="fw-700" style={{ color: 'var(--purple)' }}>
                        {po.prCodeText ?? '—'}
                      </span>
                    </span>
                  </div>
                </div>
              </div>
            </div>
          );
        })
      )}

      {/* Scroll-count mode, NOT a pager: this register fetches once at offset 0
          with a cap of 200, so the line warns when the server truncated the
          set rather than offering pages that do not exist. */}
      <ListFooter
        total={total}
        noun="purchase order"
        limit={LIST_LIMIT}
        hint={
          view === 'list'
            ? 'Click a row to open the purchase order.'
            : 'Click a card to open the purchase order.'
        }
      />
    </div>
  );
}
