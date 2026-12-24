// Sales Order detail (UI-003-05).
//
// THE REFERENCE DOCUMENT-DETAIL SCREEN. The other nine document details
// (purchase-orders, purchase-requests, job-work-orders, goods-receipt-notes,
// delivery-challans, bom-master, route-cards, plans, so-costing) copy this
// composition, which is the canonical one from design-ref/README.md:
//
//   DetailHeader (+ ClusterGrid stack of ClusterFacts)
//     -> Panel(s)  — documents bar, line items as a DataTable, delivery schedule
//     -> RelatedDocs (+ Timeline)
//
// Nothing about the data, the permissions or the routes changed in the Phase-4
// migration: same `useSalesOrder`, same `so_create` access matrix, same
// soft-delete mutation, same preview modal, same POL and CODE/REV on every
// line. What changed is that this screen no longer draws its own panels,
// tables, badges, buttons, empty states or delete confirmation.

import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';
import type {
  DocumentEditChange,
  DrawingSource,
  SalesOrderDetail,
  SalesOrderLine,
} from '@innovic/shared';
import { SO_CLOSABLE_STATUSES, TOTAL_VALUE_BASIC_LABEL } from '@innovic/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, createRoute, useNavigate } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { oneOf, usePersistentState } from '@/lib/use-persistent-state';
import { z } from 'zod';
import { undecidedChangesOf, usePendingEditForDoc } from '@/modules/document-edits/api';
import {
  PendingChangeChip,
  PendingLineChanges,
  headerPendingChange,
} from '@/modules/document-edits/components/pending-change-chip';
import { AssignTaskModal } from '@/modules/tasks/components/task-modals';
import { uploadSoDocFile, useCreateSoDocument, useSoDocDetail } from '@/modules/so-documents/api';
import { useSession } from '@/lib/session';
import { ActionLink } from '@/components/shared/action-link';
import { canDeleteRecords, effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { LIVE_FALLBACK_POLL_MS } from '@/lib/live-updates/constants';
import { fmtDate } from '@/lib/date';
import { inrFormat } from '@/lib/print/doc-print';
import { authenticatedRoute } from '@/routes/_authenticated';
import { FilePreviewModal } from '@/components/shared/file-preview-modal';
import { RelatedDocsTabs } from '@/components/shared/related-docs-tabs';
import { SoLevelMatrixPanel } from '@/modules/flow-views/components/so-level-matrix-panel';
import { useHistoryTab } from '@/components/shared/document-history';
import { SoDocumentsSection } from '@/modules/so-documents/components/so-documents-section';
import { Button, Icon, StatusBadge } from '@/ui/core';
import { DataTable, Panel, QtyStrip } from '@/ui/data';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { Banner, ConfirmDialog, useToast } from '@/ui/feedback';
import { Cluster, ClusterFact, ClusterGrid } from '@/ui/forms';
import { ActionMenu, DetailHeader, PageState } from '@/ui/layout';
import { SoDrawingHistory, useSoDrawingHistory } from '../components/so-drawing-history';
import { RevChangedNote } from '@/modules/item-revisions/components/rev-changed-note';
import {
  RevChangesSection,
  useRevChangeCount,
} from '@/modules/item-revisions/components/rev-changes-table';
import { SoCloseModal, closableQty } from '../components/so-close-modal';
import { REASON_REQUIRED_MESSAGE, ReasonField } from '../components/reason-field';
import { SoBomPartsPanel } from '../components/so-equipment-expand';
import { SoFulfilmentBadge } from '../components/so-fulfilment-badge';
import { CancelDocDialog } from '@/modules/cancel-requests/components/cancel-doc-dialog';
import { CancelPendingBanner } from '@/modules/cancel-requests/components/cancel-pending-banner';
import { OrderCancelledBanner } from '../components/order-cancelled-banner';
import { salesOrdersKeys, useSalesOrder, useSoftDeleteSalesOrder } from '../api';
import { fmtIstDateTime } from '../lib/format';
import { SO_STATUS_LABEL, SO_TYPE_LABEL } from '../lib/so-status-label';
import { useOrderPrint } from '../components/use-order-print';
import { OrderSupplyFields, OrderTotalsStrip } from '../components/order-totals-strip';
import { MILESTONE_COLUMNS, lineColumns, lineRowMenu } from '../components/so-line-columns';

/** The file the user asked to look at, or null when nothing is open.
 *
 *  Every 📎 on this page used to `window.open` a signed URL, which let the
 *  browser decide — and Chrome's "download PDFs instead of opening them"
 *  setting turned a look into a silent save. Now the click only records WHICH
 *  file, and FilePreviewModal shows it inside the app; saving is a separate,
 *  deliberate press of the modal's own Download button.
 *
 *  Spread straight into the modal (`{...preview}`) so the optional keys stay
 *  absent rather than explicitly undefined (exactOptionalPropertyTypes). */
type PreviewFile = {
  storagePath: string;
  fileName?: string;
  fileType?: string | null;
  /** `drawing` for the per-line drawings: the server mints those links, logs
   *  every open, and hides Download from anyone without the tick. The client PO
   *  and the email references are ordinary files and leave this unset, so they
   *  keep the behaviour they have always had. */
  kind?: 'file' | 'drawing';
  source?: DrawingSource;
  refCode?: string;
};

/** `uploadFailed` — set by New SO when the SO saved but a picked Client PO /
 *  Email Reference file did not upload; names the file(s) for the red banner. */
const detailSearchSchema = z.object({
  uploadFailed: z.string().optional(),
  /** ADR-352 — set by Edit SO: the lines whose Drawing Rev was just changed,
   *  with the Rev they had (revFromParam). Drives the RevChangedNote. */
  revFrom: z.string().optional().catch(undefined),
});

export const salesOrderDetailRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'sales-orders/$id',
  validateSearch: detailSearchSchema,
  component: SalesOrderDetailPage,
});

