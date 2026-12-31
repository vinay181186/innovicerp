// Item + Drawing Rev register (owner model 2026-10-31) — TanStack Query hooks.
//
// "ABC/1" = Item ABC at the customer's Drawing Rev 1 = ONE record holding one
// drawing. The SO line, JWSO line and Route Card forms look it up as soon as
// Item + Rev are both filled (useItemRevisionLookup) so an existing drawing
// fills in by itself; the preview page reads one record with its history and
// linked documents. Contract: packages/shared/src/schemas/item-revision.ts.
//
// CLAUDE.md §22: every key is built from itemRevisionKeys.all; the root is
// declared 'on-open' in REFRESH_POLICY (look-up read when a form/page opens).

import type {
  CreateDrawingRevInput,
  ItemRevision,
  ItemRevisionChange,
  ItemRevisionDetail,
  ItemRevisionFixListResponse,
  ListDrawingRegisterQuery,
  ListDrawingRegisterResponse,
  ListItemRevisionsQuery,
  ListItemRevisionsResponse,
  LookupItemRevisionResponse,
  ReplaceItemRevisionDrawingInput,
  RevStatusAction,
  RevStatusActionInput,
  RevUsage,
  SetStockRevInput,
} from '@innovic/shared';
import { REVISION_PATTERN, normalizeRevision } from '@innovic/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { ApiError, apiFetch } from '@/lib/api';
import { LIVE_FALLBACK_POLL_MS } from '@/lib/live-updates/constants';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { activityLogKeys } from '@/modules/activity-log/api';
import { approvalsKeys } from '@/modules/approvals/api';
import { dashboardKeys } from '@/modules/dashboard/api';
import { jobWorkOrdersKeys } from '@/modules/job-work-orders/api';
import { routeCardsKeys } from '@/modules/route-cards/api';
import { salesOrdersKeys } from '@/modules/sales-orders/api';
import { storeInventoryKeys } from '@/modules/store-inventory/api';
import { storeTransactionsKeys } from '@/modules/store-transactions/api';

export interface ItemRevisionChangesQuery {
  soLineId?: string;
  jwLineId?: string;
  salesOrderId?: string;
  jobWorkOrderId?: string;
}

export const itemRevisionKeys = {
  all: ['item-revisions'] as const,
  lists: () => [...itemRevisionKeys.all, 'list'] as const,
  list: (q: Partial<ListItemRevisionsQuery>) => [...itemRevisionKeys.lists(), q] as const,
  lookups: () => [...itemRevisionKeys.all, 'lookup'] as const,
  lookup: (itemId: string, rev: string) => [...itemRevisionKeys.lookups(), itemId, rev] as const,
  details: () => [...itemRevisionKeys.all, 'detail'] as const,
  detail: (id: string) => [...itemRevisionKeys.details(), id] as const,
  usages: () => [...itemRevisionKeys.all, 'usage'] as const,
  usage: (id: string) => [...itemRevisionKeys.usages(), id] as const,
  changes: (q: ItemRevisionChangesQuery) => [...itemRevisionKeys.all, 'changes', q] as const,
  /** Phase D — the Drawing Rev Fix List (three hand-fix lists in one read). */
  fixList: () => [...itemRevisionKeys.all, 'fix-list'] as const,
};

/** ADR-290 — the Drawing Register list (GET /item-revisions/register). Its
 *  own root, declared 'poll' in REFRESH_POLICY: other people's verifies and
 *  uploads change it while it is open, and item_revisions is not live. */
export const drawingRegisterKeys = {
  all: ['drawing-register'] as const,
  lists: () => [...drawingRegisterKeys.all, 'list'] as const,
  list: (q: Partial<ListDrawingRegisterQuery>) => [...drawingRegisterKeys.lists(), q] as const,
};

/** Every root that shows a Rev's Drawing Rev Status (ADR-323): the register,
 *  the drawing page / SO-JWSO-Route Card look-ups (item-revisions), Approvals
 *  ("Drawing to verify") and the home dashboard checks. */
function invalidateReleaseViews(qc: ReturnType<typeof useQueryClient>): void {
  void qc.invalidateQueries({ queryKey: drawingRegisterKeys.all });
  void qc.invalidateQueries({ queryKey: itemRevisionKeys.all });
  void qc.invalidateQueries({ queryKey: approvalsKeys.all });
  void qc.invalidateQueries({ queryKey: dashboardKeys.all });
}

