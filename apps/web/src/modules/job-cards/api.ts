import type {
  DocumentEditStagedResult,
  JcOspCountsQuery,
  JcOspCountsResponse,
  JcStatusCountsQuery,
  JcStatusCountsResponse,
  JobCardEditModel,
  JobCardListItem,
  JobCardSaveResult,
  JobCardSourceOption,
  JobCardStatusExtras,
  JobCardUpdateInput,
  JobCardWriteInput,
  ListJobCardsQuery,
  ListJobCardsResponse,
} from '@innovic/shared';
import { type UseQueryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiFetch } from '@/lib/api';
import { LIVE_FALLBACK_POLL_MS } from '@/lib/live-updates/constants';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { activityLogKeys } from '@/modules/activity-log/api';
import { approvalsKeys } from '@/modules/approvals/api';
import { documentEditsKeys } from '@/modules/document-edits/api';
import { flowViewsKeys } from '@/modules/flow-views/api';
import { routeCardsKeys } from '@/modules/route-cards/api';

/** ADR-235 — `includeCancelled` is optional for callers (the shared schema's
 *  parsed type makes it required). Only the Job Cards list screen sets it;
 *  every picker and other reader keeps live cards alone. */
export type JobCardsListArgs = Omit<ListJobCardsQuery, 'includeCancelled'> & {
  includeCancelled?: boolean | undefined;
};
export type JcStatusCountsArgs = Omit<JcStatusCountsQuery, 'includeCancelled'> & {
  includeCancelled?: boolean | undefined;
};
export type JcOspCountsArgs = Omit<JcOspCountsQuery, 'includeCancelled'>;

export const jobCardsKeys = {
  all: ['job-cards'] as const,
  lists: () => [...jobCardsKeys.all, 'list'] as const,
  list: (q: JobCardsListArgs) => [...jobCardsKeys.lists(), q] as const,
  details: () => [...jobCardsKeys.all, 'detail'] as const,
  detail: (id: string) => [...jobCardsKeys.details(), id] as const,
};

function filterParams(
  q: JcStatusCountsArgs & Pick<JobCardsListArgs, 'status' | 'overdue'>,
): URLSearchParams {
  const params = new URLSearchParams();
  if (q.search) params.set('search', q.search);
  if (q.status) params.set('status', q.status);
  if (q.overdue) params.set('overdue', 'true');
  if (q.osp) params.set('osp', q.osp);
  if (q.machineId) params.set('machineId', q.machineId);
  if (q.operatorId) params.set('operatorId', q.operatorId);
  if (q.fromDate) params.set('fromDate', q.fromDate);
  if (q.toDate) params.set('toDate', q.toDate);
  if (q.sf) params.set('sf', q.sf);
  return params;
}

function toQueryString(q: JobCardsListArgs): string {
  const params = filterParams(q);
  // ADR-235 — the list screen shows Cancelled cards too (washed, read-only).
  if (q.includeCancelled) params.set('includeCancelled', 'true');
  params.set('limit', String(q.limit));
  params.set('offset', String(q.offset));
  return params.toString();
}

/** One page of GET /job-cards — the list hook's fetcher, also used by the
 *  shared Export (ADR-310). */
export function fetchJobCardsPage(query: JobCardsListArgs): Promise<ListJobCardsResponse> {
  return apiFetch<ListJobCardsResponse>(`/job-cards?${toQueryString(query)}`);
}

export function useJobCardsList(
  query: JobCardsListArgs,
  options?: Omit<UseQueryOptions<ListJobCardsResponse>, 'queryKey' | 'queryFn'>,
) {
  return useQuery<ListJobCardsResponse>({
    queryKey: jobCardsKeys.list(query),
    queryFn: () => fetchJobCardsPage(query),
    placeholderData: (prev) => prev,
    ...options,
  });
}

/** JC Status dropdown counts (ADR-201): every card the list's other filters
 *  match, counted on the server. Keyed under lists() so every list
 *  invalidation refreshes them too. */
export function useJcStatusCounts(query: JcStatusCountsArgs) {
  return useQuery<JcStatusCountsResponse>({
    queryKey: [...jobCardsKeys.lists(), 'status-counts', query] as const,
    queryFn: () =>
      apiFetch<JcStatusCountsResponse>(
        `/job-cards/status-counts?${filterParams(query).toString()}`,
      ),
    placeholderData: (prev) => prev,
    // ADR-230 safety refresh — only the JC list reads these counts.
    refetchInterval: LIVE_FALLBACK_POLL_MS,
  });
}

