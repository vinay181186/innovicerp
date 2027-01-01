import { describe, expect, it } from 'vitest';
import {
  filterSalesReport,
  monthWordsNo,
  salesMonthLabel,
  salesMonthsOf,
  salesOverdueDays,
  salesPendingQty,
  salesPeriodRange,
  salesPlannedLate,
  salesProState,
  salesReportQuerySchema,
  salesReportRowSchema,
  salesWeek,
  totalSalesReport,
  type SalesReportFilter,
  type SalesReportRow,
} from './sales-report';

const TODAY = '2026-12-25'; // a Friday
const uid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const row = (over: Partial<SalesReportRow> = {}): SalesReportRow => ({
  lineId: uid(1),
  orderId: uid(2),
  orderCode: 'IN-JW-00033',
  orderDate: '2026-09-15',
  customerId: uid(3),
  customerName: 'SMS India Private Limited',
  clientPoLineNo: '1',
  itemCode: '11191570/D',
  itemName: 'Bearing Housing',
  lineStatus: 'open',
  plannedEndDate: '2026-12-10',
  proTargetDate: '2026-12-15',
  customerDeliveryDate: '2026-10-30',
  orderQty: 108,
  planQty: 108,
  proClosedQty: 45,
  partsOnly: false,
  unitPrice: 17100,
  pros: [
    { id: uid(9), code: 'IN-PRO-1', status: 'partially_closed', orderQty: 108, closedQty: 45 },
  ],
  ...over,
});
const pro = (status: 'open' | 'closed' | 'short_closed', closedQty = 0) => ({
  id: uid(9),
  code: 'IN-PRO-1',
  status,
  orderQty: 108,
  closedQty,
});
const f = (over: Partial<SalesReportFilter> = {}): SalesReportFilter => ({
  period: 'this_week',
  pro: 'pending',
  ...over,
});

describe('salesPeriodRange', () => {
  it('Current Week is everything up to Saturday', () => {
    expect(salesPeriodRange('this_week', TODAY)).toEqual({ from: null, to: '2026-12-26' });
    expect(salesPeriodRange('this_week', '2026-12-26')?.to).toBe('2026-12-26');
    expect(salesPeriodRange('this_week', '2026-12-27')?.to).toBe('2027-01-02');
  });
  it('Next Week is Sunday to Saturday, across the year end', () => {
    expect(salesPeriodRange('next_week', TODAY)).toEqual({ from: '2026-12-27', to: '2027-01-02' });
  });
  it('months follow the calendar, across the year end and February', () => {
    expect(salesPeriodRange('this_month', TODAY)).toEqual({ from: null, to: '2026-12-31' });
    expect(salesPeriodRange('next_month', TODAY)).toEqual({ from: '2027-01-01', to: '2027-01-31' });
    expect(salesPeriodRange('next_month', '2027-01-31')).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
    });
  });
});

describe('one line', () => {
  it('works out pending, overdue and planned late', () => {
    expect(salesPendingQty(row())).toBe(63);
    expect(salesOverdueDays(row(), TODAY)).toBe(15);
    expect(salesOverdueDays(row({ plannedEndDate: '2026-12-26' }), TODAY)).toBe(0);
    expect(salesOverdueDays(row({ plannedEndDate: null }), TODAY)).toBeNull();
    expect(salesPlannedLate(row())).toBe(true);
    expect(salesPlannedLate(row({ customerDeliveryDate: null }))).toBe(false);
    expect(salesPlannedLate(row({ customerDeliveryDate: '2026-12-10' }))).toBe(false);
  });
  it('rolls the PROs up to one status', () => {
    expect(salesProState(row({ pros: [], proClosedQty: 0 }))).toBe('none');
    expect(salesProState(row({ pros: [pro('open')], proClosedQty: 0 }))).toBe('open');
    expect(salesProState(row())).toBe('partially_closed');
    expect(salesProState(row({ pros: [pro('closed', 108)], proClosedQty: 108 }))).toBe('closed');
    // Finished short: the order is closed but pieces are still owed.
    expect(salesProState(row({ pros: [pro('closed', 100)], proClosedQty: 100 }))).toBe(
      'partially_closed',
    );
    expect(salesProState(row({ pros: [pro('short_closed')], proClosedQty: 0 }))).toBe(
      'short_closed',
    );
    // Everything planned is closed, but only half the order was planned.
    expect(salesProState(row({ planQty: 54, pros: [pro('closed', 54)], proClosedQty: 54 }))).toBe(
      'partially_closed',
    );
    // Equipment: every part's PRO is closed, the equipment itself is not.
    expect(
      salesProState(row({ partsOnly: true, pros: [pro('closed', 108)], proClosedQty: 108 })),
    ).toBe('partially_closed');
    // Equipment: one part closed, no complete set yet.
    expect(salesProState(row({ pros: [pro('closed', 108), pro('open')], proClosedQty: 0 }))).toBe(
      'partially_closed',
    );
  });
});

