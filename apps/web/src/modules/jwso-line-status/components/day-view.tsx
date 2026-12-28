// JWSO Line / Qty Status (ADR-333, owner mockup 05-12-2026) and SO Line / Qty
// Status (ADR-358) on one day; `report` holds what differs. One row per line,
// Stage filter + search narrowing within it, sortable headings, a Total row of
// the rows shown, the ORDER · PLAN · … band above the headings.

import {
  JWSO_LINE_STAGES,
  JWSO_LINE_STAGE_LABELS,
  type JwsoLineRow,
  type JwsoLineStage,
  type JwsoLineStatusDayDetail,
  lineStage,
  rcPendingLines,
  shortName,
} from '@innovic/shared';
import { useMemo, useState } from 'react';
import { addDaysLocal, fmtDate, todayIst } from '@/lib/date';
import { itemCodeWithRev } from '@/lib/item-code';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import { useMyCompany } from '@/modules/settings/api';
import { FilterGroup, SegButtons } from '@/modules/so-jwso-status/components/filters';
import '@/modules/so-jwso-status/so-jwso-status.css';
import { Icon } from '@/ui/core';
import { DataTable, EmptyState, Panel, useTableView } from '@/ui/data';
import { ReportShell } from '@/ui/data/ReportShell';
import { useSfSnapshot, useSfStore } from '@/ui/data/sort-filter/scope';
import { useToast } from '@/ui/feedback';
import { ClearableSearch, useClearableSearch } from '@/ui/forms';
import { ActionMenu, PageState } from '@/ui/layout';
import { headBand } from '../lib/days';
import { exportDayExcel } from '../lib/excel';
import { type DayLinesShown, dayTitle, printDay, shownColumns } from '../lib/export';
import type { LineQuery, LineReport } from '../lib/line-report';
import { type RcChoice, rcOptions, rcRows } from '../lib/rc-choice';
import type { LineDaySearch } from '../lib/search';
import '../jwso-line-status.css';
import { LINE_TRAIL_COLUMNS, lineColumnBlocks, lineColumns } from './columns';

type StageChoice = 'all' | JwsoLineStage;
const STAGE_OPTIONS: { value: StageChoice; label: string }[] = [
  { value: 'all', label: 'All' },
  ...JWSO_LINE_STAGES.map((s) => ({ value: s, label: JWSO_LINE_STAGE_LABELS[s] })),
];

/** A state shown in red on screen (and a line not planned yet): bold on paper. */
function isShort(r: JwsoLineRow, columnId: string): boolean {
  if (columnId === 'rm_status') return r.rmStatus === 'not_done' || r.rmStatus === 'part_done';
  if (columnId === 'rc_state') return r.rcState === 'pending' || r.rcState === 'not_approved';
  return columnId === 'stage' && lineStage(r) === 'not_planned';
}

/** The text the search box looks in: JWSO / SO No., its Created On (as shown),
 *  POL, customer, item code (CODE/REV), part name, plan / PRO / JC numbers,
 *  Created By.
 *  Case-insensitive, partial. */
