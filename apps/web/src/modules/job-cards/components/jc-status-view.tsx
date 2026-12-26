// JC Status — the VIEW body (mock-up jobcard-detail-mockup.html 2026-10-06;
// since 2026-11-02 option 4: the PAGE scrolls, ▴ Hide details collapses the
// facts to one line, and a sticky band holds the summary + tabs).
//   header     ← Back · JC No. · Job Card · JC status badge ·
//              Edit · ▴ Hide details · ⋯ (Preview, PDF, Excel, Send to Route Card, Cancel JC) ·
//              ▶ Production Entry
//   banners    short-closed Production Order stop (ADR-182) · rework / repair
//              child note — both null on an ordinary card, both unchanged
//   facts      picture frame (Photo | Drawing) + ClusterGrid:
//              ITEM · ORDER · QUANTITY · MATERIAL · NOTES (jc-fact-block.tsx)
//   tabs       ONE tab strip + ONE panel, "Current Op" at its right:
//              Operations (JcOpsTable — the old op cards, Route / Operation
//              Flow strip and Op Qty Flow panel in one table) · Documents &
//              Quality (+ Rework Tree) · Material · Related Records · History
//
// Same data hooks and permission gates as before (useJobCard, useJcOpsEnriched,
// useOpLog, useJobCardStatusExtras, useJobCardEditModel for the live drawing,
// useMyCompany for the print, useProductionOrderForJobCard for the stop rule,
// jc_create.edit for Edit). The Quantity cluster reads the server's Job Card
// check (useOpFlow — the same query the Operations table reads, so one
// request). EDIT mode is untouched — it lives in jc-status-content.tsx.
import type { OpLog } from '@innovic/shared';
import { isProductionOrderStopped } from '@innovic/shared';
import { Link, useNavigate } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useFactsCollapsed, useStickyBand } from '../lib/jc-detail-sticky';
import { FilePreviewModal } from '@/components/shared/file-preview-modal';
import { RelatedDocsTabs } from '@/components/shared/related-docs-tabs';
import { undecidedChangesOf, usePendingEditForDoc } from '@/modules/document-edits/api';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { fmtDateTime } from '@/lib/date';
import { CancelDocDialog } from '@/modules/cancel-requests/components/cancel-doc-dialog';
import { CancelPendingBanner } from '@/modules/cancel-requests/components/cancel-pending-banner';
import { LIVE_FALLBACK_POLL_MS } from '@/lib/live-updates/constants';
import { useOpFlow } from '@/modules/flow-views/api';
import type { OpFlowRow } from '@/modules/flow-views/types';
import { ReworkTreePanel } from '@/modules/flow-views/components/jc-flow-panels';
import { JcMaterialPanel } from '@/modules/material/components/jc-material-panel';
import { runPrint } from '@/lib/print/preview-host';
import { hardError, RefreshFailedNote } from '@/lib/refresh-failed-note';
import { oneOf, usePersistentState } from '@/lib/use-persistent-state';
import { useJcOpsEnriched, useOpLog } from '@/modules/op-entry/api';
import { useProductionOrderForJobCard } from '@/modules/production-orders/api';
import { useMyCompany } from '@/modules/settings/api';
import { Panel } from '@/ui/data';
import { Banner } from '@/ui/feedback';
import { ActionMenu, DetailHeader } from '@/ui/layout';
import { TabStrip } from '@/ui/navigation';
import { useJobCard, useJobCardEditModel, useJobCardStatusExtras } from '../api';
import { useJcDrawing } from '../lib/jc-drawing';
import { exportJobCardExcel } from '../lib/export-job-card-excel';
import { printJobCard } from '../lib/print-job-card';
import { JcFactBlock } from './jc-fact-block';
import { JcFactStrip } from './jc-fact-strip';
import { JcHistoryTable } from './jc-history-table';
import { JcOpsTable } from './jc-ops-table';
import { RecoveryBanner } from './jc-recovery-banner';
import { JcRouteCardNotice } from './jc-route-card-notice';
import { JcStatusBadge } from './jc-status-badge';
import { JcStoppedBanner } from './jc-stopped-banner';
import { JcCurrentOpMeta } from './jc-view-summary';
import { JcDocumentsTab } from './jc-view-tabs';
import './jc-detail.css';

type TabKey = 'ops' | 'docs' | 'material' | 'related' | 'history';
const TAB_KEYS: readonly TabKey[] = ['ops', 'docs', 'material', 'related', 'history'];

