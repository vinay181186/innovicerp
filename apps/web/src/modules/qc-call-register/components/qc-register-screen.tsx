// QC Call Register / Incoming QC — the ONE screen body both routes draw
// (ADR-251). FIT tables (ADR-199) for Pending and Completed; ▸ shows the
// secondary facts; ⋯ Inspect opens the entry popup (QcCallInspectModal /
// IncomingQcInspectModal / PartyGrnQcModal — ADR-203); row click opens the doc.
//
// mode 'register' (QC Call Register): every call — Incoming and In-Process —
// with the Stage and Operation filters, "Mine", Full History and the TPI tab.
// Page right: qc_submit · view.
// mode 'incoming' (Incoming QC): only Direct Purchase GRNs and Party GRNs (the query
// always carries grnType); no Stage / Mine / TPI / Full History, and no
// Assigned To / Machine columns. Page right: qc_incoming · view; Inspect
// needs qc_incoming · entry. OSP returns and NC returns stay on the register.
//
// ADR-201: 25 calls a page, paged + searched + filtered on the server (GET
// /qc-history/register); counts are its whole-register figures; Export fetches
// every match. Sort & Filter (ADR-200) runs on the server, one state per table.

import { INCOMING_QC_GRN_TYPES, type PartyGrnQcRow } from '@innovic/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { normalizeSearchTerm } from '@/components/shared/search-match';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { LIST_PAGE_SIZE, pageOffset, useClampPage } from '@/lib/list-paging';
import { OrderSfFilter } from '@/modules/order-options/components/order-sf-filter';
import { DataTable, Panel, ROW_TINT, type RowMenuItem } from '@/ui/data';
import { ListFooter } from '@/ui/layout';
import { qcHistoryKeys } from '@/modules/qc-history/api';
import {
  type QcHoldReleaseTarget,
  ReleaseQcHoldDialog,
  releaseQcHoldItem,
} from '@/modules/qc-holds/components/release-qc-hold-dialog';
import { TpiView } from '@/modules/tpi/components/tpi-view';
import { IncomingQcInspectModal } from '@/modules/incoming-qc/components/incoming-qc-inspect-modal';
import { QcCallInspectModal } from './qc-call-inspect-modal';
import type { RaisedNc } from './qc-call-inspect-form';
import type { QcView } from './qc-sheet';
import { NO_QC_FILTER, type QcFilter, qcFilterNote } from './qc-call-operation';
import { useQcCallData, useQcTableSf } from './qc-call-data';
import { PgrnQcPopup, RaisedNcBanner, exportRegister } from './qc-call-extras';
import { useQcInspect } from './use-qc-inspect';
import { LinkedPgrnQc, type QcScreenParams, type QcScreenPatch } from './qc-register-links';
import { QcCallRegisterHeader, type QcScreenMode } from './qc-call-register-header';
import {
  PENDING_HIDDEN,
  type PendingVM,
  pendingColumns,
  pendingHoldTarget,
  pendingOverdue,
  pendingVmKey,
} from './qc-call-pending-columns';
import {
  COMPLETED_HIDDEN,
  type CompletedVM,
  completedColumns,
  completedVmKey,
} from './qc-call-completed-columns';
import { TabStrip } from '@/ui/navigation';

export type { QcScreenParams, QcScreenPatch } from './qc-register-links';

/** Columns Incoming QC leaves out — no job-card op (so no step, no machine)
 *  stands behind a GRN / Party GRN call; QC Command assigns process calls only. */
const INCOMING_DROPPED = new Set(['assigned_to', 'planned_machine', 'actual_machine']);
/** Its Pending table also leaves out the four quantities before QC Pending. A set
 *  of its own: the Completed table's Accepted / Deviated share two of these ids
 *  and stay on Incoming QC. */
const INCOMING_PENDING_DROPPED = new Set([
  ...INCOMING_DROPPED,
  'so_qty',
  'jc_qty',
  'accepted',
  'rejected',
]);
const keepCol =
  (incoming: boolean, dropped: ReadonlySet<string>) =>
  (c: { id?: string | undefined }): boolean =>
    !incoming || !dropped.has(c.id ?? '');

