// ADR-355: the file names of the older filtered reports.
import { expect, it, vi } from 'vitest';
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/date', async (load) => ({
  ...(await load<typeof import('@/lib/date')>()),
  todayIst: () => '2026-12-25',
}));
const cjs = await import('./customer-jwso-status/lib/export');
const line = await import('./jwso-line-status/lib/export');
const day = await import('./so-jwso-status/lib/export');
const R = { from: '2026-12-11', to: '2026-12-25' };

it('Customer JWSO Status names the filters that are on', () => {
  const off = { status: 'all', pending: 'all' } as const;
  expect(cjs.customerJwsoFileName(off, {})).toBe('Customer JWSO Status - 25-12-2026');
  expect(
    cjs.customerJwsoFileName(
      { customer: 'c', item: 'i', status: 'open', pending: 'rc' },
      { customer: 'SMS India Private Limited', item: 'FC01/0' },
    ),
  ).toBe('Customer JWSO Status - SMS - FC01 0 - Open - RC Pending - 25-12-2026');
});
it('JWSO Line / Qty Status names its range, or its one day', () => {
  expect(line.daysFileName({ ...R, table: 'line', summary: false })).toBe(
    'JWSO Line Qty Status - 11-12 to 25-12 - 25-12-2026',
  );
  expect(line.daysFileName({ ...R, table: 'qty', summary: false })).toContain(' - Qty-wise - ');
  expect(line.daysFileName({ ...R, table: 'qty', summary: true })).toContain(' - % Summary - ');
  expect(line.dayFileName('2026-12-20')).toBe('JWSO Line Qty Status - 20-12-2026');
});
it('SO / JWSO Status names its range, or its one day', () => {
  expect(day.daysFileName({ ...R, mode: 'weekEnd', show: 'SO' })).toBe(
    'SO JWSO Status - 11-12 to 25-12 - Week end only - SO only - 25-12-2026',
  );
  expect(day.dayFileName('2026-12-20', 'all')).toBe('SO JWSO Status - 20-12-2026');
});