export function JcStatusViewContent({ id }: { id: string }): React.JSX.Element {
  const navigate = useNavigate();
  const detailQuery = useJobCard(id, { refetchInterval: LIVE_FALLBACK_POLL_MS });
  const { data: jc, isLoading, isError, error } = detailQuery;
  // `opsLoading` gates the Print button: the ops come from their own query, so
  // a click landing between "job card loaded" and "ops loaded" printed a Job
  // Card whose Operation Routing table said "No operations".
  // ADR-230 — this display page opts into the 60 s safety refresh; the edit
  // screen and other readers of these hooks do not, so a form never polls.
  const { data: opsData, isLoading: opsLoading } = useJcOpsEnriched(
    { jobCardId: id },
    { enabled: Boolean(id), refetchInterval: LIVE_FALLBACK_POLL_MS },
  );
  const ops = useMemo(() => opsData ?? [], [opsData]);
  const { data: logs = [] } = useOpLog(
    { jobCardId: id, limit: 300 },
    { enabled: Boolean(id), refetchInterval: LIVE_FALLBACK_POLL_MS },
  );
  // Server-computed extras: QC docs, per-op machine name + tool details, and the
  // merged completion feed (op_log ∪ NC ∪ OSP) with a real total (ISSUE-174).
  const { data: extras } = useJobCardStatusExtras(id);
  const { data: company } = useMyCompany();
  // ADR-212 — the server's reconciled per-op figures and the Job Card check
  // (ordered = finished + pending + in QC + at vendor + deviated open +
  // rejected). The Quantity cluster reads ONLY this; the Operations table reads
  // the same query (same key), so it is one request.
  const opFlow = useOpFlow(id);
  // ADR-182 — the Production Order that built this card. Two things come off
  // it: whether it was SHORT CLOSED (which freezes the card, so every work
  // button here goes away — the server refuses them anyway) and the `Actual
  // Size` the store really cut. A rework / repair child carries no
  // production_order_id of its own, so the hook walks up the parent chain the
  // same way the server-side stop guard does. Null only on a hand-raised card
  // or a pre-ADR-170 card.
  const { order: productionOrder } = useProductionOrderForJobCard(id);
  const stopped = productionOrder ? isProductionOrderStopped(productionOrder.status) : false;
  // Edit button uses the SAME key as the page it opens (/job-cards/$id/edit →
  // jc_create edit). Hidden until the access matrix has loaded.
  const { data: eff } = useMyAccess();
  const jcPerms = effectiveFormPerms(eff, 'jc_create');
  const canWrite = jcPerms.edit;
  const canOpEntry = effectiveFormPerms(eff, 'op_entry').entry;
  // ADR-235 — the ONE standard Cancel dialog (docType 'job_card').
  const [cancelOpen, setCancelOpen] = useState(false);
  // ADR-364 — one Send to Route Card dialog, opened by the yellow line or, once
  // that line is closed, by the ⋯ menu.
  const [askSendRc, setAskSendRc] = useState(false);

  // ADR-202 — the edit(s) staged against this Job Card and still waiting for a
  // decision. Their per-field changes drive the amber chips on the facts.
  const pendingEdit = usePendingEditForDoc('JobCard', id);
  const pendingChanges = undecidedChangesOf(pendingEdit.data?.rows);
  // ADR-202 — any pending edit overlays grey "Draft" on the status chip.
  const isDraft = (pendingEdit.data?.rows?.length ?? 0) > 0;

  // ADR-313 — the sub-tab stays when you switch tabs and come back.
  const [tab, setTab] = usePersistentState<TabKey>(`jc-detail:${id}:tab`, 'ops', oneOf(TAB_KEYS));
  const [drawingPreviewOpen, setDrawingPreviewOpen] = useState(false);
  // Option 4 (owner, 2026-11-02): page scroll + collapsible fact block.
  const [collapsed, setCollapsed] = useFactsCollapsed();
  const band = useStickyBand();

  // WHICH DRAWING THIS SCREEN SHOWS — SO line's drawing, else the JWSO line's,
  // else this card's own upload (first that exists; no item-master fallback —
  // items carry a product image, not a drawing). Resolved LIVE off the source
  // line by the edit model, so a corrected print uploaded against the order is
  // what the floor sees on the next refresh. Resolution + thumbnail live in
  // useJcDrawing so the EDIT screen shows exactly the same drawing.
  const { data: model } = useJobCardEditModel(id);
  const { drawing, drawingRef } = useJcDrawing(jc, model);

  const sortedOps = useMemo(() => [...ops].sort((a, b) => a.opSeq - b.opSeq), [ops]);
  const logsByOp = useMemo(() => {
    const m = new Map<string, OpLog[]>();
    for (const l of logs) {
      const arr = m.get(l.jcOpId) ?? [];
      arr.push(l);
      m.set(l.jcOpId, arr);
    }
    // Latest first — by date, then by the time on that date.
    for (const arr of m.values()) {
      arr.sort(
        (a, b) =>
          b.logDate.localeCompare(a.logDate) ||
          (b.startTime ?? '').localeCompare(a.startTime ?? ''),
      );
    }
    return m;
  }, [logs]);

  if (isLoading) {
    return (
      <div className="empty-state">
        <Loader2 className="inline h-4 w-4 animate-spin" /> Loading job card…
      </div>
    );
  }
  if (!jc || hardError(detailQuery)) {
    return (
      <div className="empty-state" style={{ color: 'var(--red2)' }}>
        {error instanceof Error ? error.message : 'Job Card not found.'}
      </div>
    );
  }

  // ADR-235 — a Cancelled card is read-only: no Edit, no Production Entry, no
  // op / material work buttons (the same switch the short-closed stop uses).
  const cancelled = Boolean(jc.cancelledAt);
  // Cancel JC -> Edit OR Approve: Edit sends a Cancel Request, Approve decides it.
  // A Production Order's card is cancelled with its order, never on its own.
  const canCancel = !cancelled && !jc.productionOrderId && (jcPerms.edit || jcPerms.approve);
  const frozen = stopped || cancelled;
  const canSendRight = canWrite && !frozen;
  const rcSync = jc.routeCardSync;

  const openOpEntry = (): void => void navigate({ to: '/op-entry', search: { jc: jc.code } });
  const openDrawing = (): void => setDrawingPreviewOpen(true);
  // Preview opens the in-app box; Download PDF runs the same build through runPrint.
  const printJc = (flow: OpFlowRow[]): boolean =>
    printJobCard({
      jc,
      ops,
      flow,
      company,
      actualSize: productionOrder?.actualSize ?? null,
      productionOrderCode: productionOrder?.code ?? null,
      draft: isDraft,
      cancelled,
    });

  // Fresh quantities on every click. A Cancelled card has no flow rows (ADR-235
  // stamps its ops deleted) and prints the op figures instead.
  const runJcPrint = (action: 'preview' | 'download'): void =>
    void runPrint(action, { title: 'Job Card', fileName: jc.code }, async () => {
      if (cancelled) return () => printJc([]);
      const fresh = await opFlow.refetch();
      if (!fresh.data) throw new Error('Could not load quantities for this Job Card. Try again.');
      const rows = fresh.data.ops;
      return () => printJc(rows);
    });

  return (
    <div className="jc-detail" ref={band.rootRef}>
      <RefreshFailedNote show={isError} />
      <DetailHeader
        backLabel="Back"
        backTo="/job-cards"
        renderLink={(p) => <Link {...p} />}
        code={jc.code}
        // One header line: code · document name · status (as the Production
        // Order page draws it — DetailHeader's `name` would take a 2nd line).
        badges={
          <>
            <span className="panel-title">Job Card</span>
            <JcStatusBadge status={jc.computedStatus} draft={isDraft} />
          </>
        }
        actions={
          <>
            {/* ADR-182 — a stopped order's card takes no more edits. The
                server refuses them anyway. */}
            {canWrite && !frozen ? (
              <Link
                to="/job-cards/$id/edit"
                params={{ id }}
                className="btn btn-ghost btn-sm"
                title="Edit Job Card"
              >
                Edit
              </Link>
            ) : null}
            {collapsed ? null : (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-expanded="true"
                title="Hide the Job Card details (the one-line summary stays)"
                onClick={() => setCollapsed(true)}
              >
                ▴ Hide details
              </button>
            )}
            <ActionMenu
              label="⋯"
              items={[
                {
                  label: 'Preview',
                  disabled: opsLoading,
                  title: 'Preview Job Card',
                  onClick: () => runJcPrint('preview'),
                },
                {
                  label: 'Download PDF',
                  icon: 'download',
                  disabled: opsLoading,
                  title: 'Download Job Card as PDF',
                  onClick: () => runJcPrint('download'),
                },
                {
                  label: 'Download Excel',
                  title: 'Download Excel (with production log)',
                  onClick: () => exportJobCardExcel({ jc, ops, logs }),
                },
                {
                  label: 'Send to Route Card',
                  disabled: !rcSync?.canSend,
                  title: rcSync?.blockedReason ?? undefined,
                  onClick: () => setAskSendRc(true),
                  hidden: !(rcSync?.differs && rcSync.closed && canSendRight),
                },
                {
                  label: 'Cancel JC',
                  danger: true,
                  onClick: () => setCancelOpen(true),
                  hidden: !canCancel,
                },
              ]}
            />
            {/* ADR-182 — no more work on a stopped order's card. */}
            {/* ADR-234 — opens Op Entry to log work: Op Entry Entry. */}
            {!frozen && canOpEntry ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={openOpEntry}>
                ▶ Production Entry
              </button>
            ) : null}
          </>
        }
      >
        {/* Banners — the short-closed Production Order stop (ADR-182) and the
            rework / repair child note. Both null on an ordinary card. */}
        <JcStoppedBanner order={productionOrder} />
        {/* ADR-235 — an open Cancel Request (orange), or the Cancelled mark (red). */}
        <CancelPendingBanner
          docType="job_card"
          docId={jc.id}
          cancelled={cancelled}
          {...(canCancel ? { onOpen: () => setCancelOpen(true) } : {})}
        />
        {cancelled ? (
          <div className="mb-2">
            <Banner tone="error" accent title="Cancelled — this Job Card is void">
              <div>
                Reason: <b>{jc.cancelReason ?? '—'}</b>
                {jc.cancelledAt ? ` · ${fmtDateTime(jc.cancelledAt)}` : ''}
              </div>
            </Banner>
          </div>
        ) : null}
        <RecoveryBanner jc={jc} />
        <JcRouteCardNotice
          jc={jc}
          canSendRight={canSendRight}
          asking={askSendRc}
          onAskingChange={setAskSendRc}
        />
        {!collapsed && (
          <JcFactBlock
            jc={jc}
            productionOrder={productionOrder}
            drawing={drawingRef}
            onOpenDrawing={openDrawing}
            pendingChanges={pendingChanges}
            check={opFlow.data?.jobCardCheck}
            checkError={opFlow.isError}
          />
        )}
      </DetailHeader>
      <div ref={band.sentinelRef} aria-hidden="true" />
      {drawingPreviewOpen && drawing ? (
        <FilePreviewModal
          storagePath={drawing.path}
          kind="drawing"
          source={drawing.source}
          refCode={jc.code}
          onClose={() => setDrawingPreviewOpen(false)}
        />
      ) : null}

      {/* Sticky band: summary strip (collapsed / scrolled past) + tabs. */}
      <div className="jc-band" ref={band.bandRef}>
        {collapsed || band.past ? (
          <JcFactStrip
            jc={jc}
            productionOrder={productionOrder}
            check={opFlow.data?.jobCardCheck}
            showJcNo={band.past}
            collapsed={collapsed}
            onShowDetails={() => setCollapsed(false)}
            onTop={band.toTop}
          />
        ) : null}
        <div className="jc-tabs">
          <TabStrip
            label="Job Card lists"
            activeKey={tab}
            onChange={(k) => setTab(TAB_KEYS.find((t) => t === k) ?? 'ops')}
            tabs={[
              { key: 'ops', label: 'Operations', count: opsData ? sortedOps.length : null },
              { key: 'docs', label: 'Documents & Quality' },
              { key: 'material', label: 'Material' },
              { key: 'related', label: 'Related Records' },
              {
                key: 'history',
                label: 'History',
                count: extras ? extras.completionLog.total : null,
              },
            ]}
          />
          <span className="jc-tabs-meta">
            <span>
              <JcCurrentOpMeta sortedOps={sortedOps} />
            </span>
          </span>
        </div>
      </div>
      <Panel bodyPadding="none" className={tab === 'ops' ? 'jc-ops-panel' : undefined}>
        {tab === 'ops' ? (
          <JcOpsTable
            jobCardId={id}
            jc={jc}
            ops={sortedOps}
            logsByOp={logsByOp}
            stopped={frozen}
            productionOrder={productionOrder}
          />
        ) : tab === 'docs' ? (
          <div className="jc-tab-pad">
            <JcDocumentsTab jc={jc} ops={ops} extras={extras} stopped={stopped} />
            {/* Rework Tree — moved here from under the Op Qty Flow panel.
                Renders nothing on a plain card with no NC and no child. */}
            <div style={{ marginTop: 'var(--sp-3)' }}>
              <ReworkTreePanel jobCardId={id} />
            </div>
          </div>
        ) : tab === 'material' ? (
          <div className="jc-tab-pad">
            <JcMaterialPanel jobCardId={jc.id} stopped={frozen} />
          </div>
        ) : tab === 'related' ? (
          <div className="jc-tab-pad">
            <RelatedDocsTabs module="job-cards" id={jc.id} rememberKey={`job-card:${jc.id}`} />
          </div>
        ) : (
          <JcHistoryTable jobCardId={id} />
        )}
      </Panel>
      {cancelOpen ? (
        <CancelDocDialog
          docType="job_card"
          docId={jc.id}
          docCode={jc.code}
          onClose={() => setCancelOpen(false)}
        />
      ) : null}
    </div>
  );
}