function SalesOrderDetailPage(): React.JSX.Element {
  const { id } = salesOrderDetailRoute.useParams();
  const { uploadFailed, revFrom } = salesOrderDetailRoute.useSearch();
  const navigate = useNavigate();
  const {
    data: detail,
    isLoading,
    isError,
    error,
    isPlaceholderData,
  } = useSalesOrder(id, { refetchInterval: LIVE_FALLBACK_POLL_MS });
  const { data: me } = useSession();
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'so_create');
  const orderPrint = useOrderPrint();
  const canAssign = perms.advance; // ADR-232: Assign Task = the page's Advance right
  // ADR-202 — the edit(s) staged against this SO and still waiting for a
  // decision. Their per-field changes drive the inline amber chips next to the
  // record fields below. Flattened across requests (usually one).
  const pendingEdit = usePendingEditForDoc('SalesOrder', id);
  const pendingChanges = undecidedChangesOf(pendingEdit.data?.rows);
  // ADR-202 — any pending edit overlays grey "Draft" on the status chip.
  const isDraft = (pendingEdit.data?.rows?.length ?? 0) > 0;
  const softDelete = useSoftDeleteSalesOrder();
  const [confirmDelete, setConfirmDelete] = useState(false);
  // ADR-197 — why the SO goes to Trash (required; lands on its History).
  const [deleteReason, setDeleteReason] = useState('');
  const [assignOpen, setAssignOpen] = useState(false);
  // ADR-235 — the standard Cancel dialog.
  const [cancelOpen, setCancelOpen] = useState(false);
  // ADR-196 — the Close dialog: `line` null = the whole SO (Actions ▾ → Close).
  const [closeTarget, setCloseTarget] = useState<{ line: SalesOrderLine | null } | null>(null);
  // One preview slot for the whole page — the client PO bar, the email
  // references and the per-line drawings all feed the same modal.
  const [preview, setPreview] = useState<PreviewFile | null>(null);
  // Fetched HERE, not inside the tab, because the tab strip needs the count to
  // decide whether to show 📐 Drawing History at all. <SoDrawingHistory /> calls
  // the same hook, and the shared query key means TanStack Query serves it from
  // cache rather than firing a second request.
  const { data: drawingHistory } = useSoDrawingHistory(id);
  // Item + Drawing Rev register: Drawing Rev changes on this SO's lines, shown
  // inside the Drawing History tab (and counted, so the tab shows for them too).
  const revChangeCount = useRevChangeCount({ salesOrderId: id });
  // ADR-197 — who did what to this SO (before → after, reasons). Called before
  // the early returns (hooks rule); the code joins once the detail is loaded.
  const historyTab = useHistoryTab({
    entity: 'SalesOrder',
    entityId: detail?.id,
    refId: detail?.code,
  });

  if (isLoading) {
    return <PageState state="loading" message="Loading sales order…" />;
  }
  if (!detail || hardError({ isError, error, isPlaceholderData })) {
    return (
      <>
        <Link to="/sales-orders" className="btn btn-ghost btn-sm">
          <Icon name="arrow-left" size={14} /> Back to Sales Orders
        </Link>
        <PageState
          state="error"
          message={error instanceof Error ? error.message : 'SO not found. Refresh the page.'}
        />
      </>
    );
  }

  // Hide-page: VIEW removed for SO Master → no-access panel, not the detail.
  if (eff && !perms.view) {
    return <PageState state="noaccess" as="page" />;
  }

  // Access matrix (so_create) replaces the old admin/manager role flags.
  // ADR-235 — a cancelled SO is read-only: no Edit / Close / Plan / Dispatch.
  const cancelled = detail.status === 'cancelled';
  const canEdit = perms.edit && !cancelled;
  // Cancel SO: the Edit tick raises the request, the Approve tick decides it.
  // Not on a cancelled or closed SO; an SO with plans / dispatches is refused
  // by the server's preview (it lists what to cancel first).
  // Only a Draft / Open SO can be cancelled (the server's rule).
  const canCancel =
    (perms.edit || perms.approve) && (detail.status === 'draft' || detail.status === 'open');
  const canDelete = canDeleteRecords(eff); // ADR-232: delete = L6 Super Admin only
  // ADR-196 — Close (short) takes the advance + approve pair on so_create, the
  // same pair the JWSO line short close takes (ADR-231: L4 Approver and L5
  // Department Admin; no role check). The server enforces it; this only hides
  // the buttons.
  const canCloseRight = perms.advance && perms.approve;
  // A draft or cancelled order has nothing to close (the server refuses too) —
  // the shared status map (S8) says which statuses Close is offered from.
  const canClose = canCloseRight && SO_CLOSABLE_STATUSES.includes(detail.status);

  const totalQty = detail.lines.reduce((s, l) => s + l.orderQty, 0);
  // Money hidden for L1 Viewers: the API nulls the SO's GST % and every line
  // rate together, so a null GST % is the single signal to drop ₹ here.
  // Told by the server, not inferred from a null money field: a null also means
  // "no value yet", so probing it hid money from users entitled to see it.
  const priceHidden = detail.priceVisible === false;
  // ADR-302 — the server's Subtotal (Σ Total Value (Basic), cancelled lines
  // left out): the one figure, not a second sum here.
  const totalValue = detail.totals?.subtotal ?? 0;
  // Still to ship = ordered − already dispatched, per line (never below zero);
  // a line closed short (ADR-196) ships nothing more. Drives whether
  // "Dispatch" is offered as the next step, and whether Close is.
  const pendingDispatchQty = detail.lines.reduce((s, l) => s + closableQty(l), 0);

  // The order this page already shows — printed as is (no refetch).
  const printTarget = {
    kind: 'so',
    id: detail.id,
    code: detail.code,
    clientId: detail.clientId,
    detail,
  } as const;
  return (
    <div>
      <RefreshFailedNote show={isError} />
      <DetailHeader
        backTo="/sales-orders"
        backLabel="Back to Sales Orders"
        renderLink={(p) => <Link {...p} />}
        code={detail.code}
        name={
          <>
            {detail.customerName ?? 'Untitled customer'}
            <Chip changes={pendingChanges} field="customerName" />
          </>
        }
        badges={
          <>
            <StatusBadge
              kind="so"
              status={detail.status}
              label={SO_STATUS_LABEL[detail.status]}
              draft={isDraft}
            />
            {/* ADR-196 — ERPNext's To Deliver / To Bill / Completed / Closed. */}
            <SoFulfilmentBadge status={detail.fulfilmentStatus} />
          </>
        }
        actions={
          /* ONE primary next step (Dispatch, while anything is left to ship),
             Plan as a quiet link, and everything else in the Actions menu —
             Delete last, in red. Same permission gates as before. */
          <>
            {/* ADR-234 — each next step checks the page it OPENS. */}
            {!cancelled ? (
              <ActionLink
                to="/planning"
                search={{ soId: detail.id }}
                className="btn btn-ghost"
                title="Open this SO in Planning"
              >
                Plan
              </ActionLink>
            ) : null}
            <ActionMenu
              items={[
                { label: 'Preview', onClick: () => orderPrint.preview(printTarget, isDraft) },
                {
                  label: 'Download PDF',
                  icon: 'download',
                  onClick: () => void orderPrint.download(printTarget, isDraft),
                },
                {
                  label: 'Assign Task',
                  hidden: !canAssign || cancelled,
                  onClick: () => setAssignOpen(true),
                },
                {
                  label: 'Status',
                  title: 'Open SO Status Review',
                  onClick: () =>
                    void navigate({ to: '/sales-orders/$id/status', params: { id: detail.id } }),
                },
                {
                  label: 'Edit',
                  hidden: !canEdit,
                  onClick: () =>
                    void navigate({ to: '/sales-orders/$id/edit', params: { id: detail.id } }),
                },
                {
                  // ADR-196 — ERPNext "Close": every line still to dispatch is
                  // closed short. Offered only while something is left to ship.
                  label: 'Close',
                  title: 'Close this SO — drop the qty not yet dispatched',
                  hidden: !canClose || pendingDispatchQty === 0,
                  onClick: () => setCloseTarget({ line: null }),
                },
                {
                  label: 'Cancel SO',
                  danger: true,
                  hidden: !canCancel,
                  onClick: () => setCancelOpen(true),
                },
                {
                  label: 'Delete',
                  danger: true,
                  hidden: !canDelete,
                  onClick: () => {
                    setDeleteReason('');
                    setConfirmDelete(true);
                  },
                },
              ]}
            />
            {pendingDispatchQty > 0 && !cancelled ? (
              <ActionLink
                to="/customer-dispatches/new"
                search={{ so: detail.id }}
                className="btn btn-primary"
                title={`${pendingDispatchQty} still to dispatch on this SO`}
              >
                Dispatch
              </ActionLink>
            ) : null}
          </>
        }
      >
        <SoReadGrid detail={detail} pendingChanges={pendingChanges} />
        <PendingLineChanges changes={pendingChanges} />
        {/* ADR-190 / ADR-243 — the SO's money, summed on the server (SGST +
            CGST or IGST, Round-off). Null when this user's access hides
            prices, and then the strip is not shown. */}
        <OrderTotalsStrip totals={detail.totals} hasCustomer={detail.clientId != null} />
      </DetailHeader>

      <CancelPendingBanner
        docType="sales_order"
        docId={detail.id}
        cancelled={cancelled}
        {...(canCancel ? { onOpen: () => setCancelOpen(true) } : {})}
      />
      <OrderCancelledBanner
        cancelled={cancelled}
        docLabel="SO"
        reason={detail.cancelReason}
        cancelledAt={detail.cancelledAt}
      />

      {uploadFailed ? (
        <Banner
          tone="error"
          role="alert"
          title="PO document not attached"
          onDismiss={() =>
            void navigate({
              to: '/sales-orders/$id',
              params: { id: detail.id },
              search: revFrom ? { revFrom } : {},
              replace: true,
            })
          }
        >
          SO {detail.code} was saved but {uploadFailed} did not upload. Re-upload it below.
        </Banner>
      ) : null}

      <RevChangedNote
        revFrom={revFrom}
        lines={detail.lines}
        onDismiss={() =>
          void navigate({
            to: '/sales-orders/$id',
            params: { id: detail.id },
            search: uploadFailed ? { uploadFailed } : {},
            replace: true,
          })
        }
      />

      <SoFilesPanel
        detail={detail}
        // The server takes a Client PO upload on SO Entry OR Edit (ADR-234).
        canEdit={perms.entry || perms.edit}
        companyId={me?.companyId ?? null}
        onPreview={setPreview}
      />

      <Panel
        title={`Line Items (${detail.lines.length})`}
        bodyPadding="none"
        actions={
          <QtyStrip
            items={[
              { label: 'Total Qty', value: totalQty },
              ...(!priceHidden && totalValue > 0
                ? [{ label: TOTAL_VALUE_BASIC_LABEL, value: `₹ ${inrFormat(totalValue)}` }]
                : []),
            ]}
          />
        }
      >
        <DataTable<SalesOrderLine>
          tableKey={TABLE_KEYS.soDetailLines}
          columns={lineColumns({
            priceHidden,
            soCode: detail.code,
            onPreview: setPreview,
          })}
          rows={detail.lines}
          // ADR-196 — "Close line" in the ⋯; same Close dialog as before.
          rowMenu={(l) =>
            lineRowMenu(l, {
              canClose: canCloseRight,
              soStatus: detail.status,
              onCloseLine: (line) => setCloseTarget({ line }),
            })
          }
          empty="No lines on this SO yet."
        />
      </Panel>

      {detail.milestones.length > 0 ? (
        <Panel title={`Delivery Schedule (${detail.milestones.length})`} bodyPadding="none">
          <DataTable
            tableKey={TABLE_KEYS.soDetailMilestones}
            columns={MILESTONE_COLUMNS}
            rows={detail.milestones}
            empty="No delivery lots yet."
          />
        </Panel>
      ) : null}

      {/* ADR-222 — the BOM's child item parts (equipment SO only). */}
      <SoBomPartsPanel so={detail} />

      {/* Every SO line through Plan → Production Order → Job Card → OSP docs (req. 3.5, read-only). */}
      <SoLevelMatrixPanel salesOrderId={detail.id} />

      <RelatedDocsTabs
        module="sales-orders"
        id={detail.id}
        extraTabs={[
          {
            key: 'drawing-history',
            title: 'Drawing History',
            icon: '📐',
            // Zero hides the tab, so an SO whose lines never carried a drawing
            // looks exactly as it did before.
            count: (drawingHistory?.lines.length ?? 0) + revChangeCount,
            render: () => (
              <>
                <SoDrawingHistory salesOrderId={detail.id} soCode={detail.code} />
                <RevChangesSection query={{ salesOrderId: detail.id }} />
              </>
            ),
          },
          historyTab,
        ]}
      />

      {/* SO Documents — file store folded in from the former standalone screen. */}
      <div className="section-hdr" style={{ marginTop: 'var(--sp-5)' }}>
        SO Documents
      </div>
      <SoDocumentsSection soId={detail.id} />

      {preview ? <FilePreviewModal {...preview} onClose={() => setPreview(null)} /> : null}

      {closeTarget ? (
        <SoCloseModal
          detail={detail}
          line={closeTarget.line}
          onClose={() => setCloseTarget(null)}
        />
      ) : null}

      {orderPrint.modal}

      {cancelOpen ? (
        <CancelDocDialog
          docType="sales_order"
          docId={detail.id}
          docCode={detail.code}
          onClose={() => setCancelOpen(false)}
        />
      ) : null}

      {assignOpen ? (
        <AssignTaskModal
          linkedRef={{
            type: 'sales_order',
            id: detail.id,
            display: `SO ${detail.code}`,
            navPage: `/sales-orders/${detail.id}`,
          }}
          suggestedTitle={`Follow up on SO ${detail.code}`}
          onClose={() => setAssignOpen(false)}
        />
      ) : null}

      {/* Delete goes through the ONE confirm dialog — never an inline
          "Delete? [Confirm][Cancel]" swap, never window.confirm. A failed
          delete is shown INSIDE the dialog and the question stays open, so the
          user does not lose it along with the error. */}
      <ConfirmDialog
        open={confirmDelete}
        title={`Move SO ${detail.code} to Trash?`}
        message={
          <>
            {`${detail.code} and its ${detail.lines.length} line${
              detail.lines.length === 1 ? '' : 's'
            } will be removed from the Sales Order list. You can restore it from Trash.`}
            <ReasonField value={deleteReason} onChange={setDeleteReason} />
          </>
        }
        confirmLabel="Move to Trash"
        pendingLabel="Moving to Trash…"
        onCancel={() => setConfirmDelete(false)}
        onConfirm={async () => {
          const reason = deleteReason.trim();
          if (!reason) throw new Error(REASON_REQUIRED_MESSAGE);
          await softDelete.mutateAsync({ id: detail.id, reason });
          void navigate({ to: '/sales-orders', replace: true });
        }}
      />
    </div>
  );
}

