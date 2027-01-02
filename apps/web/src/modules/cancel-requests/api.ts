// ADR-235 — the ONE standard Cancel (Phase A: Invoice, JW Invoice, Customer
// Dispatch; Phase B: JW Return, CMR, Party GRN / Issue, DC, Item Issue, Stock
// Count, Tool Issue, PR, PO). A user with the page's Edit tick sends a Cancel Request with a
// reason; a holder of the Approve tick decides it in Settings → Approvals (or
// presses "Cancel now" to request + approve at once). The server owns every
// rule: who may request / approve, what blocks it, what it will do.
//
// Routes (apps/api cancel-requests):
//   GET  /cancel/:docType/:docId/preview      → CancelPreview
//   POST /cancel/:docType/:docId              → CancelRequestResult
//   POST /cancel-requests/:id/decide          → CancelRequestResult
//   POST /cancel-requests/:id/withdraw        → CancelRequestResult
//   GET  /cancel-requests?status=&toDecide=…  → ListCancelRequestsResponse
//   GET  /cancel-plans/:orderId               → PlanCancelChecksResponse (ADR-373)
//   POST /cancel-plans/:orderId               → CancelPlansResult (all or none)

import type {
  CancelDocType,
  CancelPlansInput,
  CancelPlansResult,
  CancelPreview,
  CancelRequestResult,
  DecideCancelInput,
  ListCancelRequestsQuery,
  ListCancelRequestsResponse,
  PlanCancelChecksResponse,
  RequestCancelInput,
} from '@innovic/shared';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { LIVE_FALLBACK_POLL_MS } from '@/lib/live-updates/constants';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { activityLogKeys } from '@/modules/activity-log/api';
import { approvalsKeys } from '@/modules/approvals/api';
import { customerMaterialReturnKeys } from '@/modules/customer-material-returns/api';
import { dispatchKeys } from '@/modules/customer-dispatches/api';
import { dashboardKeys } from '@/modules/dashboard/api';
import { deliveryChallansKeys } from '@/modules/delivery-challans/api';
import { goodsReceiptNotesKeys } from '@/modules/goods-receipt-notes/api';
import { itemsKeys } from '@/modules/items/api';
import { jcOpsBoardKeys } from '@/modules/jc-ops/api';
import { invoiceKeys } from '@/modules/invoices/api';
import { jobCardsKeys } from '@/modules/job-cards/api';
import { jobWorkOrdersKeys } from '@/modules/job-work-orders/api';
import { jwDcKeys } from '@/modules/jw-dc/api';
import { jwInvoicesKeys } from '@/modules/jw-invoices/api';
import { jwReturnsKeys } from '@/modules/jw-returns/api';
import { ncRegisterKeys } from '@/modules/nc-register/api';
import { opEntryKeys } from '@/modules/op-entry/api';
import { partyGrnKeys } from '@/modules/party-grn/api';
import { partyMaterialIssuesKeys } from '@/modules/party-material-issues/api';
import { partyMaterialsKeys } from '@/modules/party-materials/api';
import { partyStockLedgerKeys } from '@/modules/party-stock-ledger/api';
import { plansKeys, stockReservationKeys } from '@/modules/plans/api';
import { productionOrdersKeys } from '@/modules/production-orders/api';
import { purchaseOrdersKeys } from '@/modules/purchase-orders/api';
import { purchaseRequestsKeys } from '@/modules/purchase-requests/api';
import { qcCommandKeys } from '@/modules/qc-command/api';
import { salesOrdersKeys } from '@/modules/sales-orders/api';
import { soPlanningKeys } from '@/modules/so-planning/api';
import { stockCountKeys } from '@/modules/stock-counts/api';
import { storeInventoryKeys } from '@/modules/store-inventory/api';
import { storeIssuesKeys } from '@/modules/store-issues/api';
import { storeTransactionsKeys } from '@/modules/store-transactions/api';
import { flowViewsKeys } from '@/modules/flow-views/api';
import { toolIssuesKeys } from '@/modules/tool-issues/api';

export const cancelKeys = {
  all: ['cancel-requests'] as const,
  previews: () => [...cancelKeys.all, 'preview'] as const,
  preview: (docType: CancelDocType, docId: string) =>
    [...cancelKeys.previews(), docType, docId] as const,
  planChecks: (orderId: string) => [...cancelKeys.all, 'plan-checks', orderId] as const,
  lists: () => [...cancelKeys.all, 'list'] as const,
  list: (q: ListCancelRequestsQuery) => [...cancelKeys.lists(), q] as const,
};

/** A cancel moves stock, reopens SO / JWSO balances and changes the document's
 *  status — refresh every screen that shows any of it. */