/** GET /item-revisions/register — 25 a page, server search + Sort & Filter. */
/** One page of GET /item-revisions/register — the Drawing Register hook's
 *  fetcher, also used by the shared Export (ADR-310). */
export function fetchDrawingRegisterPage(
  q: Partial<ListDrawingRegisterQuery>,
): Promise<ListDrawingRegisterResponse> {
  const p = new URLSearchParams();
  if (q.search) p.set('search', q.search);
  if (q.status) p.set('status', q.status);
  if (q.pdf) p.set('pdf', q.pdf);
  if (q.sf) p.set('sf', q.sf);
  p.set('limit', String(q.limit ?? 25));
  p.set('offset', String(q.offset ?? 0));
  return apiFetch<ListDrawingRegisterResponse>(`/item-revisions/register?${p.toString()}`);
}

export function useDrawingRegister(q: Partial<ListDrawingRegisterQuery>) {
  return useQuery<ListDrawingRegisterResponse>({
    queryKey: drawingRegisterKeys.list(q),
    queryFn: () => fetchDrawingRegisterPage(q),
    placeholderData: (prev) => prev,
    refetchInterval: LIVE_FALLBACK_POLL_MS,
  });
}

export interface RevStatusActionVars {
  id: string;
  action: RevStatusAction;
  input: RevStatusActionInput;
}

/** GET /item-revisions/:id/usage (ADR-370) — what still uses this Rev. Never
 *  answered from the cache: each opening of the dialog reads it, and so does
 *  coming back from the tab where a line was moved to another Rev. */
export function useRevUsage(id: string | undefined) {
  return useQuery<RevUsage>({
    queryKey: itemRevisionKeys.usage(id ?? '__missing__'),
    queryFn: () => apiFetch<RevUsage>(`/item-revisions/${id}/usage`),
    enabled: Boolean(id),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
  });
}

/** POST /item-revisions/:id/{verify|unverify|obsolete|undo-obsolete}. A 409
 *  means someone acted first: the error message is shown by the caller and
 *  the lists are re-read so the screen shows what actually happened. Any other
 *  refusal re-reads what uses the Rev (a new order may have appeared). */
export function useRevStatusAction() {
  const qc = useQueryClient();
  return useMutation<ItemRevision, Error, RevStatusActionVars>({
    mutationFn: ({ id, action, input }) =>
      apiFetch<ItemRevision>(`/item-revisions/${id}/${action}`, { method: 'POST', json: input }),
    // Returned promise: mutateAsync (the dialog) waits until the drawing page
    // has re-read, so the header never shows the old status after closing.
    onSuccess: async () => {
      invalidateReleaseViews(qc);
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      await qc.invalidateQueries({ queryKey: itemRevisionKeys.all });
    },
    onError: (e, { id }) => {
      if (e instanceof ApiError && e.status === 409) invalidateReleaseViews(qc);
      else void qc.invalidateQueries({ queryKey: itemRevisionKeys.usage(id) });
    },
  });
}

/** POST /item-revisions — a new Item + Drawing Rev added from the Drawing
 *  Register (Drawing Register Entry right). It starts Unverified. 409 when
 *  that Item + Rev already exists — the caller shows the server's message. */