/* ── Client PO + email reference ────────────────────────────────────────────
   Client-PO document bar (ISSUE-013). Stores the client PO file in the unified
   file_registry (category 'client_po') via the SO Documents producer, then
   refreshes this SO's detail so the 📎 link + SO Master paperclip light up. */

function SoFilesPanel({
  detail,
  canEdit,
  companyId,
  onPreview,
}: {
  detail: SalesOrderDetail;
  canEdit: boolean;
  companyId: string | null;
  onPreview: (file: PreviewFile) => void;
}): React.JSX.Element {
  const toast = useToast();
  const createDoc = useCreateSoDocument();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const clientPoPath = detail.clientPoFilePath;

  // Email reference(s) attached to this SO (uploaded on create / SO Documents).
  const docDetail = useSoDocDetail(detail.id);
  const emailRefs = (docDetail.data?.files ?? []).filter(
    (f) => f.category === 'email_reference' && f.status !== 'archived',
  );

  async function onPick(file: File): Promise<void> {
    if (!companyId) {
      setErr('Could not upload file. Sign in again and retry.');
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const storagePath = await uploadSoDocFile(file, companyId);
      await createDoc.mutateAsync({
        salesOrderId: detail.id,
        soCodeText: detail.code,
        category: 'client_po',
        docType: 'Client PO',
        fileName: file.name,
        storagePath,
        fileSize: file.size,
        fileType: file.type || undefined,
      });
      await qc.invalidateQueries({ queryKey: salesOrdersKeys.detail(detail.id) });
      toast.ok(`Client PO ${file.name} uploaded`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not upload file. Try again.');
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  return (
    <Panel bodyStyle={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-2)' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--sp-2)',
          flexWrap: 'wrap',
        }}
      >
        <span className="form-label">📎 Client PO Document</span>
        {clientPoPath ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<Icon name="eye" size={13} />}
            title="Preview Client PO Document"
            // Only the path is on the SO record; the modal derives a display
            // name from it.
            onClick={() => onPreview({ storagePath: clientPoPath })}
          >
            View
          </Button>
        ) : (
          <span className="text3" style={{ fontSize: 'var(--fs-sm)' }}>
            None uploaded
          </span>
        )}
        {canEdit ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              loading={busy}
              icon={<Icon name="upload" size={13} />}
              onClick={() => fileRef.current?.click()}
            >
              {busy ? 'Uploading…' : clientPoPath ? 'Replace' : 'Upload'}
            </Button>
            <input
              ref={fileRef}
              type="file"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void onPick(f);
              }}
            />
          </>
        ) : null}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--sp-2)',
          flexWrap: 'wrap',
        }}
      >
        <span className="form-label">📧 Email Reference</span>
        {emailRefs.length > 0 ? (
          emailRefs.map((f) => (
            <Button
              key={f.id}
              variant="ghost"
              size="sm"
              icon={<Icon name="eye" size={13} />}
              title={f.fileName}
              onClick={() =>
                onPreview({
                  storagePath: f.storagePath,
                  fileName: f.fileName,
                  fileType: f.fileType,
                })
              }
            >
              View
              <span
                className="text3"
                style={{
                  maxWidth: 'var(--field-md)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  marginLeft: 'var(--sp-1)',
                  fontSize: 'var(--fs-xs)',
                }}
              >
                {f.fileName}
              </span>
            </Button>
          ))
        ) : (
          <span className="text3" style={{ fontSize: 'var(--fs-sm)' }}>
            None attached
          </span>
        )}
      </div>

      {err ? (
        <Banner tone="error" flush>
          {err}
        </Banner>
      ) : null}
    </Panel>
  );
}

