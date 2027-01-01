// Reports › SO Sales Report and JWSO Sales Report (ADR-354, owner-approved
// mockup 25-12-2026): the order lines planned to finish in a period, with their
// price, what is closed into stock and how late they are. Both pages are this
// one screen. The filters live in the address; filtering and every figure are
// the shared functions', so the screen, the Excel and the print hold the same rows.

import {
  SALES_DEFAULT_PRO,
  SALES_PERIODS,
  SALES_PERIOD_LABEL,
  SALES_PRO_CHOICES,
  SALES_PRO_CHOICE_LABEL,
  SALES_REPORT_PAGES,
  SALES_WEEKS,
  SALES_WEEK_LABEL,
  type SalesPeriod,
  type SalesProChoice,
  type SalesReportFilter,
  type SalesReportKind,
  type SalesReportRow,
  type SalesWeek,
  filterSalesReport,
  salesCustomerKey,
  salesFilterRange,
  salesMonthLabel,
  salesMonthsOf,
  salesPeriodHasDates,
  salesPeriodRange,
} from '@innovic/shared';
import { useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { useCanOpen } from '@/components/shared/action-link';
import { todayIst } from '@/lib/date';
import { postExportLog } from '@/lib/excel-export';
import { openReportSheet } from '@/lib/print/report-sheet';
import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import '@/modules/customer-jwso-status/customer-jwso-status.css';
import { useMyCompany } from '@/modules/settings/api';
import { FilterGroup, SegButtons } from '@/modules/so-jwso-status/components/filters';
import '@/modules/so-jwso-status/so-jwso-status.css';
import { Icon } from '@/ui/core';
import { DataTable, Panel, useTableView } from '@/ui/data';
import { exportLook, lookSheet } from '@/ui/data/excel-look';
import { ReportFilter, ReportShell } from '@/ui/data/ReportShell';
import { useSfSnapshot, useSfStore } from '@/ui/data/sort-filter/scope';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { useToast } from '@/ui/feedback';
import { ClearableSearch, Input, SearchableSelect, Select, useClearableSearch } from '@/ui/forms';
import { ActionMenu, PageState } from '@/ui/layout';
import { useSalesReport } from '../api';
import {
  type SalesReportView,
  linesText,
  salesReportFileName,
  salesReportFilters,
  salesReportLook,
  salesReportSheet,
} from '../lib/export';
import { salesReportColumns } from './columns';

const PRICE_CHOICES = ['with', 'without'] as const;
type PriceChoice = (typeof PRICE_CHOICES)[number];

const day = z.string().date().optional().catch(undefined);
const text = z.string().max(300).optional().catch(undefined);

/** The address of both pages; a default is left out. */
export const salesReportSearchSchema = z.object({
  period: z.enum(SALES_PERIODS).optional().catch(undefined),
  from: day,
  to: day,
  customer: text,
  /** yyyy-mm of the PRO Target Date; picked = the period is not used. */
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .optional()
    .catch(undefined),
  week: z.enum(SALES_WEEKS).optional().catch(undefined),
  pro: z.enum(SALES_PRO_CHOICES).optional().catch(undefined),
  price: z.enum(PRICE_CHOICES).optional().catch(undefined),
  search: text,
});
export type SalesReportSearch = z.infer<typeof salesReportSearchSchema>;

const DEFAULT_PERIOD: SalesPeriod = 'this_week';
const TABLE: Record<SalesReportKind, string> = {
  SO: TABLE_KEYS.soSalesReport,
  JWSO: TABLE_KEYS.jwsoSalesReport,
};
const ORDER_PAGE = { SO: '/sales-orders/$id', JWSO: '/job-work-orders/$id' } as const;
const NO_ROWS: SalesReportRow[] = [];

export function SalesReportScreen({
  kind,
  params: s,
  setParams,
}: {
  kind: SalesReportKind;
  params: SalesReportSearch;
  setParams: (next: SalesReportSearch) => void;
}): React.JSX.Element {
  const { title } = SALES_REPORT_PAGES[kind];
  const orderPage = ORDER_PAGE[kind];
  const navigate = useNavigate();
  const toast = useToast();
  const { data: company } = useMyCompany();
  const q = useSalesReport(kind);
  const canOpenOrder = useCanOpen()(orderPage);
  const columnFilters = useSfStore();
  const shown = useTableView<SalesReportRow>();
  const readLayout = useTableLayoutReader();
  const [exporting, setExporting] = useState(false);
  const box = useClearableSearch();
  useSfSnapshot(columnFilters);

  // Read at every render: a page left open past midnight moves on with its next refresh.
  const today = todayIst();
  const filter = useMemo<SalesReportFilter>(
    () => ({
      period: s.period ?? DEFAULT_PERIOD,
      from: s.from,
      to: s.to,
      customer: s.customer,
      month: s.month,
      week: s.week,
      pro: s.pro ?? SALES_DEFAULT_PRO,
      search: s.search,
    }),
    [s.period, s.from, s.to, s.customer, s.month, s.week, s.pro, s.search],
  );
  const all = q.data?.rows ?? NO_ROWS;
  const priceVisible = q.data?.priceVisible === true;
  const price: PriceChoice = s.price ?? 'with';
  const showPrice = priceVisible && price === 'with';

  const range = salesFilterRange(filter, today);
  // A picked month is used instead of the period, so its dates do not matter.
  const badRange = !filter.month && !!range?.from && range.from > range.to;
  const rows = useMemo(
    () => (badRange ? NO_ROWS : filterSalesReport(all, filter, today)),
    [all, filter, today, badRange],
  );
  const customers = useMemo(() => {
    const names = new Map(all.map((r) => [salesCustomerKey(r), r.customerName]));
    return [...names]
      .map(([id, name]) => ({ id, code: null, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [all]);
  const months = useMemo(
    () => [...new Set([...salesMonthsOf(all), ...(filter.month ? [filter.month] : [])])].sort(),
    [all, filter.month],
  );
  const customer = customers.find((c) => c.id === filter.customer);
  const columns = useMemo(
    () => salesReportColumns({ kind, showPrice, today }),
    [kind, showPrice, today],
  );

  /** Change the filters: into the address, defaults left out. */
  const set = (patch: SalesReportSearch): void => {
    const n = { ...s, ...patch };
    // A month switches the period off.
    const period = n.month ? DEFAULT_PERIOD : (n.period ?? DEFAULT_PERIOD);
    const own = salesPeriodRange(period, today);
    const typed = salesPeriodHasDates(period);
    setParams({
      period: period === DEFAULT_PERIOD ? undefined : period,
      from: typed && n.from !== own?.from ? n.from || undefined : undefined,
      to: typed && n.to !== own?.to ? n.to || undefined : undefined,
      customer: n.customer || undefined,
      month: n.month || undefined,
      week: n.week,
      pro: n.pro === SALES_DEFAULT_PRO ? undefined : n.pro,
      price: n.price === 'with' ? undefined : n.price,
      search: n.search || undefined,
    });
  };
  const clearAll = (): void => {
    box.reset();
    columnFilters?.clearAll();
    setParams({});
  };

  /** What is on screen now: after the ▾ column filters, in the order shown. */
  const viewNow = (): SalesReportView => ({
    kind,
    rows: shown.current?.rows ?? rows,
    filter,
    customerName: customer?.name,
    columnFilter: shown.current?.filterText ?? '',
    priceVisible,
    showPrice,
    today,
  });
  const onPrint = (): void => {
    const view = viewNow();
    if (view.rows.length === 0) toast.info('No lines to print.');
    else if (!openReportSheet(salesReportSheet(view), company))
      toast.error('Allow popups to print.');
  };
  const onExcel = async (): Promise<void> => {
    const view = viewNow();
    if (view.rows.length === 0) {
      toast.info('No lines to export.');
      return;
    }
    setExporting(true);
    try {
      const readAt = new Date(q.dataUpdatedAt).toISOString();
      const look = salesReportLook(view, readLayout(TABLE[kind]), readAt);
      const saved = await exportLook(salesReportFileName(view), [lookSheet(look)]);
      if (saved === null) return; // Save box cancelled: no file, no log.
      void postExportLog({
        listTitle: title,
        rowCount: view.rows.length,
        filterSummary: salesReportFilters(view)
          .map((f) => `${f.label} ${f.value}`)
          .join(' · ')
          .slice(0, 500),
      });
    } catch {
      toast.error('Could not make the Excel file. Try again.');
    } finally {
      setExporting(false);
    }
  };

  const nothing = rows.length === 0;
  const actions = (
    <>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => void q.refetch()}
        disabled={q.isFetching}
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
            disabled: nothing || exporting,
            title: exporting ? 'Preparing the Excel file…' : undefined,
          },
          { label: 'PDF', onClick: onPrint, disabled: nothing || exporting },
        ]}
      />
    </>
  );

  const dates =
    !range || filter.month ? null : salesPeriodHasDates(filter.period) ? (
      <>
        <ReportFilter label="Start Date" htmlFor="sr-from">
          <Input
            id="sr-from"
            type="date"
            value={range.from ?? ''}
            state={badRange ? 'bad' : undefined}
            onChange={(e) => set({ from: e.target.value })}
          />
        </ReportFilter>
        <ReportFilter label="End Date" htmlFor="sr-to">
          <Input
            id="sr-to"
            type="date"
            value={range.to}
            state={badRange ? 'bad' : undefined}
            onChange={(e) => set({ to: e.target.value })}
          />
        </ReportFilter>
      </>
    ) : (
      <ReportFilter label="Up to" htmlFor="sr-upto">
        <Input id="sr-upto" type="date" value={range.to} disabled />
      </ReportFilter>
    );

  const filters = (
    <>
      <FilterGroup label="Period (Planned End Date)">
        <SegButtons
          options={SALES_PERIODS.map((v) => ({ value: v, label: SALES_PERIOD_LABEL[v] }))}
          value={filter.month ? null : filter.period}
          onChange={(period) => set({ period, month: undefined, from: undefined, to: undefined })}
        />
      </FilterGroup>
      {dates}
      <ReportFilter label="PRO Target Month" htmlFor="sr-month">
        <Select
          id="sr-month"
          value={filter.month ?? ''}
          onChange={(e) => set({ month: e.target.value || undefined })}
          options={[
            { value: '', label: 'All months' },
            ...months.map((m) => ({ value: m, label: salesMonthLabel(m) })),
          ]}
        />
      </ReportFilter>
      <ReportFilter label="Week" htmlFor="sr-week">
        <Select
          id="sr-week"
          value={filter.week ?? ''}
          onChange={(e) => set({ week: (e.target.value || undefined) as SalesWeek | undefined })}
          options={[
            { value: '', label: 'All weeks' },
            ...SALES_WEEKS.map((w) => ({ value: w, label: SALES_WEEK_LABEL[w] })),
          ]}
        />
      </ReportFilter>
      <ReportFilter label="Customer" htmlFor="sr-customer">
        <SearchableSelect
          id="sr-customer"
          value={filter.customer ?? null}
          valueLabel={customer?.name}
          onChange={(id) => set({ customer: id ?? undefined })}
          options={customers}
          loading={q.isLoading}
          placeholder="All customers"
          emptyText="No matches"
          clearable
        />
      </ReportFilter>
      {priceVisible ? (
        <FilterGroup label="Price">
          <SegButtons
            options={[
              { value: 'with', label: 'With Price' },
              { value: 'without', label: 'Without Price' },
            ]}
            value={price}
            onChange={(v) => set({ price: v })}
          />
        </FilterGroup>
      ) : null}
      <ReportFilter label="PRO Status" htmlFor="sr-pro">
        <Select
          id="sr-pro"
          value={filter.pro}
          onChange={(e) => set({ pro: e.target.value as SalesProChoice })}
          options={SALES_PRO_CHOICES.map((v) => ({ value: v, label: SALES_PRO_CHOICE_LABEL[v] }))}
        />
      </ReportFilter>
    </>
  );
  // `set` leaves every default out of the address, so an empty one = nothing set.
  // The table's ▾ filters are not in it: `useSfSnapshot` re-reads them on change.
  const nothingSet =
    Object.values(s).every((v) => v === undefined) && !box.typed && !shown.current?.filtered;

  const emptyText = badRange
    ? 'End Date must be on or after Start Date.'
    : all.length === 0
      ? `No ${kind} lines.`
      : 'No lines match.';

  return (
    <ReportShell
      fill
      title={title}
      icon="📈"
      actions={actions}
      filters={filters}
      filtersCaptioned
      onClear={clearAll}
      clearDisabled={nothingSet}
    >
      {q.isError && (!q.data || hardError(q)) ? (
        <PageState
          state="error"
          message={
            q.error instanceof Error ? q.error.message : 'Could not load the report. Try again.'
          }
        />
      ) : (
        <>
          <RefreshFailedNote show={q.isError} />
          <Panel fill bodyPadding="none" className="cjs-panel">
            <DataTable<SalesReportRow>
              tableKey={TABLE[kind]}
              columns={columns}
              rows={rows}
              rowKey={(r) => r.lineId}
              toolbarTitleOf={(n) => (
                <>
                  <span className="cjs-title">
                    Lines<span className="sjs-count">{linesText(n)}</span>
                  </span>
                  <ClearableSearch
                    {...box.props}
                    value={filter.search ?? ''}
                    onChange={(v) => set({ search: v })}
                    debounceMs={250}
                    width={320}
                    maxLength={200}
                    placeholder={`Search customer, ${kind} No., POL, item, PRO No.…`}
                    label="Search lines"
                  />
                </>
              )}
              onRowClick={
                canOpenOrder
                  ? (r) => void navigate({ to: orderPage, params: { id: r.orderId } })
                  : undefined
              }
              loading={q.isLoading}
              emptyText={emptyText}
              viewRef={shown}
              spreadSpare
              showTotals
              totalsLabel=""
            />
          </Panel>
        </>
      )}
    </ReportShell>
  );
}
