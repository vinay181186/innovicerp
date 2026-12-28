// Reports › Customer JWSO Status (ADR-337, owner-approved mockup 15-12-2026):
// the JWSO lines by customer, by JWSO or by item, with what is pending at Plan,
// Route Card, Production Order and Job Card. The filters live in the address;
// filtering and every figure are the shared functions', so the screen, the
// Excel and the print hold the same rows.

import {
  CJS_PENDING_CHOICES,
  CJS_PENDING_LABELS,
  CJS_STATUS_CHOICES,
  CUSTOMER_JWSO_STATUS_TITLE,
  type CjsStatusChoice,
  type CustomerJwsoFilter,
  type CustomerJwsoLine,
  filterCustomerJwsoLines,
  summariseCustomerJwso,
} from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';
import { postExportLog } from '@/lib/excel-export';
import { usePersistentState } from '@/lib/use-persistent-state';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import { useMyCompany } from '@/modules/settings/api';
import { FilterGroup, SegButtons } from '@/modules/so-jwso-status/components/filters';
import '@/modules/so-jwso-status/so-jwso-status.css';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Icon } from '@/ui/core';
import { DataTable, Panel, type TableViewRef, useClientSort, useTableView } from '@/ui/data';
import { exportLook, lookSheet } from '@/ui/data/excel-look';
import { ReportFilter, ReportShell } from '@/ui/data/ReportShell';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { useToast } from '@/ui/feedback';
import {
  ClearableSearch,
  type ClearableSearchControl,
  SearchableSelect,
  useClearableSearch,
} from '@/ui/forms';
import { ActionMenu, PageState } from '@/ui/layout';
import { useCustomerJwsoLines } from '../api';
import { type CjsDrill, GROUP_SORT, groupBand, groupColumns } from '../components/group-columns';
import { LineDocuments } from '../components/line-documents';
import '../customer-jwso-status.css';
import { customerJwsoLook } from '../lib/excel';
import { customerJwsoFileName, printCustomerJwso, printFilters } from '../lib/export';
import {
  CJS_VIEWS,
  type CjsGroup,
  type CjsView,
  VIEW_LABELS,
  countText,
  customerOptions,
  groupLines,
  itemOptions,
  optionText,
} from '../lib/groups';

const text = z.string().max(200).optional().catch(undefined);

const searchSchema = z.object({
  view: z.enum(CJS_VIEWS).optional().catch(undefined),
  customer: text,
  item: text,
  status: z.enum(CJS_STATUS_CHOICES).optional().catch(undefined),
  pending: z.enum(CJS_PENDING_CHOICES).optional().catch(undefined),
  search: text,
});

export const customerJwsoStatusRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'customer-jwso-status',
  validateSearch: searchSchema,
  component: CustomerJwsoStatusPage,
});

interface PageFilter extends CustomerJwsoFilter {
  view: CjsView;
}

const STATUS_LABELS: Record<CjsStatusChoice, string> = {
  all: 'All',
  open: 'Open',
  closed: 'Closed',
};
const TABLE: Record<CjsView, { key: string; title: string }> = {
  customer: { key: TABLE_KEYS.customerJwsoCustomers, title: 'Customers' },
  jwso: { key: TABLE_KEYS.customerJwsoOrders, title: 'JWSOs' },
  item: { key: TABLE_KEYS.customerJwsoItems, title: 'Items' },
};
const NO_LINES: CustomerJwsoLine[] = [];

