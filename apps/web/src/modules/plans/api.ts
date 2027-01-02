import type {
  CreatePlanInput,
  CreatePlansBatchInput,
  CreatePlansBatchResult,
  DefaultRouteOpsResponse,
  DocumentEditStagedResult,
  ExecutePlanResultShape,
  ListPlansQuery,
  ListPlansResponse,
  ListReservationsQuery,
  ListReservationsResponse,
  PlanDetail,
  PlanningDashboardResponse,
  ReleaseReservationInput,
  ReservationActionResult,
  ReserveStockInput,
  StockAvailability,
  UnplannedOrdersQuery,
  UnplannedOrdersResponse,
  UpdatePlanInput,
} from '@innovic/shared';
import { type UseQueryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { activityLogKeys } from '@/modules/activity-log/api';
import { dashboardKeys } from '@/modules/dashboard/api';
import { purchaseRequestsKeys } from '@/modules/purchase-requests/api';
import { soPlanningKeys } from '@/modules/so-planning/api';

export const plansKeys = {
  all: ['plans'] as const,
  list: (q: ListPlansQuery) =>
    [
      ...plansKeys.all,
      'list',
      q.status ?? null,
      q.planType ?? null,
      q.search ?? null,
      // ADR-170 — Production → Plans filters. Part of the key so All ↔ Pending
      // never serve each other's cached page.
      q.opsSource ?? null,
      q.derivedStatus ?? null,
      q.poPending ?? null,
      q.hasOpenOrder ?? null,
      // ADR-200 — without it a ▾ sort / filter never re-reads the list.
      q.sf ?? null,
      q.limit,
      q.offset,
    ] as const,
  detail: (id: string) => [...plansKeys.all, 'detail', id] as const,
  dashboard: () => [...plansKeys.all, 'dashboard'] as const,
  defaultOps: (itemId: string | null, itemRevisionId: string | null = null) =>
    [...plansKeys.all, 'default-ops', itemId, itemRevisionId] as const,
};

function buildPlansSearch(q: ListPlansQuery): string {
  const params = new URLSearchParams();
  if (q.status) params.set('status', q.status);
  if (q.planType) params.set('planType', q.planType);
  if (q.search) params.set('search', q.search);
  if (q.opsSource) params.set('opsSource', q.opsSource);
  if (q.derivedStatus) params.set('derivedStatus', q.derivedStatus);
  // Only ever sent as `true` — the server coerces the string, so a literal
  // `false` would still read as pending.
  if (q.poPending) params.set('poPending', 'true');
  if (q.hasOpenOrder) params.set('hasOpenOrder', 'true');
  if (q.sf) params.set('sf', q.sf);
  if (q.limit !== undefined) params.set('limit', String(q.limit));
  if (q.offset !== undefined) params.set('offset', String(q.offset));
  const s = params.toString();
  return s.length > 0 ? `?${s}` : '';
}

/** One page of GET /plans — the list hook's fetcher, also used by the shared
 *  Export (ADR-310) to page through every matching plan. */
export function fetchPlansPage(query: ListPlansQuery): Promise<ListPlansResponse> {
  return apiFetch<ListPlansResponse>(`/plans${buildPlansSearch(query)}`);
}

export function usePlansList(
  query: ListPlansQuery,
  options?: Omit<UseQueryOptions<ListPlansResponse>, 'queryKey' | 'queryFn'>,
) {
  return useQuery<ListPlansResponse>({
    queryKey: plansKeys.list(query),
    queryFn: () => fetchPlansPage(query),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
    ...options,
  });
}

export function usePlan(id: string) {
  return useQuery<PlanDetail>({
    queryKey: plansKeys.detail(id),
    queryFn: () => apiFetch<PlanDetail>(`/plans/${id}`),
  });
}

export function usePlanningDashboard() {
  return useQuery<PlanningDashboardResponse>({
    queryKey: plansKeys.dashboard(),
    queryFn: () => apiFetch<PlanningDashboardResponse>('/planning-dashboard'),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

// PL-3b — Needs Planning tile data. Only fetched when the user clicks the
// "Needs Planning" tile (gate via `enabled` in the caller). ADR-201: one
// page of lines; search + Sort & Filter run on the server.
export function useUnplannedOrders(enabled: boolean, q: UnplannedOrdersQuery = {}) {
  const params = new URLSearchParams();
  if (q.search) params.set('search', q.search);
  if (q.sf) params.set('sf', q.sf);
  if (q.limit !== undefined) params.set('limit', String(q.limit));
  if (q.offset !== undefined) params.set('offset', String(q.offset));
  const qs = params.toString();
  return useQuery<UnplannedOrdersResponse>({
    queryKey: [...plansKeys.all, 'unplanned', qs] as const,
    queryFn: () =>
      apiFetch<UnplannedOrdersResponse>(`/planning-dashboard/unplanned${qs ? `?${qs}` : ''}`),
    placeholderData: (prev) => prev,
    enabled,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

/** BOM Planning and Plan All Pending: every plan in one call, one transaction. With
 *  `raiseBuyPartPrs` the PRs of the Buy parts are raised in it too (ADR-375). */
export function useCreatePlansBatch(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePlansBatchInput) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<CreatePlansBatchResult>('/plans/batch', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: (_result, input) => {
      if (input.raiseBuyPartPrs) {
        void qc.invalidateQueries({ queryKey: purchaseRequestsKeys.all });
      }
      void qc.invalidateQueries({ queryKey: soPlanningKeys.all });
      void qc.invalidateQueries({ queryKey: plansKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.home() });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}

export function useCreatePlan(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreatePlanInput) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<PlanDetail>('/plans', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: plansKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      // ADR-279: the line leaves the home check "Party GRN received, plan pending".
      void qc.invalidateQueries({ queryKey: dashboardKeys.home() });
    },
  });
}

// ─── Stock reservation (ADR-180) ─────────────────────────────────────────
//
// A reservation BOOKS stock to an SO line; it never moves it. Three numbers
// everywhere: PHYSICAL (on the shelf) — RESERVED (promised) = AVAILABLE.
//
// Every write below invalidates the four caches that show those numbers:
// so-planning (the planning sheet), plans, store-inventory (Physical /
// Reserved / Available columns + KPI strip) and the reservation drill-down.
// The store keys are written literally rather than imported so this module
// does not depend on the store-inventory module; they mirror
// `storeInventoryKeys.all` and `stockReservationKeys.all`.
function invalidateStockViews(qc: ReturnType<typeof useQueryClient>): void {
  void qc.invalidateQueries({ queryKey: soPlanningKeys.all });
  void qc.invalidateQueries({ queryKey: plansKeys.all });
  void qc.invalidateQueries({ queryKey: activityLogKeys.all });
  void qc.invalidateQueries({ queryKey: ['store-inventory'] });
  void qc.invalidateQueries({ queryKey: stockReservationKeys.all });
}

/** The reservations list query, plus the optional Item + Drawing Rev bucket
 *  (`itemRevisionId`, or 'none' = the blank no-Rev bucket) the server accepts
 *  for the Store drill-down of one Rev row. */
export type StockReservationsQuery = ListReservationsQuery & { itemRevisionId?: string };

export const stockReservationKeys = {
  all: ['stock-reservations'] as const,
  list: (q: StockReservationsQuery) =>
    [
      ...stockReservationKeys.all,
      'list',
      q.itemId ?? null,
      q.soLineId ?? null,
      q.salesOrderId ?? null,
      q.includeClosed ?? false,
      q.itemRevisionId ?? null,
    ] as const,
  availability: (itemId: string | null) =>
    [...stockReservationKeys.all, 'availability', itemId] as const,
};

/** Book free stock to an SO line. Physical never changes. */
export function useReserveStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ReserveStockInput) =>
      apiFetch<ReservationActionResult>('/so-reservations', { method: 'POST', json: input }),
    onSuccess: () => invalidateStockViews(qc),
  });
}

/** Give a booking back to free stock. A reason is required (ADR-180). */
export function useReleaseReservations() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ReleaseReservationInput) =>
      apiFetch<ReservationActionResult>('/so-reservations/release', {
        method: 'POST',
        json: input,
      }),
    onSuccess: () => invalidateStockViews(qc),
  });
}

