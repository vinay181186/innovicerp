// Customer JWSO Status (ADR-337): one group per customer / JWSO / item, totals of
// distinct JWSOs, and the print rows (a line's own facts once).
import { type CjsPlan, type CustomerJwsoLine, summariseCustomerJwso } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import { countText, customerOptions, groupLines, itemOptions } from './groups';
import { PRINT_COLUMNS, customerJwsoSheet, printLine, printTotal } from './export';
import type { ReportLine } from '@/lib/print/report-sheet';

const rc = { id: 'rc', code: 'IN-RC-00091', status: 'approved' as const };

function plan(
  code: string,
  qty: number,
  jcs: { code: string; status: string; done: number | null }[],
): CjsPlan {
  return {
    id: code,
    code,
    qty,
    rc,
    work: jcs.map((j) => ({
      pro: { id: `pro-${j.code}`, code: `PRO-${j.code}`, status: 'open' as const },
      jc: { id: j.code, code: j.code, status: j.status, completedQty: j.done },
    })),
  };
}

function line(over: Partial<CustomerJwsoLine> & { jwId: string }): CustomerJwsoLine {
  const plans = over.plans ?? [];
  return {
    jwCode: `IN-JW-${over.jwId}`,
    jwCreatedAt: '2026-12-09T06:00:00.000Z',
    jwCreatedByName: null,
    customerName: 'SMS',
    jwLineId: `${over.jwId}-${over.clientPoLineNo ?? '10'}`,
    lineNo: 1,
    clientPoLineNo: '10',
    itemCode: 'SMS-4402',
    drawingRev: 'A',
    partName: 'Bearing Housing',
    orderQty: 60,
    planNos: null,
    planCount: plans.length,
    planQty: plans.reduce((n, p) => n + p.qty, 0),
    rmReceivedQty: 0,
    rmStatus: 'none',
    rcState: plans.length ? 'ready' : 'none',
    proNos: null,
    jcNos: null,
    jcCount: plans.reduce((n, p) => n + p.work.length, 0),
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
    plans,
    otherWork: [],
    ...over,
  };
}

const LINES = [
  line({ jwId: 'a' }),
  line({ jwId: 'a', clientPoLineNo: '20', itemId: 'i2', itemCode: 'SMS-4410', drawingRev: 'C' }),
  line({ jwId: 'b', jwStatus: 'dispatched' }),
  line({ jwId: 'c', clientId: 'c2', clientCode: 'CLI-021', customerName: 'Shakti' }),
];
const col = (label: string): number => PRINT_COLUMNS.findIndex((c) => c.label === label);

describe('groupLines', () => {
  it('makes one row per customer, JWSO and item, newest first as sent', () => {
    expect(groupLines('customer', LINES).map((g) => [g.key, g.lines.length])).toEqual([
      ['c1', 3],
      ['c2', 1],
    ]);
    expect(groupLines('jwso', LINES).map((g) => [g.key, g.lines.length])).toEqual([
      ['a', 2],
      ['b', 1],
      ['c', 1],
    ]);
    expect(groupLines('item', LINES).map((g) => [g.key, g.lines.length])).toEqual([
      ['i1|A', 3],
      ['i2|C', 1],
    ]);
  });

  it('a JWSO with two items counts once in the Total, not once per item row', () => {
    const perItem = groupLines('item', LINES).reduce((n, g) => n + g.sum.jwso, 0);
    expect(perItem).toBe(4);
    expect(summariseCustomerJwso(LINES)).toMatchObject({ jwso: 3, openJwso: 2, closedJwso: 1 });
  });

  it('is empty on no lines', () => {
    expect(groupLines('jwso', [])).toEqual([]);
  });
});

describe('words', () => {
  it('counts', () => {
    expect(countText('jwso', 5, 10)).toBe('5 JWSOs · 10 lines');
    expect(countText('customer', 1, 1)).toBe('1 customer · 1 line');
  });
});

describe('pickers', () => {
  it('lists each customer once, and only the items of the picked customer', () => {
    expect(customerOptions(LINES).map((o) => o.name)).toEqual(['Shakti', 'SMS']);
    expect(itemOptions(LINES, undefined)).toHaveLength(2);
    expect(itemOptions(LINES, 'c2').map((o) => o.code)).toEqual(['SMS-4402/A']);
  });
});

