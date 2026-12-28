// SO / JWSO status by day (ADR-325) — the days list. ONE component, used by
// Reports › SO / JWSO Status (range kept in the address) and by the Home menu
// view of the same name (range kept on the page). One table, its header the
// frozen heading bar; days newest first, only days with figures (owner
// 03-12-2026); each day an SO row then a JWSO row, a dark line after the last.

import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { todayIst } from '@/lib/date';
import { oneOf, usePersistentState } from '@/lib/use-persistent-state';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import { useMyCompany } from '@/modules/settings/api';
import { Icon } from '@/ui/core';
import { DataTable, Panel } from '@/ui/data';
import { ReportFilter, ReportShell } from '@/ui/data/ReportShell';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { useToast } from '@/ui/feedback';
import { ActionMenu, ListFilterBar, ListFooter, PageState } from '@/ui/layout';
import { ViewHead } from '@/modules/dashboard/components/view-head';
import { useSoJwsoDays } from '../api';
import {
  type DayRow,
  type DaysMode,
  type DaysRange,
  QUICK_RANGES,
  HOME_SHOW_KEY,
  SHOW_KINDS,
  SHOW_OPTIONS,
  type ShowKind,
  buildDayRows,
  fetchFrom,
  quickRange,
  rangeProblem,
  resolveRange,
} from '../lib/days';
import { exportDaysExcel } from '../lib/excel';
import { printDays, REPORT_TITLE } from '../lib/export';
import '../so-jwso-status.css';
import { daysColumns } from './columns';
import { FilterGroup, SegButtons } from './filters';

const MODES: { value: DaysMode; label: string }[] = [
  { value: 'all', label: 'Every day' },
  { value: 'weekEnd', label: 'Week end only' },
];

export interface SoJwsoDaysViewProps {
  range: DaysRange;
  onRange: (next: DaysRange) => void;
  /** Home view: a date opens the day with from=home, so Back returns to Home. */
  home?: boolean | undefined;
  /** What Clear returns to, when not the Reports page's own default. */
  openingRange?: DaysRange | undefined;
}

