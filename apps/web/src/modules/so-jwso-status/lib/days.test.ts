import type { SoJwsoStatusDay } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import { type DaysRange, buildDayRows, dateWithDay, fetchFrom, resolveRange } from './days';

// Week 48: Sat 28-11, Sun 29-11. Week 49: Mon 30-11 … Thu 03-12 (today, live).
const day = (
  date: string,
  source: SoJwsoStatusDay['source'] = 'saved',
  orders = 1,
): SoJwsoStatusDay =>
  ({
    date,
    source,
    takenAt: null,
    so: source === 'none' ? null : { orders },
    jwso: source === 'none' ? null : { orders: 2 },
  }) as SoJwsoStatusDay;
const range = (p: Partial<DaysRange>): DaysRange => ({
  from: '2026-11-26',
  to: '2026-12-03',
  mode: 'all',
  show: 'all',
  ...p,
});
const TODAY = '2026-12-03';
const dates = (rows: { date: string; first: boolean }[]) =>
  rows.filter((r) => r.first).map((r) => r.date);

describe('buildDayRows (owner 03-12-2026)', () => {
  it('All: SO then JWSO a day, date on the first row, dark line after the last', () => {
    const { rows, dayCount } = buildDayRows(
      [day('2026-12-02'), day('2026-12-03', 'live')],
      range({}),
      TODAY,
    );
    expect(dayCount).toBe(2);
    expect(
      rows.map((r) => `${r.date.slice(8)}${r.kind}${r.first ? '^' : ''}${r.last ? '_' : ''}`),
    ).toEqual(['03SO^', '03JWSO_', '02SO^', '02JWSO_']);
    expect(rows[0]?.live).toBe(true);
    expect(rows[2]?.live).toBe(false);
  });

  it('Show JWSO: one row a day, both first and last', () => {
    const { rows } = buildDayRows([day('2026-12-02')], range({ show: 'JWSO' }), TODAY);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.first && rows[0]?.last && rows[0]?.kind === 'JWSO').toBe(true);
    expect(rows[0]?.summary?.orders).toBe(2);
  });

  it('starts where the data starts: no "no copy saved" rows, no days to come', () => {
    const { rows, dayCount } = buildDayRows(
      [day('2026-11-26', 'none'), day('2026-11-27'), day('2026-12-03', 'live')],
      range({}),
      TODAY,
    );
    expect(dayCount).toBe(2);
    expect(dates(rows)).toEqual(['2026-12-03', '2026-11-27']);
    expect(rows.every((r) => r.summary !== null)).toBe(true);
  });

  it('Sunday with the same figures as Saturday (no entries) is left out', () => {
    const { rows } = buildDayRows(
      [day('2026-11-28'), day('2026-11-29'), day('2026-11-30')],
      range({}),
      TODAY,
    );
    expect(dates(rows)).toEqual(['2026-11-30', '2026-11-28']);
  });

  it('Sunday whose figures changed from Saturday (entries made) is shown', () => {
    const { rows } = buildDayRows(
      [day('2026-11-28', 'saved', 1), day('2026-11-29', 'saved', 2)],
      range({}),
      TODAY,
    );
    expect(dates(rows)).toEqual(['2026-11-29', '2026-11-28']);
  });

  it('Sunday kept when Saturday is not loaded or has no copy (nothing to compare)', () => {
    const a = buildDayRows([day('2026-11-29')], range({ from: '2026-11-29' }), TODAY);
    expect(dates(a.rows)).toEqual(['2026-11-29']);
    const b = buildDayRows([day('2026-11-28', 'none'), day('2026-11-29')], range({}), TODAY);
    expect(dates(b.rows)).toEqual(['2026-11-29']);
  });

  it('Sunday that is today always shows', () => {
    const { rows } = buildDayRows(
      [day('2026-11-28'), day('2026-11-29', 'live')],
      range({ to: '2026-11-29' }),
      '2026-11-29',
    );
    expect(dates(rows)).toEqual(['2026-11-29', '2026-11-28']);
  });

  it('Week end only: the newest shown day of each week (a hidden Sunday gives way to Saturday)', () => {
    const { rows, dayCount } = buildDayRows(
      [
        day('2026-11-27'),
        day('2026-11-28'),
        day('2026-11-29'),
        day('2026-12-02'),
        day('2026-12-03', 'live'),
      ],
      range({ mode: 'weekEnd', show: 'SO' }),
      TODAY,
    );
    expect(dayCount).toBe(2);
    expect(rows.map((r) => r.date)).toEqual(['2026-12-03', '2026-11-28']);
  });
});

describe('fetchFrom (Sunday on From still has its Saturday)', () => {
  it('asks for the day before From, and the list still starts at From', () => {
    const r = range({ from: '2026-11-29' });
    expect(fetchFrom(r)).toBe('2026-11-28');
    const { rows } = buildDayRows(
      [day('2026-11-28'), day('2026-11-29'), day('2026-11-30')],
      r,
      TODAY,
    );
    expect(dates(rows)).toEqual(['2026-11-30']);
  });
  it('stays at From when one more day would pass the 92-day limit', () => {
    expect(fetchFrom(range({ from: '2026-09-03', to: '2026-12-03' }))).toBe('2026-09-03');
  });
});

describe('resolveRange / dateWithDay', () => {
  it('an unknown or missing Show is All', () => {
    expect(resolveRange({}, '2026-11-28').show).toBe('all');
    expect(resolveRange({ show: 'SO' }, '2026-11-28').show).toBe('SO');
  });
  it('"23-11-2026 Mon"', () => {
    expect(dateWithDay('2026-11-23')).toBe('23-11-2026 Mon');
  });
});
