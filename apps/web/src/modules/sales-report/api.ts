// SO / JWSO Sales Report (ADR-354) — the read. The server sends every order line
// not fully delivered once; the pages filter and total with the shared functions.
// Refresh: 'live' (refresh-policy.ts) + the page's Refresh button, because plans
// and JWSO tables are not live tables.

import type { SalesReportKind, SalesReportResponse } from '@innovic/shared';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';

export const salesReportKeys = {
  all: ['sales-report'] as const,
  list: (kind: SalesReportKind) => [...salesReportKeys.all, kind] as const,
};

/** CLAUDE.md §23: an answer from an API one release behind must not crash the page. */
function safeReport(res: Partial<SalesReportResponse> | null): SalesReportResponse {
  return {
    priceVisible: res?.priceVisible === true,
    rows: (res?.rows ?? []).map((r) => ({
      ...r,
      unitPrice: r.unitPrice ?? null,
      pros: r.pros ?? [],
    })),
  };
}

export function useSalesReport(kind: SalesReportKind) {
  return useQuery<SalesReportResponse>({
    queryKey: salesReportKeys.list(kind),
    queryFn: async () =>
      safeReport(await apiFetch<SalesReportResponse>(`/sales-report?kind=${kind}`)),
  });
}