describe('filterSalesReport', () => {
  const rows = [
    row({ lineId: uid(11), plannedEndDate: '2026-12-26', clientPoLineNo: '10' }),
    row({ lineId: uid(12), plannedEndDate: '2026-12-26', clientPoLineNo: '2' }),
    row({ lineId: uid(13), plannedEndDate: '2026-12-27' }),
    row({ lineId: uid(14), plannedEndDate: '2026-10-01', orderCode: 'IN-JW-00001' }),
    row({ lineId: uid(15), plannedEndDate: null }),
    row({ lineId: uid(16), plannedEndDate: null, lineStatus: 'closed' }),
    row({ lineId: uid(17), pros: [pro('closed', 108)], proClosedQty: 108 }),
  ];
  const ids = (over: Partial<SalesReportFilter> = {}): string[] =>
    filterSalesReport(rows, f(over), TODAY).map((r) => r.lineId);

  it('Current Week keeps older lines, earliest first, POL in number order', () => {
    expect(ids()).toEqual([uid(14), uid(12), uid(11)]);
  });
  it('Fully Closed shows only when asked', () => {
    expect(ids({ pro: 'all' })).toContain(uid(17));
    expect(ids({ pro: 'closed' })).toEqual([uid(17)]);
  });
  it('Open + No PRO leaves out Partly, Short and Fully Closed', () => {
    const mix = [
      row({ lineId: uid(21), pros: [], proClosedQty: 0 }),
      row({ lineId: uid(22), pros: [pro('open')], proClosedQty: 0 }),
      row({ lineId: uid(23) }),
      row({ lineId: uid(24), pros: [pro('short_closed')], proClosedQty: 0 }),
      row({ lineId: uid(25), pros: [pro('closed', 108)], proClosedQty: 108 }),
    ];
    const of = (pro: SalesReportFilter['pro']) =>
      filterSalesReport(mix, f({ pro }), TODAY).map((r) => r.lineId);
    expect(of('open_none')).toEqual([uid(21), uid(22)]);
    expect(of('pending')).toEqual([uid(21), uid(22), uid(23), uid(24)]);
  });
  it('typed dates count for a Next period only', () => {
    expect(ids({ period: 'next_week' })).toEqual([uid(13)]);
    expect(ids({ period: 'next_week', from: '2026-12-28' })).toEqual([]);
    expect(ids({ from: '2026-12-26' })).toEqual([uid(14), uid(12), uid(11)]);
  });
  it('No Planned Date shows open lines only', () => {
    expect(ids({ period: 'no_date' })).toEqual([uid(15)]);
  });
  it('searches the PRO No. and filters a customer', () => {
    expect(ids({ search: 'in-pro-1' })).toHaveLength(3);
    expect(ids({ search: 'nothing' })).toEqual([]);
    expect(ids({ customer: uid(99) })).toEqual([]);
  });
});

describe('month and week of the PRO Target Date', () => {
  it.each([
    ['2026-12-01', 'W1'],
    ['2026-12-07', 'W1'],
    ['2026-12-08', 'W2'],
    ['2026-12-14', 'W2'],
    ['2026-12-15', 'W3'],
    ['2026-12-21', 'W3'],
    ['2026-12-22', 'W4'],
    ['2027-02-28', 'W4'],
    ['2026-12-29', 'W5'],
    ['2026-12-31', 'W5'],
  ])('%s is in %s', (day, week) => expect(salesWeek(day)).toBe(week));
  it('a line with no PRO has no week and no month', () => {
    expect(salesWeek(null)).toBeNull();
    expect(salesMonthsOf([row({ proTargetDate: null })])).toEqual([]);
  });
  it('lists the months once, in date order', () => {
    const at = (proTargetDate: string) => row({ proTargetDate });
    expect(
      salesMonthsOf([at('2027-01-02'), at('2026-12-30'), at('2026-12-01')]).map(salesMonthLabel),
    ).toEqual(['Dec 2026', 'Jan 2027']);
  });

  const rows = [
    row({ lineId: uid(31), proTargetDate: '2026-12-08' }),
    row({ lineId: uid(32), proTargetDate: '2026-12-30' }),
    row({ lineId: uid(33), proTargetDate: '2025-12-09' }),
    row({ lineId: uid(34), proTargetDate: '2027-01-08', plannedEndDate: '2027-03-01' }),
    row({ lineId: uid(35), proTargetDate: null }),
  ];
  const ids = (over: Partial<SalesReportFilter>): string[] =>
    filterSalesReport(rows, f(over), TODAY).map((r) => r.lineId);
  it('a month is used instead of the period, and keeps its year', () => {
    expect(ids({ month: '2026-12' })).toEqual([uid(31), uid(32)]);
    expect(ids({ month: '2027-01' })).toEqual([uid(34)]);
  });
  it('a week narrows the month, or the period when no month is picked', () => {
    expect(ids({ month: '2026-12', week: 'W2' })).toEqual([uid(31)]);
    expect(ids({ week: 'W2' })).toEqual([uid(31), uid(33)]);
  });
});

describe('monthWordsNo', () => {
  it('puts months in words in calendar order, and refuses anything else', () => {
    const inOrder = ['Dec 2026', 'Jan 2027', 'Apr 2027'].map((m) => monthWordsNo(m) ?? 0);
    expect(inOrder).toEqual([...inOrder].sort((a, b) => a - b));
    expect([monthWordsNo('Abc 2026'), monthWordsNo('2026-12'), monthWordsNo('—')]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe('totals and contract', () => {
  it('adds up, and hides the value when the price is hidden', () => {
    expect(totalSalesReport([row(), row({ unitPrice: 0 })])).toEqual({
      lines: 2,
      planQty: 216,
      proClosedQty: 90,
      pendingQty: 126,
      totalPrice: 1846800,
    });
    expect(totalSalesReport([row({ unitPrice: null })]).totalPrice).toBeNull();
    expect(totalSalesReport([]).totalPrice).toBe(0);
  });
  it('accepts a good row and refuses a bad kind', () => {
    expect(salesReportRowSchema.safeParse(row()).success).toBe(true);
    expect(salesReportRowSchema.safeParse({ ...row(), planQty: -1 }).success).toBe(false);
    expect(salesReportQuerySchema.safeParse({ kind: 'PO' }).success).toBe(false);
  });
});