/** The three numbers for ONE item — Physical, Reserved, Available. */
export function useStockAvailability(itemId: string | null) {
  return useQuery<StockAvailability>({
    queryKey: stockReservationKeys.availability(itemId),
    queryFn: () => apiFetch<StockAvailability>(`/stock-availability/${itemId ?? ''}`),
    enabled: !!itemId,
  });
}

/** "Where is my stock reserved?" — the drill-down behind a Reserved number. */
export function useStockReservations(query: StockReservationsQuery, enabled = true) {
  const params = new URLSearchParams();
  if (query.itemId) params.set('itemId', query.itemId);
  if (query.itemRevisionId) params.set('itemRevisionId', query.itemRevisionId);
  if (query.soLineId) params.set('soLineId', query.soLineId);
  if (query.salesOrderId) params.set('salesOrderId', query.salesOrderId);
  if (query.includeClosed) params.set('includeClosed', 'true');
  const qs = params.toString();
  return useQuery<ListReservationsResponse>({
    queryKey: stockReservationKeys.list(query),
    queryFn: () => apiFetch<ListReservationsResponse>(`/stock-reservations${qs ? `?${qs}` : ''}`),
    enabled,
  });
}

export function useUpdatePlan(id: string, saveKey?: SaveKey) {
  const qc = useQueryClient();
  // ADR-202 — when the edit-approval gate is on and the plan is live, the PATCH
  // returns a DocumentEditStagedResult (the edit was staged for approval)
  // instead of the updated plan. The edit page reads the union to tell them apart.
  return useMutation<PlanDetail | DocumentEditStagedResult, Error, UpdatePlanInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<PlanDetail | DocumentEditStagedResult>(`/plans/${id}`, {
          method: 'PATCH',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: plansKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.home() });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      if ('staged' in updated) {
        // Nothing changed on the plan itself — refresh so the detail page shows
        // the new pending-change chips.
        void qc.invalidateQueries({ queryKey: ['document-edits'] });
      }
    },
  });
}