describe('print', () => {
  const l = line({
    jwId: 'a',
    completedQty: 34,
    returnedQty: 20,
    plans: [
      plan('PLN-1', 20, [{ code: 'JC-1', status: 'complete', done: 20 }]),
      plan('PLN-2', 40, [
        { code: 'JC-2', status: 'open', done: 14 },
        { code: 'JC-3', status: 'open', done: null },
      ]),
    ],
  });
  const all = { status: 'all', pending: 'all' } as const;
  const at = (rows: ReportLine, label: string): (string | null)[] =>
    rows.map((r) => r[col(label)]?.text ?? null);

  it('one tall box per line fact, plan and card; a row per document', () => {
    const [rows, ...more] = printLine(l);
    if (!rows) throw new Error('no rows');
    expect(more).toEqual([]);
    expect(rows.every((r) => r.length === PRINT_COLUMNS.length)).toBe(true);
    expect(at(rows, 'Order Qty')).toEqual(['60', null, null]);
    expect(rows[0]?.[col('Order Qty')]?.rows).toBe(3);
    expect(at(rows, 'Plan No.')).toEqual(['PLN-1', 'PLN-2', null]);
    expect(at(rows, 'Plan Qty')).toEqual(['20', '40', null]);
    expect(rows[1]?.[col('Plan Qty')]?.rows).toBe(2);
    expect(at(rows, 'RC No.')).toEqual(['IN-RC-00091', null, null]);
    expect(at(rows, 'JC No.')).toEqual(['JC-1', 'JC-2', 'JC-3']);
    expect(at(rows, 'Completed')).toEqual(['34', null, null]);
    expect(at(rows, 'Balance')).toEqual(['26', null, null]);
  });

  it('a line with very many Job Cards prints in parts, its figures once', () => {
    const jobs = Array.from({ length: 30 }, (_, i) => ({ code: `J${i}`, status: 'open', done: 0 }));
    const parts = printLine(line({ jwId: 'q', plans: [plan('PLN-1', 60, jobs)] }));
    expect(parts.map((p) => p.length)).toEqual([14, 14, 2]);
    expect(parts.map((p) => p[0]?.[col('Order Qty')]?.text)).toEqual(['60', '', '']);
    expect(parts.map((p) => p[0]?.[col('Plan No.')]?.rows)).toEqual([14, 14, 2]);
  });

  it('an untouched line shows Pending documents in bold', () => {
    const rows = printLine(line({ jwId: 'z' }))[0] ?? [];
    expect(rows).toHaveLength(1);
    expect(
      ['Plan No.', 'RC Status', 'PRO Status', 'JC Status'].map((h) => rows[0]?.[col(h)]?.text),
    ).toEqual(['—', 'Pending', 'Pending', 'Pending']);
    expect(rows[0]?.[col('RC Status')]?.bold).toBe(true);
  });

  it('a Job Card raised without a Production Order shows "—", not Pending, for the PRO', () => {
    const jc = { id: 'j9', code: 'JC-9', status: 'open', completedQty: 0 };
    const rows =
      printLine(line({ jwId: 'y', jcCount: 1, otherWork: [{ pro: null, jc }] }))[0] ?? [];
    expect(
      ['PRO No.', 'PRO Status', 'JC No.', 'JC Status'].map((h) => rows[0]?.[col(h)]?.text),
    ).toEqual(['—', '—', 'JC-9', 'Open']);
  });

  it('the Total row is the summary of the lines', () => {
    const t = printTotal([l, line({ jwId: 'z' })]);
    expect(
      ['Order Qty', 'Plan Qty', 'Not Planned', 'Completed', 'Balance', 'Dispatch'].map(
        (h) => t[col(h)],
      ),
    ).toEqual(['120', '60', '60', '34', '86', '20']);
  });

  it('all customers: a heading and a total each, then the Grand Total', () => {
    const s = customerJwsoSheet(LINES, all, {});
    const [section] = s.sections;
    expect(s.count).toBe('3 JWSOs, 4 lines');
    expect(s.filters.slice(0, 4).map((f) => f.value)).toEqual(['All', 'All', 'All', 'All']);
    expect(section?.parts.map((p) => [p.title, p.blocks.length, p.total?.label])).toEqual([
      ['SMS', 2, 'Total — SMS'],
      ['Shakti', 1, 'Total — Shakti'],
    ]);
    expect(section?.total?.label).toBe('Grand Total');
  });

  it('one customer picked: named once at the top, one Total', () => {
    const s = customerJwsoSheet(
      [l],
      { customer: 'c1', item: 'i1|A', status: 'open', pending: 'rc', search: ' x ' },
      { customer: 'SMS', item: 'SMS-4402/A' },
    );
    expect(s.filters.slice(0, 5).map((f) => `${f.label}: ${f.value}`)).toEqual([
      'Customer: SMS',
      'Item: SMS-4402/A',
      'JWSO Status: Open',
      'Pending: RC',
      'Search: x',
    ]);
    expect(s.filters[0]?.main).toBe(true);
    expect(s.sections[0]?.parts.map((p) => [p.title, p.total])).toEqual([[undefined, undefined]]);
    expect(s.sections[0]?.total?.label).toBe('Total');
  });
});