export function useCreateDrawingRev(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<ItemRevision, Error, CreateDrawingRevInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<ItemRevision>('/item-revisions', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: () => {
      invalidateReleaseViews(qc);
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}

/** The Rev as the server will store it ("b " → "B"), or '' when it is not a
 *  valid Drawing Rev yet — a half-typed value is never sent to the look-up. */
export function cleanDrawingRev(raw: string | null | undefined): string {
  const r = normalizeRevision(raw ?? '');
  return REVISION_PATTERN.test(r) ? r : '';
}

/** Follows `value` after it has been still for `ms` — so typing "12" asks for
 *  ABC/12 once, not ABC/1 then ABC/12. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** GET /item-revisions/lookup — does ABC/<rev> exist, and with which drawing?
 *  Runs only when BOTH an item and a valid Rev are filled. `revRequired`
 *  answers whether the item takes a Rev at all (make items only). */
export function useItemRevisionLookup(
  itemId: string | null | undefined,
  rev: string | null | undefined,
  /** Route Card create (ADR-323): re-read on every return to the window, so a
   *  Rev added / a PDF uploaded in another tab clears the banner at once. */
  options?: { freshOnFocus?: boolean },
) {
  const cleaned = useDebounced(cleanDrawingRev(rev), 300);
  const id = itemId ?? '';
  return useQuery<LookupItemRevisionResponse>({
    queryKey: itemRevisionKeys.lookup(id, cleaned),
    queryFn: () => {
      const p = new URLSearchParams({ itemId: id, rev: cleaned });
      return apiFetch<LookupItemRevisionResponse>(`/item-revisions/lookup?${p.toString()}`);
    },
    enabled: Boolean(id && cleaned),
    ...(options?.freshOnFocus ? { staleTime: 0, refetchOnWindowFocus: 'always' as const } : {}),
  });
}

/** GET /item-revisions — every Rev of one item, or a search across all. */
export function useItemRevisions(
  q: Partial<ListItemRevisionsQuery>,
  options?: { enabled?: boolean },
) {
  return useQuery<ListItemRevisionsResponse>({
    queryKey: itemRevisionKeys.list(q),
    queryFn: () => {
      const p = new URLSearchParams();
      if (q.itemId) p.set('itemId', q.itemId);
      if (q.search) p.set('search', q.search);
      p.set('limit', String(q.limit ?? 50));
      p.set('offset', String(q.offset ?? 0));
      return apiFetch<ListItemRevisionsResponse>(`/item-revisions?${p.toString()}`);
    },
    placeholderData: (prev) => prev,
    ...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
  });
}

/** GET /item-revisions/:id — one record with its drawing history and the
 *  documents that name it. */
export function useItemRevision(id: string | undefined) {
  return useQuery<ItemRevisionDetail>({
    queryKey: itemRevisionKeys.detail(id ?? '__missing__'),
    queryFn: () => apiFetch<ItemRevisionDetail>(`/item-revisions/${id}`),
    enabled: Boolean(id),
  });
}

/** GET /item-revisions/changes — Rev changes on one line or one order. */
export function useItemRevisionChanges(q: ItemRevisionChangesQuery) {
  const p = new URLSearchParams();
  if (q.soLineId) p.set('soLineId', q.soLineId);
  if (q.jwLineId) p.set('jwLineId', q.jwLineId);
  if (q.salesOrderId) p.set('salesOrderId', q.salesOrderId);
  if (q.jobWorkOrderId) p.set('jobWorkOrderId', q.jobWorkOrderId);
  const qs = p.toString();
  return useQuery<ItemRevisionChange[]>({
    queryKey: itemRevisionKeys.changes(q),
    queryFn: () => apiFetch<ItemRevisionChange[]>(`/item-revisions/changes?${qs}`),
    enabled: qs.length > 0,
  });
}

/** POST /item-revisions/:id/replace-drawing — the ONLY way to change the file
 *  of an Item + Rev that already has one. Reason compulsory; 409 when someone
 *  changed the record since it was loaded (expectedUpdatedAt). */
export function useReplaceItemRevisionDrawing(id: string) {
  const qc = useQueryClient();
  return useMutation<ItemRevision, Error, ReplaceItemRevisionDrawingInput>({
    mutationFn: (input) =>
      apiFetch<ItemRevision>(`/item-revisions/${id}/replace-drawing`, {
        method: 'POST',
        json: input,
      }),
    onSuccess: () => {
      // The register itself, and every screen that shows this Item + Rev's
      // drawing: Route Cards and SO / JWSO lines carry the file path too.
      // ADR-323: a new PDF turns a Verified Rev back to Unverified — the
      // register, Approvals and home show that.
      invalidateReleaseViews(qc);
      void qc.invalidateQueries({ queryKey: routeCardsKeys.all });
      void qc.invalidateQueries({ queryKey: salesOrdersKeys.all });
      void qc.invalidateQueries({ queryKey: jobWorkOrdersKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}

/** GET /item-revisions/fix-list — Phase D hand-fix lists: Route Cards without
 *  a Drawing Rev, order lines with conflicting Revs / Rev "0", and old stock
 *  of make items with no Rev. */
export function useItemRevisionFixList() {
  return useQuery<ItemRevisionFixListResponse>({
    queryKey: itemRevisionKeys.fixList(),
    queryFn: () => apiFetch<ItemRevisionFixListResponse>('/item-revisions/fix-list'),
  });
}

/** POST /item-revisions/stock-set-rev — moves old (no-Rev) stock of a make
 *  item onto an Item + Rev (an out + in pair in the stock ledger, source
 *  'rev_change'). */
export function useSetStockRev(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<unknown, Error, SetStockRevInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<unknown>('/item-revisions/stock-set-rev', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: itemRevisionKeys.all });
      void qc.invalidateQueries({ queryKey: storeInventoryKeys.all });
      void qc.invalidateQueries({ queryKey: storeTransactionsKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}
