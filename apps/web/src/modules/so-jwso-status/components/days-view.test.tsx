// Clear on the status-by-day reports returns the page to how it opens.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/modules/settings/api', () => ({ useMyCompany: () => ({ data: undefined }) }));
vi.mock('@tanstack/react-router', async (load) => ({
  ...(await load<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));
// No rows: these tests read the filter row, not the table.
const failed = vi.hoisted(() => ({
  data: undefined,
  dataUpdatedAt: 0,
  error: new Error('no rows'),
  isError: true,
  isFetching: false,
  isLoading: false,
  isPlaceholderData: false,
  refetch: () => Promise.resolve(),
}));
vi.mock('../api', () => ({ useSoJwsoDays: () => failed }));

import { ToastProvider } from '@/ui/feedback';
import { todayIst } from '@/lib/date';
import { LineDayView } from '@/modules/jwso-line-status/components/day-view';
import { LineDaysView } from '@/modules/jwso-line-status/components/days-view';
import { resolveRange } from '@/modules/jwso-line-status/lib/days';
import { JWSO_LINE_REPORT, type LineQuery } from '@/modules/jwso-line-status/lib/line-report';
import type { LineDaySearch } from '@/modules/jwso-line-status/lib/search';
import { quickRange } from '../lib/days';
import { SoJwsoDaysHome } from './days-view';

const noQuery = failed as unknown as LineQuery<never>;
const show = (page: React.JSX.Element): void => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ToastProvider>{page}</ToastProvider>
    </QueryClientProvider>,
  );
};
const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name });
const box = (label: string): HTMLInputElement =>
  screen.getByLabelText(label, { selector: 'input' });
const isOn = (name: string): boolean => button(name).getAttribute('aria-pressed') === 'true';

beforeEach(() => window.sessionStorage.clear());

it('Home view: back to This week, every day, All', () => {
  show(<SoJwsoDaysHome />);
  expect(button('Clear').disabled).toBe(true);
  fireEvent.click(button('Last 30 days'));
  fireEvent.click(button('Week end only'));
  fireEvent.click(button('JWSO'));
  expect(button('Clear').disabled).toBe(false);

  fireEvent.click(button('Clear'));
  const week = quickRange('thisWeek', todayIst());
  expect([box('From').value, box('To').value]).toEqual([week.from, week.to]);
  expect(isOn('Every day') && isOn('All')).toBe(true);
  expect(button('Clear').disabled).toBe(true);
});

it('Line / Qty Status days: back to Last 15 days, Line-wise, no % Summary', () => {
  function Page(): React.JSX.Element {
    const [range, setRange] = useState(() => resolveRange({}, todayIst()));
    return (
      <LineDaysView
        report={JWSO_LINE_REPORT}
        q={noQuery}
        range={range}
        onRange={setRange}
        onOpenDay={vi.fn()}
      />
    );
  }
  show(<Page />);
  expect(button('Clear').disabled).toBe(true);
  fireEvent.click(button('This week'));
  fireEvent.click(button('Both'));
  fireEvent.click(button('% Summary'));

  fireEvent.click(button('Clear'));
  expect(isOn('Last 15 days') && isOn('Line-wise')).toBe(true);
  expect(isOn('% Summary')).toBe(false);
  expect(button('Clear').disabled).toBe(true);
});

it('Line / Qty Status on one day: Stage and Search go, typed text too; the date stays', () => {
  vi.useFakeTimers();
  const onDay = vi.fn();
  function Page(): React.JSX.Element {
    const [search, setSearch] = useState<LineDaySearch>({ stage: 'not_planned', from: 'kept' });
    return (
      <>
        <output>{JSON.stringify(search)}</output>
        <LineDayView
          report={JWSO_LINE_REPORT}
          date="2026-12-01"
          q={noQuery}
          search={search}
          onSearch={(patch) => setSearch((s) => ({ ...s, ...patch }))}
          onBack={vi.fn()}
          onDay={onDay}
          onOpenOrder={vi.fn()}
        />
      </>
    );
  }
  show(<Page />);
  fireEvent.change(box('Search lines'), { target: { value: 'shaft' } });
  fireEvent.click(button('Clear'));
  act(() => {
    vi.advanceTimersByTime(1000);
  });
  vi.useRealTimers();
  expect(screen.getByText('{"from":"kept"}')).toBeTruthy();
  expect(box('Search lines').value).toBe('');
  expect(box('Date').value).toBe('2026-12-01');
  expect(onDay).not.toHaveBeenCalled();
  expect(button('Clear').disabled).toBe(true);
});
