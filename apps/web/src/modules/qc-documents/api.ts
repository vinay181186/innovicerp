import type {
  CreateQcDocumentInput,
  ListQcDocumentsQuery,
  ListQcDocumentsResponse,
  QcDocument,
  QcDossierOrderKind,
  QcDossierResponse,
  QcDossierUrlsInput,
  QcDossierUrlsResponse,
} from '@innovic/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { drawingViewUrl, saveDrawing } from '@/lib/drawing-url';
import { uploadFile } from '@/lib/storage';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { dashboardKeys } from '@/modules/dashboard/api';
import { jobCardsKeys } from '@/modules/job-cards/api';
import { qcHistoryKeys } from '@/modules/qc-history/api';
import { soDocumentsKeys } from '@/modules/so-documents/api';
import { soQcStatusKeys } from '@/modules/so-qc-status/api';
import { tpiKeys } from '@/modules/tpi/api';

export const qcDocumentsKeys = {
  all: ['qc-documents'] as const,
  list: (q: ListQcDocumentsQuery) => [...qcDocumentsKeys.all, 'list', q] as const,
  dossier: (kind: QcDossierOrderKind, orderId: string) =>
    [...qcDocumentsKeys.all, 'dossier', kind, orderId] as const,
};

function toQuery(q: ListQcDocumentsQuery): string {
  const p = new URLSearchParams();
  if (q.category) p.set('category', q.category);
  if (q.jobCardId) p.set('jobCardId', q.jobCardId);
  if (q.search) p.set('search', q.search);
  if (q.sf) p.set('sf', q.sf);
  if (q.limit !== undefined) p.set('limit', String(q.limit));
  if (q.offset) p.set('offset', String(q.offset));
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** One page of the QC Documents register — the list's query and the shared
 *  Export (ADR-310) both call this, so they send the same URL. */
export function fetchQcDocumentsPage(
  query: ListQcDocumentsQuery,
): Promise<ListQcDocumentsResponse> {
  return apiFetch<ListQcDocumentsResponse>(`/qc-documents${toQuery(query)}`);
}

export function useQcDocuments(query: ListQcDocumentsQuery) {
  return useQuery<ListQcDocumentsResponse>({
    queryKey: qcDocumentsKeys.list(query),
    queryFn: () => fetchQcDocumentsPage(query),
    placeholderData: (prev) => prev,
  });
}

/** Uploads a QC document file; returns its storage path. Thin wrapper over the
 *  shared Storage helper (kept for the QC Documents call sites). ADR-252: QC
 *  reports land under `${companyId}/qc-docs/…`. */
export function uploadQcFile(file: File, companyId: string): Promise<string> {
  return uploadFile(file, companyId, { folder: 'qc-docs' });
}

/** Link for LOOKING at a stored QC document.
 *
 *  Minted by the server since 2026-09-11, not by the browser. Two things follow:
 *  every open is written to the access log, and the link carries an INLINE
 *  disposition, so it shows rather than saves. Everyone with the page may use
 *  it — looking was never the restricted act. */
export function qcDocViewUrl(storagePath: string, refCode?: string | null): Promise<string> {
  return drawingViewUrl({
    path: storagePath,
    source: 'qc_document',
    ...(refCode ? { refCode } : {}),
  });
}

/** Link for SAVING a stored QC document, and the save itself.
 *
 *  The server refuses this to anyone without the per-person drawing-download
 *  tick, so the buttons that call it are hidden from those people too — see
 *  canDownloadDrawings. Fixes ISSUE-037 on the way past: the old bulk actions
 *  merely re-opened inline links, so a button marked Download did not download. */
export function saveQcDoc(
  storagePath: string,
  fileName?: string | null,
  refCode?: string | null,
): Promise<void> {
  return saveDrawing({
    path: storagePath,
    source: 'qc_document',
    ...(fileName ? { fileName } : {}),
    ...(refCode ? { refCode } : {}),
  });
}

/** ADR-252 — one order's Dossier: POL → report folders → QC entries → files. */
export function useQcDossier(kind: QcDossierOrderKind | undefined, orderId: string | undefined) {
  return useQuery<QcDossierResponse>({
    queryKey: qcDocumentsKeys.dossier(kind ?? 'so', orderId ?? ''),
    queryFn: () =>
      apiFetch<QcDossierResponse>(
        `/qc-documents/dossier?kind=${encodeURIComponent(kind ?? 'so')}&orderId=${encodeURIComponent(orderId ?? '')}`,
      ),
    enabled: !!kind && !!orderId,
    placeholderData: (prev) => prev,
  });
}

/** ADR-252 — signed links for a ZIP. The server checks every path belongs to
 *  the order and logs each one. */
export function fetchQcDossierUrls(input: QcDossierUrlsInput): Promise<QcDossierUrlsResponse> {
  return apiFetch<QcDossierUrlsResponse>('/qc-documents/dossier/urls', {
    method: 'POST',
    json: input,
  });
}

/** The screens that show the reports of a QC entry and no entry figures: a QC save or
 *  Cancel entry refreshes them beside its own screens (ADR-371). */
export const QC_ENTRY_REPORT_VIEWS = [
  qcDocumentsKeys.all,
  soDocumentsKeys.all,
  soQcStatusKeys.all,
  tpiKeys.all,
] as const;

/** Every screen that reads qc_documents: QC Docs + Dossier, SO Documents, the
 *  Job Card's reports, the home dashboard's "report missing" rows, and the
 *  Reports of QC History, the QC Call Register, TPI and SO QC Status (ADR-371). Used by
 *  this PC's saves and by live updates (table-keys.ts) — one list. */
export const QC_DOCUMENT_VIEWS = [
  qcDocumentsKeys.all,
  soDocumentsKeys.all,
  jobCardsKeys.all,
  dashboardKeys.home(),
  qcHistoryKeys.all,
  tpiKeys.all,
  soQcStatusKeys.all,
] as const;

function invalidateQcDocViews(qc: ReturnType<typeof useQueryClient>): void {
  for (const queryKey of QC_DOCUMENT_VIEWS) void qc.invalidateQueries({ queryKey });
}

export function useCreateQcDocument(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<QcDocument, Error, CreateQcDocumentInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<QcDocument>('/qc-documents', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: () => invalidateQcDocViews(qc),
  });
}

export function useDeleteQcDocument() {
  const qc = useQueryClient();
  return useMutation<{ id: string }, Error, string>({
    mutationFn: (id) => apiFetch<{ id: string }>(`/qc-documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => invalidateQcDocViews(qc),
  });
}
