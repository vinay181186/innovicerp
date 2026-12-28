// Daily Production Report — mirrors legacy renderDailyReport (HTML L10823).
//
// 25 rows per page (ADR-201): the server sends one page of the day's log
// entries, grouped by machine inside the page; the KPI strip and every machine
// group's Completed total are whole-day figures from the server. Both prints
// fetch the WHOLE day (fetchFullDailyReport), never just the page.

import { Icon } from '@/ui/core';
import type { DailyReportResponse, DailyReportRow, OrderOption } from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { z } from 'zod';
import { fmtDate, todayIst } from '@/lib/date';
import { LIST_PAGE_SIZE, pageOffset, pageSearchParam, useClampPage } from '@/lib/list-paging';
import { OrderSelect } from '@/modules/order-options/components/order-select';
import { authenticatedRoute } from '@/routes/_authenticated';
import { ListFooter } from '@/ui/layout';
import { DataTable, StatStrip } from '@/ui/data';
import { ReportShell } from '@/ui/data/ReportShell';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { useMachinesList } from '../../machines/api';
import { useMyCompany } from '../../settings/api';
import { dailyGroupKey, fetchFullDailyReport, useDailyReport } from '../api';
import { DAILY_REPORT_HIDDEN, dailyReportColumnsFor } from '../components/daily-report-columns';
import { printDailyReport } from '../lib/print-daily-report';
import { Input, SearchableSelect } from '@/ui/forms';
import { useToast } from '@/ui/feedback';

const searchSchema = z.object({
  date: z.string().optional(),
  machineId: z.string().optional(),
  /** ADR-267: one SO / JWSO only (the bare order No.). */
  orderCode: z.string().optional(),
  page: pageSearchParam,
});

export const dailyReportRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'daily-report',
  validateSearch: searchSchema,
  component: DailyReportPage,
});

