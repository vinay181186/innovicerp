// ADR-354: print and Excel of the Sales Reports hold the rows and totals on
// screen, and no price when it is hidden.
import { type SalesReportRow, filterSalesReport, totalSalesReport } from '@innovic/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
import { nodeLook } from '@/ui/data/excel-cell-look';

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/env', () => ({ env: {} }));
const { lookSheet } = await import('@/ui/data/excel-look');
const { salesReportSearchSchema } = await import('../components/sales-report-screen');
const { salesReportFileName, salesReportLook, salesReportSheet } = await import('./export');
type View = Parameters<typeof salesReportSheet>[0];

const row = (over: Partial<SalesReportRow> = {}): SalesReportRow => ({
  lineId: 'l1',
  orderId: 'o1',
  orderCode: 'IN-JW-00008',
  orderDate: '2026-06-01',
  customerId: 'c1',
  customerName: 'Elecon',
  clientPoLineNo: '10',
  itemCode: 'FC01/0',
  itemName: 'Bearing Bush',
  lineStatus: 'open',
  plannedEndDate: '2026-10-29',
  proTargetDate: '2026-12-09',
  customerDeliveryDate: '2026-06-25',
  orderQty: 100,
  planQty: 60,
  proClosedQty: 20,
  partsOnly: false,
  unitPrice: 1234.5,
  pros: [{ id: 'p1', code: 'IN-PRO-1', status: 'partially_closed', orderQty: 60, closedQty: 20 }],
  ...over,
});
const ROWS = [
  row(),
  row({
    lineId: 'l2',
    plannedEndDate: '2026-12-20',
    proTargetDate: null,
    customerDeliveryDate: null,
    planQty: 2.5,
    proClosedQty: 0,
    partsOnly: false,
    unitPrice: 777,
    pros: [],
  }),
];
const view = (over: Partial<View> = {}): View => ({
  kind: 'JWSO',
  rows: ROWS,
  filter: { period: 'this_week', pro: 'pending' },
  columnFilter: '',
  priceVisible: true,
  showPrice: true,
  today: '2026-12-25',
  ...over,
});
const HIDDEN: Partial<View>[] = [{ showPrice: false }, { showPrice: false, priceVisible: false }];

/** The print's columns with the cell of row `i` and the total under each. */
function printed(v: View, i = 0) {
  const sec = salesReportSheet(v).sections[0]!;
  const cells = sec.parts[0]!.blocks[0]!.lines[i]![0]!;
  return new Map(
    sec.columns.map((c, at) => [c.label, { ...cells[at]!, total: sec.total!.cells[at] }]),
  );
}

describe('print of the Sales Report', () => {
  it.each([true, false])('every row and the Total fill every column (price %s)', (showPrice) => {
    const sec = salesReportSheet(view({ showPrice })).sections[0]!;
    const lines = sec.parts[0]!.blocks[0]!.lines;
    expect(sec.columns).toHaveLength(showPrice ? 19 : 17);
    expect(lines).toHaveLength(ROWS.length);
    for (const l of lines) for (const r of l) expect(r).toHaveLength(sec.columns.length);
    expect(sec.total!.cells).toHaveLength(sec.columns.length);
  });

  it('the Total is totalSalesReport of the same rows', () => {
    const t = totalSalesReport(ROWS);
    const p = printed(view());
    expect(t.totalPrice).toBe(201150);
    expect(p.get('Plan Qty')?.total).toBe(String(t.planQty));
    expect(p.get('PRO Closed Qty')?.total).toBe(String(t.proClosedQty));
    expect(p.get('Pending Qty')?.total).toBe(String(t.pendingQty));
    expect(p.get('Total Price')?.total).toBe('2,01,150.00');
  });

  it('the Customer Delivery Date comes first; a later Planned End Date is bold', () => {
    const labels = [...printed(view()).keys()];
    expect(labels.indexOf('Planned End Date')).toBe(labels.indexOf('Customer Delivery Date') + 1);
    expect(printed(view()).get('Planned End Date')).toMatchObject({
      text: '29-10-2026',
      bold: true,
    });
    expect(printed(view(), 1).get('Planned End Date')?.bold).toBe(false);
  });

  it('the PRO Target Date, Month and Week No. follow the Planned End Date; no PRO = a dash', () => {
    const NEW = ['PRO Target Date', 'Month', 'Week No.'];
    const labels = [...printed(view()).keys()];
    const at = labels.indexOf('Planned End Date') + 1;
    expect(labels.slice(at, at + 3)).toEqual(NEW);
    expect(NEW.map((l) => printed(view()).get(l)?.text)).toEqual(['09-12-2026', 'Dec 2026', 'W2']);
    expect(NEW.map((l) => printed(view(), 1).get(l)?.text)).toEqual(['—', '—', '—']);
  });

  it.each(HIDDEN)('holds no price when it is hidden: %o', (over) => {
    const text = JSON.stringify(salesReportSheet(view(over)));
    expect(text).not.toMatch(/Unit Price|Total Price|1,234|777|1,23,450|2,01,150|₹/);
  });

  it('names every active filter', () => {
    const v = view({
      filter: { period: 'next_week', pro: 'all', customer: 'c1', search: ' bush ' },
      customerName: 'Elecon',
      columnFilter: 'POL: 10',
    });
    expect(salesReportSheet(v).filters.map((f) => `${f.label}: ${f.value}`)).toEqual([
      'Customer: Elecon',
      'Period: Next Week',
      'Planned End Date: 27-12-2026 to 02-01-2027',
      'PRO Status: All',
      'Price: With Price',
      'Search: bush',
      'Column filter: POL: 10',
      'As on: 25-12-2026',
    ]);
  });

  it('a month replaces the period and its dates; a week alone stays inside the period', () => {
    const words = (filter: View['filter']): string[] =>
      salesReportSheet(view({ filter })).filters.map((f) => `${f.label}: ${f.value}`);
    expect(words({ period: 'this_week', pro: 'all', month: '2026-12', week: 'W2' })).toEqual([
      'Customer: All',
      'PRO Target Month: Dec 2026',
      'Week: W2 (8-14)',
      'PRO Status: All',
      'Price: With Price',
      'As on: 25-12-2026',
    ]);
    expect(words({ period: 'this_week', pro: 'all', week: 'W5' }).slice(1, 4)).toEqual([
      'Period: Current Week',
      'Planned End Date: up to 26-12-2026',
      'Week: W5 (29-31)',
    ]);
  });
});

