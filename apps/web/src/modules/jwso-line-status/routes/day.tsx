// JWSO Line / Qty Status on one day (ADR-333, owner mockup 05-12-2026): one row
// per JWSO line, Stage filter + search narrowing within it, sortable headings,
// a Total row of the rows shown, the ORDER · PLAN · … band above the headings.

import {
  JWSO_LINE_STAGES,
  JWSO_LINE_STAGE_LABELS,
  type JwsoLineRow,
  type JwsoLineStage,
  lineStage,
  rcPendingLines,
  shortName,
} from '@innovic/shared';
import { createRoute } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { addDaysLocal, fmtDate, todayIst } from '@/lib/date';
import { itemCodeWithRev } from '@/lib/item-code';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import { useMyCompany } from '@/modules/settings/api';
import { FilterGroup, SegButtons } from '@/modules/so-jwso-status/components/filters';
import '@/modules/so-jwso-status/so-jwso-status.css';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Icon } from '@/ui/core';
import { DataTable, EmptyState, Panel, useTableView } from '@/ui/data';
import { ReportShell } from '@/ui/data/ReportShell';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { useToast } from '@/ui/feedback';
import { SearchInput } from '@/ui/forms';
import { ActionMenu, PageState } from '@/ui/layout';
import { useJwsoLineDay } from '../api';
import { LINE_COLUMN_BLOCKS, LINE_TRAIL_COLUMNS, lineColumns } from '../components/columns';
import { TABLE_CHOICES, headBand } from '../lib/days';
import { RC_CHOICES, type RcChoice, rcOptions, rcRows } from '../lib/rc-choice';
import { exportDayExcel } from '../lib/excel';
import { type DayLinesShown, dayTitle, printDay, shownColumns } from '../lib/export';
import '../jwso-line-status.css';

type StageChoice = 'all' | JwsoLineStage;
const STAGE_OPTIONS: { value: StageChoice; label: string }[] = [
  { value: 'all', label: 'All' },
  ...JWSO_LINE_STAGES.map((s) => ({ value: s, label: JWSO_LINE_STAGE_LABELS[s] })),
];

/** `from` / `to` / `table` / `summary` are the days page's view, kept for Back. */
const daySearchSchema = z.object({
  from: z.string().optional().catch(undefined),
  to: z.string().optional().catch(undefined),
  table: z.enum(TABLE_CHOICES).optional().catch(undefined),
  summary: z.boolean().optional().catch(undefined),
  stage: z
    .enum(['all', ...JWSO_LINE_STAGES] as const)
    .optional()
    .catch(undefined),
  rc: z.enum(RC_CHOICES).optional().catch(undefined),
  search: z.string().optional().catch(undefined),
});

export const jwsoLineDayRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'jwso-line-status/$date',
  validateSearch: daySearchSchema,
  component: JwsoLineDayPage,
});

// Owner 07-12: status counters start hidden so the production columns fit 1440; Columns ▾ brings any back.
const DAY_OVERFLOW = [
  'plan_nos',
  'not_planned_qty',
  'rm_received_qty',
  'rm_status',
  'pro_nos',
  'jc_not_released_qty',
  'created_by',
];

/** The band of each column, by id, for the print. */
const BAND_OF: Record<string, string> = Object.fromEntries(
  lineColumns().flatMap((c, i) => {
    const band = LINE_COLUMN_BLOCKS[i];
    return band && c.id ? [[c.id, band]] : [];
  }),
);

/** A state shown in red on screen (and a line not planned yet): bold on paper. */
function isShort(r: JwsoLineRow, columnId: string): boolean {
  if (columnId === 'rm_status') return r.rmStatus === 'not_done' || r.rmStatus === 'part_done';
  if (columnId === 'rc_state') return r.rcState === 'pending' || r.rcState === 'not_approved';
  return columnId === 'stage' && lineStage(r) === 'not_planned';
}

const LINE_BAND = headBand(0, LINE_COLUMN_BLOCKS, LINE_TRAIL_COLUMNS);

