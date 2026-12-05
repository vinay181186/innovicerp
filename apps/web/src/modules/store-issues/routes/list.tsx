// Item Issue Register (PL-II-1) — ADR-193 phase 3b: a slip has lines and is
// issued against a Job Card, an Assembly SO or for General use. Click a row to
// see its lines and Return leftovers or Cancel it (the ONE standard Cancel,
// ADR-235). On the shared FIT DataTable (ADR-199, table standard 2026-10-01):
// ONE ROW PER SLIP (ADR-303, GET /store-issues — the line endpoint
// /store-issues/lines stays for other readers); the Issue No. and ⋯ open the
// slip view. Remarks and the cancel reason are in the slip view.

import { Icon } from '@/ui/core';
import { ISSUE_AGAINST } from '@innovic/shared';
import { createRoute, Link } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { ToolIssueRegisterView } from '@/modules/tool-issues/components/tool-issue-register-view';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { LIST_PAGE_SIZE, pageOffset, pageSearchParam, useClampPage } from '@/lib/list-paging';
import { CancelDocDialog } from '@/modules/cancel-requests/components/cancel-doc-dialog';
import { authenticatedRoute } from '@/routes/_authenticated';
import { OrderSfFilter } from '@/modules/order-options/components/order-sf-filter';
import { DataTable, Panel, ROW_TINT, renderRowMenuLink } from '@/ui/data';
import { useServerSortFilter } from '@/ui/data/sort-filter/server-state';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { ListFooter, ListHeader, PageState, RowActions } from '@/ui/layout';
import { useStoreIssuesList } from '../api';
import {
  customerMaterialIssueLink,
  issueRegisterColumns,
} from '../components/issue-register-columns';
import { IssueViewModal } from '../components/issue-view-modal';
import { useStoreIssuePrint } from '../components/use-store-issue-print';
import { TabStrip } from '@/ui/navigation';
import { issueExportSpec } from '../lib/export';

// Deep-link seed for Global Search (no detail page here): `?tab=tools&search=
// TIS-00003` opens the Tool Issues tab with its box pre-filled. Read ONCE into
// the local state below — tab clicks and typing stay local, never navigate.
// `?new=job_card&jobCardId=…` / `?new=assembly_so&salesOrderId=…` (old links; the
// JC Material tab and the assembly page now go straight to the page) forward to
// New Issue seeded.
const searchSchema = z.object({
  tab: z.enum(['items', 'tools']).optional(),
  search: z.string().optional(),
  new: z.enum(ISSUE_AGAINST).optional(),
  jobCardId: z.string().uuid().optional(),
  salesOrderId: z.string().uuid().optional(),
  // The Item Issues register's page (ADR-201: 25 rows a page, in the URL).
  page: pageSearchParam,
  // ADR-312 — ?tab=tools&open=<toolIssueId> opens that Tool Issue's view once.
  open: z.string().uuid().optional().catch(undefined),
});

export const storeIssuesListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'issue-register',
  validateSearch: searchSchema,
  component: StoreIssuesListPage,
});