export function useFinalizePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiFetch<PlanDetail>(`/plans/${id}/finalize`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: plansKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}

export function useExecutePlan() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      apiFetch<ExecutePlanResultShape>(`/plans/${id}/execute`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: plansKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      // The Planning workflow page reads from the so-planning keys; refresh them
      // so an executed plan card flips to 'pr_created' and its Execute button
      // disappears immediately (prevents a re-click that would try to re-execute).
      void qc.invalidateQueries({ queryKey: soPlanningKeys.all });
    },
  });
}

export function useSoftDeletePlan() {
  const qc = useQueryClient();
  return useMutation({
    // ADR-197 — a delete carries its reason.
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      apiFetch<{ ok: true }>(`/plans/${id}`, { method: 'DELETE', json: { reason } }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: plansKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.home() });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}

export function useNextPlanCode() {
  return useQuery<{ code: string }>({
    queryKey: [...plansKeys.all, 'next-code'] as const,
    queryFn: () => apiFetch<{ code: string }>('/plans/next-code'),
    staleTime: 0,
  });
}

/** The item's active route card: its operations AND its identity.
 *
 *  `routeCardCode` / `routeCardRevision` are both null when the item has no
 *  active route card (the same case in which `ops` comes back empty). They are
 *  for display only — the screens show which card filled the operations in, and
 *  never put the code or revision into a plan payload. */
export function useDefaultRouteOps(itemId: string | null, itemRevisionId?: string | null) {
  const revId = itemRevisionId ?? null;
  return useQuery<DefaultRouteOpsResponse>({
    queryKey: plansKeys.defaultOps(itemId, revId),
    queryFn: () => {
      // Item + Drawing Rev — when known, ops come from THAT Rev's Route Card.
      const p = new URLSearchParams({ itemId: itemId! });
      if (revId) p.set('itemRevisionId', revId);
      return apiFetch<DefaultRouteOpsResponse>(`/plans/default-ops?${p.toString()}`);
    },
    enabled: !!itemId,
  });
}
