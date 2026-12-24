// SO new + edit routes (UI-003-05).

import type { CreateSalesOrderInput, UpdateSalesOrderInput } from '@innovic/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Link, createRoute, useNavigate } from '@tanstack/react-router';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { isStagedResult } from '@/modules/document-edits/api';
import { useExitConfirm } from '@/lib/exit-guard';
import { useDraftSink } from '@/lib/use-form-draft';
import { useLiveChangeNotice } from '@/lib/use-live-change-notice';
import { useOpenedVersion } from '@/lib/use-opened-version';
import { useSaveKey } from '@/lib/use-save-key';
import { useSession } from '@/lib/session';
import { soNoWithInternal } from '@/lib/so-number';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { authenticatedRoute } from '@/routes/_authenticated';
import { useToast } from '@/ui/feedback';
import {
  refreshRevViews,
  revFromParam,
  stagedRevText,
} from '@/modules/item-revisions/components/rev-changed-note';
import { uploadSoDocFile, useCreateSoDocument } from '@/modules/so-documents/api';
import { useCreateSalesOrder, useSalesOrder, useUpdateSalesOrder } from '../api';
import { SalesOrderForm } from '../components/sales-order-form';

export const salesOrderNewRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'sales-orders/new',
  component: SalesOrderNewPage,
});

export const salesOrderEditRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'sales-orders/$id/edit',
  component: SalesOrderEditPage,
});

type CreateSoDocMutation = ReturnType<typeof useCreateSoDocument>;

/** Upload the Client PO document + Email Reference picked on the form against
 *  a SAVED SO. Shared by New and Edit (E6 — the Edit screen used to drop the
 *  files). The SO is already saved, so a failed upload never undoes it: the
 *  failures are returned and the SO opens with a red banner naming them. */
async function uploadSoDocs(
  files: { po: File | null; email: File | null },
  companyId: string | null | undefined,
  so: { id: string; code: string },
  createDoc: CreateSoDocMutation,
): Promise<string[]> {
  const failed: string[] = [];
  const uploads: {
    file: File | null;
    category: 'client_po' | 'email_reference';
    docType: string;
    label: string;
  }[] = [
    { file: files.po, category: 'client_po', docType: 'Client PO', label: 'Client PO file' },
    {
      file: files.email,
      category: 'email_reference',
      docType: 'Email Reference',
      label: 'Email Reference file',
    },
  ];
  for (const u of uploads) {
    if (!u.file) continue;
    try {
      if (!companyId) throw new Error('no company');
      const storagePath = await uploadSoDocFile(u.file, companyId);
      await createDoc.mutateAsync({
        salesOrderId: so.id,
        soCodeText: so.code,
        category: u.category,
        docType: u.docType,
        fileName: u.file.name,
        storagePath,
        fileSize: u.file.size,
        fileType: u.file.type || undefined,
      });
    } catch {
      failed.push(`${u.label} (${u.file.name})`);
    }
  }
  return failed;
}

function SalesOrderNewPage(): React.JSX.Element {
  const navigate = useNavigate();
  const toast = useToast();
  const saveKey = useSaveKey();
  const create = useCreateSalesOrder(saveKey);
  const createDoc = useCreateSoDocument();
  const { data: me } = useSession();
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'so_create');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const poFileRef = useRef<File | null>(null);
  const emailFileRef = useRef<File | null>(null);
  const goBack = useCallback(() => void navigate({ to: '/sales-orders' }), [navigate]);
  // ADR-313 — the form keeps the draft; this hands its clear() to the exit guard.
  const { sink: draftSink, draft } = useDraftSink();
  const exit = useExitConfirm({ onExit: goBack, draft });

  const onSubmit = async (values: CreateSalesOrderInput): Promise<void> => {
    setSubmitError(null);
    try {
      const created = await create.mutateAsync(values);
      toast.ok(`SO ${created.code} saved`);
      // Upload the chosen client-PO document + email reference against the new
      // SO (legacy addSO L12459 uploads after save). The SO is already saved, so
      // a failed upload never undoes it — but it is no longer swallowed: the SO
      // opens with a red banner naming the file that did not attach, and the
      // Client PO bar on that page has the Upload button to retry.
      const failed = await uploadSoDocs(
        { po: poFileRef.current, email: emailFileRef.current },
        me?.companyId,
        { id: created.id, code: created.code },
        createDoc,
      );
      exit.leave(
        () =>
          void navigate({
            to: '/sales-orders/$id',
            params: { id: created.id },
            search: failed.length > 0 ? { uploadFailed: failed.join(', ') } : {},
            replace: true,
          }),
      );
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not save SO. Try again.');
    }
  };

  if (eff && !perms.entry) {
    return (
      <div className="empty-state" style={{ color: 'var(--amber2)', padding: 40 }}>
        You do not have permission to create SOs. Ask an admin.
      </div>
    );
  }

  return (
    <>
      {exit.dialog}
      {/* The form renders its own PageHeader, Panels and bottom FormActions (Cancel ·
          Save) — no wrapping panel, which would clip the sticky bar
          (.panel is overflow:hidden). Back still passes the exit guard,
          exactly as the old Back link did. */}
      <SalesOrderForm
        mode="create"
        /* Legacy addSO L12425 modal title. */
        title="New SO / WO"
        draftKey="so-new"
        draftSink={draftSink}
        backLabel="Back to SO Master"
        onBack={goBack}
        onSubmit={onSubmit}
        onPoFileChange={(f) => {
          poFileRef.current = f;
        }}
        onEmailFileChange={(f) => {
          emailFileRef.current = f;
        }}
        submitError={submitError}
        onCancel={() => exit.leave(goBack)}
      />
    </>
  );
}