function StoreIssuesListPage(): React.JSX.Element {
  const routeSearch = storeIssuesListRoute.useSearch();
  const navigate = storeIssuesListRoute.useNavigate();
  const [tab, setTab] = useState<'items' | 'tools'>(() => routeSearch.tab ?? 'items');
  // Seed this tab's box only when the landing targets it; a `?tab=tools`
  // landing must not pre-fill the Items box with a tool-issue code.
  const [search, setSearch] = useState(() =>
    (routeSearch.tab ?? 'items') === 'items' ? (routeSearch.search ?? '') : '',
  );
  const page = routeSearch.page;
  const setPage = useCallback(
    (p: number) => void navigate({ search: (prev) => ({ ...prev, page: p }), replace: true }),
    [navigate],
  );
  // The box is debounced into the server search; a new term goes to page 1.
  const [term, setTerm] = useState(() => search.trim());
  useEffect(() => {
    const next = search.trim();
    if (next === term) return;
    const id = window.setTimeout(() => {
      setTerm(next);
      setPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [search, term, setPage]);
  const [viewId, setViewId] = useState<string | null>(null);
  // ADR-235 — the slip whose standard Cancel dialog is open (row ⋯ or the view).
  const [cancelTarget, setCancelTarget] = useState<{ id: string; code: string } | null>(null);
  // Tier-driven, per department (Store). Was `role === admin || manager`, which
  // let any manager in any department post a stock issue and locked out the
  // L2 storekeeper whose job this is. This gate covers the Item Issues tab
  // only — the Tool Issues tab hits a different endpoint under a different key
  // (`toolissue_create`) and carries its own create control inside
  // `tool-issues/components/tool-issue-register-view.tsx`, gated the same way
  // (tier on `toolissue_create`); the server enforces it too.
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'issue_create');
  // A `?new=` landing forwards to the New Item Issue page (Entry only, as the +
  // button is). replace: Back must not bounce through here again.
  const canEnter = perms.entry;
  const { new: seedAgainst, jobCardId: seedJc, salesOrderId: seedSo } = routeSearch;
  useEffect(() => {
    if (seedAgainst && canEnter) {
      void navigate({
        to: '/issue-register/new',
        search: { issueAgainst: seedAgainst, jobCardId: seedJc, salesOrderId: seedSo },
        replace: true,
      });
    }
  }, [seedAgainst, seedJc, seedSo, canEnter, navigate]);
  // ADR-235 — Cancel Issue: the Edit tick raises the request, the Approve tick
  // decides it (and may Cancel now). The server re-checks both.
  const canCancel = perms.edit || perms.approve;
  // ADR-234 — the page opens on Item Issues View OR Tool Issues View; each tab
  // shows only to its own tick. A tool-only storekeeper lands on Tool Issues.
  const toolView = effectiveFormPerms(eff, 'toolissue_create').view;
  const showItemsTab = !eff || perms.view;
  const showToolsTab = !eff || toolView;
  const activeTab: 'items' | 'tools' = !showItemsTab ? 'tools' : !showToolsTab ? 'items' : tab;

  // Sort & Filter runs on the SERVER here (ADR-200): the register is paged, so
  // filtering only the loaded page would miss slips. Every change goes back to
  // page 1.
  const sf = useServerSortFilter(TABLE_KEYS.issueRegister, () => setPage(1));

  const { data, isLoading, isError, error } = useStoreIssuesList(
    {
      search: term || undefined,
      sf: sf.param,
      limit: LIST_PAGE_SIZE,
      offset: pageOffset(page),
    },
    showItemsTab,
  );
  useClampPage(page, data?.total, setPage);

  const columns = useMemo(() => issueRegisterColumns(pageOffset(page) + 1), [page]);
  // ADR-310 — the shared Export: every row matching the search / filters /
  // Sort & Filter, in the columns the user sees.
  const exportSpec = useMemo(
    () =>
      issueExportSpec({
        columns,
        tableKey: TABLE_KEYS.issueRegister,
        search: term || undefined,
        sfParam: sf.param,
        hideMoney: !perms.price,
      }),
    [columns, term, sf.param, perms.price],
  );
  // Row ⋯ Preview / Download PDF — the Item Issue Slip (use-store-issue-print.ts).
  const issuePrint = useStoreIssuePrint();
  const totalPages = Math.max(1, Math.ceil((data?.total ?? 0) / LIST_PAGE_SIZE));

  // "Hide page" (Access Control → Config): once access has loaded, a user whose
  // VIEW was removed for this page sees the no-access panel, not the page. `eff`
  // is undefined only while access loads — don't block then, or every legitimate
  // user flashes this panel on cold load.
  if (eff && !perms.view && !toolView) {
    return (
      <div className="empty-state" style={{ color: 'var(--amber2)', padding: 40 }}>
        You do not have permission to view Item Issues or Tool Issues. Ask an admin.
      </div>
    );
  }

  const tabBar = (
    <TabStrip
      label="Issue type"
      tabs={[
        ...(showItemsTab ? [{ key: 'items', label: 'Item Issues' }] : []),
        ...(showToolsTab ? [{ key: 'tools', label: 'Tool Issues' }] : []),
      ]}
      activeKey={activeTab}
      onChange={(k) => setTab(k === 'tools' ? 'tools' : 'items')}
    />
  );

  return (
    // `page-fill` (ADR-202): on the list tab the page fills the content area and the
    // TABLE is the only scrollbox, so the column header cannot ride off the top at the
    // last row. The Tool Issues tab is its own screen and keeps today's page scroll.
    <div className={activeTab === 'tools' ? undefined : 'page-fill'}>
      {activeTab === 'tools' ? (
        // key: a new ?search landing while already on this page remounts the
        // view so it re-seeds; nothing else changes the key.
        <ToolIssueRegisterView
          key={routeSearch.search ?? ''}
          initialSearch={routeSearch.search}
          linkOpenId={routeSearch.open}
          onLinkOpened={() =>
            void navigate({ search: (prev) => ({ ...prev, open: undefined }), replace: true })
          }
          tabs={tabBar}
        />
      ) : (
        <>
          {/* THE list header (ui/layout ListHeader): title · count · search ·
              + New Issue. */}
          <ListHeader
            exportSpec={exportSpec}
            orderFilter={<OrderSfFilter sf={sf} field="soCode" />}
            title="Item Issue Register"
            icon="📋"
            count={data?.total}
            noun="issue"
            search={search}
            onSearch={setSearch}
            searchPlaceholder="Search issue, item, JC, SO, name…"
            primary={
              perms.entry ? (
                <Link to="/issue-register/new" className="btn btn-primary">
                  <Icon name="plus" size={14} /> New Issue
                </Link>
              ) : null
            }
          >
            {tabBar}
          </ListHeader>

          {isError ? (
            <PageState
              state="error"
              message={error instanceof Error ? error.message : 'Could not load issues. Try again.'}
            />
          ) : (
            <Panel fill bodyPadding="none">
              <DataTable
                tableKey={TABLE_KEYS.issueRegister}
                sortFilterServer={sf}
                columns={columns}
                rows={data?.items ?? []}
                rowKey={(iss) => iss.id}
                loading={isLoading}
                empty={term || sf.filtering ? 'No issues match.' : 'No issues yet.'}
                // ADR-332 — a Customer RM row (IN-PMI-#####) opens on Party GRN ›
                // Issue, where its Return / Cancel live; a store slip opens its view.
                onRowClick={(iss) =>
                  iss.kind === 'customer_rm'
                    ? void navigate({
                        to: '/party-grn',
                        search: { tab: 'issue', search: iss.code },
                      })
                    : setViewId(iss.id)
                }
                // A cancelled (reversed) slip washes the whole row and strikes its qty.
                rowClassName={(iss) => (iss.reversedAt ? ROW_TINT.cancelled : undefined)}
                rowActionsWidth="1%"
                rowActions={(iss) =>
                  iss.kind === 'customer_rm' ? (
                    <RowActions
                      renderLink={renderRowMenuLink}
                      items={[
                        {
                          key: 'open-customer-material',
                          label: 'Open in Customer Material',
                          icon: 'package',
                          to: customerMaterialIssueLink(iss.code),
                        },
                      ]}
                    />
                  ) : (
                    <RowActions
                      onView={() => setViewId(iss.id)}
                      items={[
                        {
                          key: 'preview',
                          label: 'Preview',
                          icon: 'eye',
                          onSelect: () =>
                            void issuePrint('preview', { id: iss.id, code: iss.code }),
                        },
                        {
                          key: 'download',
                          label: 'Download PDF',
                          icon: 'download',
                          onSelect: () => issuePrint('download', { id: iss.id, code: iss.code }),
                        },
                        {
                          key: 'cancel',
                          label: 'Cancel Issue',
                          icon: 'x',
                          group: 'danger',
                          hidden: !canCancel || Boolean(iss.reversedAt),
                          onSelect: () => setCancelTarget({ id: iss.id, code: iss.code }),
                        },
                      ]}
                    />
                  )
                }
              />
            </Panel>
          )}

          {data ? (
            <ListFooter
              total={data.total}
              noun="issue"
              page={page}
              pageSize={LIST_PAGE_SIZE}
              onPage={(p) => setPage(Math.min(totalPages, Math.max(1, p)))}
            />
          ) : null}

          {viewId ? (
            <IssueViewModal
              issueId={viewId}
              canReturn={perms.entry}
              canCancel={canCancel}
              onCancel={(iss) => {
                setViewId(null);
                setCancelTarget({ id: iss.id, code: iss.code });
              }}
              onClose={() => setViewId(null)}
            />
          ) : null}
          {cancelTarget ? (
            <CancelDocDialog
              docType="store_issue"
              docId={cancelTarget.id}
              docCode={cancelTarget.code}
              onClose={() => setCancelTarget(null)}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
