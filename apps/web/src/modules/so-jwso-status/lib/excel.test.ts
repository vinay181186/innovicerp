// ADR-339: the Excel of SO / JWSO Status is the table on screen.
import {
  ORDER_STATUS_FIGURE_KEYS,
  type OrderStatusRow,
  type SoJwsoStatusDay,
  type SoJwsoStatusDayDetail,
  type TableLayout,
} from '@innovic/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { type LookTable, lookSheet } from '@/ui/data/excel-look';
import { daysColumns, orderColumns } from '../components/columns';
import { type DaysRange, buildDayRows } from './days';
import { daysLook, orderLook } from './excel';

// excel-look → … → api.ts → env.ts throws without VITE_* vars (CI has none) — same mocks as dept-order.test.ts.
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

const figures = (n: number) =>
  Object.fromEntries(ORDER_STATUS_FIGURE_KEYS.map((k) => [k, n])) as Pick<
    OrderStatusRow,
    (typeof ORDER_STATUS_FIGURE_KEYS)[number]
  >;
const order = (orderKind: 'SO' | 'JWSO', code: string, n: number): OrderStatusRow => ({
  orderKind,
  orderId: code,
  orderCode: code,
  ...figures(n),
});
const day = (date: string, over: Partial<SoJwsoStatusDay> = {}): SoJwsoStatusDay => ({
  date,
  source: 'saved',
  takenAt: `${date}T18:20:00.000Z`,
  so: { orders: 31, ...figures(125000.5) },
  jwso: { orders: 14, ...figures(0) },
  ...over,
});
const TODAY = '2026-12-17';
const DAYS = [day(TODAY, { source: 'live' }), day('2026-12-16', { jwso: null })];
const range = (over: Partial<DaysRange> = {}): DaysRange => ({
  from: '2026-12-14',
  to: TODAY,
  mode: 'all',
  show: 'all',
  ...over,
});
const days = (over: Partial<DaysRange> = {}, layout?: TableLayout) =>
  daysLook(buildDayRows(DAYS, range(over), TODAY).rows, range(over), layout);

const SO = [order('SO', 'SO-1', 2), order('SO', 'SO-2', 3), order('SO', 'SO-3', 5)];
const DETAIL: SoJwsoStatusDayDetail = {
  date: '2026-12-16',
  today: TODAY,
  source: 'saved',
  takenAt: '2026-12-16T18:20:00.000Z',
  soRows: SO,
  jwsoRows: [order('JWSO', 'IN-JW-1', 1)],
  soTotal: null,
  jwsoTotal: null,
};
const so = (rows: OrderStatusRow[], filterText = '', layout?: TableLayout) =>
  orderLook('SO', DETAIL, 'all', { rows, total: null, filterText }, layout);

const layoutOf = (ids: string[], hidden: string[]): TableLayout =>
  ({
    tableKey: 'x',
    updatedAt: null,
    columns: ids.map((columnKey, position) => ({
      columnKey,
      position,
      pinned: false,
      hidden: hidden.includes(columnKey),
    })),
  }) as unknown as TableLayout;

async function sheetOf<T>(t: LookTable<T, never>): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook();
  lookSheet(t)(wb);
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(await wb.xlsx.writeBuffer());
  return back.worksheets[0]!;
}
const rowOf = (ws: ExcelJS.Worksheet, r: number): unknown[] =>
  (ws.getRow(r).values as unknown[]).slice(1);
const factsOf = (ws: ExcelJS.Worksheet): string =>
  (ws.getCell(2, 1).value as ExcelJS.CellRichTextValue).richText
    .map((t) => t.text)
    .join('')
    .replace(/\s+/g, ' ')
    .trim();

