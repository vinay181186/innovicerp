// ADR-339: the Excel of Customer JWSO Status is the table on screen.
import { type CustomerJwsoLine, type TableLayout, summariseCustomerJwso } from '@innovic/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { cellLook, nodeLook } from '@/ui/data/excel-cell-look';
import { lookSheet } from '@/ui/data/excel-look';
import { groupColumns } from '../components/group-columns';
import { customerJwsoLook } from './excel';
import { groupLines } from './groups';

// excel-look → … → api.ts → env.ts throws without VITE_* vars (CI has none) — same mocks as dept-order.test.ts.
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

function line(jwId: string, over: Partial<CustomerJwsoLine> = {}): CustomerJwsoLine {
  return {
    jwId,
    jwCode: `IN-JW-${jwId}`,
    jwCreatedAt: '2026-12-08T20:00:00.000Z', // 09-12 in India
    jwCreatedByName: null,
    customerName: 'SMS',
    jwLineId: `${jwId}-10`,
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
    rmStatus: 'none',
    rcState: 'none',
    proNos: null,
    jcNos: null,
    jcCount: 0,
    jcQty: 0,
    jcStarted: false,
    completedQty: 0,
    returnedQty: 0,
    clientId: 'c1',
    clientCode: 'CLI-014',
    itemId: 'i1',
    jwStatus: 'open',
    clientPoNo: 'SMS/PO/2274',
    lineRc: null,
    plans: [],
    otherWork: [],
    ...over,
  };
}
const job = (code: string, status: string) => ({
  pro: { id: `p${code}`, code: `PRO-${code}`, status: 'open' as const },
  jc: { id: code, code, status, completedQty: 5 },
});
const bare = line('a');
const planned = line('b', {
  planCount: 1,
  planQty: 20,
  jcCount: 2,
  plans: [
    {
      id: 'PLN-1',
      code: 'PLN-1',
      qty: 20,
      rc: { id: 'rc', code: 'IN-RC-9', status: 'approved' },
      work: [job('JC-1', 'qc_pending'), job('JC-2', 'open')],
    },
  ],
});

type Input = Parameters<typeof customerJwsoLook>[0];
const look = (lines: CustomerJwsoLine[], over: Partial<Input> = {}) => {
  const view = over.view ?? 'item';
  return customerJwsoLook({
    view,
    groups: groupLines(view, lines),
    open: new Set(),
    layout: undefined,
    filter: { status: 'all', pending: 'all' },
    names: {},
    readAt: '2026-12-17T04:50:00.000Z',
    ...over,
  });
};
async function sheetOf(l: ReturnType<typeof look>): Promise<ExcelJS.Worksheet> {
  const wb = new ExcelJS.Workbook();
  lookSheet(l)(wb);
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(await wb.xlsx.writeBuffer());
  return back.worksheets[0]!;
}
/** The values of a row, each merged block once. */
function values(ws: ExcelJS.Worksheet, r: number): unknown[] {
  const out: unknown[] = [];
  ws.getRow(r).eachCell((c) => {
    if (!c.isMerged || c.master === c) out.push(c.value);
  });
  return out;
}
const idsOf = (view: Input['view']) =>
  groupColumns(view, summariseCustomerJwso([]), () => undefined).map((c) => c.id!);
const layoutOf = (order: string[], hidden: string[]): TableLayout =>
  ({
    tableKey: 'x',
    updatedAt: null,
    columns: order.map((columnKey, position) => ({
      columnKey,
      position,
      pinned: false,
      hidden: hidden.includes(columnKey),
    })),
  }) as unknown as TableLayout;

describe('Excel of Customer JWSO Status', () => {
  it.each(['customer', 'jwso', 'item'] as const)('%s: same headings and Total', async (view) => {
    const l = look([bare, planned], { view });
    const ws = await sheetOf(l);
    // Created By is off until the user shows it.
    const shown = groupColumns(view, summariseCustomerJwso([]), () => undefined).filter(
      (c) => !c.hiddenByDefault,
    );
    expect(values(ws, 5)).toEqual(shown.map((c) => nodeLook(c.header).text.trim().toUpperCase()));
    const at = idsOf(view).indexOf('orderQty') + 1;
    expect(ws.getCell(ws.rowCount, at).value).toBe(120);
  });

  it('puts the documents under their row, closed unless open on screen', async () => {
    const ws = await sheetOf(look([bare, planned], { view: 'jwso', open: new Set(['b']) }));
    const rows = Array.from({ length: ws.rowCount - 6 }, (_, i) => ws.getRow(i + 6));
    const main = rows.filter((r) => !r.outlineLevel).map((r) => r.number);
    expect(main).toHaveLength(2);
    const bRow = rows.find((r) => String(r.getCell(2).value) === 'IN-JW-b')!.number;
    for (const r of rows)
      if (r.outlineLevel) expect(r.hidden).toBe(!(r.number > bRow && r.number <= bRow + 3));
    expect(values(ws, bRow + 1)).toContain('PRO NO.');
    expect(values(ws, bRow + 2)).toEqual(
      expect.arrayContaining(['PLN-1', 'PRO-JC-1', 'QC PENDING']),
    );
    // The line's own facts stand once.
    expect([values(ws, bRow + 2)[0], values(ws, bRow + 3)[0]]).toEqual(['10', '']);
  });

  it('writes Created On as the India day', async () => {
    const ws = await sheetOf(look([bare], { view: 'jwso' }));
    const at = idsOf('jwso').indexOf('created_on') + 1;
    expect(ws.getCell(6, at).value).toEqual(new Date('2026-12-09T00:00:00Z'));
  });

  it('says when the figures were read, not when the file was made', () => {
    expect(look([bare]).facts).toContainEqual({ label: 'As on', value: '17-12-2026 10:20 AM' });
  });

  it('follows the hidden and moved columns', async () => {
    const ids = idsOf('customer');
    const order = ['sr_no', 'customer', 'orderQty', 'lines'];
    const rest = ids.filter((id) => !order.includes(id));
    const ws = await sheetOf(
      look([bare], { view: 'customer', layout: layoutOf([...order, ...rest], rest) }),
    );
    expect(values(ws, 5)).toEqual(['SR NO', 'CUSTOMER', 'ORDER QTY', 'LINES']);
  });

  it('keeps every detail column when most main columns are hidden, and takes no rows', async () => {
    const ids = idsOf('item');
    const l = look([planned], { layout: layoutOf(ids, ids.slice(3)) });
    expect(values(await sheetOf(l), 7)).toHaveLength(l.detail!(l.rows[0]!).columns.length);
    expect((await sheetOf(look([]))).rowCount).toBe(6);
  });

  it('carries the status colour and the red pending figure', () => {
    const l = look([bare], { view: 'jwso' });
    const at = (id: string) => {
      const c = l.columns.find((x) => x.id === id)!;
      return cellLook(c.render!(l.rows[0]!, 0), c.className, l.classes!);
    };
    expect(at('jwso_status')).toMatchObject({ text: 'Open', color: '--blue', fill: '--blue3' });
    expect(at('notPlanned')).toMatchObject({ text: '1', color: '--red2', bold: true });
  });
});
