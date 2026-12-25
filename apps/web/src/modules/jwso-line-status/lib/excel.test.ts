// ADR-339: the Excel of the JWSO lines page is the table on screen.
import {
  type JwsoLineRow,
  type TableLayout,
  pctSummary,
  summariseJwsoLines,
} from '@innovic/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { nodeLook } from '@/ui/data/excel-cell-look';
import { lookSheet } from '@/ui/data/excel-look';
import { LINE_COLUMN_BLOCKS, LINE_TRAIL_COLUMNS, lineColumns } from '../components/columns';
import { headBand } from './days';
import { type DayLook, type DaysLook, dayLook, daysLooks } from './excel';

// excel-look → … → api.ts → env.ts throws without VITE_* vars (CI has none) — same mocks as dept-order.test.ts.
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

const row = (over: Partial<JwsoLineRow>): JwsoLineRow => ({
  jwId: 'a',
  jwCode: 'IN-JW-1',
  jwCreatedAt: '2026-12-09T06:00:00.000Z',
  jwCreatedByName: null,
  customerName: 'SMS',
  jwLineId: 'a-1',
  lineNo: 1,
  clientPoLineNo: '10',
  itemCode: 'SMS-4402',
  drawingRev: 'A',
  partName: 'Bearing Housing',
  orderQty: 60,
  planNos: null,
  planCount: 0,
  planQty: 0,
  rmReceivedQty: 0,
  rmStatus: 'not_done',
  rcState: 'none',
  proNos: null,
  jcNos: null,
  jcCount: 0,
  jcQty: 0,
  jcStarted: false,
  completedQty: 0,
  returnedQty: 0,
  ...over,
});
const columns = lineColumns();
const look = (over: Partial<DayLook> = {}) =>
  dayLook({
    date: '2026-12-17',
    columns,
    band: headBand(0, LINE_COLUMN_BLOCKS, LINE_TRAIL_COLUMNS),
    defaultHidden: ['plan_nos', 'created_by'],
    layout: undefined,
    rows: [row({}), row({ jwLineId: 'a-2', orderQty: 2.5, clientPoLineNo: null, partName: null })],
    filters: [{ label: 'Stage', value: 'All' }],
    count: '2 of 3 lines',
    readAt: '2026-12-17T06:00:00.000Z',
    ...over,
  });
async function sheetOf(l: ReturnType<typeof look>): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook();
  lookSheet(l)(wb);
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(await wb.xlsx.writeBuffer());
  return back.worksheets[0]!;
}
const at = (l: ReturnType<typeof look>, id: string): number =>
  l.columns.findIndex((c) => c.id === id) + 1;

describe('Excel of one day of JWSO lines', () => {
  it('has the band, the headings, the Total and the orange short heads', async () => {
    const l = look();
    const ws = await sheetOf(l);
    expect(l.columns.map((c, i) => ws.getCell(5, i + 1).value)).toEqual(
      l.columns.map((c) => nodeLook(c.header).text.trim().toUpperCase()),
    );
    expect(ws.getCell(4, 1).value).toBe('ORDER');
    expect(ws.getCell(4, at(l, 'rm_status')).master.value).toBe('CUSTOMER RM');
    expect([ws.getCell(8, 1).value, ws.getCell(8, at(l, 'order_qty')).value]).toEqual([
      'Total',
      62.5,
    ]);
    expect(l.classes?.['jls-short']).toEqual({ color: '--orange2' });
    expect(l.columns[at(l, 'balance_qty') - 1]?.headClassName).toContain('jls-short');
    expect(ws.getCell(6, at(l, 'stage')).value).toBe('NOT PLANNED');
    expect(l.facts.at(-2)).toEqual({ label: 'As on', value: '17-12-2026 11:30 AM' });
    // A past day holds saved figures: no time of today on them.
    expect(look({ readAt: null }).facts.map((f) => f.label)).not.toContain('As on');
  });

  it('follows the moved and hidden columns, each under its own band', async () => {
    const order = ['sr_no', 'so_no', 'created_on', 'client_po_line_no', 'item_code', 'item_name'];
    const all = [...order, 'balance_qty', 'customer'];
    const rest = columns.map((c) => c.id!).filter((id) => !all.includes(id));
    const layout = {
      columns: [...all, ...rest].map((columnKey, position) => ({
        columnKey,
        position,
        pinned: false,
        hidden: rest.includes(columnKey),
      })),
    } as unknown as TableLayout;
    const l = look({ layout });
    expect(l.columns.map((c) => c.id)).toEqual(all);
    expect(l.band?.map((b) => b?.label).slice(5)).toEqual(['ORDER', 'PRODUCTION', 'ORDER']);
    expect((await sheetOf(l)).getCell(6, 7).value).toBe(60);
  });
});

describe('Excel of the days page', () => {
  const days = ['2026-12-17', '2026-12-16'].map((date) => ({
    date,
    ...summariseJwsoLines([row({ completedQty: 15, planCount: 1, planQty: 60 })]),
  }));
  const sheets = async (range: Partial<DaysLook['range']>, over: Partial<DaysLook> = {}) => {
    const wb = new ExcelJS.Workbook();
    const draw = daysLooks({
      range: { from: '2026-12-03', to: '2026-12-17', table: 'line', summary: false, ...range },
      days,
      pct: { date: days[0]!.date, ...pctSummary(days[0]!) },
      layoutOf: () => undefined,
      readAt: null,
      ...over,
    });
    for (const d of draw) d(wb);
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(await wb.xlsx.writeBuffer());
    return back.worksheets;
  };

  it('has one sheet per table picked, newest day first in bold, no Total row', async () => {
    expect((await sheets({})).map((w) => w.name)).toEqual(['Line-wise']);
    expect((await sheets({ table: 'qty' })).map((w) => w.name)).toEqual(['Qty-wise']);
    const both = await sheets({ table: 'both' });
    expect(both.map((w) => w.name)).toEqual(['Line-wise', 'Qty-wise']);
    const ws = both[0]!;
    expect(ws.rowCount).toBe(7);
    expect([ws.getCell('B6').value, ws.getCell('B7').value]).toEqual([
      new Date('2026-12-17T00:00:00Z'),
      new Date('2026-12-16T00:00:00Z'),
    ]);
    expect([ws.getCell('C6').font.bold, ws.getCell('C7').font.bold ?? false]).toEqual([
      true,
      false,
    ]);
    expect(ws.getCell('C4').value).toBe('ORDER');
  });

  it('has the two % panels when % Summary is on', async () => {
    const [lines, qty] = await sheets({ summary: true });
    expect([lines!.name, qty!.name]).toEqual(['% Summary Lines', '% Summary Qty']);
    expect([lines!.getCell('A4').value, lines!.getCell('C4').value]).toEqual([
      'LINES HEAD',
      '% OF TOTAL LINES',
    ]);
    const rows = pctSummary(days[0]!).qty;
    expect(rows.map((_r, i) => qty!.getCell(i + 5, 1).value)).toEqual(rows.map((r) => r.label));
    expect(rows.map((_r, i) => qty!.getCell(i + 5, 3).value)).toEqual(
      rows.map((r) => Number((Number(r.pct.toFixed(1)) / 100).toFixed(6))),
    );
  });
});
