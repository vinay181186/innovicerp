// Op Log viewer — mirror of legacy renderOpLog (HTML L13194).
//
// Paginated, filterable, read-only. Filters: JC, log type, shift, date range.
// Columns mirror legacy: Log No, JC, Date, Op, Shift, Machine (split into
// Planned / Actual under ADR-164), Operation,
// Qty, Reject, Operator, Remarks — plus an Item column legacy never had, because
// a JC number says WHICH JOB and not WHICH PART. TPI rows tagged. No delete
// (see service.ts note — legacy `delLog` violates CLAUDE.md Rule #8).
//
// ADR-197 — an entry is corrected by REVERSING it: the original stays and an
// opposite entry (negative Completed / Rejected) is added. A reversal row reads
// "Reversal of LOG-…" + its reason in red; the original it cancels reads
// "Reversed by LOG-…" with its figures struck through. The Reverse button needs
// edit AND approve on the entry's own page: 'op_entry', or 'qc_submit' for a
// QC entry (ADR-232).

import { createRoute } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { Icon } from '@/ui/core';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { LIST_PAGE_SIZE, pageOffset, pageSearchParam, useClampPage } from '@/lib/list-paging';
import { authenticatedRoute } from '@/routes/_authenticated';
import { OrderSfFilter } from '@/modules/order-options/components/order-sf-filter';
import { DataTable, Panel } from '@/ui/data';
import { useServerSortFilter } from '@/ui/data/sort-filter/server-state';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';
import { useOpLog, type ListOpLogQuery, type OpLogListItem } from '../api';
import {
  isReversalRow,
  OP_LOG_DEFAULT_PINNED,
  OP_LOG_HIDDEN_COLUMNS,
  opLogColumns,
} from '../components/op-log-columns';
import { ReverseOpLogModal } from '../components/reverse-op-log-modal';
import { exportOpLog } from '../lib/export';
import { useToast } from '@/ui/feedback';

const listSearchSchema = z.object({
  jcNo: z.string().optional(),
  logType: z.enum(['start', 'complete', 'qc']).optional(),
  shift: z.enum(['day', 'night', 'general']).optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  page: pageSearchParam,
});

export const opLogListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'op-log',
  validateSearch: listSearchSchema,
  component: OpLogListPage,
});

/** "Cancel entry" (ADR-197 reversal) is offered on a Completed / QC entry that is neither a reversal
 *  nor already reversed, and never on a non-conformance entry. */
function canReverseRow(r: OpLogListItem): boolean {
  return (
    (r.logType === 'complete' || r.logType === 'qc') &&
    !isReversalRow(r) &&
    !r.reversedById &&
    !r.logNo.startsWith('LOG-NC-')
  );
}

