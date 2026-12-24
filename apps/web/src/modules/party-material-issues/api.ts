import type {
  CreatePartyMaterialIssueInput,
  ListPartyMaterialIssuesQuery,
  ListPartyMaterialIssuesResponse,
  PartyMaterialIssuable,
  PartyMaterialIssue,
  ReturnPartyMaterialIssueToStoreInput,
} from '@innovic/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';
import { type SaveKey, withSaveKey } from '@/lib/use-save-key';
import { activityLogKeys } from '@/modules/activity-log/api';
import { dashboardKeys } from '@/modules/dashboard/api';
import { jcOpsBoardKeys } from '@/modules/jc-ops/api';
import { jobCardsKeys } from '@/modules/job-cards/api';
import { jobWorkOrdersKeys } from '@/modules/job-work-orders/api';
import { materialKeys } from '@/modules/material/api';
import { partyMaterialsKeys } from '@/modules/party-materials/api';
import { partyStockLedgerKeys } from '@/modules/party-stock-ledger/api';
import { storeIssuesKeys } from '@/modules/store-issues/api';

export const partyMaterialIssuesKeys = {
  all: ['party-material-issues'] as const,
  lists: () => [...partyMaterialIssuesKeys.all, 'list'] as const,
  // The query is part of the key, so a new search term is a new cache entry
  // and a new fetch — the whole point of moving the match to the server.
  list: (q: ListPartyMaterialIssuesQuery) => [...partyMaterialIssuesKeys.lists(), q] as const,
  issuable: (jobCardId: string) => [...partyMaterialIssuesKeys.all, 'issuable', jobCardId] as const,
};

// ADR-203 / ADR-332 — what may still be issued to one Job Card. The shape is
// the shared contract (PartyMaterialIssuable, packages/shared
// party-material-issue.ts): balances plus the RM the Store Issue screen's
// Customer RM mode shows as its one locked line.
export function usePartyMaterialIssuable(jobCardId: string | null) {
  return useQuery<PartyMaterialIssuable>({
    queryKey: partyMaterialIssuesKeys.issuable(jobCardId ?? ''),
    queryFn: () =>
      apiFetch<PartyMaterialIssuable>(
        `/party-material-issues/issuable?jobCardId=${encodeURIComponent(jobCardId ?? '')}`,
      ),
    enabled: Boolean(jobCardId),
  });
}

/** The register's filters, as a query string. `search` is dropped when empty so
 *  an untouched box is not sent as `search=` — the server treats "absent" and
 *  "empty" alike, but leaving it out keeps the URL and the cache key clean. */
function toQueryString(q: ListPartyMaterialIssuesQuery): string {
  const params = new URLSearchParams();
  if (q.search) params.set('search', q.search);
  if (q.sf) params.set('sf', q.sf);
  // ADR-235 — the register shows Cancelled issues too.
  if (q.includeCancelled) params.set('includeCancelled', 'true');
  params.set('limit', String(q.limit));
  params.set('offset', String(q.offset));
  return params.toString();
}

export function usePartyMaterialIssuesList(query: ListPartyMaterialIssuesQuery) {
  return useQuery<ListPartyMaterialIssuesResponse>({
    queryKey: partyMaterialIssuesKeys.list(query),
    queryFn: () => fetchPartyMaterialIssuesPage(query),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  });
}

/** `saveKey` (optional): the Store Issue screen's Customer RM mode passes its
 *  form key so a retry after a dropped save replays instead of issuing twice
 *  (R2, ADR-172). Party GRN › Issue calls it without one, as before. */
export function useCreatePartyMaterialIssue(saveKey?: SaveKey) {
  const qc = useQueryClient();
  return useMutation<PartyMaterialIssue, Error, CreatePartyMaterialIssueInput>({
    mutationFn: (input) =>
      withSaveKey(saveKey, (headers) =>
        apiFetch<PartyMaterialIssue>('/party-material-issues', {
          method: 'POST',
          json: input,
          ...(headers ? { headers } : {}),
        }),
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: partyMaterialIssuesKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      // Party material stocks changed
      void qc.invalidateQueries({ queryKey: partyMaterialsKeys.all });
      // ADR-103: the issued qty is now what unlocks production, so the JC
      // status (RM AVAIL tile) and the op board must both refresh.
      void qc.invalidateQueries({ queryKey: jobCardsKeys.all });
      void qc.invalidateQueries({ queryKey: jcOpsBoardKeys.all });
      // OW-143: In Store / Issued to JC on the JWSO's Customer RM Status.
      void qc.invalidateQueries({ queryKey: jobWorkOrdersKeys.all });
      // ADR-332: the JC Material tab (Customer RM table) and the Item Issue
      // Register (customer-RM rows) show this issue too.
      void qc.invalidateQueries({ queryKey: materialKeys.all });
      void qc.invalidateQueries({ queryKey: storeIssuesKeys.all });
      // ADR-349: Home › Store "JC released – item to issue pending".
      void qc.invalidateQueries({ queryKey: dashboardKeys.home() });
    },
  });
}

// ADR-235 — Cancel moved to the ONE standard Cancel (cancel-requests module:
// CancelDocDialog, docType 'party_material_issue'). The old POST
// /party-material-issues/:id/cancel hook is gone.

/** ADR-203 — put unused customer material back from a Job Card into the
 *  customer-material register (partial). The server caps it at what is still
 *  on the JC (issued − already returned − used by the first operation). */
export function useReturnPartyMaterialIssueToStore() {
  const qc = useQueryClient();
  return useMutation<
    PartyMaterialIssue,
    Error,
    { id: string } & ReturnPartyMaterialIssueToStoreInput
  >({
    mutationFn: ({ id, ...body }) =>
      apiFetch<PartyMaterialIssue>(`/party-material-issues/${id}/return-to-store`, {
        method: 'POST',
        json: body,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: partyMaterialIssuesKeys.all });
      void qc.invalidateQueries({ queryKey: activityLogKeys.all });
      void qc.invalidateQueries({ queryKey: partyMaterialsKeys.all });
      void qc.invalidateQueries({ queryKey: partyStockLedgerKeys.all });
      void qc.invalidateQueries({ queryKey: jobCardsKeys.all });
      // ADR-332: Returned to Store / To Issue on the JC Material tab.
      void qc.invalidateQueries({ queryKey: materialKeys.all });
      void qc.invalidateQueries({ queryKey: storeIssuesKeys.all });
      void qc.invalidateQueries({ queryKey: jcOpsBoardKeys.all });
      // OW-143: In Store / Issued to JC on the JWSO's Customer RM Status.
      void qc.invalidateQueries({ queryKey: jobWorkOrdersKeys.all });
      // ADR-349: Home › Store "JC released – item to issue pending".
      void qc.invalidateQueries({ queryKey: dashboardKeys.home() });
    },
  });
}

/** ADR-310 — one page of GET /party-material-issues: the list hook and the shared Export
 *  both read it. */
export function fetchPartyMaterialIssuesPage(
  query: ListPartyMaterialIssuesQuery,
): Promise<ListPartyMaterialIssuesResponse> {
  return apiFetch<ListPartyMaterialIssuesResponse>(
    `/party-material-issues?${toQueryString(query)}`,
  );
}
