// ADR-336 — the day page's PDF and Excel hold the rows and columns on screen.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ api: {} }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import type { DataTableColumn } from '@/ui/data';
import { reportSheetHtml } from '@/lib/print/report-sheet';
import { type DayLinesShown, dayLinesReport, dayLinesSheet, shownColumns } from './export';

interface R {
  item: string;
  customer: string | null;
  qty: number;
}
const COLS: DataTableColumn<R>[] = [
  { id: 'sr_no', header: 'Sr No', render: (_r, i) => i + 1 },
  { id: 'item_code', header: 'Item Code', kind: 'code', render: (r) => r.item },
  { id: 'customer', header: 'Customer', kind: 'text', filterValue: (r) => r.customer ?? '' },
  { id: 'plan_nos', header: 'Plan No.', kind: 'text', render: () => 'P' },
  {
    id: 'qty',
    header: 'Order Qty',
    kind: 'num',
    render: (r) => r.qty,
    exportValue: (r) => r.qty,
    total: (rows) => rows.reduce((n, r) => n + r.qty, 0),
  },
];
const shown = (rows: R[]): DayLinesShown<R> => ({
  date: '2026-12-15',
  sub: `${rows.length} of 173 lines · Customer: SMS <India>`,
  columns: shownColumns(COLS, ['plan_nos'], null),
  rows,
  textOf: { item_code: (r) => (r.item ? `${r.item}/A` : '—') },
  print: {
    filters: [{ label: 'Column filters', value: 'Customer: SMS <India>' }],
    count: `${rows.length} of 173 lines`,
    bandOf: { item_code: 'Order', qty: 'Order' },
    isShort: () => false,
    jwso: (r) => ({ id: r.item, code: `JW-${r.item}` }),
  },
});
const ROWS: R[] = [
  { item: '149', customer: 'SMS India', qty: 3 },
  { item: '', customer: null, qty: 2.5 },
];

describe('day lines as shown', () => {
  it('Excel: visible columns, given rows, total of those rows, blanks not dashes', () => {
    const s = dayLinesSheet(shown(ROWS));
    expect(s.header).toEqual(['Sr No', 'Item Code', 'Customer', 'Order Qty']);
    expect(s.rows).toEqual([
      [1, '149/A', 'SMS India', 3],
      [2, null, null, 2.5],
      ['Total', null, null, 5.5],
    ]);
    expect(s.title).toEqual(['JWSO lines on 15-12-2026', '2 of 173 lines · Customer: SMS <India>']);
  });

  it('a fraction and a big qty read as on screen', () => {
    const d = shown([{ item: '1', customer: 'A', qty: 2.3 - 1.1 + 125000 }]);
    expect(dayLinesSheet(d).rows[0]?.[3]).toBe(125001.2);
    expect(reportSheetHtml(dayLinesReport(d), null)).toContain('1,25,001.2<');
  });

  it('PDF: same rows under customer and JWSO, a total each, filter words escaped', () => {
    document.body.innerHTML = reportSheetHtml(dayLinesReport(shown(ROWS)), null);
    const cells = (sel: string): string[][] =>
      [...document.querySelectorAll(sel)].map((r) =>
        [...r.querySelectorAll('td')].map((c) => c.textContent ?? ''),
      );
    expect(document.querySelector('.sheet')?.hasAttribute('data-landscape')).toBe(true);
    expect(cells('tr.hd')).toEqual([['Item Code', 'Order Qty']]);
    expect(cells('tr.part')).toEqual([['SMS India'], ['—']]);
    expect(cells('tr.doc-hd')).toEqual([['JW-149'], ['JW-']]);
    expect(cells('tbody tr:not([class])')).toEqual([
      ['149/A', '3'],
      ['—', '2.5'],
    ]);
    expect(cells('tr.tot')).toEqual([
      ['Total — SMS India', '3'],
      ['Total — —', '2.5'],
      ['Grand Total', '5.5'],
    ]);
    expect(document.querySelector('.rp-meta')?.textContent).toContain('SMS <India>');
  });
});