/** The text the search box looks in: JWSO No., JWSO Created On (as shown),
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

function JwsoLineDayPage(): React.JSX.Element {
  const { date } = jwsoLineDayRoute.useParams();
  const search = jwsoLineDayRoute.useSearch();
  const navigate = jwsoLineDayRoute.useNavigate();
  const toast = useToast();
  const { data: company } = useMyCompany();
  const q = useJwsoLineDay(date);
  const [exporting, setExporting] = useState(false);
  const view = useTableView<JwsoLineRow>();
  const readLayout = useTableLayoutReader();
  const rc = useMemo(() => rcPendingLines(q.data?.rows ?? []), [q.data]);
  const columns = useMemo(() => lineColumns(rc), [rc]);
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

  const goBack = (): void => {
    void navigate({
      to: '/jwso-line-status',
      search: { from: search.from, to: search.to, table: search.table, summary: search.summary },
    });
  };
  const goDay = (next: string): void => {
    if (!next || next > today) return;
    void navigate({ to: '/jwso-line-status/$date', params: { date: next }, search });
  };
  const setSearch = (patch: { stage?: StageChoice; rc?: RcChoice; search?: string }): void => {
    void navigate({
      search: (s) => ({
        ...s,
        ...('stage' in patch ? { stage: patch.stage === 'all' ? undefined : patch.stage } : {}),
        ...('rc' in patch ? { rc: patch.rc === 'all' ? undefined : patch.rc } : {}),
        ...('search' in patch ? { search: patch.search || undefined } : {}),
      }),
      replace: true,
    });
  };
  const openJwso = (r: JwsoLineRow): void => {
    void navigate({ to: '/job-work-orders/$id', params: { id: r.jwId } });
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
      columns: shownColumns(columns, DAY_OVERFLOW, readLayout(TABLE_KEYS.jwsoLineDay)),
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
        bandOf: BAND_OF,
        isShort,
        jwso: (r) => ({ id: r.jwId, code: r.jwCode }),
      },
    };
  };
  const onPrint = (): void => {
    const lines = shownLines();
    if (lines && !printDay(lines, company)) toast.error('Allow popups to print.');
  };
  const onExcel = async (): Promise<void> => {
    const lines = shownLines();
    if (!lines) return;
    setExporting(true);
    try {
      await exportDayExcel(
        {
          date,
          columns,
          band: LINE_BAND,
          defaultHidden: DAY_OVERFLOW,
          layout: readLayout(TABLE_KEYS.jwsoLineDay),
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
      <EmptyState>{date === d.today ? 'No JWSO lines.' : 'No copy saved for this day.'}</EmptyState>
    );
  else
    body = (
      <Panel bodyPadding="none" className="sjs-panel">
        <DataTable<JwsoLineRow>
          tableKey={TABLE_KEYS.jwsoLineDay}
          toolbarTitleOf={(shown) => (
            <>
              JWSO lines
              <span className="sjs-count">
                {shown} of {d.rows.length} lines
              </span>
            </>
          )}
          viewRef={view}
          // Previous / Next day keeps the column filters, as it keeps Stage and Search.
          sortFilterScope="/jwso-line-status/day"
          columns={columns}
          rows={rows}
          rowKey={(r) => r.jwLineId}
          headGroups={LINE_BAND}
          // 23 columns cannot all fit at 1440 under the one-line-row rule; the
          // two lowest-value ones start off (Columns ▾ shows them again).
          defaultHidden={DAY_OVERFLOW}
          showTotals
          totalsLabel="Total"
          emptyText={d.rows.length === 0 ? 'No JWSO lines on this day.' : 'No lines match.'}
          onRowClick={openJwso}
        />
      </Panel>
    );

  return (
    <ReportShell
      title={dayTitle(date)}
      icon="📅"
      actions={
        <>
          <button type="button" className="btn btn-ghost" onClick={goBack}>
            <Icon name="arrow-left" size={13} /> Back to JWSO Line / Qty Status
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
            <SearchInput
              value={search.search ?? ''}
              onChange={(v) => setSearch({ search: v })}
              debounceMs={250}
              placeholder="Search JWSO No., created on, POL, customer, item code, part name, plan / PRO / JC no., created by…"
              aria-label="Search lines"
            />
          </FilterGroup>
        </>
      }
    >
      {body}
    </ReportShell>
  );
}
