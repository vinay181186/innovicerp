// SO / JWSO status on one day (ADR-325/326): a row per SO, then a row per
// JWSO (or only the kind Show picks), each table named on its toolbar line and
// with a Total row; Back sits with Refresh / Print / Export, "Saved at …" /
// "Live" under the title (owner mockup 03-12-2026). The page scrolls as a whole; the column
// headings stay frozen under the page header (DataTable `pageStickyTop`).

import type { OrderStatusRow } from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { addDaysLocal, todayIst } from '@/lib/date';
import { usePersistentState } from '@/lib/use-persistent-state';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import { useMyCompany } from '@/modules/settings/api';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Icon } from '@/ui/core';
import { DataTable, EmptyState, Panel, useTableView } from '@/ui/data';
import { ReportShell } from '@/ui/data/ReportShell';
import { useSfSnapshot, useSfStore } from '@/ui/data/sort-filter/scope';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { useToast } from '@/ui/feedback';
import { PageState } from '@/ui/layout';
import { useSoJwsoDay } from '../api';
import { orderColumns } from '../components/columns';
import { FilterGroup, SegButtons } from '../components/filters';
import {
  DAYS_MODES,
  HOME_SHOW_KEY,
  SHOW_KINDS,
  SHOW_OPTIONS,
  type ShowKind,
  showsKind,
} from '../lib/days';
import { exportDayExcel } from '../lib/excel';
import { type DayTables, dayTitle, printDay, shownOrders, sourceLine } from '../lib/export';
import '../so-jwso-status.css';

/** `from` is the kept range's From date, or `home` when the day was opened
 *  from the Home menu view (Back then returns to Home). */
const daySearchSchema = z.object({
  from: z.string().optional().catch(undefined),
  to: z.string().optional().catch(undefined),
  mode: z.enum(DAYS_MODES).optional().catch(undefined),
  show: z.enum(SHOW_KINDS).optional().catch(undefined),
});

export const soJwsoDayRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'so-jwso-status/$date',
  validateSearch: daySearchSchema,
  component: SoJwsoDayPage,
});

/** Keeps the ▾ filters when Previous / Next day changes the address. */
const FILTER_SCOPE = '/so-jwso-status/day';

