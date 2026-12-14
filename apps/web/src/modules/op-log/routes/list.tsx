// Op Log viewer — mirror of legacy renderOpLog (HTML L13194).
//
// Paginated, filterable, read-only. Filters: JC, log type, shift, date range.
// Columns mirror legacy: Log No, JC, Date, Op, Shift, Machine (split into
// Planned / Actual under ADR-164), Operation,
// Qty, Reject, Operator, Remarks — plus an Item column legacy never had, because
// a JC number says WHICH JOB and not WHICH PART. TPI rows tagged. No delete
// (see service.ts note — legacy `delLog` violates CLAUDE.md Rule #8).
//
// PHASE 4 / GROUP 5 — moved off the legacy plain `.innovic-table` onto the
// ruled sheet. Canonical LIST composition (design-ref/README.md):
//
//   <ListHeader>        ☰ Operation Log · N entries · ⟳ Updating…
//     <FilterBar>       JC code · log type · shift · From / To
//   <Panel><DataTable>  THE ruled sheet — loading + empty are its own states
//   <ListFooter>        "Showing 51–100 of 312" + Prev / Next
//   <PageState>         load failure
//
// PAGER, NOT SCROLL. This is an unbounded register — every op entry ever
// logged — so it keeps Prev/Next with `page` in the URL (design-ref README,
// "Lists that scroll vs page"; audit/03 §"Pagination"). The 50-row page, the
// limit/offset query and the deep-linkable `?page=` are unchanged; only the
// buttons that draw them moved into <ListFooter>.
//
// Nothing about the DATA changed: same route, same validateSearch, same
// useOpLog query, same 300ms debounce on the JC box writing the URL, same
// 16 columns in the same order, same Planned-vs-Actual amber rule.

import { opSrNo } from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { itemCodeWithRev } from '@/lib/item-code';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Badge, Tag, type BadgeTone } from '@/ui/core';
import { DataTable, Panel, type DataTableColumn } from '@/ui/data';
import { Input } from '@/ui/forms';
import { ListFooter, ListHeader, PageState } from '@/ui/layout';
import { FilterBar } from '@/ui/navigation';
import { useOpLog, type ListOpLogQuery, type OpLogListItem } from '../api';

const PAGE_SIZE = 50;

const listSearchSchema = z.object({
  jcNo: z.string().optional(),
  logType: z.enum(['start', 'complete', 'qc']).optional(),
  shift: z.enum(['day', 'night', 'general']).optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
});

export const opLogListRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'op-log',
  validateSearch: listSearchSchema,
  component: OpLogListPage,
});

// The log TYPE of an entry — start / complete / qc — is not a document status,
// so it is a <Badge> with its own tone, not <StatusBadge>. The three tones are
// carried over exactly as the old `logTypeBadge` class helper set them
// (b-amber / b-purple / b-green); nothing about what a colour means changed.
function logTypeTone(t: 'start' | 'complete' | 'qc'): BadgeTone {
  if (t === 'start') return 'amber';
  if (t === 'qc') return 'purple';
  return 'green';
}

