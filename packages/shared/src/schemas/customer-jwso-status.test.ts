import { describe, expect, it } from 'vitest';
import {
  type CjsPlan,
  type CjsWork,
  type CustomerJwsoLine,
  cjsDocRows,
  cjsIsPending,
  filterCustomerJwsoLines,
  summariseCustomerJwso,
} from './customer-jwso-status';

let n = 0;
const id = (): string => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const rc = { id: id(), code: 'IN-RC-1', status: 'approved' as const };
const work = (pro: 'open' | 'closed' | 'short_closed' | null, jc: string, done = 0): CjsWork => ({
  pro: pro ? { id: id(), code: `PRO-${n}`, status: pro } : null,
  jc: { id: id(), code: `JC-${n}`, status: jc, completedQty: done },
});
const plan = (qty: number, ...w: CjsWork[]): CjsPlan => ({
  id: id(),
  code: `PLN-${n}`,
  qty,
  rc,
  work: w,
});
function line(over: Partial<CustomerJwsoLine> = {}): CustomerJwsoLine {
  const plans = over.plans ?? [];
  const jcs = [...plans.flatMap((p) => p.work), ...(over.otherWork ?? [])];
  return {
    jwId: id(),
    jwCode: 'IN-JW-1',
    jwCreatedAt: '2026-12-09T20:00:00.000Z',
    jwCreatedByName: null,
    customerName: 'SMS',
    jwLineId: id(),
    lineNo: 1,
    clientPoLineNo: '10',
    itemCode: 'ABC',
    drawingRev: 'A',
    partName: 'Shaft',
    orderQty: 60,
    planNos: null,
    planCount: plans.length,
    planQty: plans.reduce((a, p) => a + p.qty, 0),
    rmReceivedQty: 0,
    rmStatus: 'none',
    rcState: plans.length ? 'ready' : 'none',
    proNos: null,
    jcNos: null,
    jcCount: jcs.length,
    jcQty: 0,
    jcStarted: false,
    completedQty: 0,
    returnedQty: 0,
    clientId: null,
    clientCode: null,
    itemId: null,
    jwStatus: 'open',
    clientPoNo: 'PO/1',
    lineRc: null,
    plans,
    otherWork: [],
    ...over,
  };
}
const all = { status: 'all', pending: 'all' } as const;

describe('customer JWSO status', () => {
  it('an untouched line is pending at plan, RC and PRO, not JC', () => {
    const l = line();
    expect(
      ['plan', 'rc', 'pro', 'jc', 'dispatch'].map((p) => cjsIsPending(l, p as 'plan')),
    ).toEqual([true, true, true, false, false]);
    expect(cjsDocRows(l)).toHaveLength(1);
  });

  it('two plans keep their own order and card; a part-planned line is Not Planned', () => {
    const l = line({
      plans: [plan(20, work('closed', 'closed', 20)), plan(30, work('open', 'open', 14))],
      completedQty: 34,
      returnedQty: 20,
    });
    const rows = cjsDocRows(l);
    expect(rows.map((r) => [r.first, r.planQty, r.rcRepeat])).toEqual([
      [true, 20, false],
      [false, 30, true],
    ]);
    const s = summariseCustomerJwso([l]);
    expect(s).toMatchObject({
      notPlanned: 1,
      notPlannedQty: 10,
      rcApproved: 1,
      rcPending: 0,
      proPending: 0,
      proOpen: 1,
      proClosed: 1,
      jcOpen: 1,
      jcCompleted: 1,
      balanceQty: 26,
    });
    expect(cjsIsPending(l, 'dispatch')).toBe(true);
  });

  it("a plan's qty shows once when it has two orders", () => {
    const l = line({ plans: [plan(60, work('closed', 'closed'), work('open', 'open'))] });
    expect(cjsDocRows(l).map((r) => r.planQty)).toEqual([60, null]);
  });

  it('one plan with no card keeps the line RC pending', () => {
    const l = line({ plans: [plan(30), { ...plan(30), rc: null }], rcState: 'ready' });
    expect(cjsIsPending(l, 'rc')).toBe(true);
    expect(summariseCustomerJwso([l])).toMatchObject({ rcPending: 1, rcApproved: 0 });
  });

  it('Plan Qty of the rows adds up to the total, also with Job Cards but no plan', () => {
    const rows = [
      line({ otherWork: [work(null, 'open'), work(null, 'open')], jcQty: 46 }),
      line({ plans: [plan(20, work('open', 'open')), plan(5)] }),
      line(),
    ];
    const shown = rows.flatMap(cjsDocRows).reduce((a, d) => a + (d.planQty ?? 0), 0);
    expect(shown).toBe(71);
    expect(summariseCustomerJwso(rows).planQty).toBe(shown);
  });

  it('a short-closed order leaves its plan pending again', () => {
    const l = line({ plans: [plan(60, work('short_closed', 'closed'))] });
    expect(cjsIsPending(l, 'pro')).toBe(true);
    expect(summariseCustomerJwso([l]).proClosed).toBe(1);
  });

  it('a finished line with no plan or PRO (old Job Card) has nothing pending', () => {
    const l = line({
      otherWork: [work(null, 'complete', 60)],
      rcState: 'pending',
      completedQty: 60,
      returnedQty: 60,
    });
    expect(['plan', 'rc', 'pro', 'jc', 'dispatch'].some((p) => cjsIsPending(l, p as 'plan'))).toBe(
      false,
    );
  });

  it('counts one JWSO once, and Dispatched as closed', () => {
    const jwId = id();
    const rows = [line({ jwId }), line({ jwId }), line({ jwStatus: 'dispatched' })];
    expect(summariseCustomerJwso(rows)).toMatchObject({
      jwso: 2,
      openJwso: 1,
      closedJwso: 1,
      lines: 3,
    });
    expect(filterCustomerJwsoLines(rows, { ...all, status: 'closed' })).toHaveLength(1);
  });

  it('searches documents and the IST Created On', () => {
    const l = line({ plans: [plan(60, work('open', 'open'))] });
    const pro = l.plans[0]!.work[0]!.pro!.code.toLowerCase();
    expect(filterCustomerJwsoLines([l], { ...all, search: pro })).toHaveLength(1);
    // 20:00 UTC on the 9th is the 10th in India.
    expect(filterCustomerJwsoLines([l], { ...all, search: '10-12-2026' })).toHaveLength(1);
    expect(filterCustomerJwsoLines([l], { ...all, search: 'zzz' })).toHaveLength(0);
  });
});
