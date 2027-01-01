// /reports/$slug — one report, laid out like an ERPNext Query Report:
// breadcrumb + title ☆ + [Refresh] [Export ▾], an auto-applying filter bar,
// a status line, then the grid. The URL search params ARE the filters.
import { Icon } from '@/ui/core';
import { Link, createRoute } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { z } from 'zod';
import { ApiError } from '@/lib/api';
import { postExportLog } from '@/lib/excel-export';
import { openReportSheet } from '@/lib/print/report-sheet';
import { useTableLayoutReader } from '@/lib/use-table-layout';
import { useMyCompany } from '@/modules/settings/api';
import { authenticatedRoute } from '@/routes/_authenticated';
import '@/routes/static-data';
import { exportLook, lookSheet } from '@/ui/data/excel-look';
import { useToast } from '@/ui/feedback';
import { ActionMenu, PageState } from '@/ui/layout';
import { fetchReportRun, useReportList, useReportRun } from '../api';
import { ReportFilterBar } from '../components/report-filter-bar';
import { ReportGrid, reportTableKey } from '../components/report-grid';
import { ReportPageHeader } from '../components/report-page-header';
import { downloadCsv, rowsToCsv } from '../lib/csv';
import {
  PRINT_MAX_ROWS,
  type ReportView,
  reportExportName,
  reportFiltersInWords,
  reportLook,
  reportPrintSheet,
} from '../lib/export';
import { useReportAccess } from '../lib/report-access';
import { stripBlanks } from '../lib/report-format';
import { useReportPrefs } from '../lib/report-prefs';
import { useReportGrid } from '../lib/use-report-grid';

const runSearchSchema = z.record(z.string()).default({});

export const reportRunRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'reports/$slug',
  validateSearch: runSearchSchema,
  // The page prints its own trail (Reports › <Dept> › <Report>); the shell hides its own.
  staticData: { ownCrumbs: true },
  component: ReportRunPage,
});

