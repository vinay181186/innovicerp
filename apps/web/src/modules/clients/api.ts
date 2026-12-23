import type {
  BulkCreateClientsInput,
  BulkCreateClientsResponse,
  Client,
  CreateClientInput,
  DocumentEditStagedResult,
  ListClientsQuery,
  ListClientsResponse,
  PartyUsage,
  UpdateClientInput,
} from '@innovic/shared';
import { type UseQueryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { activityLogKeys } from '@/modules/activity-log/api';

export const clientsKeys = {
  all: ['clients'] as const,
  lists: () => [...clientsKeys.all, 'list'] as const,
  list: (q: ListClientsQuery) => [...clientsKeys.lists(), q] as const,
  details: () => [...clientsKeys.all, 'detail'] as const,
  detail: (id: string) => [...clientsKeys.details(), id] as const,
  /** Where the customer is used (GET /clients/:id/usage) — the edit page's usage line. */
  usage: (id: string) => [...clientsKeys.all, 'usage', id] as const,
};

function toQueryString(q: ListClientsQuery): string {
  const params = new URLSearchParams();
  if (q.search) params.set('search', q.search);
  if (q.searchIn) params.set('searchIn', q.searchIn);
  if (typeof q.isActive === 'boolean') params.set('isActive', String(q.isActive));
  if (q.sortBy) params.set('sortBy', q.sortBy);
  if (q.sortDir) params.set('sortDir', q.sortDir);
  if (q.sf) params.set('sf', q.sf);
  params.set('limit', String(q.limit));
  params.set('offset', String(q.offset));
  return params.toString();
}

/** One page of the list — the hook below and the list's Export (ADR-310) both call it. */
export function fetchClientsPage(query: ListClientsQuery): Promise<ListClientsResponse> {
  return apiFetch<ListClientsResponse>(`/clients?${toQueryString(query)}`);
}

export function useClientsList(
  query: ListClientsQuery,
  options?: Omit<UseQueryOptions<ListClientsResponse>, 'queryKey' | 'queryFn'>,
) {
  return useQuery<ListClientsResponse>({
    queryKey: clientsKeys.list(query),
    queryFn: () => fetchClientsPage(query),
    placeholderData: (prev) => prev,
    ...options,
  });
}

export function useNextClientCode() {
  return useQuery<{ code: string }>({
    queryKey: [...clientsKeys.all, 'next-code'],
    queryFn: () => apiFetch<{ code: string }>('/clients/next-code'),
    staleTime: 0,
  });
}

export function useClient(id: string | undefined) {
  return useQuery<Client>({
    queryKey: id ? clientsKeys.detail(id) : clientsKeys.detail('__missing__'),
    queryFn: () => apiFetch<Client>(`/clients/${id}`),
    enabled: Boolean(id),
  });
}

export function useCreateClient(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<Client, Error, CreateClientInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<Client>('/clients', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      void qc.invalidateQueries({ queryKey: clientsKeys.lists() });
      qc.setQueryData(clientsKeys.detail(created.id), created);
    },
  });
}

/** Whole-sheet Excel import: ONE request, ONE list reload at the end.
 *
 *  The importer used to loop useCreateClient over the rows, and each success
 *  invalidated the list — so the browser re-downloaded the entire client master
 *  after every row, getting slower as the master grew. Measured live on the
 *  identical vendor import at about one row per second, i.e. nine minutes for a
 *  500-row sheet. */
export function useBulkCreateClients() {
  const qc = useQueryClient();
  return useMutation<
    BulkCreateClientsResponse,
    Error,
    BulkCreateClientsInput & { saveKey?: SaveKey | undefined }
  >({
    // A big sheet can take over a minute — give it three. Only the real import
    // (dryRun: false) carries the dialog's save key; a preview is not a save,
    // and sharing the key would make the server replay the preview's answer.
    mutationFn: ({ saveKey, ...input }) =>
      withSaveKey(input.dryRun ? undefined : saveKey, (headers) =>
        apiFetch<BulkCreateClientsResponse>('/clients/bulk', {
          method: 'POST',
          json: input,
          timeoutMs: 180_000,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: (res, input) => {
      // A preview (dryRun) writes nothing — nothing to reload.
      if (input.dryRun) return;
      // Rows that UPDATED an existing party can change a name shown on open
      // documents (SO, JWSO, PO, GRN, JW DC …) — refresh every screen, the
      // same "refresh everything" live-sync uses (owner plan 2026-12-03).
      if (res.updated > 0) {
        void qc.invalidateQueries();
        return;
      }
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      void qc.invalidateQueries({ queryKey: clientsKeys.lists() });
    },
  });
}

export function useUpdateClient(id: string, saveKey?: SaveKey) {
  const qc = useQueryClient();
  // ADR-202 — when the edit-approval gate is on and the customer is live, the PATCH
  // returns a DocumentEditStagedResult (the edit was staged for approval)
  // instead of the updated customer. The edit page reads the union to tell them apart.
  return useMutation<Client | DocumentEditStagedResult, Error, UpdateClientInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<Client | DocumentEditStagedResult>(`/clients/${id}`, {
          method: 'PATCH',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: (updated) => {
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      void qc.invalidateQueries({ queryKey: clientsKeys.lists() });
      if ('staged' in updated) {
        // Nothing changed on the customer itself — just refresh so the detail page
        // shows the new pending-change chips.
        void qc.invalidateQueries({ queryKey: clientsKeys.detail(id) });
        void qc.invalidateQueries({ queryKey: ['document-edits'] });
        return;
      }
      qc.setQueryData(clientsKeys.detail(id), updated);
      // Applied (not staged): the name / address / GST may show on open
      // documents of every module (SO, JWSO, PO, GRN, JW DC, SO Status,
      // Planning, QC …). Mark every query stale — the ones on screen refetch,
      // the rest reload when next opened. Same as live-sync's
      // refreshEverythingOnScreen (owner plan 2026-12-03).
      void qc.invalidateQueries();
    },
  });
}

/** Where this customer is used — one count per document type (contract
 *  packages/shared/src/schemas/party-usage.ts). The edit page shows it above Save. */
export function useClientUsage(id: string | undefined) {
  return useQuery<PartyUsage>({
    queryKey: id ? clientsKeys.usage(id) : clientsKeys.usage('__missing__'),
    queryFn: () => apiFetch<PartyUsage>(`/clients/${id}/usage`),
    enabled: Boolean(id),
  });
}

export function useSoftDeleteClient() {
  const qc = useQueryClient();
  // ADR-197: a reason is required to move a record to Trash.
  return useMutation<void, Error, { id: string; reason: string }>({
    mutationFn: async ({ id, reason }) => {
      await apiFetch<null>(`/clients/${id}`, { method: 'DELETE', json: { reason } });
    },
    onSuccess: (_, { id }) => {
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      void qc.invalidateQueries({ queryKey: clientsKeys.lists() });
      qc.removeQueries({ queryKey: clientsKeys.detail(id) });
    },
  });
}