export function QcRegisterScreen(props: {
  mode: QcScreenMode;
  params: QcScreenParams;
  /** Writes into the route's search (replace). Must be stable. */
  patchSearch: (patch: QcScreenPatch) => void;
}): React.JSX.Element {
  const { mode, params, patchSearch } = props;
  const incoming = mode === 'incoming';
  const page = params.page ?? 1;
  const queryClient = useQueryClient();
  // Row click opens the document — a plain navigate (not bound to a route).
  const nav = useNavigate();
  // Pending | Completed toggle. Opens on Pending — the working queue.
  const [view, setView] = useState<QcView>('pending');
  // Stage + GRN Type + operation; null = no narrowing. Incoming QC has GRN Type only.
  const [filter, setFilter] = useState<QcFilter>(NO_QC_FILTER);
  // One search box for whichever view is showing. ?search= only seeds it.
  const [search, setSearch] = useState(params.search ?? '');
  // TPI tab choice stays LOCAL — clicking a tab does not write to the URL.
  const [tab, setTab] = useState<'qc' | 'tpi'>(params.tab ?? 'qc');
  // The NC the last QC submit raised (ADR-190) — named above the list.
  const [raisedNc, setRaisedNc] = useState<RaisedNc | null>(null);
  // "Mine": only the pending calls QC Command assigned to the signed-in user.
  const [mineOnly, setMineOnly] = useState(false);
  // ADR-232: the ticks alone decide — op QC: qc_submit entry; GRN / Party GRN
  // QC: qc_incoming entry. A user who can inspect nothing gets no ⋯ column.
  const { data: eff } = useMyAccess();
  const canEntry = !incoming && effectiveFormPerms(eff, 'qc_submit').entry;
  const canIncoming = effectiveFormPerms(eff, 'qc_incoming').entry;
  const showAction = canEntry || canIncoming;

  const gotoPage = useCallback(
    (p: number): void => patchSearch({ page: p > 1 ? p : undefined }),
    [patchSearch],
  );
  // Search reaches the server 300 ms after typing stops; Sort & Filter at once.
  const [q, setQ] = useState(normalizeSearchTerm(params.search ?? ''));
  useEffect(() => {
    const next = normalizeSearchTerm(search);
    if (next === q) return;
    const id = window.setTimeout(() => {
      setQ(next);
      gotoPage(1);
    }, 300);
    return () => window.clearTimeout(id);
  }, [search, q, gotoPage]);
  const { pendKey, compKey, pendSf, compSf, sf } = useQcTableSf(incoming, view, gotoPage);

  const n = pageOffset(page) + 1; // Sr No of this page's first row (columns rebuilt per page)
  const pendCols = useMemo(
    () => pendingColumns(n).filter(keepCol(incoming, INCOMING_PENDING_DROPPED)),
    [n, incoming],
  );
  const compCols = useMemo(
    () => completedColumns(n).filter(keepCol(incoming, INCOMING_DROPPED)),
    [n, incoming],
  );

  // One page of the register + the server's counts and totals. Incoming QC
  // always narrows to its own GRN Types (and the Incoming stage).
  const qc = useQcCallData({
    view,
    stage: incoming ? 'incoming' : filter.stage,
    operation: filter.operation,
    search: q,
    mineOnly: !incoming && mineOnly,
    grnType: filter.grnType ? [filter.grnType] : incoming ? INCOMING_QC_GRN_TYPES : undefined,
    sf: sf.param,
    page,
  });
  useClampPage(page, qc.loaded ? qc.total : undefined, gotoPage);

  // Inspect popup: deep link (?line= / ?op=), fresh row, auto-close when it leaves.
  const { setInspect, inspectOp, inspectOpStep, inspectInc } = useQcInspect({
    pageRows: qc.pendingRows,
    lineParam: params.line,
    opParam: incoming ? undefined : params.op,
    grnType: incoming ? INCOMING_QC_GRN_TYPES : undefined,
    stripParam: (key) => patchSearch(key === 'line' ? { line: undefined } : { op: undefined }),
  });

  // A Party GRN line's QC popup (ADR-203) — useQcInspect reads op / GRN calls only.
  const [inspectPgrn, setInspectPgrn] = useState<PartyGrnQcRow | null>(null);
  // ADR-340 — the call whose Release QC Hold dialog is open.
  const [releaseHold, setReleaseHold] = useState<QcHoldReleaseTarget | null>(null);
  const pendingRows: PendingVM[] = qc.pendingRows;
  const completedRows: CompletedVM[] = qc.completedRows;

  // The popups refresh their own feeds; this screen reads /qc-history/register.
  const closeInspect = (): void => {
    setInspect(null);
    setInspectPgrn(null);
    void queryClient.invalidateQueries({ queryKey: qcHistoryKeys.all });
  };

  const openInspect = (vm: PendingVM): void => {
    if (vm.kind === 'pgrn') setInspectPgrn(vm.row);
    else if (vm.kind === 'op') setInspect({ kind: 'op', jcOpId: vm.row.jcOpId });
    else setInspect({ kind: 'inc', grnLineId: vm.row.grnLineId });
  };
  // ADR-294 — the Party GRN detail page, by the receipt id the row carries.
  const openPgrn = (row: PartyGrnQcRow): void =>
    void nav({ to: '/party-grn/$id', params: { id: row.partyGrnId } });

  // Row click opens the document the call sits on (ADR-199 standard).
  const onPendingRowClick = (vm: PendingVM): void =>
    void (vm.kind === 'pgrn'
      ? openPgrn(vm.row)
      : vm.kind === 'op'
        ? nav({ to: '/job-cards/$id', params: { id: vm.row.jobCardId } })
        : nav({ to: '/goods-receipt-notes/$id', params: { id: vm.row.grnId } }));
  const onCompletedRowClick = (vm: CompletedVM): void => {
    if (vm.kind === 'pgrn') return openPgrn(vm.row);
    if (vm.kind === 'inc') {
      void nav({ to: '/goods-receipt-notes/$id', params: { id: vm.row.grnId } });
      return;
    }
    // A log row may carry only the card's code — then the list searched on it.
    void (vm.row.jobCardId
      ? nav({ to: '/job-cards/$id', params: { id: vm.row.jobCardId } })
      : nav({ to: '/job-cards', search: { search: vm.row.jcCode, page: 1 } }));
  };

  // The ⋯ items, hidden for a kind of call this viewer cannot inspect.
  const mayInspect = (vm: PendingVM): boolean => (vm.kind === 'op' ? canEntry : canIncoming);
  const pendingRowMenu = showAction
    ? (vm: PendingVM): RowMenuItem[] => [
        {
          key: 'inspect',
          label: 'Inspect',
          icon: 'search',
          group: 'workflow',
          hidden: !mayInspect(vm),
          onSelect: () => openInspect(vm),
        },
        releaseQcHoldItem(pendingHoldTarget(vm), mayInspect(vm), setReleaseHold),
      ]
    : undefined;

  // The register's QC Calls | TPI tabs; Incoming QC has no tabs.
  const tabBar = incoming ? null : (
    <TabStrip
      label="QC Call Register views"
      tabs={[
        { key: 'qc', label: 'QC Calls' },
        { key: 'tpi', label: 'TPI' },
      ]}
      activeKey={tab}
      onChange={(k) => setTab(k === 'tpi' ? 'tpi' : 'qc')}
    />
  );

  // "Hide page": once access has loaded (`eff` set), no VIEW = the no-access panel.
  if (eff && !effectiveFormPerms(eff, incoming ? 'qc_incoming' : 'qc_submit').view) {
    return (
      <div className="empty-state" style={{ color: 'var(--amber2)', padding: 40 }}>
        {incoming
          ? 'You do not have permission to view Incoming QC. Ask an admin.'
          : 'You do not have permission to view the QC Call Register. Ask an admin.'}
      </div>
    );
  }

  // TPI first, ahead of the QC loading/error gates (its own query).
  if (!incoming && tab === 'tpi') {
    return (
      <div>
        <TpiView
          tabs={tabBar}
          openOpId={params.tpiOp}
          initialSearch={params.search}
          onOpened={() => patchSearch({ tpiOp: undefined })}
        />
      </div>
    );
  }
  if (qc.isLoading) {
    return (
      <div>
        {tabBar}
        <div className="panel">
          <div className="empty-state">
            <Loader2 className="mr-2 inline h-4 w-4 animate-spin" /> Loading QC calls…
          </div>
        </div>
      </div>
    );
  }
  if (qc.error || !qc.loaded) {
    return (
      <div>
        {tabBar}
        <div className="panel">
          <div className="empty-state" style={{ color: 'var(--red2)' }}>
            {qc.error instanceof Error
              ? qc.error.message
              : `Could not load ${incoming ? 'Incoming QC' : 'QC Call Register'}. Try again.`}{' '}
            {/* No header here — a column filter the server refused is cleared here. */}
            {sf.filtering ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={sf.clearFilters}>
                Clear column filters
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  const stageName = qcFilterNote(filter);
  const narrowed = stageName !== null || q !== '' || sf.filtering;
  const pendingEmptyText =
    narrowed || mineOnly
      ? 'No QC calls match.'
      : incoming
        ? 'No incoming QC calls yet.'
        : 'No pending QC calls yet.';
  const completedEmptyText = narrowed ? 'No QC entries match.' : 'No QC entries yet.';
  const totals = incoming
    ? qc.incomingTotals
    : { pendingCount: qc.pendingCount, completeCount: qc.completeCount, pcsPending: qc.pcsPending };

  return (
    <div>
      <QcCallRegisterHeader
        tabs={tabBar}
        orderFilter={<OrderSfFilter key={view} sf={sf} field="soCode" />}
        mode={mode}
        view={view}
        setView={(v) => {
          setView(v);
          gotoPage(1);
        }}
        filter={filter}
        onFilter={(f) => {
          setFilter(f);
          gotoPage(1);
        }}
        stageName={stageName}
        grnTypeStats={qc.grnTypeStats}
        operationStats={qc.operationStats}
        mineOnly={mineOnly}
        onToggleMine={() => {
          setMineOnly((v) => !v);
          gotoPage(1);
        }}
        search={search}
        setSearch={setSearch}
        sfFiltering={sf.filtering}
        onClearFilters={() => {
          pendSf.clearFilters();
          compSf.clearFilters();
          setFilter(NO_QC_FILTER);
          setMineOnly(false);
          setSearch('');
          setQ('');
          gotoPage(1);
        }}
        stageStats={qc.stageStats}
        shownCount={qc.total}
        pendingCount={totals.pendingCount}
        completeCount={totals.completeCount}
        pcsPending={totals.pcsPending}
        isEmpty={qc.total === 0}
        onExport={() => void exportRegister(qc.query, view, incoming)}
      />

      {raisedNc ? <RaisedNcBanner nc={raisedNc} onDismiss={() => setRaisedNc(null)} /> : null}

      {/* Two saved layouts per screen (ADR-199): the Pending queue and the
          Completed log are separate fit tables, each with its own tableKey. */}
      {view === 'pending' ? (
        <Panel bodyPadding="none">
          <DataTable
            tableKey={pendKey}
            columns={pendCols}
            rows={pendingRows}
            rowKey={pendingVmKey}
            defaultHidden={PENDING_HIDDEN}
            sortFilterServer={pendSf}
            emptyText={pendingEmptyText}
            onRowClick={onPendingRowClick}
            rowClassName={(vm) =>
              pendingOverdue(vm) ? `${ROW_TINT.late} qc-alert-blink` : undefined
            }
            rowMenu={pendingRowMenu}
          />
        </Panel>
      ) : (
        <Panel bodyPadding="none">
          <DataTable
            tableKey={compKey}
            columns={compCols}
            rows={completedRows}
            rowKey={completedVmKey}
            defaultHidden={COMPLETED_HIDDEN}
            sortFilterServer={compSf}
            emptyText={completedEmptyText}
            onRowClick={onCompletedRowClick}
          />
        </Panel>
      )}

      <ListFooter
        total={qc.total}
        noun={view === 'pending' ? 'pending call' : 'completed entry'}
        nounPlural={view === 'pending' ? 'pending calls' : 'completed entries'}
        page={page}
        pageSize={LIST_PAGE_SIZE}
        onPage={gotoPage}
      />

      {/* The entry popups. Keyed by the call so moving from one row to another
          starts a fresh form, never one carrying the last row's qty. */}
      {inspectOp ? (
        <QcCallInspectModal
          key={inspectOp.jcOpId}
          o={inspectOp}
          step={inspectOpStep}
          onClose={closeInspect}
          onNcRaised={setRaisedNc}
        />
      ) : null}
      {/* Incoming QC: no popup without qc_incoming · entry (false while access
          loads), so a ?line= link cannot open it for a view-only user. */}
      {inspectInc && (!incoming || canIncoming) ? (
        <IncomingQcInspectModal
          key={inspectInc.grnLineId}
          o={inspectInc}
          onClose={closeInspect}
          onNcRaised={setRaisedNc}
        />
      ) : null}
      {inspectPgrn && canIncoming ? (
        <PgrnQcPopup key={inspectPgrn.partyGrnLineId} row={inspectPgrn} onClose={closeInspect} />
      ) : null}
      {releaseHold ? (
        <ReleaseQcHoldDialog target={releaseHold} onClose={() => setReleaseHold(null)} />
      ) : null}
      {/* ADR-312 — ?pgrn= (Incoming QC only; the register route never sets it). */}
      <LinkedPgrnQc pgrnId={params.pgrn} patch={patchSearch} onClose={closeInspect} />
    </div>
  );
}
