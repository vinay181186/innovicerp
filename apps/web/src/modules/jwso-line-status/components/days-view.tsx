// Reports › JWSO Line / Qty Status (ADR-333, owner mockup 05-12-2026) and SO
// Line / Qty Status (ADR-358) — the days page; `report` holds what differs.
// Line-wise (count of lines) and Qty-wise (pieces) day tables, newest first,
// only days with figures; a separate % Summary button shows the latest day's
// two % panels instead of the tables. Every figure is the server's (shared
// summariseJwsoLines); % rows come from the shared pctSummary.

import { type JwsoPctRow, pctSummary } from '@innovic/shared';
import { useMemo, useState } from 'react';
import { fmtDate, todayIst } from '@/lib/date';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import { useMyCompany } from '@/modules/settings/api';
import { FilterGroup, SegButtons } from '@/modules/so-jwso-status/components/filters';
import { QUICK_RANGES, quickRange } from '@/modules/so-jwso-status/lib/days';
import '@/modules/so-jwso-status/so-jwso-status.css';
import { Icon } from '@/ui/core';
import { DataTable, EmptyState, Panel } from '@/ui/data';
import { ReportFilter, ReportShell } from '@/ui/data/ReportShell';
import { useToast } from '@/ui/feedback';
import { ActionMenu, PageState } from '@/ui/layout';
import {
  type LineRange,
  TABLE_OPTIONS,
  headBand,
  headBlocks,
  rangeProblem,
  resolveRange,
} from '../lib/days';
import { exportDaysExcel } from '../lib/excel';
import { printDays } from '../lib/export';
import type { LineDay, LineQuery, LineReport } from '../lib/line-report';
import '../jwso-line-status.css';
import { dayFigureColumns, pctColumns } from './columns';

function title(name: string, count: string): React.JSX.Element {
  return (
    <>
      {name}
      <span className="sjs-count">{count}</span>
    </>
  );
}

const strongFirst = (_d: LineDay, i: number): string =>
  i === 0 ? 'sjs-day-end jls-strong' : 'sjs-day-end';
const strongTotal = (r: JwsoPctRow): string | undefined => (r.isTotal ? 'jls-strong' : undefined);

