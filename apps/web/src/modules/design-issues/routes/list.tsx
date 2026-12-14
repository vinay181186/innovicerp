// All Design Issues (Design slice D) — cross-project register.
// Mirrors legacy renderDesignIssuesPage (HTML L7890).
//
// PHASE 4 GROUP 5 — moved off the plain `.innovic-table` onto the ruled sheet.
// Canonical LIST composition (design-ref/README.md "Uniformity rule"):
//   ListHeader(+StatStrip) → Panel/DataTable → ListFooter
//
// What this file used to draw by hand and now composes from apps/web/src/ui/:
// the four `.panel` count tiles (→ ONE StatStrip), the search box and the
// filter select (→ ListHeader search + tools), the <table>/<thead>/colSpan
// empty row (→ DataTable), the spinner and the error / no-access blocks
// (→ PageState), the two private `Badge` chips (→ StatusBadge kind="dsnsev" /
// kind="dsnissue", whose maps carry these exact colours), and the count line
// (→ ListFooter).
//
// What did NOT change: the route and its (absent) search params — this screen
// has never put its search or filter in the URL, so neither does it now; the
// same `useDesignIssuesAll` query with the same single limit=200 / offset=0
// fetch; the same un-debounced keystroke → refetch; the same
// `dsnissue_create` view gate; the same `ageDays > 5 && not Resolved/Closed`
// stale rule; the same columns in the same order; the same "No issues" empty
// line; the same AssignTaskButton, on the same rows (not Resolved, not Closed),
// with the same linkedRef and suggested title.
//
// The Issue title stays the ONLY navigation on the row, and it stays a real
// <Link> so it can be ctrl / middle-clicked. The row itself is deliberately NOT
// clickable: there is no design-issue detail page, and a whole-row click would
// jump to a DIFFERENT record (the design project) than the row is about.

import type { DesignIssueListItem } from '@innovic/shared';
import { Link, createRoute } from '@tanstack/react-router';
import { useState } from 'react';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { AssignTaskButton } from '@/modules/tasks/components/assign-task-button';
import { authenticatedRoute } from '@/routes/_authenticated';
import { StatusBadge } from '@/ui/core';
import { DataTable, Panel, StatStrip, type DataTableColumn } from '@/ui/data';
import { Select } from '@/ui/forms';
import { ListFooter, ListHeader, PageState, RowActions } from '@/ui/layout';
import { useDesignIssuesAll } from '../api';

type FilterKey = 'all' | 'open' | 'resolved' | 'critical';

// One fetch, no pager: the register asks for 200 rows at offset 0 and has never
// carried a `page` param. ListFooter is therefore in scroll-count mode with
// this as its cap, so a company past 200 open issues is TOLD the list is cut
// ("Showing first 200 of N — refine with search") instead of silently losing
// the tail, which is what the old screen did.
const LIST_LIMIT = 200;

const FILTERS: Array<{ value: FilterKey; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'open', label: 'Open' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'critical', label: 'Critical' },
];

export const designIssuesListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'design-issues',
  component: DesignIssuesAllPage,
});

