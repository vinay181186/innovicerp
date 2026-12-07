// JWSO Line / Qty Status by day (ADR-333) — the reads. Every figure is the
// server's (apps/api/src/modules/jwso-line-status, shared summariseJwsoLines);
// this file only fetches. Refresh: 'on-open' (refresh-policy.ts) — the figures
// are saved every 10 min and the page's Refresh button re-reads.

import type { JwsoLineStatusDayDetail, JwsoLineStatusDaysResponse } from '@innovic/shared';
import { useQuery } from '@tanstack/react-query';
import { apiDownload, apiFetch } from '@/lib/api';

export const jwsoLineStatusKeys = {
  all: ['jwso-line-status'] as const,
  days: (from: string, to: string) => [...jwsoLineStatusKeys.all, 'days', from, to] as const,
  day: (date: string) => [...jwsoLineStatusKeys.all, 'day', date] as const,
};

/** Line-wise + Qty-wise figures per day, newest first; days with no copy are absent. */
export function useJwsoLineDays(from: string, to: string, enabled = true) {
  return useQuery<JwsoLineStatusDaysResponse>({
    queryKey: jwsoLineStatusKeys.days(from, to),
    queryFn: () =>
      apiFetch<JwsoLineStatusDaysResponse>(
        `/jwso-line-status/days?${new URLSearchParams({ from, to }).toString()}`,
      ),
    enabled,
    placeholderData: (prev) => prev,
  });
}

/** One day: a row per JWSO line. */
export function useJwsoLineDay(date: string) {
  return useQuery<JwsoLineStatusDayDetail>({
    queryKey: jwsoLineStatusKeys.day(date),
    queryFn: () =>
      apiFetch<JwsoLineStatusDayDetail>(`/jwso-line-status/day/${encodeURIComponent(date)}`),
  });
}

/** The server-built workbook (Line-wise, Qty-wise, % Summary, Lines, About). */
export function downloadJwsoLineExcel(from: string, to: string): Promise<void> {
  return apiDownload(
    `/jwso-line-status/export.xlsx?${new URLSearchParams({ from, to }).toString()}`,
    {},
    `JWSO Line Qty Status ${from} to ${to}.xlsx`,
  );
}