function fmtDate(d: string): string {
  const dt = new Date(d + 'T00:00:00');
  return dt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

// Long free text in a fixed-width column: one line, clipped with an ellipsis,
// full value on hover. The td itself carries `ellipsis`, and the inner line of
// a two-line cell repeats the rule because a block child starts its own line
// box and would otherwise clip with no ellipsis.
const CLIP: React.CSSProperties = {
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
};

function OpLogListPage(): React.JSX.Element {
  const search = opLogListRoute.useSearch();
  const navigate = opLogListRoute.useNavigate();

  const [jcInput, setJcInput] = useState(search.jcNo ?? '');
  useEffect(() => setJcInput(search.jcNo ?? ''), [search.jcNo]);

  useEffect(() => {
    // The debounce stays HERE, not on <FilterBar searchDebounceMs>: what is
    // being delayed is the URL write, and the box must show the keystroke at
    // once. FilterBar's SearchInput reports every keystroke into `jcInput`;
    // this effect is what waits 300ms before the route changes.
    const trimmed = jcInput.trim();
    const next = trimmed === '' ? undefined : trimmed;
    if (next === search.jcNo) return;
    const id = window.setTimeout(() => {
      void navigate({ search: (prev) => ({ ...prev, jcNo: next, page: 1 }), replace: true });
    }, 300);
    return () => window.clearTimeout(id);
  }, [jcInput, search.jcNo, navigate]);

  const query: ListOpLogQuery = useMemo(
    () => ({
      jcNo: search.jcNo,
      logType: search.logType,
      shift: search.shift,
      fromDate: search.fromDate,
      toDate: search.toDate,
      limit: PAGE_SIZE,
      offset: (search.page - 1) * PAGE_SIZE,
    }),
    [search.jcNo, search.logType, search.shift, search.fromDate, search.toDate, search.page],
  );

  const { data, isLoading, isFetching, isError, error } = useOpLog(query);
  const total = data?.total ?? 0;
  const items = data?.items ?? [];

  // 16 columns, widths in `%` summing to 100 under `table-layout: fixed`, so
  // the register fits a 1366px screen without scrolling sideways. Short values
  // (codes, dates, qty, chips) are `nowrap`; the four free-text columns and the
  // item cell ellipsize with the full value on hover. Centred by the standard;
  // the part, the operation and the two people's names sit left.
  const columns = useMemo<DataTableColumn<OpLogListItem>[]>(
    () => [
      {
        header: 'Log No.',
        width: '6%',
        className: 'mono text3',
        nowrap: true,
        key: 'logNo',
      },
      {
        header: 'JC No.',
        width: '9%',
        className: 'td-code',
        nowrap: true,
        key: 'jcNo',
      },
      {
        // POL — the line number printed on the CUSTOMER's own purchase order,
        // immediately before the item. Not any line number of ours. '—' when no
        // sales order sits behind the card.
        header: 'POL',
        width: '3%',
        className: 'mono fw-700',
        nowrap: true,
        headColor: 'var(--purple)',
        render: (r) => <span style={{ color: 'var(--purple)' }}>{r.clientPoLineNo ?? '—'}</span>,
      },
      {
        // The item the card makes. A JC number identifies the JOB; only this
        // column says which PART the logged qty belongs to.
        //
        // The item code is the value anyone scans this log for — it is how the
        // drawing and the batch get identified — so it carries the darkest text
        // token and the bold weight. The part NAME under it keeps its own
        // `text3` and stays quiet; that contrast is intended.
        header: 'Item Code',
        width: '10%',
        align: 'left',
        ellipsis: true,
        render: (r) => (
          <>
            <span
              className="mono fw-700"
              style={{ ...CLIP, display: 'block', color: 'var(--text)' }}
            >
              {itemCodeWithRev(r.itemCode, r.itemRevision, '')}
            </span>
            {r.itemName ? (
              <span
                className="text3"
                style={{ ...CLIP, display: 'block', fontSize: 'var(--fs-xs)' }}
              >
                {r.itemName}
              </span>
            ) : null}
          </>
        ),
        title: (r) =>
          [itemCodeWithRev(r.itemCode, r.itemRevision, ''), r.itemName]
            .filter((v) => v != null && v !== '')
            .join(' — '),
      },
      {
        header: 'Log Date',
        width: '7%',
        className: 'text2',
        nowrap: true,
        render: (r) => fmtDate(r.logDate),
      },
      {
        header: 'Op',
        width: '3%',
        className: 'mono',
        nowrap: true,
        render: (r) => opSrNo(r.opSeq),
      },
      {
        header: 'Log Type',
        width: '7%',
        nowrap: true,
        render: (r) => (
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 'var(--sp-1)',
              whiteSpace: 'nowrap',
            }}
          >
            <Badge tone={logTypeTone(r.logType)}>{r.logType}</Badge>
            {r.isTpi ? <Badge tone="purple">TPI</Badge> : null}
          </span>
        ),
      },
      {
        header: 'Shift',
        width: '5%',
        className: 'text2',
        nowrap: true,
        key: 'shift',
      },
      // ADR-164 — PLANNED is the op's jc_ops machine; ACTUAL is the machine
      // this entry was stamped with. The actual turns amber only when it is not
      // the plan.
      {
        header: 'Planned',
        width: '5%',
        nowrap: true,
        render: (r) => (
          <Tag tone="neutral" color="var(--cyan)">
            {r.plannedMachineCode ?? '?'}
          </Tag>
        ),
      },
      {
        header: 'Actual',
        width: '5%',
        nowrap: true,
        render: (r) => (
          <Tag
            tone="neutral"
            color={
              r.machineCode &&
              r.plannedMachineCode &&
              r.machineCode.trim().toLowerCase() !== r.plannedMachineCode.trim().toLowerCase()
                ? 'var(--amber)'
                : 'var(--cyan)'
            }
          >
            {r.machineCode ?? '?'}
          </Tag>
        ),
      },
      {
        header: 'Operation',
        width: '9%',
        align: 'left',
        ellipsis: true,
        render: (r) => r.operation ?? '?',
        title: (r) => r.operation ?? '',
      },
      {
        header: 'Completed',
        width: '5%',
        className: 'mono fw-700',
        nowrap: true,
        headColor: 'var(--green)',
        render: (r) => <span style={{ color: 'var(--green)' }}>{r.qty}</span>,
      },
      {
        header: 'Rejected',
        width: '5%',
        className: 'mono fw-700',
        nowrap: true,
        headColor: 'var(--red)',
        render: (r) => (
          <span style={{ color: r.rejectQty > 0 ? 'var(--red)' : 'var(--text3)' }}>
            {r.rejectQty}
          </span>
        ),
      },
      {
        header: 'Operator',
        width: '7%',
        align: 'left',
        className: 'text2',
        ellipsis: true,
        render: (r) => r.operatorName ?? '—',
        title: (r) => r.operatorName ?? '',
      },
      {
        header: 'Remarks',
        width: '7%',
        align: 'left',
        className: 'text3',
        ellipsis: true,
        render: (r) => r.remarks ?? '',
        title: (r) => r.remarks ?? '',
      },
      {
        header: 'Logged By',
        width: '7%',
        align: 'left',
        className: 'text3',
        ellipsis: true,
        render: (r) => r.createdByName ?? '—',
        title: (r) => r.createdByName ?? '',
      },
    ],
    [],
  );

  return (
    <div>
      <ListHeader
        icon="☰"
        title="Operation Log"
        count={total}
        noun="entry"
        nounPlural="entries"
        updating={isFetching && !isLoading}
      >
        <FilterBar
          search={jcInput}
          onSearch={setJcInput}
          placeholder="Filter by JC code…"
          filters={[
            {
              key: 'logType',
              value: search.logType ?? '',
              onChange: (v) =>
                void navigate({
                  search: (prev) => ({
                    ...prev,
                    logType: v === '' ? undefined : (v as ListOpLogQuery['logType']),
                    page: 1,
                  }),
                  replace: true,
                }),
              options: [
                { value: '', label: 'All types' },
                { value: 'start', label: 'Start' },
                { value: 'complete', label: 'Complete' },
                { value: 'qc', label: 'QC' },
              ],
            },
            {
              key: 'shift',
              value: search.shift ?? '',
              onChange: (v) =>
                void navigate({
                  search: (prev) => ({
                    ...prev,
                    shift: v === '' ? undefined : (v as ListOpLogQuery['shift']),
                    page: 1,
                  }),
                  replace: true,
                }),
              options: [
                { value: '', label: 'All shifts' },
                { value: 'day', label: 'Day' },
                { value: 'night', label: 'Night' },
                { value: 'general', label: 'General' },
              ],
            },
          ]}
        >
          {/* Dates are not dropdowns, so they ride in FilterBar's own slot for
              extra controls rather than becoming fake selects. */}
          <Input
            type="date"
            value={search.fromDate ?? ''}
            onChange={(e) =>
              void navigate({
                search: (prev) => ({ ...prev, fromDate: e.target.value || undefined, page: 1 }),
                replace: true,
              })
            }
            title="From date"
            aria-label="From date"
          />
          <Input
            type="date"
            value={search.toDate ?? ''}
            onChange={(e) =>
              void navigate({
                search: (prev) => ({ ...prev, toDate: e.target.value || undefined, page: 1 }),
                replace: true,
              })
            }
            title="To date"
            aria-label="To date"
          />
        </FilterBar>
      </ListHeader>

      {isError ? (
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'Failed to load op log'}
        />
      ) : (
        <>
          <Panel bodyPadding="none">
            <DataTable
              columns={columns}
              rows={items}
              loading={isLoading}
              rowKey={(r) => r.id}
              emptyText="No log entries match these filters."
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