export function SoJwsoDaysView({
  range,
  onRange,
  home = false,
  openingRange,
}: SoJwsoDaysViewProps): React.JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const { data: company } = useMyCompany();
  const problem = rangeProblem(range);
  const q = useSoJwsoDays(fetchFrom(range), range.to, problem === null);
  const [exporting, setExporting] = useState(false);
  const readLayout = useTableLayoutReader();
  const today = q.data?.today ?? todayIst();
  const { rows, dayCount } = useMemo(
    () =>
      buildDayRows(
        q.data?.days ?? [],
        { from: range.from, to: range.to, mode: range.mode, show: range.show },
        today,
      ),
    [q.data, range.from, range.to, range.mode, range.show, today],
  );
  const columns = useMemo(() => daysColumns(), []);

  const quickOn =
    QUICK_RANGES.find((r) => {
      const qr = quickRange(r.key, today);
      return qr.from === range.from && qr.to === range.to;
    })?.key ?? null;

  const openDay = (r: DayRow): void => {
    void navigate({
      to: '/so-jwso-status/$date',
      params: { date: r.date },
      search: home
        ? { from: 'home', show: range.show }
        : { from: range.from, to: range.to, mode: range.mode, show: range.show },
    });
  };

  const onExcel = async (): Promise<void> => {
    setExporting(true);
    try {
      await exportDaysExcel(rows, range, readLayout(TABLE_KEYS.soJwsoDays));
    } catch {
      toast.error('Could not make the Excel file. Try again.');
    } finally {
      setExporting(false);
    }
  };

  const onPrint = (): void => {
    if (!printDays(rows, range, company)) toast.error('Allow popups to print.');
  };

  const btn = home ? 'btn btn-ghost btn-sm' : 'btn btn-ghost';
  const actions = (
    <>
      <button
        type="button"
        className={btn}
        onClick={() => void q.refetch()}
        disabled={problem !== null || q.isFetching}
      >
        <Icon name="refresh-cw" size={13} /> {q.isFetching ? 'Refreshing…' : 'Refresh'}
      </button>
      <button type="button" className={btn} onClick={onPrint} disabled={rows.length === 0}>
        <Icon name="printer" size={13} /> Print
      </button>
    </>
  );
  const filters = (
    <>
      <ReportFilter label="From" htmlFor="sjs-from">
        <input
          id="sjs-from"
          type="date"
          className="innovic-input"
          value={range.from}
          max={range.to || today}
          onChange={(e) => e.target.value && onRange({ ...range, from: e.target.value })}
        />
      </ReportFilter>
      <ReportFilter label="To" htmlFor="sjs-to">
        <input
          id="sjs-to"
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
      <FilterGroup label="Days">
        <SegButtons
          options={MODES}
          value={range.mode}
          onChange={(mode) => onRange({ ...range, mode })}
        />
      </FilterGroup>
      <FilterGroup label="Show">
        <SegButtons
          options={SHOW_OPTIONS}
          value={range.show}
          onChange={(show) => onRange({ ...range, show })}
        />
      </FilterGroup>
    </>
  );
  const body = problem ? (
    <PageState state="error" message={problem} />
  ) : q.isError ? (
    <PageState
      state="error"
      message={q.error instanceof Error ? q.error.message : 'Could not load the days. Try again.'}
    />
  ) : (
    <Panel fill bodyPadding="none">
      <DataTable<DayRow>
        tableKey={TABLE_KEYS.soJwsoDays}
        columns={columns}
        rows={rows}
        rowKey={(r) => r.key}
        loading={q.isLoading}
        sortFilter={false}
        emptyText="No days in this range."
        onRowClick={openDay}
        isRowClickable={(r) => r.first}
        rowClassName={(r) => (r.last ? 'sjs-day-end' : undefined)}
        spreadSpare
      />
    </Panel>
  );
  const shownDays = problem || q.isError || q.isLoading ? undefined : dayCount;
  const opening = openingRange ?? resolveRange({}, today);
  const atOpening =
    range.from === opening.from &&
    range.to === opening.to &&
    range.mode === opening.mode &&
    range.show === opening.show;

  // Home menu view (ADR-331): the white Home title band like every other Home
  // view, the filters and table 12px / 16px in under it.
  if (home) {
    return (
      <>
        <ViewHead title={REPORT_TITLE}>
          <div className="dh-ctl">
            {actions}
            <ActionMenu
              size="sm"
              label={exporting ? 'Exporting…' : 'Export'}
              items={[
                {
                  label: 'Excel',
                  onClick: () => void onExcel(),
                  disabled: rows.length === 0 || exporting,
                  title: exporting ? 'Preparing the Excel file…' : undefined,
                },
              ]}
            />
          </div>
        </ViewHead>
        <div className="dh-fillbody">
          <div className="page-fill">
            <ListFilterBar captioned onClear={() => onRange(opening)} clearDisabled={atOpening}>
              {filters}
            </ListFilterBar>
            {body}
            {shownDays != null ? <ListFooter total={shownDays} noun="day" /> : null}
          </div>
        </div>
      </>
    );
  }

  return (
    <ReportShell
      fill
      title={REPORT_TITLE}
      icon="📅"
      actions={actions}
      onExport={{ excel: () => void onExcel(), busy: exporting }}
      exportDisabled={rows.length === 0}
      filters={filters}
      filtersCaptioned
      onClear={() => onRange(opening)}
      clearDisabled={atOpening}
      rowCount={shownDays}
      rowNoun="day"
    >
      {body}
    </ReportShell>
  );
}

/** The Home menu view: the same list, its range kept on the page (This week
 *  when Home opens); Show is kept for the browser tab, so Back from a day keeps it. */
export function SoJwsoDaysHome(): React.JSX.Element {
  const opening: DaysRange = {
    ...quickRange('thisWeek', todayIst()),
    mode: 'all',
    show: 'all',
  };
  const [show, setShow] = usePersistentState<ShowKind>(
    HOME_SHOW_KEY,
    opening.show,
    oneOf(SHOW_KINDS),
  );
  const [range, setRange] = useState<Omit<DaysRange, 'show'>>(opening);
  const onRange = (next: DaysRange): void => {
    const { show: nextShow, ...rest } = next;
    setRange(rest);
    setShow(nextShow);
  };
  return (
    <SoJwsoDaysView range={{ ...range, show }} onRange={onRange} home openingRange={opening} />
  );
}
