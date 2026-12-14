// Activity Log register — the system audit trail (T-051).
//
// PHASE 4 / GROUP 5 — moved off the legacy plain `.innovic-table` onto the
// ruled sheet. Canonical LIST composition (design-ref/README.md):
//
//   <ListHeader>        📜 Activity Log · N entries · ⟳ Updating…
//     <form><FilterBar> search · action · user · From / To · Apply / Clear
//   <Panel><DataTable>  THE ruled sheet — loading + empty are its own states
//   <ListFooter>        "Showing 51–100 of 4 312" + Prev / Next
//   <PageState>         load failure
//
// PAGER, NOT SCROLL. This is an unbounded register — every write anyone has
// ever made — so it keeps Prev/Next with `page` in the URL (design-ref README,
// "Lists that scroll vs page"; audit/03 §"Pagination"). The 50-row page, the
// limit/offset query and the deep-linkable `?page=` are unchanged; only the
// buttons that draw them moved into <ListFooter>.
//
// THE TEXT SEARCH IS STILL SUBMIT-DRIVEN. Legacy searches in memory on every
// keystroke; we hit the server, so the box only reports into local state and
// nothing is queried until Apply (or Enter — which is why the FilterBar sits
// inside a real <form> with a submit button, exactly as before). The action /
// user / date filters still apply the moment they change. Same URL params, same
// query shape, same reset-to-page-1 on every filter change.

import { createRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Badge, Button, type BadgeTone } from '@/ui/core';
import { DataTable, Panel, type DataTableColumn } from '@/ui/data';
import { Input } from '@/ui/forms';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';
import { FilterBar } from '@/ui/navigation';
import { useActivityLog } from '../api';
import type { ListActivityLogResponse } from '@innovic/shared';

const PAGE_SIZE = 50;

const searchSchema = z.object({
  search: z.string().optional(),
  action: z.string().optional(),
  userId: z.string().optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
});

export const activityLogListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'activity-log',
  validateSearch: searchSchema,
  component: ActivityLogListPage,
});

type ActivityLogRow = ListActivityLogResponse['entries'][number];

// Badge tone keyed by action label.
//
// An ACTION is not a document status — it is what somebody DID — so this is a
// <Badge> with its own tone, never <StatusBadge>, whose maps are enum → tone
// for a document's state. The tones below are the ones this screen has always
// drawn (the old `b-*` class map), so nothing about what a colour means here
// changed; only the component that paints it did.
//
// Legacy `actionColors` (L11283) is a hex map; the port is a LIGHT theme
// (ISSUE-067) so the hex values are MAPPED to tokens, never copied:
//   CREATE      #22c55e → green    EDIT        #3b82f6 → blue
//   DELETE      #ef4444 → red      RESTORE     #f59e0b → amber
//   OP START    #f59e0b → amber    OP COMPLETE #22c55e → green
//   DISPATCH    #06b6d4 → cyan     PERM DELETE #b91c1c → red
// (--red2 IS #b91c1c, so PERM DELETE lands exactly; legacy's lighter
//  DELETE red has no separate token, so the two share `red` here.)
//
// The underscore forms + cross-module actions below have NO legacy
// counterpart — they are emitted by our own services (T-051a) and keep the
// colour the port already gave them. Legacy's space forms are kept beside
// them so migrated rows render identically.
//
// Unmapped actions fall back to grey. Legacy's default was `var(--text2)`
// text with `background:var(--text2)22` — an invalid declaration that never
// painted (ISSUE-063), so legacy's default chip is a bare muted label.
const ACTION_TONE: Record<string, BadgeTone> = {
  // CRUD baseline
  CREATE: 'green',
  EDIT: 'blue',
  DELETE: 'red',
  RESTORE: 'amber',
  DISPATCH: 'cyan',
  'PERM DELETE': 'red',
  // Op-entry (new — T-051a #4)
  OP_START: 'amber',
  OP_STOP: 'orange',
  OP_COMPLETE: 'green',
  // Legacy space-form variants (migrated rows render with the same colour)
  'OP START': 'amber',
  'OP COMPLETE': 'green',
  // Cross-module + NC dispositions (T-051a #6, #8)
  PR_CONVERT: 'cyan',
  NC_DISPOSE: 'amber',
  NC_CLOSE_REWORK: 'green',
  // Auto-cascade (T-051a #9) — line-close intermediate, header-close terminal
  JC_COMPLETE: 'green',
  SO_LINE_CLOSED: 'blue',
  SO_CLOSED: 'green',
  JW_LINE_CLOSED: 'blue',
  JW_CLOSED: 'green',
};

const fmtDate = (ts: string): string =>
  new Date(ts).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

const fmtTime = (ts: string): string =>
  new Date(ts).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