function DailyReportPage(): React.JSX.Element {
  const toast = useToast();
  const search = dailyReportRoute.useSearch();
  const navigate = dailyReportRoute.useNavigate();
  // IST today, not the UTC date: before 05:30 IST the UTC date is yesterday.
  const date = search.date ?? todayIst();
  const machineId = search.machineId ?? '';
  const orderCode = search.orderCode;

  const { data: machinesData } = useMachinesList({
    limit: 200,
    offset: 0,
  });
  const { data: company } = useMyCompany();

  const { data, isLoading, isError, error } = useDailyReport({
    date,
    machineId: machineId || undefined,
    orderCode,
    limit: LIST_PAGE_SIZE,
    offset: pageOffset(search.page),
  });
  const total = data?.total;

  const setPage = useCallback(
    (p: number): void => {
      void navigate({ search: (prev) => ({ ...prev, page: p }), replace: true });
    },
    [navigate],
  );
  useClampPage(search.page, total, setPage);

  const [resetKey, setResetKey] = useState(0);

  // Prints read the WHOLE day, fetched page by page.
  const [printing, setPrinting] = useState(false);
  const loadFullDay = async (): Promise<DailyReportResponse | null> => {
    setPrinting(true);
    try {
      return await fetchFullDailyReport({ date, machineId: machineId || undefined, orderCode });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not load the report to print.');
      return null;
    } finally {
      setPrinting(false);
    }
  };

  const machineLabel = machineId
    ? (() => {
        const m = (machinesData?.machines ?? []).find((x) => x.id === machineId);
        return m ? `${m.code} — ${m.name}` : 'Selected Machine';
      })()
    : 'All Machines';
  // A print of one order's rows says so in its heading.
  const printLabel = (label: string): string => (orderCode ? `${label} · ${orderCode}` : label);

  const onPrint = async (): Promise<void> => {
    const full = await loadFullDay();
    if (!full) return;
    if (!printDailyReport({ report: full, machineLabel: printLabel(machineLabel), company })) {
      toast.error('Allow popups to print.');
    }
  };

  // Per-machine 🖨 (legacy L10882). Legacy re-derives the report from the
  // machine's logs alone, so the summary tiles count that machine only — not
  // the page-level totals.
  const onPrintMachine = async (
    pageGroup: DailyReportResponse['groups'][number],
  ): Promise<void> => {
    const full = await loadFullDay();
    if (!full) return;
    const g = full.groups.find((x) => dailyGroupKey(x) === dailyGroupKey(pageGroup));
    if (!g) return;
    const scoped: DailyReportResponse = {
      ...full,
      groups: [g],
      summary: {
        totalPieces: g.totalQty,
        logEntries: g.rows.length,
        machinesActive: 1,
        jcsActive: new Set(g.rows.map((r) => r.jcCode)).size,
      },
    };
    if (!printDailyReport({ report: scoped, machineLabel: printLabel(g.machineCode), company })) {
      toast.error('Allow popups to print.');
    }
  };

  const setDate = (next: string): void => {
    void navigate({ search: (prev) => ({ ...prev, date: next || undefined, page: 1 }) });
  };
  const setMachine = (next: string): void => {
    void navigate({ search: (prev) => ({ ...prev, machineId: next || undefined, page: 1 }) });
  };

  const setOrder = (option: OrderOption | null): void => {
    if (!option && !orderCode) return;
    void navigate({ search: (prev) => ({ ...prev, orderCode: option?.code, page: 1 }) });
  };
  const noEntries = orderCode
    ? `No production entries for ${fmtDate(date)} match.`
    : `No production entries for ${fmtDate(date)}.`;

  const summary = data?.summary ?? {
    totalPieces: 0,
    logEntries: 0,
    machinesActive: 0,
    jcsActive: 0,
  };

  return (
    <ReportShell
      title="Daily Production Report"
      actions={
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => void onPrint()}
          disabled={!data || data.groups.length === 0 || printing}
          title={data && data.groups.length === 0 ? noEntries : 'Print daily production report'}
        >
          <Icon name="printer" size={13} /> Print Full Report
        </button>
      }
      filters={
        <>
          {/* Clear remounts both pickers, dropping a half-typed name. */}
          <OrderSelect
            key={`order-${resetKey}`}
            id="dr-order"
            value={orderCode ?? null}
            onChange={setOrder}
          />
          <div className="filter-date">
            <label className="filter-date-label" htmlFor="dr-date">
              Report Date
            </label>
            <Input
              id="dr-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <SearchableSelect
            key={`machine-${resetKey}`}
            id="dr-machine"
            ariaLabel="Machine"
            style={{ minWidth: 170 }}
            clearable
            placeholder="All Machines"
            value={machineId || null}
            valueLabel={machineId ? machineLabel : undefined}
            options={(machinesData?.machines ?? []).map((m) => ({
              id: m.id,
              code: m.code,
              name: m.name,
            }))}
            onChange={(id) => setMachine(id ?? '')}
          />
        </>
      }
      clearDisabled={date === todayIst() && !machineId && !orderCode}
      onClear={() => {
        setResetKey((n) => n + 1);
        void navigate({
          search: (prev) => ({
            ...prev,
            date: undefined,
            machineId: undefined,
            orderCode: undefined,
            page: 1,
          }),
        });
      }}
      kpis={
        <StatStrip
          items={[
            {
              key: 'pieces',
              label: 'Total Pieces',
              count: summary.totalPieces,
              color: 'var(--green)',
              sub: fmtDate(date),
            },
            { key: 'logs', label: 'Log Entries', count: summary.logEntries },
            {
              key: 'machines',
              label: 'Machines Active',
              count: summary.machinesActive,
              color: 'var(--cyan)',
            },
            {
              key: 'jcs',
              label: 'Job Cards Active',
              count: summary.jcsActive,
              color: 'var(--amber)',
            },
          ]}
        />
      }
    >
      {isLoading ? (
        <div className="panel">
          <div className="panel-body">
            <div className="text3">
              <Loader2 size={14} className="inline animate-spin" /> Loading…
            </div>
          </div>
        </div>
      ) : isError ? (
        <div className="panel">
          <div className="panel-body">
            <div className="empty-state" style={{ color: 'var(--red2)' }}>
              {error instanceof Error ? error.message : 'Could not load daily report. Try again.'}
            </div>
          </div>
        </div>
      ) : !data || data.groups.length === 0 ? (
        <div className="panel">
          <div className="empty-state" style={{ padding: 56 }}>
            <b>{noEntries}</b>
          </div>
        </div>
      ) : (
        data.groups.map((g, gi) => (
          <div key={g.machineId ?? g.machineCode} className="panel" style={{ marginBottom: 14 }}>
            <div
              style={{
                padding: 'var(--sp-2) var(--sp-3)',
                background: 'var(--bg4)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}
            >
              <div style={{ display: 'flex', gap: 'var(--sp-3)', alignItems: 'center' }}>
                <span className="mono fw-700" style={{ fontSize: 'var(--fs-md)' }}>
                  {g.machineCode}
                </span>
                <span className="text2">{g.machineName ?? ''}</span>
              </div>
              <div style={{ display: 'flex', gap: 'var(--sp-2)', alignItems: 'center' }}>
                <span
                  style={{
                    fontFamily: 'var(--mono)',
                    fontWeight: 700,
                    color: 'var(--green2)',
                    fontSize: 'var(--fs-md)',
                  }}
                >
                  {g.totalQty} pcs
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void onPrintMachine(g)}
                  disabled={printing}
                  title={`Print report for ${g.machineCode}`}
                  aria-label={`Print report for ${g.machineCode}`}
                >
                  <Icon name="printer" size={12} />
                </button>
              </div>
            </div>
            {/* One fit table per machine group on this page. The Completed
                total is the group's WHOLE-day total from the server (a page may
                hold only part of a machine's rows). POL, Item Name and Remarks
                live in each row's ▸ detail. */}
            <DataTable<DailyReportRow>
              tableKey={TABLE_KEYS.dailyReport}
              columns={dailyReportColumnsFor(
                g.totalQty,
                pageOffset(search.page) +
                  1 +
                  data.groups.slice(0, gi).reduce((n, x) => n + x.rows.length, 0),
              )}
              rows={g.rows}
              rowKey={(r) => r.logId}
              defaultHidden={DAILY_REPORT_HIDDEN}
              showTotals
              totalsLabel="Total"
            />
          </div>
        ))
      )}
      <ListFooter
        total={total ?? 0}
        noun="log entry"
        nounPlural="log entries"
        page={search.page}
        pageSize={LIST_PAGE_SIZE}
        onPage={setPage}
      />
    </ReportShell>
  );
}