describe('Excel of the days list', () => {
  it('has the headings, rows and filters of the screen, with no Total row', async () => {
    const ws = await sheetOf(days());
    expect(rowOf(ws, 4)).toEqual(daysColumns().map((c) => String(c.header).toUpperCase()));
    expect(ws.rowCount).toBe(8);
    expect(factsOf(ws)).toBe('From 14-12-2026 To 17-12-2026 Days Every day Show All');
    expect([1, 2, 3, 4].map((c) => ws.getCell(6, c).value)).toEqual(['', 'JWSO', 14, 0]);
    expect(ws.getCell(5, 4).value).toBe(125000.5);
  });

  it('marks today Live, with a space before it, and the date as a link', async () => {
    const ws = await sheetOf(days());
    const runs = (ws.getCell('A5').value as ExcelJS.CellRichTextValue).richText;
    expect(runs.map((t) => t.text)).toEqual(['17-12-2026 Thu', ' Live']);
    expect(days().columns[0]!.className).toBe('dt-open');
    expect(ws.getCell('A7').value).toBe('16-12-2026 Wed');
    expect(ws.getCell('A7').font.bold).toBe(true);
  });

  it('writes "—" where no copy was saved, never 0', async () => {
    const ws = await sheetOf(days());
    expect(new Set(rowOf(ws, 8).slice(2))).toEqual(new Set(['—']));
  });

  it('draws the dark line after each day, also when Show picks one kind', async () => {
    const lines = (ws: ExcelJS.Worksheet) =>
      Array.from({ length: ws.rowCount - 4 }, (_, i) => ws.getCell(i + 5, 1).border.bottom?.style);
    expect(lines(await sheetOf(days()))).toEqual(['thin', 'medium', 'thin', 'medium']);
    expect(lines(await sheetOf(days({ show: 'SO' })))).toEqual(['medium', 'medium']);
  });

  it('Week end only keeps the newest day of the week', async () => {
    const ws = await sheetOf(days({ mode: 'weekEnd' }));
    expect(ws.rowCount).toBe(6);
    expect(factsOf(ws)).toContain('Days Week end only');
  });

  it('follows the hidden and moved columns', async () => {
    const ids = daysColumns().map((c) => c.id!);
    const moved = ['date', 'orders', 'type', ...ids.slice(3)];
    const ws = await sheetOf(days({}, layoutOf(moved, ids.slice(3))));
    expect(rowOf(ws, 4)).toEqual(['DATE', 'ORDERS', 'TYPE']);
  });
});

describe('Excel of one day', () => {
  it('has the headings of the screen and a Total row', async () => {
    const ws = await sheetOf(so(SO));
    expect(ws.name).toBe('SO');
    expect(rowOf(ws, 4)).toEqual(orderColumns('SO No.').map((c) => String(c.header).toUpperCase()));
    expect([1, 2, 3].map((c) => ws.getCell(5, c).value)).toEqual([1, 'SO-1', 2]);
    expect([1, 3].map((c) => ws.getCell(8, c).value)).toEqual(['Total', 10]);
    expect(factsOf(ws)).toBe('Date 16-12-2026 Wed Saved at 11:50 PM Show All 3 SOs');
  });

  it('a filtered table: its rows, their Total and the filter in words', async () => {
    const ws = await sheetOf(so(SO.slice(1), 'SO No. contains 2'));
    expect(ws.getCell(7, 3).value).toBe(8);
    expect(factsOf(ws)).toContain('Filter SO No. contains 2 2 of 3 SOs');
  });

  it('an emptied table has headings only', async () => {
    expect((await sheetOf(so([], 'x'))).rowCount).toBe(4);
  });

  it('follows the hidden columns and keeps "Total" in the first one', async () => {
    const ids = orderColumns('SO No.').map((c) => c.id!);
    const ws = await sheetOf(so(SO, '', layoutOf(ids, ids.slice(3))));
    expect(rowOf(ws, 4)).toHaveLength(3);
    expect(ws.getCell(8, 1).value).toBe('Total');
  });

  it('names the JWSO sheet and counts one JWSO', async () => {
    const t = orderLook(
      'JWSO',
      DETAIL,
      'JWSO',
      { rows: DETAIL.jwsoRows, total: null, filterText: '' },
      null,
    );
    const ws = await sheetOf(t);
    expect([ws.name, ws.getCell(4, 2).value]).toEqual(['JWSO', 'JWSO NO.']);
    expect(factsOf(ws)).toContain('Show JWSO 1 JWSO');
  });
});