function haystack(r: JwsoLineRow): string {
  return [
    r.jwCode,
    fmtDate(r.jwCreatedAt, ''),
    r.clientPoLineNo,
    r.customerName,
    itemCodeWithRev(r.itemCode, r.drawingRev),
    r.partName,
    r.planNos,
    r.proNos,
    r.jcNos,
    r.jwCreatedByName,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export function LineDayView({
  report,
  date,
  q,
  search,
  onSearch,
  onBack,
  onDay,
  onOpenOrder,
}: {
  report: LineReport;
  date: string;
  /** The lines of `date`; an SO line comes as a JWSO line (shared soAsLineRow). */
  q: LineQuery<JwsoLineStatusDayDetail>;
  search: LineDaySearch;
  onSearch: (patch: LineDaySearch) => void;
  /** Back to the days page. */
  onBack: () => void;
  onDay: (date: string) => void;
  onOpenOrder: (orderId: string) => void;
}): React.JSX.Element {
  const toast = useToast();
  const { data: company } = useMyCompany();
  const [exporting, setExporting] = useState(false);
  const view = useTableView<JwsoLineRow>();
  const box = useClearableSearch();
  // Re-reads the table's ▾ filters on change, for Clear.
  const columnFilters = useSfStore();
  useSfSnapshot(columnFilters);
  const readLayout = useTableLayoutReader();
  const rc = useMemo(() => rcPendingLines(q.data?.rows ?? []), [q.data]);
  const columns = useMemo(() => lineColumns(rc, report), [rc, report]);
  const blocks = useMemo(() => lineColumnBlocks(report), [report]);
  const band = useMemo(() => headBand(0, blocks, LINE_TRAIL_COLUMNS), [blocks]);
  const rcChoice: RcChoice = search.rc ?? 'all';
  const rcButtons = rcOptions(rc);
  const rcLabel = rcButtons.find((o) => o.value === rcChoice)?.label ?? '';
  const stage: StageChoice = search.stage ?? 'all';
  const term = (search.search ?? '').trim().toLowerCase();
  const d = q.data;
  const rows = useMemo(
    () =>
      rcRows(d?.rows ?? [], rcChoice, rc).filter(
        (r) => (stage === 'all' || lineStage(r) === stage) && (!term || haystack(r).includes(term)),
      ),
    [d, stage, term, rcChoice, rc],
  );
  const today = d?.today ?? todayIst();

  const goDay = (next: string): void => {
    if (next && next <= today) onDay(next);
  };
  const setSearch = (patch: { stage?: StageChoice; rc?: RcChoice; search?: string }): void => {
    onSearch({
      ...('stage' in patch ? { stage: patch.stage === 'all' ? undefined : patch.stage } : {}),
      ...('rc' in patch ? { rc: patch.rc === 'all' ? undefined : patch.rc } : {}),
      ...('search' in patch ? { search: patch.search || undefined } : {}),
    });
  };

  // Print, PDF and Excel write what the table shows — its ▾ column filters and
  // sort included (ADR-336). Read at the click; null when nothing is shown.
  const shownLines = (): DayLinesShown<JwsoLineRow> | null => {
    const shown = view.current?.rows ?? rows;
    if (shown.length === 0) {
      toast.info('Nothing to export for the current filter.');
      return null;
    }
    const count = `${shown.length} of ${d?.rows.length ?? 0} lines`;
    const columnFilters = view.current?.filterText ?? '';
    const words = [
      count,
      stage !== 'all' ? `Stage: ${JWSO_LINE_STAGE_LABELS[stage]}` : '',
      rcChoice !== 'all' ? `Route Card: ${rcLabel}` : '',
      term ? `Search: ${search.search ?? ''}` : '',
      columnFilters,
    ];
    return {
      date,
      sub: words.filter(Boolean).join(' · '),
      columns: shownColumns(columns, report.dayHidden, readLayout(report.tableKeys.day)),
      rows: shown,
      textOf: {
        created_on: (r) => fmtDate(r.jwCreatedAt),
        item_code: (r) => itemCodeWithRev(r.itemCode, r.drawingRev) || '—',
        created_by: (r) => shortName(r.jwCreatedByName ?? '') || '—',
      },
      print: {
        filters: [
          { label: 'Stage', value: stage === 'all' ? 'All' : JWSO_LINE_STAGE_LABELS[stage] },
          ...(rcChoice !== 'all' ? [{ label: 'Route Card', value: rcLabel }] : []),
          ...(term ? [{ label: 'Search', value: search.search ?? '' }] : []),
          ...(columnFilters ? [{ label: 'Column filters', value: columnFilters }] : []),
        ],
        count,
        // The band of each column, by id.
        bandOf: Object.fromEntries(
          columns.flatMap((c, i) => {
            const block = blocks[i];
            return block && c.id ? [[c.id, block]] : [];
          }),
        ),
        isShort,
        jwso: (r) => ({ id: r.jwId, code: r.jwCode }),
      },
    };
  };
  const onPrint = (): void => {
    const lines = shownLines();
    if (lines && !printDay(lines, company, report)) toast.error('Allow popups to print.');
  };
  const onExcel = async (): Promise<void> => {
    const lines = shownLines();
    if (!lines) return;
    setExporting(true);
    try {
      await exportDayExcel(
        {
          report,
          date,
          columns,
          band,
          defaultHidden: report.dayHidden,
          layout: readLayout(report.tableKeys.day),
          rows: [...lines.rows],
          filters: lines.print.filters,
          count: lines.print.count,
          readAt: date === today ? new Date(q.dataUpdatedAt).toISOString() : null,
        },
        lines.sub,
      );
    } catch {
      toast.error('Could not make the Excel file. Try again.');
    } finally {
      setExporting(false);
    }
  };

  const hasRows = !!d && d.hasCopy && d.rows.length > 0;

  let body: React.ReactNode;
  if (q.isLoading) body = <PageState state="loading" />;
  else if (q.isError || !d)
    body = (
      <PageState
        state="error"
        message={q.error instanceof Error ? q.error.message : 'Could not load this day. Try again.'}
      />
    );
  else if (!d.hasCopy || d.rows.length === 0)
    body = (
      <EmptyState>
        {date === d.today ? `No ${report.order} lines.` : 'No copy saved for this day.'}
      </EmptyState>
    );
  else
    body = (
      <Panel bodyPadding="none" className="sjs-panel">
        <DataTable<JwsoLineRow>
          tableKey={report.tableKeys.day}
          toolbarTitleOf={(shown) => (
            <>
              {report.order} lines
              <span className="sjs-count">
                {shown} of {d.rows.length} lines
              </span>
            </>
          )}
          viewRef={view}
          // Previous / Next day keeps the column filters, as it keeps Stage and Search.
          sortFilterScope={report.sortFilterScope}
          columns={columns}
          rows={rows}
          rowKey={(r) => r.jwLineId}
          headGroups={band}
          // The columns cannot all fit at 1440 under the one-line-row rule; the
          // lowest-value ones start off (Columns ▾ shows them again).
          defaultHidden={report.dayHidden}
          showTotals
          totalsLabel="Total"
          emptyText="No lines match."
          onRowClick={(r) => onOpenOrder(r.jwId)}
        />
      </Panel>
    );

  return (
    <ReportShell
      title={dayTitle(date, report)}
      icon="📅"
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={onBack}>
            <Icon name="arrow-left" size={13} /> Back to {report.title}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void q.refetch()}
            disabled={q.isFetching}
          >
            <Icon name="refresh-cw" size={13} /> {q.isFetching ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onPrint} disabled={!hasRows}>
            <Icon name="printer" size={13} /> Print
          </button>
          <ActionMenu
            label={exporting ? 'Exporting…' : 'Export'}
            items={[
              {
                label: 'Excel',
                onClick: () => void onExcel(),
                disabled: !hasRows || exporting,
                title: exporting ? 'Preparing the Excel file…' : undefined,
              },
              { label: 'PDF', onClick: onPrint, disabled: !hasRows },
            ]}
          />
        </>
      }
      filters={
        <>
          <FilterGroup label="Date">
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => goDay(addDaysLocal(date, -1))}
            >
              ‹ Previous day
            </button>
            <input
              id="jls-day"
              type="date"
              className="innovic-input"
              aria-label="Date"
              value={date}
              max={today}
              onChange={(e) => goDay(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-ghost"
              disabled={date >= today}
              onClick={() => goDay(addDaysLocal(date, 1))}
            >
              Next day ›
            </button>
          </FilterGroup>
          <FilterGroup label="Stage">
            <SegButtons
              options={STAGE_OPTIONS}
              value={stage}
              onChange={(v) => setSearch({ stage: v })}
            />
          </FilterGroup>
          <FilterGroup label="Route Card">
            <SegButtons
              options={rcButtons}
              value={rcChoice}
              onChange={(v) => setSearch({ rc: v })}
            />
          </FilterGroup>
          <FilterGroup label="Search">
            <ClearableSearch
              {...box.props}
              value={search.search ?? ''}
              onChange={(v) => setSearch({ search: v })}
              debounceMs={250}
              placeholder={`Search ${report.order} No., created on, POL, customer, item code, part name, plan / PRO / JC no., created by…`}
              label="Search lines"
            />
          </FilterGroup>
        </>
      }
      filtersCaptioned
      // Clear keeps the date: it is the page, not a filter.
      onClear={() => {
        box.reset();
        columnFilters?.clearAll();
        setSearch({ stage: 'all', rc: 'all', search: '' });
      }}
      clearDisabled={
        stage === 'all' &&
        rcChoice === 'all' &&
        !search.search &&
        !box.typed &&
        !view.current?.filtered
      }
    >
      {body}
    </ReportShell>
  );
}
