import { describe, expect, it } from 'vitest';
import type { ColumnFilter } from './filter-model';
import { filterWords, stateWords } from './filter-words';

describe('filterWords', () => {
  it.each<[ColumnFilter, string]>([
    [{ kind: 'values', values: ['SMS India'] }, 'X: SMS India'],
    [{ kind: 'values', values: ['a', 'b', 'c', 'd'] }, 'X: 4 ticked'],
    [{ kind: 'values', values: ['2026-11-30T20:00:00.000Z'] }, 'X: 01-12-2026'],
    [{ kind: 'values', values: ['a', 'b'], not: ['SMS'] }, 'X: all but SMS'],
    [{ kind: 'text', op: 'contains', q: ' sms ' }, 'X contains "sms"'],
    [{ kind: 'num', op: 'gte', a: 5 }, 'X ≥ 5'],
    [{ kind: 'num', op: 'between', a: 1, b: 9 }, 'X 1 to 9'],
    [{ kind: 'date', op: 'thisWeek' }, 'X: This week'],
    [{ kind: 'date', op: 'on', from: '2026-12-15' }, 'X: on 15-12-2026'],
    [
      { kind: 'date', op: 'between', from: '2026-12-01', to: '2026-12-15' },
      'X: 01-12-2026 to 15-12-2026',
    ],
    [{ kind: 'date', op: 'between', to: '2026-12-15' }, 'X: up to 15-12-2026'],
  ])('%j → %s', (f, words) => expect(filterWords('X', f)).toBe(words));

  it('names only filters that apply: not an empty one, not one on a removed column', () => {
    const state = {
      sort: null,
      filters: {
        a: { kind: 'values', values: ['1'] },
        b: { kind: 'text', op: 'contains', q: '' },
        gone: { kind: 'values', values: ['2'] },
      } satisfies Record<string, ColumnFilter>,
    };
    expect(stateWords(state, (id) => (id === 'gone' ? undefined : id.toUpperCase()))).toBe('A: 1');
  });
});