function ReportRunPage() {
  const { slug } = reportRunRoute.useParams();
  const search = reportRunRoute.useSearch();
  const navigate = reportRunRoute.useNavigate();

  const { data: list, isLoading: listLoading } = useReportList();
  const definition = useMemo(() => list?.reports.find((r) => r.slug === slug), [list, slug]);
  // Access Control: a report the catalogue hides is not run when opened by URL
  // either. Nothing is fetched until the definition AND the access matrix are in.
  const { ready: accessReady, canSee } = useReportAccess();
  const allowed = Boolean(definition && accessReady && canSee(definition));
  const { pushRecent } = useReportPrefs();
  useEffect(() => {
    if (allowed) pushRecent(slug);
  }, [allowed, slug, pushRecent]);

  const appliedFilters: Record<string, string> = useMemo(() => stripBlanks(search), [search]);

  // ADR-201: the grid's page, sort and column filters go to the server with
  // the report filters; only the 25 rows on screen come back.
  const grid = useReportGrid(slug, JSON.stringify(appliedFilters));
  const run = useReportRun(allowed ? slug : undefined, appliedFilters, grid.pageQuery);
  const { isLoading, isFetching, isError, error, refetch } = run;
  // placeholderData keeps the previous result on screen while the next one
  // loads — but never another report's rows under this report's columns.
  const data = run.data && run.data.slug === slug ? run.data : undefined;

  // Filters apply as they change: the URL is rewritten (replace, so Back
  // leaves the report rather than stepping through every keystroke).
  const setFilter = (key: string, value: string): void => {
    void navigate({
      search: (prev) => stripBlanks({ ...prev, [key]: value }),
      replace: true,
    });
    grid.setPage(1);
  };
  // Bumped by Clear filters so a text box drops a still-pending debounce and a
  // date box drops a half-typed date (see SearchInput's RESET SEMANTICS).
  const [resetKey, setResetKey] = useState(0);
  const clearFilters = (): void => {
    setResetKey((k) => k + 1);
    void navigate({ search: () => ({}), replace: true });
    grid.setPage(1);
  };

  const toast = useToast();
  const { data: company } = useMyCompany();
  const readLayout = useTableLayoutReader();
  const [exporting, setExporting] = useState(false);

  // The server enforces the same rule: a 403 from the run call (access changed
  // since the list loaded) shows the same panel, not a raw error.
  const forbidden = isError && error instanceof ApiError && error.status === 403;

  if ((definition && accessReady && !allowed) || forbidden) {
    return (
      <StatePage>
        <PageState state="noaccess" icon="🔒" message="You don't have access to this report." />
      </StatePage>
    );
  }

  if (listLoading || !definition || !accessReady) {
    return (
      <StatePage>
        {listLoading || (definition && !accessReady) ? (
          <PageState state="loading" message="Loading report…" />
        ) : (
          // The server lists only the reports this user may see, so a hidden
          // report looks the same as a missing one from here.
          <PageState
            state="empty"
            icon="📊"
            message={
              <>
                There is no report <span className="mono">{slug}</span>, or you don&apos;t have
                access to it.
              </>
            }
          />
        )}
      </StatePage>
    );
  }

  // ADR-190: a report may name one column that opens its document; the id sits
  // under `idKey` on the row and is never shown as a column itself.
  const rowLink = data?.rowLink ?? definition.rowLink;
  const columns = rowLink
    ? definition.columns.filter((c) => c.key !== rowLink.idKey)
    : definition.columns;
  const noRows = (data?.rowCount ?? 0) === 0;

  // Print, Excel and CSV hold what the grid shows (its filters, column filters
  // and sort) over ALL pages: one unpaged call (no `_limit`), so the report runs
  // once; the server caps a run at 10,000 rows.
  const withEveryRow = async (
    make: (view: ReportView) => void | Promise<void>,
    failed: string,
  ): Promise<void> => {
    if (exporting) return;
    setExporting(true);
    try {
      await make({
        definition: { ...definition, rowLink },
        columns,
        data: await fetchReportRun(slug, appliedFilters, grid.viewQuery),
        filters: appliedFilters,
        colFilters: grid.viewQuery.colFilters ?? {},
        layout: readLayout(reportTableKey(slug)),
      });
    } catch {
      toast.error(failed);
    } finally {
      setExporting(false);
    }
  };
  const onPrint = (): void => {
    const count = data?.rowCount ?? 0;
    if (count > PRINT_MAX_ROWS) {
      toast.info(
        `${count.toLocaleString('en-IN')} rows are too many to print. Filter to ${PRINT_MAX_ROWS.toLocaleString('en-IN')} or fewer, or use Excel.`,
      );
      return;
    }
    void withEveryRow((view) => {
      if (!openReportSheet(reportPrintSheet(view), company)) toast.error('Allow popups to print.');
    }, 'Could not make the print. Try again.');
  };
  const onExcel = (): void =>
    void withEveryRow(async (view) => {
      const saved = await exportLook(reportExportName(view), [lookSheet(reportLook(view))]);
      if (saved === null) return; // Save box cancelled: no file, no log.
      void postExportLog({
        listTitle: definition.title,
        rowCount: view.data.rows.length,
        filterSummary: reportFiltersInWords(view)
          .map((f) => `${f.label} ${f.value}`)
          .join(' · ')
          .slice(0, 500),
      });
    }, 'Could not make the Excel file. Try again.');
  const onCsv = (): void =>
    void withEveryRow(
      (view) => downloadCsv(`${reportExportName(view)}.csv`, rowsToCsv(columns, view.data.rows)),
      'Could not make the CSV file. Try again.',
    );
  // Nothing may come from a stale result: Print and Export are off while fetching.
  const exportOff = noRows || isFetching;

  return (
    <div className="rpt-page">
      <ReportPageHeader
        title={definition.title}
        dept={definition.group}
        current={definition.title}
        star={{ slug: definition.slug, title: definition.title }}
        subline={definition.description}
        actions={
          <>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void refetch()}
              disabled={isFetching}
            >
              <Icon name="refresh-cw" size={14} className={isFetching ? 'rpt-spin' : ''} />
              Refresh
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onPrint}
              disabled={exportOff || exporting}
            >
              <Icon name="printer" size={14} /> Print
            </button>
            {exportOff ? (
              <button
                type="button"
                className="btn btn-ghost"
                disabled
                title={isFetching ? 'Wait for the report to finish loading' : 'Nothing to export'}
              >
                Export ▾
              </button>
            ) : (
              <ActionMenu
                label={exporting ? 'Preparing…' : 'Export'}
                items={[
                  { label: 'Excel', onClick: onExcel },
                  { label: 'PDF', onClick: onPrint },
                  { label: 'CSV', onClick: onCsv },
                ].map((item) => ({
                  ...item,
                  disabled: exporting,
                  title: exporting
                    ? 'Preparing the file…'
                    : 'Every row, with the column filters and sort on screen',
                }))}
              />
            )}
          </>
        }
      />
      <ReportFilterBar
        key={`f-${slug}`}
        resetKey={resetKey}
        filters={definition.filters}
        values={appliedFilters}
        // `data` keeps the last result while a new run loads, and so the choices.
        filterOptions={data?.filterOptions}
        onChange={setFilter}
        onClear={clearFilters}
      />
      {data?.note ? (
        <div
          className="text2"
          style={{ fontSize: 'var(--fs-sm)', margin: '6px 0', color: 'var(--amber2)' }}
        >
          {data.note}
        </div>
      ) : null}
      {/* Keyed by report for the engine's saved layout. */}
      <ReportGrid
        key={`g-${slug}`}
        slug={slug}
        columns={columns}
        data={data}
        grid={grid}
        rowLink={rowLink}
        sideScroll={definition.sideScroll}
        loading={isLoading || (!data && !isError)}
        fetching={isFetching && Boolean(data)}
        errorText={
          isError
            ? error instanceof Error
              ? error.message
              : 'Could not run report. Try again.'
            : null
        }
      />
    </div>
  );
}

/** Loading / not-found / no-access: the same chrome, titled "Reports". */
function StatePage({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="rpt-page">
      <ReportPageHeader
        title="Reports"
        actions={
          <Link to="/reports" className="btn btn-ghost">
            All Reports
          </Link>
        }
      />
      {children}
    </div>
  );
}