function CustomerJwsoStatusPage(): React.JSX.Element {
  const s = customerJwsoStatusRoute.useSearch();
  const navigate = customerJwsoStatusRoute.useNavigate();
  const toast = useToast();
  const { data: company } = useMyCompany();
  const q = useCustomerJwsoLines();
  const [open, setOpen] = usePersistentState<string[]>(
    'customer-jwso-status:open',
    [],
    Array.isArray,
  );
  const [exporting, setExporting] = useState(false);
  const box = useClearableSearch();
  const [sorted, setSorted] = useState(false);
  const shown = useTableView<CjsGroup>();
  const readLayout = useTableLayoutReader();

  const view = s.view ?? 'jwso';
  const filter = useMemo<CustomerJwsoFilter>(
    () => ({
      customer: s.customer,
      item: s.item,
      status: s.status ?? 'all',
      pending: s.pending ?? 'all',
      search: s.search,
    }),
    [s.customer, s.item, s.status, s.pending, s.search],
  );
  const all = q.data ?? NO_LINES;
  const lines = useMemo(() => filterCustomerJwsoLines(all, filter), [all, filter]);
  const customers = useMemo(() => customerOptions(all), [all]);
  const items = useMemo(() => itemOptions(all, filter.customer), [all, filter.customer]);
  const customer = customers.find((o) => o.id === filter.customer);
  const item = items.find((o) => o.id === filter.item);

  /** Change the filters: into the address, defaults left out. */
  const set = (patch: Partial<PageFilter>, replace = true): void => {
    void navigate({
      search: (prev) => {
        const n = { ...prev, ...patch };
        return {
          view: n.view === 'jwso' ? undefined : n.view,
          customer: n.customer || undefined,
          item: n.item || undefined,
          status: n.status === 'all' ? undefined : n.status,
          pending: n.pending === 'all' ? undefined : n.pending,
          search: n.search || undefined,
        };
      },
      replace,
    });
  };
  const pickCustomer = (id: string | null): void => {
    const keepItem =
      !filter.item || itemOptions(all, id ?? undefined).some((o) => o.id === filter.item);
    set({
      customer: id ?? undefined,
      ...(keepItem ? {} : { item: undefined }),
      // One customer is one row Customer-wise: show its JWSOs.
      ...(id && view === 'customer' ? { view: 'jwso' } : {}),
    });
  };
  const clearAll = (): void => {
    setOpen([]);
    box.reset();
    set({
      customer: undefined,
      item: undefined,
      status: 'all',
      pending: 'all',
      search: undefined,
    });
  };
  const onDrill = (g: CjsGroup, to: CjsDrill): void => {
    if (to.pending) setOpen([...new Set(g.lines.map((l) => l.jwId))]);
    // A step deeper, so browser Back returns to the customers.
    set({ ...to, view: 'jwso', customer: g.key }, false);
  };

  const names = { customer: customer?.name, item: item?.code ?? item?.name };
  const onPrint = (): void => {
    if (!printCustomerJwso(lines, filter, names, company)) toast.error('Allow popups to print.');
  };
  const onExcel = async (): Promise<void> => {
    setExporting(true);
    try {
      const look = customerJwsoLook({
        view,
        groups: shown.current?.rows ?? groupLines(view, lines),
        open: new Set(open),
        layout: readLayout(TABLE[view].key),
        filter,
        names,
        readAt: new Date(q.dataUpdatedAt).toISOString(),
      });
      const saved = await exportLook(customerJwsoFileName(filter, names), [lookSheet(look)]);
      if (saved === null) return; // Save box cancelled: no file, no log.
      void postExportLog({
        listTitle: CUSTOMER_JWSO_STATUS_TITLE,
        rowCount: lines.length,
        filterSummary: [{ label: 'View', value: VIEW_LABELS[view] }, ...printFilters(filter, names)]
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

  const nothing = lines.length === 0;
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

  const filters = (
    <>
      <FilterGroup label="View">
        <SegButtons
          options={CJS_VIEWS.map((v) => ({ value: v, label: VIEW_LABELS[v] }))}
          value={view}
          onChange={(v) => set({ view: v })}
        />
      </FilterGroup>
      <ReportFilter label="Customer" htmlFor="cjs-customer" size="lg">
        <SearchableSelect
          id="cjs-customer"
          value={filter.customer ?? null}
          valueLabel={optionText(customer)}
          onChange={pickCustomer}
          options={customers}
          loading={q.isLoading}
          placeholder="All customers"
          emptyText="No matches"
          clearable
        />
      </ReportFilter>
      <ReportFilter label="Item" htmlFor="cjs-item" size="lg">
        <SearchableSelect
          id="cjs-item"
          value={filter.item ?? null}
          valueLabel={optionText(item)}
          onChange={(id) => set({ item: id ?? undefined })}
          options={items}
          loading={q.isLoading}
          placeholder="All items"
          emptyText="No matches"
          clearable
        />
      </ReportFilter>
      <FilterGroup label="JWSO Status">
        <SegButtons
          options={CJS_STATUS_CHOICES.map((v) => ({ value: v, label: STATUS_LABELS[v] }))}
          value={filter.status}
          onChange={(v) => set({ status: v })}
        />
      </FilterGroup>
      <FilterGroup label="Pending">
        <SegButtons
          options={CJS_PENDING_CHOICES.map((v) => ({ value: v, label: CJS_PENDING_LABELS[v] }))}
          value={filter.pending}
          onChange={(v) => set({ pending: v })}
        />
      </FilterGroup>
    </>
  );
  const nothingSet =
    !filter.customer &&
    !filter.item &&
    filter.status === 'all' &&
    filter.pending === 'all' &&
    !filter.search &&
    !box.typed &&
    open.length === 0 &&
    !sorted;

  return (
    <ReportShell
      fill
      title={CUSTOMER_JWSO_STATUS_TITLE}
      icon="🏢"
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
            q.error instanceof Error ? q.error.message : 'Could not load the JWSOs. Try again.'
          }
        />
      ) : (
        <>
          <RefreshFailedNote show={q.isError} />
          <GroupTable
            // Each view has its own saved columns and starts unsorted; so does Clear.
            key={`${view}-${box.props.resetKey}`}
            searchBox={box.props}
            onSorted={setSorted}
            view={view}
            viewRef={shown}
            lines={lines}
            loading={q.isLoading}
            emptyText={all.length === 0 ? 'No JWSOs.' : 'No lines match.'}
            open={open}
            onOpen={setOpen}
            onDrill={onDrill}
            search={filter.search ?? ''}
            onSearch={(v) => set({ search: v })}
          />
        </>
      )}
    </ReportShell>
  );
}

function GroupTable({
  view,
  viewRef,
  lines,
  loading,
  emptyText,
  open,
  onOpen,
  onDrill,
  search,
  onSearch,
  searchBox,
  onSorted,
}: {
  searchBox: ClearableSearchControl['props'];
  /** Tells the page a column sort is on, for its Clear. */
  onSorted: (on: boolean) => void;
  view: CjsView;
  viewRef: TableViewRef<CjsGroup>;
  lines: CustomerJwsoLine[];
  loading: boolean;
  emptyText: string;
  open: string[];
  onOpen: (keys: string[]) => void;
  onDrill: (g: CjsGroup, to: CjsDrill) => void;
  search: string;
  onSearch: (term: string) => void;
}): React.JSX.Element {
  const groups = useMemo(() => groupLines(view, lines), [view, lines]);
  const total = useMemo(() => summariseCustomerJwso(lines), [lines]);
  const { rows, ...sort } = useClientSort(groups, { accessors: GROUP_SORT });
  const isSorted = Boolean(sort.sortBy);
  useEffect(() => {
    onSorted(isSorted);
    return () => onSorted(false);
  }, [isSorted, onSorted]);
  const columns = groupColumns(view, total, onDrill);
  const band = useMemo(() => groupBand(view), [view]);
  const isOpen = useMemo(() => new Set(open), [open]);
  /** Customer-wise rows do not open in place. */
  const sub = view === 'customer' ? null : view;
  const allOpen = groups.length > 0 && groups.every((g) => isOpen.has(g.key));
  const toggle = (g: CjsGroup): void =>
    onOpen(isOpen.has(g.key) ? open.filter((k) => k !== g.key) : [...open, g.key]);

  return (
    <Panel fill bodyPadding="none" className="cjs-panel">
      <DataTable<CjsGroup>
        tableKey={TABLE[view].key}
        toolbarTitle={
          <>
            <span className="cjs-title">
              {TABLE[view].title}
              <span className="sjs-count">{countText(view, groups.length, lines.length)}</span>
            </span>
            {sub ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={groups.length === 0}
                onClick={() => onOpen(allOpen ? [] : groups.map((g) => g.key))}
              >
                {allOpen ? 'Collapse All' : 'Expand All'}
              </button>
            ) : null}
            <ClearableSearch
              {...searchBox}
              value={search}
              onChange={onSearch}
              debounceMs={250}
              width={320}
              maxLength={200}
              placeholder="Search JWSO, customer, PO, item, plan, RC, PRO, JC no.…"
              label="Search JWSO lines"
            />
          </>
        }
        columns={columns}
        rows={rows}
        rowKey={(g) => g.key}
        headGroups={band}
        {...sort}
        sortFilter={false}
        viewRef={viewRef}
        spreadSpare
        loading={loading}
        emptyText={emptyText}
        showTotals
        totalsLabel=""
        {...(sub
          ? {
              onRowClick: toggle,
              wholeRowClick: true,
              rowClassName: (g: CjsGroup) => (isOpen.has(g.key) ? 'cjs-open' : undefined),
              renderExpanded: (g: CjsGroup) =>
                isOpen.has(g.key) ? <LineDocuments view={sub} lines={g.lines} /> : null,
            }
          : {})}
      />
    </Panel>
  );
}
