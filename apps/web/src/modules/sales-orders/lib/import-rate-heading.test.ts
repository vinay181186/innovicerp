// ADR-302 — the line import reads 'Unit Value (Basic)' and still reads an old 'Rate' sheet.
import * as XLSX from 'xlsx';
import { describe, expect, it, vi } from 'vitest';
import { parseJwLineFile } from '@/modules/job-work-orders/lib/import-export';
import { parseSoLineFile } from './import-export';

vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

function sheet(head: string[], row: unknown[]): File {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([head, row]), 'Lines');
  const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  // jsdom's File has no arrayBuffer(); the parsers only call that.
  return { name: 'lines.xlsx', arrayBuffer: () => Promise.resolve(buf) } as unknown as File;
}
const base = ['Item Code', 'POL', 'Order Qty'];
const vals = ['ITM-001', '1', 2];

describe.each([
  ['SO', parseSoLineFile],
  ['JW', parseJwLineFile],
] as const)('%s line import — rate heading', (_name, parse) => {
  it('reads Unit Value (Basic)', async () => {
    const { rows } = await parse(sheet([...base, 'Unit Value (Basic)'], [...vals, 90000]));
    expect(rows[0]?.rate).toBe(90000);
  });
  it('still reads an old Rate sheet', async () => {
    const { rows } = await parse(sheet([...base, 'Rate'], [...vals, 250]));
    expect(rows[0]?.rate).toBe(250);
  });
  it('prefers Unit Value (Basic) when both are there', async () => {
    const { rows } = await parse(sheet([...base, 'Rate', 'Unit Value (Basic)'], [...vals, 1, 2]));
    expect(rows[0]?.rate).toBe(2);
  });
  it('blank value imports as 0 and is named', async () => {
    const { rows, warnings } = await parse(sheet([...base, 'Unit Value (Basic)'], [...vals, '']));
    expect(rows[0]?.rate).toBe(0);
    expect(warnings[0]).toMatch(/Row 2: .*blank/);
  });
  // 2026-11-30 — owner's sheet headed "Unit Price" imported every line at 0.
  it.each([
    'Unit Price',
    'Price',
    'Unit Rate',
    'unit price',
    ' Unit Value (Basic) ',
    'UNIT VALUE (BASIC)',
  ])('reads a "%s" heading', async (h) => {
    const { rows, warnings } = await parse(sheet([...base, h], [...vals, 250]));
    expect(rows[0]?.rate).toBe(250);
    expect(warnings).toEqual([]);
  });
  it.each([
    ['1,250.00', 1250],
    ['₹ 1,250', 1250],
    ['Rs. 99.5', 99.5],
    ['INR 10', 10],
    ['35.50', 35.5],
    [35.5, 35.5],
  ])('reads a %s cell as %s', async (cell, want) => {
    const { rows, warnings } = await parse(sheet([...base, 'Unit Value (Basic)'], [...vals, cell]));
    expect(rows[0]?.rate).toBe(want);
    expect(warnings).toEqual([]);
  });
  it.each(['abc', -5, '-5'])('a %s cell imports as 0 and is named', async (cell) => {
    const { rows, warnings } = await parse(sheet([...base, 'Unit Value (Basic)'], [...vals, cell]));
    expect(rows[0]?.rate).toBe(0);
    expect(warnings[0]).toMatch(/Row 2: .*not a price/);
  });
  it('a sheet with no price column says so once', async () => {
    const { rows, warnings } = await parse(sheet([...base, 'Remarks'], [...vals, 'x']));
    expect(rows[0]?.rate).toBe(0);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/No price column/);
  });
});
