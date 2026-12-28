import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReportShell } from '../data/ReportShell';
import { ClearableSearch, useClearableSearch } from './ClearableSearch';

const onSearch = vi.fn();
const onClear = vi.fn();

/** A report page: a search box, one more filter, and the shell's own Clear. */
function Page({ start = '' }: { start?: string }): React.JSX.Element {
  const [term, setTerm] = useState(start);
  const [other, setOther] = useState('open');
  const box = useClearableSearch();
  return (
    <ReportShell
      title="Report"
      clearDisabled={!term && !box.typed && other === 'all'}
      onClear={() => {
        onClear();
        box.reset();
        setTerm('');
        setOther('all');
      }}
      filters={
        <>
          <ClearableSearch
            {...box.props}
            label="Search"
            debounceMs={300}
            value={term}
            onChange={(v) => {
              onSearch(v);
              setTerm(v);
            }}
          />
          <input aria-label="Other" value={other} onChange={(e) => setOther(e.target.value)} />
        </>
      }
    >
      <p>table</p>
    </ReportShell>
  );
}

const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name });
const box = (label: string): HTMLInputElement => screen.getByLabelText(label);
const type = (value: string): void => {
  fireEvent.change(box('Search'), { target: { value } });
};
const wait = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  onSearch.mockClear();
  onClear.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

it('× is off while the box is empty and on as soon as something is typed', () => {
  render(<Page />);
  expect(button('Clear Search').disabled).toBe(true);
  type('sha');
  expect(onSearch).not.toHaveBeenCalled();
  expect(button('Clear Search').disabled).toBe(false);
});

it('× empties only the search, applied text', () => {
  render(<Page start="shaft" />);
  fireEvent.click(button('Clear Search'));
  wait(1000);
  expect(onSearch.mock.calls).toEqual([['']]);
  expect(box('Search').value).toBe('');
  expect(box('Other').value).toBe('open');
  expect(onClear).not.toHaveBeenCalled();
});

it('× drops text still in the debounce', () => {
  render(<Page />);
  type('sha');
  fireEvent.click(button('Clear Search'));
  wait(1000);
  expect(box('Search').value).toBe('');
  expect(onSearch.mock.calls).toEqual([['']]);
  expect(button('Clear Search').disabled).toBe(true);
});

it('ReportShell draws Clear in the shared filter bar, and it empties everything', () => {
  render(<Page />);
  const bar = screen.getByRole('search');
  expect(bar.className).toBe('list-filterbar');
  expect(bar.lastElementChild).toBe(button('Clear'));

  type('sha');
  fireEvent.click(button('Clear'));
  wait(1000);
  expect(onSearch).not.toHaveBeenCalled(); // the pending text died with it
  expect(box('Search').value).toBe('');
  expect(box('Other').value).toBe('all');
  expect(button('Clear').disabled).toBe(true);

  // Text not applied yet already enables Clear.
  type('x');
  expect(button('Clear').disabled).toBe(false);
});

it('a captioned row is marked, and no filters means no bar', () => {
  const { rerender } = render(
    <ReportShell title="R" filters={<i />} filtersCaptioned>
      x
    </ReportShell>,
  );
  expect(screen.getByRole('search').className).toBe('list-filterbar is-captioned');
  expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
  rerender(<ReportShell title="R">x</ReportShell>);
  expect(screen.queryByRole('search')).toBeNull();
});