export function LineDaysView({
  report,
  q,
  range,
  onRange,
  onOpenDay,
}: {
  report: LineReport;
  /** The days of `range`; not asked for while `rangeProblem(range)` is set. */
  q: LineQuery<{ today: string; days: LineDay[] }>;
  range: LineRange;
  onRange: (next: LineRange) => void;
  onOpenDay: (date: string) => void;
}): React.JSX.Element {
  const { heads, tableKeys } = report;
  const toast = useToast();
  const { data: company } = useMyCompany();
  const problem = rangeProblem(range);
  const [exporting, setExporting] = useState(false);
  const readLayout = useTableLayoutReader();
  const today = q.data?.today ?? todayIst();
  const days = useMemo(() => q.data?.days ?? [], [q.data]);
  const lineCols = useMemo(() => dayFigureColumns(heads.line, (d) => d.lineWise), [heads]);
  const qtyCols = useMemo(() => dayFigureColumns(heads.qty, (d) => d.qtyWise), [heads]);
  const lineBand = useMemo(() => headBand(2, headBlocks(heads.line)), [heads]);
  const qtyBand = useMemo(() => headBand(2, headBlocks(heads.qty)), [heads]);
  const pctLineCols = useMemo(() => pctColumns('Lines', 'Total Lines'), []);
  const pctQtyCols = useMemo(() => pctColumns('Qty', 'Order Qty'), []);
  // % Summary = the latest day in the range (days come newest first).
  const latest = days[0];
  const pct = useMemo(
    () => (latest ? { date: latest.date, ...pctSummary(latest, heads) } : null),
    [latest, heads],
  );

  const quickOn =
    QUICK_RANGES.find((r) => {
      const qr = quickRange(r.key, today);
      return qr.from === range.from && qr.to === range.to;
    })?.key ?? null;

  const openDay = (d: LineDay): void => onOpenDay(d.date);

  const onExcel = async (): Promise<void> => {
    setExporting(true);
    try {
      await exportDaysExcel({
        report,
        range,
        days,
        pct,
        layoutOf: readLayout,
        readAt: latest?.date === today ? new Date(q.dataUpdatedAt).toISOString() : null,
      });
    } catch {
      toast.error('Could not make the Excel file. Try again.');
    } finally {
      setExporting(false);
    }
  };
  const onPrint = (): void => {
    if (!printDays(days, range, pct, company, report)) toast.error('Allow popups to print.');
  };

  const nothing = days.length === 0;
  const actions = (
    <>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => void q.refetch()}
        disabled={problem !== null || q.isFetching}
      >
        <Icon name="refresh-cw" size={13} /> {q.isFetching ? 'Refreshing…' : 'Refresh'}
      </button>
      <button type="button" className="btn btn-ghost" onClick={onPrint} disabled={nothing}>
        <Icon name="printer" size={13} /> Print
      </button>
      <ActionMenu
        label={exporting ? 'Exporting…' : 'Export'}
        items={[
          {
            label: 'Excel',
            onClick: () => void onExcel(),
            // Until a new range has loaded, the old one is still on screen.
            disabled: nothing || exporting || q.isPlaceholderData,
            title: exporting
              ? 'Preparing the Excel file…'
              : q.isPlaceholderData
                ? 'The new dates are loading.'
                : undefined,
          },
          { label: 'PDF', onClick: onPrint, disabled: nothing },
        ]}
      />
    </>
  );

  const filters = (
    <>
      <ReportFilter label="From" htmlFor="jls-from">
        <input
          id="jls-from"
          type="date"
          className="innovic-input"
          value={range.from}
          max={range.to || today}
          onChange={(e) => e.target.value && onRange({ ...range, from: e.target.value })}
        />
      </ReportFilter>
      <ReportFilter label="To" htmlFor="jls-to">
        <input
          id="jls-to"
          type="date"
          className="innovic-input"
          value={range.to}
          max={today}
          onChange={(e) =>
            e.target.value && e.target.value <= today && onRange({ ...range, to: e.target.value })
          }
        />
      </ReportFilter>
      <FilterGroup label="Quick range">
        <SegButtons
          options={QUICK_RANGES.map((r) => ({ value: r.key, label: r.label }))}
          value={quickOn}
          onChange={(k) => onRange({ ...range, ...quickRange(k, today) })}
        />
      </FilterGroup>
      <FilterGroup label="Table">
        <SegButtons
          options={TABLE_OPTIONS}
          value={range.summary ? null : range.table}
          onChange={(table) => onRange({ ...range, table, summary: false })}
        />
      </FilterGroup>
      <FilterGroup label=" ">
        <button
          type="button"
          className={`btn ${range.summary ? 'btn-primary' : 'btn-ghost'}`}
          aria-pressed={range.summary}
          onClick={() => onRange({ ...range, summary: !range.summary })}
        >
          % Summary
        </button>
      </FilterGroup>
    </>
  );

  const nDays = `${days.length} day${days.length === 1 ? '' : 's'}`;
  let body: React.ReactNode;
  if (problem) body = <PageState state="error" message={problem} />;
  else if (q.isError)
    body = (
      <PageState
        state="error"
        message={q.error instanceof Error ? q.error.message : 'Could not load the days. Try again.'}
      />
    );
  else if (q.isLoading) body = <PageState state="loading" />;
  else if (nothing) body = <EmptyState>No days with figures in this range.</EmptyState>;
  else if (range.summary && pct)
    body = (
      <div className="jls-pct-wrap">
        <Panel bodyPadding="none" className="sjs-panel">
          <DataTable<JwsoPctRow>
            tableKey={tableKeys.pctLines}
            toolbarTitle={title('% Summary · Lines', `as on ${fmtDate(pct.date)}`)}
            columns={pctLineCols}
            rows={pct.lines}
            rowKey={(r) => r.label}
            rowClassName={strongTotal}
            sortFilter={false}
          />
        </Panel>
        <Panel bodyPadding="none" className="sjs-panel">
          <DataTable<JwsoPctRow>
            tableKey={tableKeys.pctQty}
            toolbarTitle={title('% Summary · Qty', `as on ${fmtDate(pct.date)}`)}
            columns={pctQtyCols}
            rows={pct.qty}
            rowKey={(r) => r.label}
            rowClassName={strongTotal}
            sortFilter={false}
          />
        </Panel>
      </div>
    );
  else
    body = (
      <div className="jls-tables">
        {range.table !== 'qty' ? (
          <Panel bodyPadding="none" className="sjs-panel">
            <DataTable<LineDay>
              tableKey={tableKeys.lineDays}
              toolbarTitle={title('Line-wise', `count of ${report.order} lines · ${nDays}`)}
              columns={lineCols}
              rows={days}
              rowKey={(d) => d.date}
              headGroups={lineBand}
              rowClassName={strongFirst}
              onRowClick={openDay}
              sortFilter={false}
              spreadSpare
            />
          </Panel>
        ) : null}
        {range.table !== 'line' ? (
          <Panel bodyPadding="none" className="sjs-panel">
            <DataTable<LineDay>
              tableKey={tableKeys.qtyDays}
              toolbarTitle={title('Qty-wise', `pieces · ${nDays}`)}
              columns={qtyCols}
              rows={days}
              rowKey={(d) => d.date}
              headGroups={qtyBand}
              rowClassName={strongFirst}
              onRowClick={openDay}
              sortFilter={false}
              spreadSpare
            />
          </Panel>
        ) : null}
      </div>
    );

  const opening = resolveRange({}, today);
  const atOpening =
    range.from === opening.from &&
    range.to === opening.to &&
    range.table === opening.table &&
    range.summary === opening.summary;

  return (
    <ReportShell
      title={report.title}
      icon="📅"
      actions={actions}
      filters={filters}
      filtersCaptioned
      onClear={() => onRange(opening)}
      clearDisabled={atOpening}
    >
      {body}
    </ReportShell>
  );
}