function OpLogListPage(): React.JSX.Element {
  const toast = useToast();
  const search = opLogListRoute.useSearch();
  const navigate = opLogListRoute.useNavigate();

  // Reverse = edit AND approve on the page the entry belongs to (ADR-232,
  // owner D8): a QC entry needs them on qc_submit, a production entry on
  // op_entry. Hidden until the matrix has loaded.
  const { data: eff } = useMyAccess();
  const opEntryPerms = effectiveFormPerms(eff, 'op_entry');
  const qcPerms = effectiveFormPerms(eff, 'qc_submit');
  const canReverseProd = Boolean(eff) && opEntryPerms.edit && opEntryPerms.approve;
  const canReverseQc = Boolean(eff) && qcPerms.edit && qcPerms.approve;
  const canReverse = canReverseProd || canReverseQc;
  const [reversing, setReversing] = useState<OpLogListItem | null>(null);
  const columns = useMemo(() => opLogColumns(pageOffset(search.page) + 1), [search.page]);

  const [jcInput, setJcInput] = useState(search.jcNo ?? '');
  useEffect(() => setJcInput(search.jcNo ?? ''), [search.jcNo]);

  useEffect(() => {
    const trimmed = jcInput.trim();
    const next = trimmed === '' ? undefined : trimmed;
    if (next === search.jcNo) return;
    const id = window.setTimeout(() => {
      void navigate({ search: (prev) => ({ ...prev, jcNo: next, page: 1 }), replace: true });
    }, 300);
    return () => window.clearTimeout(id);
  }, [jcInput, search.jcNo, navigate]);

  // Sort & Filter runs on the SERVER here (ADR-200): the log is paged 25 at a
  // time, so sorting / filtering only the loaded page would miss entries.
  // Every change goes back to page 1.
  const sf = useServerSortFilter(TABLE_KEYS.opLogList, () => {
    void navigate({ search: (prev) => ({ ...prev, page: 1 }), replace: true });
  });

  const query: ListOpLogQuery = useMemo(
    () => ({
      jcNo: search.jcNo,
      logType: search.logType,
      shift: search.shift,
      fromDate: search.fromDate,
      toDate: search.toDate,
      sf: sf.param,
      limit: LIST_PAGE_SIZE,
      offset: pageOffset(search.page),
    }),
    [
      sf.param,
      search.jcNo,
      search.logType,
      search.shift,
      search.fromDate,
      search.toDate,
      search.page,
    ],
  );

  const { data, isLoading, isFetching, isError, error } = useOpLog(query);
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
  const items = data?.items ?? [];
  const gotoPage = useCallback(
    (p: number) => void navigate({ search: (prev) => ({ ...prev, page: p }), replace: true }),
    [navigate],
  );
  useClampPage(search.page, data?.total, gotoPage);
  const [exporting, setExporting] = useState(false);

  async function onExport(): Promise<void> {
    setExporting(true);
    try {
      const { written, total: all } = await exportOpLog({
        jcNo: search.jcNo,
        logType: search.logType,
        shift: search.shift,
        fromDate: search.fromDate,
        toDate: search.toDate,
        sf: sf.param,
      });
      if (written < all) {
        toast.error(
          `Exported the first ${written} of ${all} entries. Narrow the filter to export the rest.`,
        );
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not export the operation log.');
    } finally {
      setExporting(false);
    }
  }

  return (
    // `page-fill` (ADR-202): the page fills the content area and the TABLE is
    // the only thing that scrolls, so the column header can never ride off the
    // top of the screen at the last row.
    <div className="page-fill">
      <ListHeader
        orderFilter={<OrderSfFilter sf={sf} field="soCode" />}
        title="Operation Log"
        icon="☰"
        count={data ? total : undefined}
        noun="entry"
        nounPlural="entries"
        // Server-side filter on the JC number only — the placeholder says so.
        search={jcInput}
        onSearch={setJcInput}
        searchPlaceholder="Filter by JC No.…"
        updating={isFetching && !isLoading}
        filters={
          <>
            <select
              className="innovic-select"
              aria-label="Log type"
              title="Log type"
              value={search.logType ?? ''}
              onChange={(e) => {
                const v = e.target.value as ListOpLogQuery['logType'] | '';
                void navigate({
                  search: (prev) => ({ ...prev, logType: v === '' ? undefined : v, page: 1 }),
                  replace: true,
                });
              }}
            >
              <option value="">All types</option>
              <option value="start">Start</option>
              <option value="complete">Completed</option>
              <option value="qc">QC Inspection</option>
            </select>
            <select
              className="innovic-select"
              aria-label="Shift"
              title="Shift"
              value={search.shift ?? ''}
              onChange={(e) => {
                const v = e.target.value as ListOpLogQuery['shift'] | '';
                void navigate({
                  search: (prev) => ({ ...prev, shift: v === '' ? undefined : v, page: 1 }),
                  replace: true,
                });
              }}
            >
              <option value="">All shifts</option>
              <option value="day">Day</option>
              <option value="night">Night</option>
              <option value="general">General</option>
            </select>
            <input
              type="date"
              className="innovic-input"
              title="Log date from"
              aria-label="Log date from"
              value={search.fromDate ?? ''}
              onChange={(e) =>
                void navigate({
                  search: (prev) => ({ ...prev, fromDate: e.target.value || undefined, page: 1 }),
                  replace: true,
                })
              }
            />
            <input
              type="date"
              className="innovic-input"
              title="Log date to"
              aria-label="Log date to"
              value={search.toDate ?? ''}
              onChange={(e) =>
                void navigate({
                  search: (prev) => ({ ...prev, toDate: e.target.value || undefined, page: 1 }),
                  replace: true,
                })
              }
            />
          </>
        }
        onClearFilters={() => {
          sf.clearFilters();
          setJcInput('');
          void navigate({
            search: (prev) => ({
              ...prev,
              jcNo: undefined,
              logType: undefined,
              shift: undefined,
              fromDate: undefined,
              toDate: undefined,
              page: 1,
            }),
            replace: true,
          });
        }}
        filtersActive={
          sf.filtering ||
          !!search.logType ||
          !!search.shift ||
          !!search.fromDate ||
          !!search.toDate ||
          jcInput.trim() !== ''
        }
        tools={
          <>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={exporting || total === 0}
              title={
                total === 0
                  ? 'No entries to export'
                  : 'Export every entry matching the current filter to Excel'
              }
              onClick={() => void onExport()}
            >
              {exporting ? (
                <Loader2 className="inline h-3 w-3 animate-spin" />
              ) : (
                <Icon name="download" size={13} />
              )}{' '}
              Export
            </button>
          </>
        }
      />

      {isError ? (
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'Could not load op log. Try again.'}
        />
      ) : (
        <Panel fill bodyPadding="none">
          <DataTable
            tableKey={TABLE_KEYS.opLogList}
            sortFilterServer={sf}
            columns={columns}
            defaultHidden={[...OP_LOG_HIDDEN_COLUMNS]}
            rows={items}
            loading={isLoading}
            emptyText={
              search.jcNo ||
              search.logType ||
              search.shift ||
              search.fromDate ||
              search.toDate ||
              sf.filtering
                ? 'No log entries match.'
                : 'No log entries yet.'
            }
            defaultPinned={OP_LOG_DEFAULT_PINNED}
            // ⋯ menu: Reverse — only on an entry that can still be reversed,
            // and only for a user with edit + approve on that entry's page.
            rowMenu={
              canReverse
                ? (r) =>
                    canReverseRow(r) && (r.logType === 'qc' ? canReverseQc : canReverseProd)
                      ? [
                          {
                            key: 'reverse',
                            label: 'Cancel entry',
                            onSelect: () => setReversing(r),
                          },
                        ]
                      : []
                : undefined
            }
          />
        </Panel>
      )}

      {reversing ? <ReverseOpLogModal row={reversing} onClose={() => setReversing(null)} /> : null}

      <ListFooter
        total={total}
        noun="entry"
        nounPlural="entries"
        page={search.page}
        pageSize={LIST_PAGE_SIZE}
        onPage={(p) => gotoPage(Math.min(totalPages, Math.max(1, p)))}
      />
    </div>
  );
}