function invalidateAfterCancel(qc: QueryClient): void {
  for (const queryKey of [
    cancelKeys.all,
    invoiceKeys.all,
    jwInvoicesKeys.all,
    dispatchKeys.all,
    salesOrdersKeys.all,
    jobWorkOrdersKeys.all,
    storeInventoryKeys.all,
    storeTransactionsKeys.all,
    // Phase B documents and what their cancels move.
    jwReturnsKeys.all,
    customerMaterialReturnKeys.all,
    partyGrnKeys.all,
    partyMaterialIssuesKeys.all,
    deliveryChallansKeys.all,
    storeIssuesKeys.all,
    stockCountKeys.all,
    toolIssuesKeys.all,
    purchaseRequestsKeys.all,
    purchaseOrdersKeys.all,
    ncRegisterKeys.all,
    // ADR-346 — a cancelled NC puts pieces back to QC Pending / Available.
    qcCommandKeys.all,
    opEntryKeys.all,
    partyMaterialsKeys.all,
    partyStockLedgerKeys.all,
    jcOpsBoardKeys.all,
    // material/api.ts has no key factory; its queries are keyed ['material', …].
    ['material'],
    itemsKeys.all,
    // Phase C part 1.
    goodsReceiptNotesKeys.all,
    jwDcKeys.all,
    plansKeys.all,
    // ADR-279: a cancelled Party GRN moves Planning's Party GRN Status.
    soPlanningKeys.all,
    stockReservationKeys.all,
    // Phase C part 2.
    jobCardsKeys.all,
    flowViewsKeys.all,
    productionOrdersKeys.all,
    approvalsKeys.all,
    dashboardKeys.all,
    activityLogKeys.all,
  ]) {
    void qc.invalidateQueries({ queryKey });
  }
}

/** What Cancel would do to this document right now (or what blocks it, or the
 *  request already open on it). Always re-read on open — never a stale answer. */
export function useCancelPreview(docType: CancelDocType, docId: string, enabled = true) {
  return useQuery<CancelPreview>({
    queryKey: cancelKeys.preview(docType, docId),
    queryFn: () => apiFetch<CancelPreview>(`/cancel/${docType}/${docId}/preview`),
    enabled: enabled && Boolean(docId),
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
}

export function useRequestCancel() {
  const qc = useQueryClient();
  return useMutation<
    CancelRequestResult,
    Error,
    { docType: CancelDocType; docId: string } & RequestCancelInput
  >({
    mutationFn: ({ docType, docId, reason, approveNow }) =>
      apiFetch<CancelRequestResult>(`/cancel/${docType}/${docId}`, {
        method: 'POST',
        json: { reason, approveNow: approveNow ?? false },
      }),
    onSettled: () => invalidateAfterCancel(qc),
  });
}

export function useDecideCancel() {
  const qc = useQueryClient();
  return useMutation<CancelRequestResult, Error, { id: string } & DecideCancelInput>({
    mutationFn: ({ id, decision, note }) =>
      apiFetch<CancelRequestResult>(`/cancel-requests/${id}/decide`, {
        method: 'POST',
        json: note ? { decision, note } : { decision },
      }),
    onSettled: () => invalidateAfterCancel(qc),
  });
}

export function useWithdrawCancel() {
  const qc = useQueryClient();
  return useMutation<CancelRequestResult, Error, { id: string }>({
    mutationFn: ({ id }) =>
      apiFetch<CancelRequestResult>(`/cancel-requests/${id}/withdraw`, { method: 'POST' }),
    onSettled: () => invalidateAfterCancel(qc),
  });
}

/** Cancel Plans (ADR-373): every live Plan of one SO / JWSO and why it cannot be
 *  cancelled now. Always re-read on open; polled while the box is open, because a PRO
 *  made on another PC blocks a Plan without touching a cancel request. */
export function usePlanCancelChecks(orderId: string) {
  return useQuery<PlanCancelChecksResponse>({
    queryKey: cancelKeys.planChecks(orderId),
    queryFn: () => apiFetch<PlanCancelChecksResponse>(`/cancel-plans/${orderId}`),
    enabled: Boolean(orderId),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchInterval: LIVE_FALLBACK_POLL_MS,
    retry: false,
  });
}

/** Cancel the ticked Plans of one order in one save: all of them or none. */
export function useCancelPlans(orderId: string, saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CancelPlansInput) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<CancelPlansResult>(`/cancel-plans/${orderId}`, {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSettled: () => invalidateAfterCancel(qc),
  });
}

/** The Approvals inbox Cancel Requests tab — one page at a time. */
export function useCancelRequests(q: ListCancelRequestsQuery, enabled = true) {
  return useQuery<ListCancelRequestsResponse>({
    queryKey: cancelKeys.list(q),
    queryFn: () => {
      const p = new URLSearchParams();
      if (q.status) p.set('status', q.status);
      if (q.toDecide !== undefined) p.set('toDecide', String(q.toDecide));
      if (q.limit !== undefined) p.set('limit', String(q.limit));
      if (q.offset !== undefined) p.set('offset', String(q.offset));
      return apiFetch<ListCancelRequestsResponse>(`/cancel-requests?${p.toString()}`);
    },
    enabled,
    placeholderData: (prev) => prev,
    refetchInterval: LIVE_FALLBACK_POLL_MS,
  });
}
