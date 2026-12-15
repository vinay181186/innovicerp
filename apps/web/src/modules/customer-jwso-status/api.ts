// Customer JWSO Status (ADR-336) — the reads. The server sends every live JWSO
// line once; the page filters and counts with the shared functions only.
// Refresh: 'on-open' (refresh-policy.ts) + the page's Refresh button.

import type {
  CustomerJwsoFilter,
  CustomerJwsoLine,
  CustomerJwsoStatusResponse,
} from '@innovic/shared';
import { useQuery } from '@tanstack/react-query';
import { apiDownload, apiFetch } from '@/lib/api';
import { todayIst } from '@/lib/date';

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

/** The server-built workbook of the lines the filters leave. The server logs it (ADR-310). */
export function downloadCustomerJwsoExcel(f: CustomerJwsoFilter): Promise<void> {
  const q = new URLSearchParams();
  if (f.customer) q.set('customer', f.customer);
  if (f.item) q.set('item', f.item);
  if (f.status !== 'all') q.set('status', f.status);
  if (f.pending !== 'all') q.set('pending', f.pending);
  const search = f.search?.trim();
  if (search) q.set('search', search);
  const qs = q.toString();
  return apiDownload(
    `/customer-jwso-status/export.xlsx${qs ? `?${qs}` : ''}`,
    {},
    `Customer JWSO Status ${todayIst()}.xlsx`,
  );
}