/* ── Header data ────────────────────────────────────────────────────────── */

function SoReadGrid(props: {
  detail: SalesOrderDetail;
  pendingChanges: readonly DocumentEditChange[];
}): React.JSX.Element {
  const { detail, pendingChanges } = props;
  // Remarks can be long; collapse to one line with a "more"/"less" toggle so the
  // grid stays one compact band. Presentation only — no data change.
  // ADR-313 — kept per record across a tab switch.
  const [showAllRemarks, setShowAllRemarks] = usePersistentState(
    `so-detail:${detail.id}:remarks`,
    false,
    oneOf([true, false]),
  );
  const remarks = detail.remarks ?? '';
  const remarksLong = remarks.length > 80;
  const toggleStyle: React.CSSProperties = {
    background: 'none',
    border: 'none',
    padding: 0,
    marginLeft: 'var(--sp-1)',
    color: 'var(--blue)',
    cursor: 'pointer',
    fontSize: 'var(--fs-sm)',
    fontWeight: 600,
  };

  // A null GST % means this user may not see prices: that cell goes and Cost
  // Centre takes its room, so the row stays full. Same for BOM on the type that
  // has none — SO Remarks takes the room.
  const gstShown = detail.gstPercent != null;
  const bomShown = detail.type !== 'component_manufacturing';
  const raisedBy =
    (detail.createdByName ?? '—') +
    (detail.createdAt ? ` · ${fmtIstDateTime(detail.createdAt)}` : '');

  return (
    <ClusterGrid stack>
      <Cluster name="Order">
        <ClusterFact
          label="SO Type"
          value={SO_TYPE_LABEL[detail.type]}
          after={<Chip changes={pendingChanges} field="type" />}
        />
        <ClusterFact
          num
          label="SO Date"
          value={fmtDate(detail.soDate)}
          after={<Chip changes={pendingChanges} field="soDate" />}
        />
        <ClusterFact
          num
          label="Client PO No."
          empty={!detail.clientPoNo}
          title={detail.clientPoNo ?? undefined}
          value={
            detail.clientPoNo ? (
              <span style={{ color: 'var(--purple)' }}>{detail.clientPoNo}</span>
            ) : (
              '—'
            )
          }
          after={<Chip changes={pendingChanges} field="clientPoNo" />}
        />
      </Cluster>

      <Cluster name="Tax & cost">
        {gstShown ? (
          <ClusterFact
            label="GST %"
            value={
              <span style={{ color: 'var(--green2)', fontWeight: 700 }}>{detail.gstPercent}%</span>
            }
            after={<Chip changes={pendingChanges} field="gstPercent" />}
          />
        ) : null}
        {/* ADR-243 — decided by the server from the customer's State. */}
        <OrderSupplyFields
          placeOfSupply={detail.totals?.placeOfSupply ?? detail.placeOfSupply}
          taxType={detail.totals?.taxType ?? detail.taxType}
        />
        <ClusterFact
          span={gstShown ? 1 : 2}
          label="Cost Centre"
          empty={!detail.costCenter}
          title={detail.costCenter ?? undefined}
          value={detail.costCenter ?? '—'}
          after={<Chip changes={pendingChanges} field="costCenter" />}
        />
      </Cluster>

      <Cluster name="Record">
        {bomShown ? (
          <ClusterFact
            label="BOM"
            empty={!detail.bomMasterId}
            value={
              detail.bomMasterId ? (
                <>
                  <Link
                    to="/bom-masters/$id"
                    params={{ id: detail.bomMasterId }}
                    className="td-code"
                    style={{ color: 'var(--blue)' }}
                  >
                    {detail.bomMasterCode ?? detail.bomMasterId}
                  </Link>
                  {detail.bomStatus ? (
                    <span
                      className="text3"
                      style={{ marginLeft: 'var(--sp-1)', fontSize: 'var(--fs-xs)' }}
                    >
                      ({detail.bomStatus})
                    </span>
                  ) : null}
                </>
              ) : (
                '—'
              )
            }
            after={
              <>
                <Chip changes={pendingChanges} field="bomStatus" />
                <Chip changes={pendingChanges} field="bomMasterId" />
              </>
            }
          />
        ) : null}
        <ClusterFact label="Raised By" title={raisedBy} value={raisedBy} />
        <ClusterFact
          span={bomShown ? 2 : 3}
          wrap
          label="SO Remarks"
          empty={remarks === ''}
          value={
            remarks === '' ? (
              '—'
            ) : remarksLong && !showAllRemarks ? (
              <>
                {`${remarks.slice(0, 80).trimEnd()}…`}
                <button type="button" style={toggleStyle} onClick={() => setShowAllRemarks(true)}>
                  more
                </button>
              </>
            ) : (
              <>
                {remarks}
                {remarksLong ? (
                  <button
                    type="button"
                    style={toggleStyle}
                    onClick={() => setShowAllRemarks(false)}
                  >
                    less
                  </button>
                ) : null}
              </>
            )
          }
          after={<Chip changes={pendingChanges} field="remarks" />}
        />
      </Cluster>
    </ClusterGrid>
  );
}

/** ADR-202 — the amber "→ after" chip for a record field with a staged edit:
 *  through ClusterFact's `after` on the facts, inline on the customer name in
 *  the header. */
function Chip(props: {
  changes: readonly DocumentEditChange[];
  field: string;
}): React.JSX.Element | null {
  const c = headerPendingChange(props.changes, props.field);
  return c ? <PendingChangeChip after={c.after} /> : null;
}