/** OSP dropdown counts (ADR-351): every live card the list's other filters
 *  match. Takes the list's own query; the OSP pick and the page are left out,
 *  so changing either does not re-count. */
export function useJcOspCounts(list: JobCardsListArgs) {
  const query: JcOspCountsArgs = {
    search: list.search,
    status: list.status,
    overdue: list.overdue,
    machineId: list.machineId,
    operatorId: list.operatorId,
    fromDate: list.fromDate,
    toDate: list.toDate,
    sf: list.sf,
  };
  return useQuery<JcOspCountsResponse>({
    queryKey: [...jobCardsKeys.lists(), 'osp-counts', query] as const,
    queryFn: () =>
      apiFetch<JcOspCountsResponse>(`/job-cards/osp-counts?${filterParams(query).toString()}`),
    placeholderData: (prev) => prev,
    // ADR-230 safety refresh — only the JC list reads these counts.
    refetchInterval: LIVE_FALLBACK_POLL_MS,
  });
}

export function useNextJcCode(enabled = true) {
  return useQuery<{ code: string }>({
    queryKey: [...jobCardsKeys.all, 'next-code'],
    queryFn: () => apiFetch<{ code: string }>('/job-cards/next-code'),
    enabled,
    staleTime: 0,
  });
}

/** `options.refetchInterval` — the detail PAGE passes the ADR-230 safety
 *  refresh; edit screens and pickers that read this hook do not, so a form
 *  source never polls. */
export function useJobCard(
  id: string | undefined,
  options?: Pick<UseQueryOptions<JobCardListItem>, 'refetchInterval'>,
) {
  return useQuery<JobCardListItem>({
    queryKey: id ? jobCardsKeys.detail(id) : jobCardsKeys.detail('__missing__'),
    queryFn: () => apiFetch<JobCardListItem>(`/job-cards/${id}`),
    enabled: Boolean(id),
    ...options,
  });
}

/** Re-read ONE Job Card from the server, bypassing the cache (ADR-226).
 *
 *  Only used after a save was refused 409 `edit_conflict`: the edit screen needs
 *  the card AS IT IS NOW to work out which header fields the other person
 *  changed, to show their values in the notice, and to re-apply this user's own
 *  fields on top of theirs. `staleTime: 0` is the whole point — the cached copy
 *  is the stale photograph we are trying to get past. */
export function useFetchJobCard(): (id: string) => Promise<JobCardListItem> {
  const qc = useQueryClient();
  return useCallback(
    (id: string) =>
      qc.fetchQuery<JobCardListItem>({
        queryKey: jobCardsKeys.detail(id),
        queryFn: () => apiFetch<JobCardListItem>(`/job-cards/${id}`),
        staleTime: 0,
      }),
    [qc],
  );
}

/** Full write-shaped JC (header + ops + qc docs) to repopulate the edit form. */
export function useJobCardEditModel(id: string | undefined) {
  return useQuery<JobCardEditModel>({
    queryKey: id
      ? ([...jobCardsKeys.detail(id), 'edit'] as const)
      : (['job-cards', 'edit', '__missing__'] as const),
    queryFn: () => apiFetch<JobCardEditModel>(`/job-cards/${id}/edit`),
    enabled: Boolean(id),
  });
}

/** Re-read ONE Job Card's write-shaped model (header + ops + QC docs), bypassing
 *  the cache (ADR-226). Only used after a save was refused 409 `edit_conflict`:
 *  the operations are what the edit screen needs from here, so the notice can say
 *  whether the other person changed the ROUTING and not just a header field. */
export function useFetchJobCardEditModel(): (id: string) => Promise<JobCardEditModel> {
  const qc = useQueryClient();
  return useCallback(
    (id: string) =>
      qc.fetchQuery<JobCardEditModel>({
        queryKey: [...jobCardsKeys.detail(id), 'edit'] as const,
        queryFn: () => apiFetch<JobCardEditModel>(`/job-cards/${id}/edit`),
        staleTime: 0,
      }),
    [qc],
  );
}

/** JC Status extras: QC docs, per-op machine name + tool details, and the
 *  merged completion feed (op_log ∪ NC ∪ OSP) with a real server total. */
