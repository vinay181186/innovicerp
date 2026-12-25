// SO Line / Qty Status by day (ADR-357) — the reads. Every figure is the
// server's; this file only fetches. A day's rows are handed over as JWSO lines
// (shared soAsLineRow), the shape the shared screen and rules read. Refresh:
// 'on-open' (refresh-policy.ts), as JWSO Line / Qty Status.

import {
  type JwsoLineStatusDayDetail,
  type SoLineStatusDayDetail,
  type SoLineStatusDaysResponse,
  soAsLineRow,
} from '@innovic/shared';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '@/lib/api';

export const soLineStatusKeys = {
  all: ['so-line-status'] as const,
  days: (from: string, to: string) => [...soLineStatusKeys.all, 'days', from, to] as const,
  day: (date: string) => [...soLineStatusKeys.all, 'day', date] as const,
};

/** Line-wise + Qty-wise figures per day, newest first; days with no copy are absent. */
export function useSoLineDays(from: string, to: string, enabled = true) {
  return useQuery<SoLineStatusDaysResponse>({
    queryKey: soLineStatusKeys.days(from, to),
    queryFn: () =>
      apiFetch<SoLineStatusDaysResponse>(
        `/so-line-status/days?${new URLSearchParams({ from, to }).toString()}`,
      ),
    enabled,
    placeholderData: (prev) => prev,
  });
}

/** Module-level on purpose: react-query keeps the converted rows until new data comes. */
const asLineDay = (d: SoLineStatusDayDetail): JwsoLineStatusDayDetail => ({
  ...d,
  rows: d.rows.map(soAsLineRow),
});

/** One day: a row per SO line. */
export function useSoLineDay(date: string) {
  return useQuery<SoLineStatusDayDetail, Error, JwsoLineStatusDayDetail>({
    queryKey: soLineStatusKeys.day(date),
    queryFn: () =>
      apiFetch<SoLineStatusDayDetail>(`/so-line-status/day/${encodeURIComponent(date)}`),
    select: asLineDay,
  });
}