/** Height of ReportShell's sticky header band — where the table headings stop. */
function useBandHeight(ref: React.RefObject<HTMLDivElement | null>): number {
  const [h, setH] = useState(0);
  useLayoutEffect(() => {
    const band = ref.current?.firstElementChild?.firstElementChild;
    if (!(band instanceof HTMLElement)) return;
    const read = (): void => setH(band.offsetHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(band);
    return () => ro.disconnect();
  }, [ref]);
  return h;
}

/** "SO wise summary · 31 SOs" ("5 of 31 SOs" when filtered) — the day table's
 *  name on its toolbar line. */
function tableTitle(kind: 'SO' | 'JWSO', shown: number, n: number): React.JSX.Element {
  return (
    <>
      {kind} wise summary
      <span className="sjs-count">
        {shown < n ? `${shown} of ${n}` : n} {kind}
        {n === 1 ? '' : 's'}
      </span>
    </>
  );
}

function SoJwsoDayPage(): React.JSX.Element {
  const { date } = soJwsoDayRoute.useParams();
  const search = soJwsoDayRoute.useSearch();
  const navigate = soJwsoDayRoute.useNavigate();
  const toast = useToast();
  const { data: company } = useMyCompany();
  const q = useSoJwsoDay(date);
  const [exporting, setExporting] = useState(false);
  const readLayout = useTableLayoutReader();
  const rootRef = useRef<HTMLDivElement>(null);
  const headTop = useBandHeight(rootRef);
  const soColumns = useMemo(() => orderColumns('SO No.'), []);
  const jwsoColumns = useMemo(() => orderColumns('JWSO No.'), []);
  const soView = useTableView<OrderStatusRow>();
  const jwsoView = useTableView<OrderStatusRow>();
  // Re-reads the tables' ▾ filters on change, for Clear.
  const columnFilters = useSfStore();
  useSfSnapshot(columnFilters);

  const d = q.data;
  const today = d?.today ?? todayIst();
  const fromHome = search.from === 'home';
  const show: ShowKind = search.show ?? 'all';
  const [, setHomeShow] = usePersistentState<ShowKind>(fromHome ? HOME_SHOW_KEY : null, 'all');

  const goBack = (): void => {
    if (fromHome) void navigate({ to: '/', search: { view: 'so-jwso-status' } });
    else
      void navigate({
        to: '/so-jwso-status',
        search: { from: search.from, to: search.to, mode: search.mode, show: search.show },
      });
  };
  const goDay = (next: string): void => {
    if (!next || next > today) return;
    void navigate({ to: '/so-jwso-status/$date', params: { date: next }, search });
  };
  const setShow = (next: ShowKind): void => {
    if (fromHome) setHomeShow(next);
    void navigate({ search: { ...search, show: next }, replace: true });
  };
  const openOrder = (r: OrderStatusRow): void => {
    if (r.orderKind === 'SO') void navigate({ to: '/sales-orders/$id', params: { id: r.orderId } });
    else void navigate({ to: '/job-work-orders/$id', params: { id: r.orderId } });
  };

  /** Read at the click: the rows on screen. Null (and a message) when none. */
  const readTables = (): DayTables | null => {
    if (!d) return null;
    const t: DayTables = {
      so: showsKind(show, 'SO') ? shownOrders(soView.current, d.soRows, d.soTotal) : null,
      jwso: showsKind(show, 'JWSO') ? shownOrders(jwsoView.current, d.jwsoRows, d.jwsoTotal) : null,
    };
    if ((t.so?.rows.length ?? 0) + (t.jwso?.rows.length ?? 0) > 0) return t;
    toast.info('Nothing to export for the current filter.');
    return null;
  };
  const onExcel = async (): Promise<void> => {
    const tables = readTables();
    if (!d || !tables) return;
    setExporting(true);
    try {
      await exportDayExcel(d, show, tables, {
        so: readLayout(TABLE_KEYS.soJwsoDaySo),
        jwso: readLayout(TABLE_KEYS.soJwsoDayJwso),
      });
    } catch {
      toast.error('Could not make the Excel file. Try again.');
    } finally {
      setExporting(false);
    }
  };
  const onPrint = (): void => {
    const tables = readTables();
    if (d && tables && !printDay(d, company, show, tables)) toast.error('Allow popups to print.');
  };

  const hasRows = !!d && d.source !== 'none';

  let body: React.ReactNode;
  if (q.isLoading) body = <PageState state="loading" />;
  else if (q.isError || !d)
    body = (
      <PageState
        state="error"
        message={q.error instanceof Error ? q.error.message : 'Could not load this day. Try again.'}
      />
    );
  else if (d.source === 'none')
    body = (
      <EmptyState>
        No copy saved for this day — history starts the day this report went live.
      </EmptyState>
    );
  else
    body = (
      <>
        {showsKind(show, 'SO') ? (
          <Panel bodyPadding="none" className="sjs-panel">
            <DataTable<OrderStatusRow>
              tableKey={TABLE_KEYS.soJwsoDaySo}
              toolbarTitleOf={(shown) => tableTitle('SO', shown, d.soRows.length)}
              sortFilterScope={FILTER_SCOPE}
              viewRef={soView}
              columns={soColumns}
              rows={d.soRows}
              rowKey={(r) => r.orderId}
              pageStickyTop={headTop}
              showTotals
              totalsLabel="Total"
              emptyText="No SO on this day."
              onRowClick={openOrder}
              spreadSpare
            />
          </Panel>
        ) : null}
        {showsKind(show, 'JWSO') ? (
          <Panel bodyPadding="none" className="sjs-panel">
            <DataTable<OrderStatusRow>
              tableKey={TABLE_KEYS.soJwsoDayJwso}
              toolbarTitleOf={(shown) => tableTitle('JWSO', shown, d.jwsoRows.length)}
              sortFilterScope={FILTER_SCOPE}
              viewRef={jwsoView}
              columns={jwsoColumns}
              rows={d.jwsoRows}
              rowKey={(r) => r.orderId}
              pageStickyTop={headTop}
              showTotals
              totalsLabel="Total"
              emptyText="No JWSO on this day."
              onRowClick={openOrder}
              spreadSpare
            />
          </Panel>
        ) : null}
      </>
    );

  return (
    <div ref={rootRef}>
      <ReportShell
        title={dayTitle(date)}
        icon="📅"
        subtitle={d && d.source !== 'none' ? sourceLine(d) : undefined}
        actions={
          <>
            <button type="button" className="btn btn-ghost" onClick={goBack}>
              <Icon name="arrow-left" size={13} />{' '}
              {fromHome ? 'Back to Home' : 'Back to SO / JWSO Status'}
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
          </>
        }
        onExport={{ excel: () => void onExcel(), busy: exporting }}
        exportDisabled={!hasRows}
        filtersCaptioned
        // Clear keeps the date: it is the page, not a filter.
        onClear={() => {
          columnFilters?.clearAll();
          setShow('all');
        }}
        clearDisabled={show === 'all' && !soView.current?.filtered && !jwsoView.current?.filtered}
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
                id="sjs-day"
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
            <FilterGroup label="Show">
              <SegButtons options={SHOW_OPTIONS} value={show} onChange={setShow} />
            </FilterGroup>
          </>
        }
      >
        {body}
      </ReportShell>
    </div>
  );
}