export function useJobCardStatusExtras(id: string | undefined) {
  return useQuery<JobCardStatusExtras>({
    queryKey: id
      ? ([...jobCardsKeys.detail(id), 'status'] as const)
      : (['job-cards', 'status', '__missing__'] as const),
    queryFn: () => apiFetch<JobCardStatusExtras>(`/job-cards/${id}/status`),
    enabled: Boolean(id),
    // ADR-230 safety refresh — display-only (QC docs, completion feed), never a
    // form source; the edit screen reads useJobCardEditModel.
    refetchInterval: LIVE_FALLBACK_POLL_MS,
  });
}

/** Open SO + JW lines (with JC-allocated balance) for the create/edit cascade. */
export function useJobCardSourceOptions(enabled = true) {
  return useQuery<JobCardSourceOption[]>({
    queryKey: [...jobCardsKeys.all, 'source-options'] as const,
    queryFn: () => apiFetch<JobCardSourceOption[]>(`/job-cards/source-options`),
    enabled,
    staleTime: 30_000,
  });
}

export function useCreateJobCard() {
  const qc = useQueryClient();
  return useMutation<JobCardSaveResult, Error, JobCardWriteInput>({
    mutationFn: (input) =>
      apiFetch<JobCardSaveResult>('/job-cards', { method: 'POST', json: input }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: jobCardsKeys.lists() });
    },
  });
}

export function useUpdateJobCard(id: string) {
  const qc = useQueryClient();
  // ADR-202 — when the edit-approval gate is on and the Job Card is live, the
  // PATCH returns a DocumentEditStagedResult (the edit was staged for approval)
  // instead of the saved card. Callers read the union to tell them apart.
  //
  // ADR-226 — the input is `JobCardUpdateInput`, which is the write shape PLUS
  // `expectedUpdatedAt`: the version the form loaded. The server has enforced it
  // on this route all along (updateJobCardTx refuses with 409 `edit_conflict`,
  // and repeats the test as a conditional UPDATE), and the screen simply never
  // sent one — so a save silently overwrote whatever had changed since the form
  // opened. Still optional, so every other caller is unaffected.
  return useMutation<JobCardSaveResult | DocumentEditStagedResult, Error, JobCardUpdateInput>({
    mutationFn: (input) =>
      apiFetch<JobCardSaveResult | DocumentEditStagedResult>(`/job-cards/${id}`, {
        method: 'PATCH',
        json: input,
      }),
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: jobCardsKeys.lists() });
      if ('staged' in updated) {
        // Nothing changed on the Job Card itself — refresh so the status page
        // shows the new pending-change chips.
        void qc.invalidateQueries({ queryKey: jobCardsKeys.detail(id) });
        void qc.invalidateQueries({ queryKey: ['document-edits'] });
        return;
      }
      qc.setQueryData(jobCardsKeys.detail(id), updated);
      // A new order or a new operation moves every Input / Available on the card.
      void qc.invalidateQueries({ queryKey: flowViewsKeys.all });
    },
  });
}

/** ADR-282 — Send to Route Card: this Job Card's operations replace the Route
 *  Card's (or go to the approver when approval is on). null = nothing to send.
 *  A 409 throws with the server's words. */
export function useSendJobCardToRouteCard(id: string, saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<JobCardSaveResult, Error, void>({
    mutationFn: () =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<JobCardSaveResult>(`/job-cards/${id}/send-to-route-card`, {
          method: 'POST',
          json: {},
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: jobCardsKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: jobCardsKeys.lists() });
      void qc.invalidateQueries({ queryKey: routeCardsKeys.all });
      void qc.invalidateQueries({ queryKey: approvalsKeys.all });
      void qc.invalidateQueries({ queryKey: documentEditsKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}

/** ADR-364 — Close the "Differs from Route Card" line on this Job Card. The Route
 *  Card is not changed; the server answers with the card as it is now. */
export function useCloseRouteCardNotice(id: string, saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<JobCardListItem, Error, void>({
    mutationFn: () =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<JobCardListItem>(`/job-cards/${id}/close-route-card-notice`, {
          method: 'POST',
          json: {},
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: (updated) => {
      qc.setQueryData(jobCardsKeys.detail(id), updated);
      void qc.invalidateQueries({ queryKey: jobCardsKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: jobCardsKeys.lists() });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
    },
  });
}

export function useDeleteJobCard() {
  const qc = useQueryClient();
  return useMutation<void, Error, string>({
    mutationFn: async (id) => {
      await apiFetch<null>(`/job-cards/${id}`, { method: 'DELETE' });
    },
    onSuccess: (_, id) => {
      void qc.invalidateQueries({ queryKey: jobCardsKeys.lists() });
      qc.removeQueries({ queryKey: jobCardsKeys.detail(id) });
    },
  });
}
