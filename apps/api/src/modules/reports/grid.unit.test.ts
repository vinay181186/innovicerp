import type { ReportColumn } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import { applyGrid } from './grid';

const columns: ReportColumn[] = [{ key: 'v', label: 'Month', type: 'text' }];
const sorted = (values: (string | null)[], dir: 'asc' | 'desc') =>
  applyGrid(
    columns,
    values.map((v) => ({ v })),
    { offset: 0, colFilters: {}, sort: { key: 'v', dir } },
  ).rows.map((r) => r['v']);

describe('report grid sort', () => {
  const months = ['Jan 2027', null, 'Dec 2026', 'Apr 2026'];

  it('sorts months in words by the calendar, blanks last both ways', () => {
    expect(sorted(months, 'asc')).toEqual(['Apr 2026', 'Dec 2026', 'Jan 2027', null]);
    expect(sorted(months, 'desc')).toEqual(['Jan 2027', 'Dec 2026', 'Apr 2026', null]);
  });

  it('sorts other text as before', () => {
    const text = ['JC-10', '', 'jc-9', 'Banding'];
    expect(sorted(text, 'asc')).toEqual(['Banding', 'jc-9', 'JC-10', '']);
    expect(sorted(text, 'desc')).toEqual(['JC-10', 'jc-9', 'Banding', '']);
  });
});
