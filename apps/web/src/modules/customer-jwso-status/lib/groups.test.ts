// Customer JWSO Status (ADR-337): one group per customer / JWSO / item, totals of
// distinct JWSOs, and the print rows (a line's own facts once).
import { type CjsPlan, type CustomerJwsoLine, summariseCustomerJwso } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import {
  PRINT_HEADS,
  countText,
  customerOptions,
  filterText,
  groupLines,
  itemOptions,
  printRows,
  printTotalRow,
} from './groups';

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
const col = (label: string): number => PRINT_HEADS.findIndex((h) => h.label === label);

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

  it('says only the filters that are on', () => {
    const f = { status: 'all', pending: 'all' } as const;
    expect(filterText(f, undefined, undefined, 4)).toBe('All customers · 4 lines');
    expect(
      filterText(
        { customer: 'c1', item: 'i1|A', status: 'open', pending: 'rc', search: ' x ' },
        'SMS',
        'SMS-4402/A',
        1,
      ),
    ).toBe(
      'Customer: SMS · Item: SMS-4402/A · JWSO Status: Open · Pending: RC · Search: x · 1 line',
    );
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

  it('prints a row per document, the line facts and the card once', () => {
    const rows = printRows([l]);
    const at = (label: string): (string | undefined)[] => rows.map((r) => r[col(label)]);
    expect(rows.every((r) => r.length === PRINT_HEADS.length)).toBe(true);
    expect(at('Sr No')).toEqual(['1', '', '']);
    expect(at('Created On')).toEqual(['09-12-2026', '', '']);
    expect(at('Order Qty')).toEqual(['60', '', '']);
    expect(at('Plan No.')).toEqual(['PLN-1', 'PLN-2', 'PLN-2']);
    expect(at('Plan Qty')).toEqual(['20', '40', '']);
    expect(at('RC No.')).toEqual(['IN-RC-00091', '', '']);
    expect(at('Compl. Qty')).toEqual(['20', '14', '—']);
    expect(at('Balance Qty')).toEqual(['26', '', '']);
  });

  it('an untouched line prints one row with Pending documents', () => {
    const rows = printRows([line({ jwId: 'z' })]);
    expect(rows).toHaveLength(1);
    expect(
      ['Plan No.', 'RC Status', 'PRO Status', 'JC Status'].map((h) => rows[0]?.[col(h)]),
    ).toEqual(['—', 'Pending', 'Pending', 'Pending']);
  });

  it('a Job Card raised without a Production Order shows "—", not Pending, for the PRO', () => {
    const jc = { id: 'j9', code: 'JC-9', status: 'open', completedQty: 0 };
    const rows = printRows([line({ jwId: 'y', jcCount: 1, otherWork: [{ pro: null, jc }] })]);
    expect(
      rows.map((r) => ['PRO No.', 'PRO Status', 'JC No.', 'JC Status'].map((h) => r[col(h)])),
    ).toEqual([['—', '—', 'JC-9', 'Open']]);
  });

  it('the Total row is the summary of the lines', () => {
    const t = printTotalRow([l, line({ jwId: 'z' })]);
    expect(t[col('JWSO No.')]).toBe('Total');
    expect(t[col('Order Qty')]).toBe('120');
    expect(t[col('Plan Qty')]).toBe('60');
    expect(t[col('Not Pln.')]).toBe('60');
    expect(t[col('Compl. Qty')]).toBe('34');
    expect(t[col('Disp. Qty')]).toBe('20');
  });
});