function ActivityLogListPage(): React.JSX.Element {
  const search = activityLogListRoute.useSearch();
  const navigate = activityLogListRoute.useNavigate();

  const [pendingSearch, setPendingSearch] = useState(search.search ?? '');

  const offset = (search.page - 1) * PAGE_SIZE;
  const query = useMemo(
    () => ({
      ...(search.search ? { search: search.search } : {}),
      ...(search.action ? { action: search.action } : {}),
      ...(search.userId ? { userId: search.userId } : {}),
      ...(search.fromDate ? { fromDate: search.fromDate } : {}),
      ...(search.toDate ? { toDate: search.toDate } : {}),
      limit: PAGE_SIZE,
      offset,
    }),
    [search, offset],
  );
  const { data, isLoading, isError, error, isFetching } = useActivityLog(query);

  const onSearchSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    void navigate({
      search: () => ({
        ...(pendingSearch ? { search: pendingSearch } : {}),
        ...(search.action ? { action: search.action } : {}),
        ...(search.userId ? { userId: search.userId } : {}),
        ...(search.fromDate ? { fromDate: search.fromDate } : {}),
        ...(search.toDate ? { toDate: search.toDate } : {}),
        page: 1,
      }),
      replace: true,
    });
  };

  const setFilter = (key: 'action' | 'userId' | 'fromDate' | 'toDate', value: string): void => {
    void navigate({
      search: (prev) => {
        const next = { ...prev, page: 1 };
        if (value) {
          (next as Record<string, unknown>)[key] = value;
        } else {
          delete (next as Record<string, unknown>)[key];
        }
        return next;
      },
      replace: true,
    });
  };

  const onClear = (): void => {
    setPendingSearch('');
    void navigate({ search: () => ({ page: 1 }), replace: true });
  };

  // `data.total` is the server's count over the same WHERE — never
  // data.entries.length, which is one page (legacy L11298 shows `log.length`,
  // the full filtered count, because legacy renders every row).
  const total = data?.total ?? 0;
  const entries = data?.entries ?? [];

  // 7 columns, widths in `%` summing to 100 under `table-layout: fixed`, so the
  // register never scrolls sideways. Centred by the standard; Detail is the one
  // long free-text column so it sits left and ellipsizes with the full value on
  // hover. `Document No.` is a port-only column (see report).
  const columns = useMemo<DataTableColumn<ActivityLogRow>[]>(
    () => [
      {
        header: 'Log Date',
        width: '11%',
        className: 'mono text3',
        nowrap: true,
        render: (e) => fmtDate(e.ts),
      },
      {
        header: 'Log Time',
        width: '7%',
        className: 'mono text3',
        nowrap: true,
        render: (e) => fmtTime(e.ts),
      },
      {
        header: 'Action',
        width: '13%',
        nowrap: true,
        render: (e) => <Badge tone={ACTION_TONE[e.action] ?? 'grey'}>{e.action}</Badge>,
      },
      {
        header: 'Document Type',
        width: '13%',
        className: 'fw-700',
        ellipsis: true,
        key: 'entity',
      },
      {
        header: 'Detail',
        width: '31%',
        align: 'left',
        className: 'text2',
        ellipsis: true,
        key: 'detail',
      },
      {
        header: 'Document No.',
        width: '14%',
        className: 'mono text3',
        ellipsis: true,
        render: (e) => e.refId ?? '—',
        title: (e) => e.refId ?? '',
      },
      {
        header: 'User',
        width: '11%',
        align: 'left',
        className: 'amber',
        ellipsis: true,
        render: (e) => (
          <>
            {e.userName}
            {e.userId === null ? (
              <span
                className="text3"
                style={{ fontSize: 'var(--fs-xs)', marginLeft: 'var(--sp-1)' }}
              >
                (snapshot)
              </span>
            ) : null}
          </>
        ),
        title: (e) => (e.userId === null ? `${e.userName} (snapshot)` : e.userName),
      },
    ],
    [],
  );

  return (
    <div>
      <ListHeader
        icon="📜"
        title="Activity Log"
        count={total}
        noun="entry"
        nounPlural="entries"
        updating={isFetching && !isLoading}
      >
        {/* A real <form> around the strip: Enter in the search box submits it,
            which is how this screen has always applied a text search. */}
        <form onSubmit={onSearchSubmit}>
          <FilterBar
            search={pendingSearch}
            onSearch={setPendingSearch}
            placeholder="Search activity…"
            filters={[
              {
                key: 'action',
                value: search.action ?? '',
                onChange: (v) => setFilter('action', v),
                options: [
                  { value: '', label: 'All Actions' },
                  ...(data?.actions ?? []).map((a) => ({ value: a, label: a })),
                ],
              },
              {
                key: 'user',
                value: search.userId ?? '',
                onChange: (v) => setFilter('userId', v),
                options: [
                  { value: '', label: 'All Users' },
                  ...(data?.users ?? [])
                    .filter((u) => u.id !== null)
                    .map((u) => ({ value: u.id ?? '', label: u.name })),
                ],
              },
            ]}
          >
            {/* Dates are not dropdowns, and Apply / Clear are not filters, so
                they ride in FilterBar's own slot for extra controls. */}
            <Input
              type="date"
              value={search.fromDate ?? ''}
              onChange={(e) => setFilter('fromDate', e.target.value)}
              title="From date"
              aria-label="From date"
            />
            <Input
              type="date"
              value={search.toDate ?? ''}
              onChange={(e) => setFilter('toDate', e.target.value)}
              title="To date"
              aria-label="To date"
            />
            <div style={{ display: 'flex', gap: 'var(--sp-2)', alignItems: 'center' }}>
              <Button type="submit" size="sm" loading={isFetching}>
                Apply
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={onClear}>
                Clear
              </Button>
            </div>
          </FilterBar>
        </form>
      </ListHeader>

      {isError ? (
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'Failed to load activity log'}
        />
      ) : (
        <>
          <Panel bodyPadding="none">
            <DataTable
              columns={columns}
              rows={entries}
              loading={isLoading}
              rowKey={(e) => e.id}
              emptyText="No activity recorded yet"
            />
          </Panel>
          <ListFooter
            total={total}
            noun="entry"
            nounPlural="entries"
            page={search.page}
            pageSize={PAGE_SIZE}
            onPage={(p) =>
              void navigate({ search: (prev) => ({ ...prev, page: p }), replace: true })
            }
          />
        </>
      )}
    </div>
  );
}
