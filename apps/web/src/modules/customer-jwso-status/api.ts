// Customer JWSO Status (ADR-337) — the reads. The server sends every live JWSO
// line once; the page filters and counts with the shared functions only.
// Refresh: 'on-open' (refresh-policy.ts) + the page's Refresh button.

import type { CustomerJwsoLine, CustomerJwsoStatusResponse } from '@innovic/shared';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';

export const customerJwsoStatusKeys = {
  all: ['customer-jwso-status'] as const,
  list: () => [...customerJwsoStatusKeys.all, 'list'] as const,
};

/** CLAUDE.md §23: an answer from an API one release behind must not crash the page. */
function safeLines(res: Partial<CustomerJwsoStatusResponse> | null): CustomerJwsoLine[] {
  return (res?.rows ?? []).map((r) => ({
    ...r,
    lineRc: r.lineRc ?? null,
    plans: (r.plans ?? []).map((p) => ({ ...p, rc: p.rc ?? null, work: p.work ?? [] })),
    otherWork: r.otherWork ?? [],
  }));
}

export function useCustomerJwsoLines() {
  return useQuery<CustomerJwsoLine[]>({
    queryKey: customerJwsoStatusKeys.list(),
    queryFn: async () =>
      safeLines(await apiFetch<CustomerJwsoStatusResponse>('/customer-jwso-status')),
  });
}