function DesignIssuesAllPage(): React.JSX.Element {
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'dsnissue_create');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterKey>('all');

  const { data, isLoading, isFetching, isError, error } = useDesignIssuesAll({
    search: search.trim() || undefined,
    filter,
    limit: LIST_LIMIT,
    offset: 0,
  });
  const summary = data?.summary ?? { total: 0, open: 0, resolved: 0, critical: 0 };

  // Widths sum to 91; the Action column takes the remaining 9.
  const columns: DataTableColumn<DesignIssueListItem>[] = [
    {
      header: 'Sr No',
      width: '4%',
      className: 'text3',
      nowrap: true,
      render: (_row, idx) => idx + 1,
    },
    {
      header: 'Issue',
      width: '26%',
      align: 'left',
      className: 'fw-700',
      ellipsis: true,
      title: (i) => i.title,
      // The one navigation on the row, and a real link — ctrl-click and
      // middle-click open the design project in a new tab, as they did before.
      render: (i) => (
        <Link
          to="/design-projects/$id"
          params={{ id: i.designProjectId }}
          style={{ color: 'inherit', textDecoration: 'none' }}
        >
          {i.title}
        </Link>
      ),
    },
    {
      header: 'Project',
      width: '13%',
      ellipsis: true,
      title: (i) => i.projectName ?? '',
      render: (i) => <span style={{ color: 'var(--purple)' }}>{i.projectName ?? '—'}</span>,
    },
    {
      header: 'Severity',
      width: '9%',
      nowrap: true,
      render: (i) => <StatusBadge kind="dsnsev" status={i.severity} />,
    },
    {
      header: 'Issue Status',
      width: '11%',
      nowrap: true,
      render: (i) => <StatusBadge kind="dsnissue" status={i.status} />,
    },
    {
      header: 'Assigned To',
      width: '13%',
      className: 'fw-700',
      ellipsis: true,
      title: (i) => i.assignedToText ?? '',
      render: (i) => i.assignedToText ?? '—',
    },
    { header: 'Raised Date', width: '9%', nowrap: true, key: 'raisedDate' },
    {
      header: 'Age',
      width: '6%',
      className: 'mono fw-700',
      nowrap: true,
      // Unchanged rule: an issue older than 5 days that nobody has resolved or
      // closed turns red. Resolved / Closed rows never do, however old.
      render: (i) => {
        const stale = i.ageDays > 5 && i.status !== 'Resolved' && i.status !== 'Closed';
        return <span style={{ color: stale ? 'var(--red)' : 'var(--text3)' }}>{i.ageDays}d</span>;
      },
    },
  ];

  // "Hide page" (Access Control → Config): a user whose VIEW was removed for
  // the Design Issues page sees the no-access panel, not the page. PageState's
  // default `noaccess` line is this screen's existing wording, unchanged.
  if (eff && !perms.view) {
    return <PageState as="page" state="noaccess" />;
  }

  return (
    <div>
      <ListHeader
        icon="⚠"
        title="All Design Issues"
        // The rows this search + filter actually returned. NOT the payload's
        // `total`: the server computes that over the whole register, ignoring
        // both the search and the filter (apps/api/.../design-issues/service.ts
        // — the count query drops searchFrag and filterFrag), so "57 issues ·
        // open only" would be a lie. `total` is used once, in the footer, where
        // it is explicitly "N shown of the register's M".
        count={data ? data.items.length : undefined}
        noun="issue"
        filterNote={filter === 'all' ? undefined : filter}
        search={search}
        onSearch={setSearch}
        searchPlaceholder="Search issues…"
        updating={isFetching && !isLoading}
        tools={
          <Select
            aria-label="Design issue filter"
            fieldWidth="md"
            value={filter}
            options={FILTERS}
            onChange={(e) => setFilter(e.target.value as FilterKey)}
          />
        }
      >
        {/* Legacy drew these as four separate .panel tiles. Counts above a list
            are ONE StatStrip (design-ref README, "Uniformity rule"), and each
            one still sets the same filter it always did — now with the active
            filter underlined, which the old tiles never showed. */}
        <StatStrip
          items={[
            {
              key: 'all',
              label: 'Total',
              count: summary.total,
              color: 'var(--blue)',
              active: filter === 'all',
              onClick: () => setFilter('all'),
            },
            {
              key: 'open',
              label: 'Open',
              count: summary.open,
              color: 'var(--red)',
              active: filter === 'open',
              onClick: () => setFilter('open'),
            },
            {
              key: 'resolved',
              label: 'Resolved',
              count: summary.resolved,
              color: 'var(--green)',
              active: filter === 'resolved',
              onClick: () => setFilter('resolved'),
            },
            {
              key: 'critical',
              label: 'Critical',
              count: summary.critical,
              color: 'var(--red)',
              active: filter === 'critical',
              onClick: () => setFilter('critical'),
            },
          ]}
        />
      </ListHeader>

      {isError ? (
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'Failed to load'}
        />
      ) : (
        <Panel bodyPadding="none">
          <DataTable
            columns={columns}
            rows={data?.items ?? []}
            loading={isLoading}
            rowKey={(i) => i.id}
            emptyText="No issues"
            rowActionsWidth="9%"
            rowActions={(i) => (
              <RowActions
                // No view / edit / delete on this register — an issue is only
                // ever opened through its project, and the Assign button is the
                // one action the row has always had. Resolved and Closed issues
                // keep their blank Action cell.
                extra={
                  i.status !== 'Closed' && i.status !== 'Resolved' ? (
                    <AssignTaskButton
                      linkedRef={{
                        type: 'design_issue',
                        id: i.id,
                        display: `Design issue: ${i.title}`,
                        navPage: `/design-projects/${i.designProjectId}`,
                      }}
                      suggestedTitle={`Resolve design issue: ${i.title}`}
                    />
                  ) : null
                }
              />
            )}
          />
        </Panel>
      )}

      {data ? (
        <ListFooter
          // `total` = every issue in the register (the server counts it
          // unfiltered); `shown` = the rows this search + filter returned. The
          // line therefore reads "Showing 3 of 57 issues" while a filter is on,
          // "Showing all 57 issues" when it is not, and "Showing first 200 of
          // 640 — refine with search" once the fetch cap bites — which the old
          // screen never told anyone about.
          total={data.total}
          shown={data.items.length}
          noun="issue"
          limit={LIST_LIMIT}
          hint="Click an issue title to open its design project · click a count above to filter · 👤+ Assign raises a task linked to the issue."
        />
      ) : null}
    </div>
  );
}