describe('Excel of the Sales Report', () => {
  const look = (over: Partial<View> = {}) =>
    salesReportLook(view(over), undefined, '2026-12-25T04:50:00.000Z');
  const heads = (l: ReturnType<typeof look>): string[] =>
    l.columns.map((c) => nodeLook(c.header).text);

  it.each([true, false])(
    'has the columns, rows and totals of the print (price %s)',
    (showPrice) => {
      const l = look({ showPrice });
      const p = printed(view({ showPrice }));
      expect(heads(l)).toEqual([...p.keys()]);
      expect(l.rows).toEqual(ROWS);
      for (const [i, c] of l.columns.entries()) {
        const total = typeof c.total === 'function' ? c.total([...l.rows]) : (c.total ?? '');
        expect(total).toBe(p.get(heads(l)[i]!)?.total);
      }
    },
  );

  it('the file keeps the Month as words and the PRO Target Date as a date', async () => {
    const wb = new ExcelJS.Workbook();
    lookSheet(look())(wb);
    const cells: unknown[] = [];
    wb.worksheets[0]!.eachRow((r) => r.eachCell((c) => cells.push(c.value)));
    expect(cells).toContain('Dec 2026');
    expect(cells).toContain('W2');
    expect(cells).toContainEqual(new Date('2026-12-09T00:00:00Z'));
  });

  it.each(HIDDEN)('holds no price when it is hidden: %o', (over) => {
    const l = look(over);
    const cells = l.columns.flatMap((c) => l.rows.map((r, i) => nodeLook(c.render?.(r, i)).text));
    expect([...heads(l), ...cells].join('|')).not.toMatch(/Price|1,234|777|2,01,150/);
  });
});

describe('PRO Target Month and Week filters', () => {
  it('Dec 2026 + W2 holds only the lines with a PRO Target Date of 8 to 14 Dec', () => {
    const days = ['2026-12-07', '2026-12-08', '2026-12-14', '2026-12-15', '2027-01-09', null];
    const rows = days.map((d) => row({ lineId: String(d), proTargetDate: d }));
    const f = { period: 'this_week', pro: 'all', month: '2026-12', week: 'W2' } as const;
    expect(filterSalesReport(rows, f, '2026-12-25').map((r) => r.proTargetDate)).toEqual([
      '2026-12-08',
      '2026-12-14',
    ]);
  });

  it('a bad month or week in the address is dropped', () => {
    const good = { month: '2026-12', week: 'W2' };
    expect(salesReportSearchSchema.parse(good)).toMatchObject(good);
    for (const month of ['2026-13', '2026-00', 'Dec 2026', '2026-12-01', 202612]) {
      const read = salesReportSearchSchema.parse({ month, week: 'W6' });
      expect([read.month, read.week]).toEqual([undefined, undefined]);
    }
  });
});

describe('file name of the Sales Report', () => {
  const open = { period: 'this_week', pro: 'open_none' } as const;
  it.each<[string, Partial<View>]>([
    ['Current Week', { filter: open }],
    ['Current Week - No Price', { filter: open, showPrice: false }],
    // No price right: the name does not mention price.
    ['Current Week', { filter: open, showPrice: false, priceVisible: false }],
    ['Current Week - All PRO Status', { filter: { ...open, pro: 'all' } }],
    [
      'Elecon - Next Month',
      {
        filter: { ...open, period: 'next_month', customer: 'c1' },
        customerName: 'Elecon Engineering Co.Ltd.',
      },
    ],
    ['Dec 2026 - W2', { filter: { ...open, month: '2026-12', week: 'W2' } }],
    ['Current Week - W2', { filter: { ...open, week: 'W2' } }],
    ['28-12 to 02-01', { filter: { ...open, period: 'next_week', from: '2026-12-28' } }],
  ])('%s', (words, over) => {
    const name = `JWSO Sales Report - ${words} - 25-12-2026`;
    expect(salesReportFileName(view(over))).toBe(name);
    expect(salesReportSheet(view(over)).fileName).toBe(name);
  });
});