function SalesOrderEditPage(): React.JSX.Element {
  const { id } = salesOrderEditRoute.useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'so_create');
  const { data: detail, isLoading, error } = useSalesOrder(id);
  const saveKey = useSaveKey();
  const update = useUpdateSalesOrder(id, saveKey);
  const qc = useQueryClient();
  // E6 — the Client PO document / Email Ref picked on the edit form, uploaded
  // after the save (they used to be silently dropped).
  const createDoc = useCreateSoDocument();
  const { data: me } = useSession();
  const poFileRef = useRef<File | null>(null);
  const emailFileRef = useRef<File | null>(null);
  // R5 — the version this form opened with; a save over someone else's newer
  // edit is refused (409 edit_conflict) and its message shows in the banner.
  const opened = useOpenedVersion(detail?.updatedAt);
  // ADR-230 — the 3-second "someone else just changed this" notice. Never
  // touches the form; the 409 above is still the guard.
  const liveWatch = useLiveChangeNotice('sales_orders', id, 'Sales Order', update.isPending);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const goBack = useCallback(
    () => void navigate({ to: '/sales-orders/$id', params: { id } }),
    [navigate, id],
  );
  // ADR-313 — the form keeps the draft; this hands its clear() to the exit guard.
  const { sink: draftSink, draft } = useDraftSink();
  const exit = useExitConfirm({ onExit: goBack, draft });

  // ADR-232 (owner D1): the Edit tick on SO Master alone opens the editor
  // (also enforced server-side) — no separate admin-only wall any more.
  if (eff && !perms.edit) {
    return (
      <div className="empty-state" style={{ color: 'var(--amber2)', padding: 40 }}>
        You do not have permission to edit SOs. Ask an admin.
      </div>
    );
  }

  const onSubmit = async (values: UpdateSalesOrderInput): Promise<void> => {
    setSubmitError(null);
    try {
      const saved = await update.mutateAsync({ ...values, expectedUpdatedAt: opened.expected() });
      // Our own save fires the watch too; clear it so it never shows a notice.
      liveWatch.acknowledge();
      // A document is its own record, not a field of the SO, so it is
      // uploaded whether the edit applied or was staged for approval.
      const failed = await uploadSoDocs(
        { po: poFileRef.current, email: emailFileRef.current },
        me?.companyId,
        { id, code: detail?.code ?? '' },
        createDoc,
      );
      const search = failed.length > 0 ? { uploadFailed: failed.join(', ') } : {};
      if (isStagedResult(saved)) {
        // The edit-approval gate is on and this SO is live: nothing was changed
        // on the SO — the edit is now waiting for approval. Say so, then return
        // to the SO (its fields now carry the pending-change chip).
        toast.ok(
          `Sent for approval — your changes will apply once an approver signs off.${stagedRevText(detail?.lines ?? [], values.lines ?? [])}`,
        );
        exit.leave(
          () => void navigate({ to: '/sales-orders/$id', params: { id }, search, replace: true }),
        );
        return;
      }
      opened.saved(saved.updatedAt);
      toast.ok(`SO ${detail?.code ?? ''} saved`);
      // ADR-352 — `detail` here is still the SO as it was before this save.
      const revFrom = revFromParam(detail?.lines ?? [], saved.lines);
      if (revFrom) refreshRevViews(qc);
      exit.leave(
        () =>
          void navigate({
            to: '/sales-orders/$id',
            params: { id },
            search: { ...search, ...(revFrom ? { revFrom } : {}) },
            replace: true,
          }),
      );
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Could not save changes. Try again.');
    }
  };

  if (isLoading) {
    return (
      <div>
        <Loader2 className="inline h-4 w-4 animate-spin" /> Loading sales order…
      </div>
    );
  }

  // ADR-230 — a failed BACKGROUND re-read keeps the data it had (TanStack v5
  // sets isError while data stays). Only a load with nothing to show is an
  // error; otherwise a network blip during a live refresh would unmount the
  // form and throw away what is being typed.
  if (!detail) {
    return (
      <div className="panel">
        <div className="panel-body">
          <div style={{ marginBottom: 'var(--sp-2)' }}>
            <Link to="/sales-orders" className="btn btn-ghost btn-sm">
              <ArrowLeft size={14} /> Back
            </Link>
          </div>
          <div className="empty-state" style={{ color: 'var(--red2)' }}>
            {error instanceof Error ? error.message : 'Sales order not found'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {exit.dialog}
      <SalesOrderForm
        mode="edit"
        detail={detail}
        /* Legacy _editFullSO L12549 modal title — this route is the all-lines
           editor, so it mirrors that title, not editSOLine's. */
        title={`Edit SO — ${soNoWithInternal(detail.code, detail.internalSoNo)} (${detail.lines.length} lines)`}
        backLabel="Back to SO"
        onBack={goBack}
        draftKey={`so-edit:${id}`}
        draftVersion={opened.expected()}
        draftSink={draftSink}
        onSubmit={onSubmit}
        onPoFileChange={(f) => {
          poFileRef.current = f;
        }}
        onEmailFileChange={(f) => {
          emailFileRef.current = f;
        }}
        submitError={submitError}
        onCancel={() => exit.leave(goBack)}
      />
    </>
  );
}
