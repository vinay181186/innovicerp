import type { ReportFilterField } from '@innovic/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The pickers' list hooks reach the API client; these tests never fetch.
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/modules/order-options/api', () => ({
  useOrderOptions: () => ({ data: { orders: [] }, isFetching: false, error: null }),
}));

import { ReportFilterBar } from './report-filter-bar';

const FILTERS: ReportFilterField[] = [
  { key: 'search', label: 'Search', kind: 'text', placeholder: 'Find SO, item…' },
  { key: 'item', label: 'Item', kind: 'text', placeholder: 'Item code or name' },
  { key: 'machine', label: 'Actual Machine', kind: 'text', placeholder: 'Code or name' },
  { key: 'dept', label: 'Department', kind: 'text' },
  { key: 'status', label: 'JC Status', kind: 'enum', options: ['open', 'closed'] },
  { key: 'from', label: 'Log Date From', kind: 'date' },
  { key: 'order', label: 'SO / JWSO', kind: 'search', source: 'order' },
];

const onChange = vi.fn();
const onClear = vi.fn();

/** Stands in for the report page: the values are the URL. */
function Page({
  start = {},
  filters = FILTERS,
  filterOptions,
}: {
  start?: Record<string, string>;
  filters?: ReportFilterField[];
  filterOptions?: Record<string, string[]>;
}): React.JSX.Element {
  const [values, setValues] = useState(start);
  const [resetKey, setResetKey] = useState(0);
  return (
    <ReportFilterBar
      filters={filters}
      values={values}
      resetKey={resetKey}
      filterOptions={filterOptions}
      onChange={(key, value) => {
        onChange(key, value);
        setValues((v) => ({ ...v, [key]: value }));
      }}
      onClear={() => {
        onClear();
        setResetKey((k) => k + 1);
        setValues({});
      }}
    />
  );
}

const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name });
const box = (label: string): HTMLInputElement => screen.getByLabelText(label);
const type = (label: string, value: string): void => {
  fireEvent.change(box(label), { target: { value } });
};
const wait = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

describe('ReportFilterBar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    onChange.mockClear();
    onClear.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('draws nothing for a report with no filters', () => {
    const { container } = render(<Page filters={[]} />);
    expect(container.innerHTML).toBe('');
  });

  it('always draws Clear, disabled until something is set or typed', () => {
    render(<Page />);
    expect(button('Clear').disabled).toBe(true);
    type('Item', 'shaft');
    expect(onChange).not.toHaveBeenCalled();
    expect(button('Clear').disabled).toBe(false);

    fireEvent.click(button('Clear'));
    wait(1000);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled(); // the pending text died with it
    expect(box('Item').value).toBe('');
    expect(button('Clear').disabled).toBe(true);
  });

  it('applies text after the pause', () => {
    render(<Page />);
    type('Item', 'shaft');
    wait(399);
    expect(onChange).not.toHaveBeenCalled();
    wait(1);
    expect(onChange.mock.calls).toEqual([['item', 'shaft']]);
    expect(button('Clear Item').disabled).toBe(false);
  });

  it('× clears only its own filter', () => {
    render(<Page start={{ item: 'shaft', dept: 'QC', status: 'open' }} />);
    expect(button('Clear Actual Machine').disabled).toBe(true);
    fireEvent.click(button('Clear Item'));
    wait(1000);
    expect(onChange.mock.calls).toEqual([['item', '']]);
    expect(box('Item').value).toBe('');
    expect(box('Department').value).toBe('QC');
    expect(box('JC Status').value).toBe('open');
    expect(button('Clear Item').disabled).toBe(true);
    expect(button('Clear').disabled).toBe(false);
  });

  it('× drops text still waiting in the pause', () => {
    render(<Page />);
    type('Item', 'sha');
    fireEvent.click(button('Clear Item'));
    wait(1000);
    expect(box('Item').value).toBe('');
    expect(onChange.mock.calls).toEqual([['item', '']]);
  });

  it('every control names itself', () => {
    render(<Page />);
    const status = screen.getByRole<HTMLSelectElement>('combobox', { name: 'JC Status' });
    expect(status.title).toBe('JC Status');
    expect([...status.options].map((o) => o.text)[0]).toBe('JC Status: All');
    expect(box('Search').placeholder).toBe('Find SO, item…');
    expect(box('Item').placeholder).toBe('Item code or name');
    expect(box('Actual Machine').placeholder).toBe('Actual Machine: Code or name');
    expect(box('Department').placeholder).toBe('Department');
    expect(screen.getByText('Log Date From')).toBeTruthy();
    expect(box('Log Date From').type).toBe('date');
  });

  it('a list that comes with the run; a picked value it lacks stays', () => {
    const filters: ReportFilterField[] = [{ key: 'month', label: 'Month', kind: 'enum' }];
    const options = (): string[] =>
      [...screen.getByRole<HTMLSelectElement>('combobox', { name: 'Month' }).options].map(
        (o) => o.text,
      );
    const start = { month: 'Dec 2026' };
    const { rerender } = render(<Page start={start} filters={filters} />);
    expect(options()).toEqual(['Month: All', 'Dec 2026']); // first load
    rerender(
      <Page start={start} filters={filters} filterOptions={{ month: ['Nov 2026', 'Dec 2026'] }} />,
    );
    expect(options()).toEqual(['Month: All', 'Nov 2026', 'Dec 2026']);
    rerender(<Page start={start} filters={filters} filterOptions={{ month: ['Jan 2027'] }} />);
    expect(options()).toEqual(['Month: All', 'Jan 2027', 'Dec 2026']);
    expect(box('Month').value).toBe('Dec 2026');
  });

  it('the order picker has one ×, and Clear also drops text typed in it', () => {
    render(<Page />);
    expect(screen.getAllByRole('button', { name: 'Clear SO / JWSO' })).toHaveLength(1);
    type('SO / JWSO', 'IN-SO');
    expect(button('Clear').disabled).toBe(false);
    fireEvent.click(button('Clear'));
    expect(box('SO / JWSO').value).toBe('');
    expect(button('Clear').disabled).toBe(true);
  });
});
