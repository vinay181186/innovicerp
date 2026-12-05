import { describe, expect, it } from 'vitest';

import {
  type JwsoLineRow,
  jwsoLineStatusDaysQuerySchema,
  lineStage,
  summariseJwsoLines,
} from './jwso-line-status';
import { pctSummary } from './jwso-line-status-heads';

let n = 0;
function row(p: Partial<JwsoLineRow>): JwsoLineRow {
  n++;
  const hex = n.toString(16).padStart(12, '0');
  return {
    jwId: `00000000-0000-4000-8000-${hex}`,
    jwCode: `IN-JW-${n}`,
    jwCreatedAt: '2026-11-21T10:00:00.000Z',
    jwCreatedByName: 'E2E',
    customerName: 'C',
    jwLineId: `11111111-0000-4000-8000-${hex}`,
    lineNo: 1,
    clientPoLineNo: '10',
    itemCode: 'X',
    drawingRev: '0',
    partName: 'P',
    orderQty: 10,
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
    ...p,
  };
}

const planned = { planCount: 1, planQty: 10, rcState: 'ready' as const };

describe('lineStage', () => {
  it('walks the five stages', () => {
    expect(lineStage(row({}))).toBe('not_planned');
    expect(lineStage(row(planned))).toBe('planned_no_jc');
    expect(lineStage(row({ ...planned, jcCount: 1, jcQty: 10 }))).toBe('jc_not_started');
    expect(
      lineStage(row({ ...planned, jcCount: 1, jcQty: 10, jcStarted: true, completedQty: 4 })),
    ).toBe('jc_running');
    expect(
      lineStage(row({ ...planned, jcCount: 1, jcQty: 10, jcStarted: true, completedQty: 10 })),
    ).toBe('fully_completed');
  });
});

describe('summariseJwsoLines', () => {
  const rows = [
    row({ rmStatus: 'done', rmReceivedQty: 10 }), // not planned
    row({ ...planned, rcState: 'pending', rmStatus: 'part_done', rmReceivedQty: 4 }), // planned, RC pending
    row({ ...planned, rcState: 'not_approved', planQty: 8, jcCount: 1, jcQty: 6 }), // not started
    row({
      ...planned,
      jcCount: 2,
      jcQty: 10,
      jcStarted: true,
      completedQty: 3,
      rmStatus: 'done',
      rmReceivedQty: 12,
    }),
    row({ ...planned, jcCount: 1, jcQty: 10, jcStarted: true, completedQty: 15, returnedQty: 10 }),
  ];
  const { lineWise: L, qtyWise: Q } = summariseJwsoLines(rows);

  it('line-wise blocks add up', () => {
    expect(L.lines).toBe(5);
    expect(L.planned + L.notPlanned).toBe(L.lines);
    expect(L.pgrnDone + L.pgrnPartDone + L.pgrnNotDone).toBe(L.lines);
    expect(L.rcReady + L.rcPending).toBe(L.planned);
    expect(L.rcNotApproved).toBe(1);
    expect(L.jcReleased + L.jcNotReleased).toBe(L.planned);
    expect(L.jcNotStarted + L.jcRunning + L.fullyCompleted).toBe(L.jcReleased);
    expect([L.jcNotStarted, L.jcRunning, L.fullyCompleted]).toEqual([1, 1, 1]);
    expect(L.linesDispatched).toBe(1);
  });

  it('qty-wise caps and adds up', () => {
    expect(Q.orderQty).toBe(50);
    expect(Q.rmReceivedQty).toBe(24); // 10 + 4 + 10 (12 capped at 10)
    expect(Q.rmReceivedQty + Q.rmPendingQty).toBe(Q.orderQty);
    expect(Q.rcReadyQty + Q.rcPendingQty).toBe(Q.planQty);
    expect(Q.completedQty).toBe(13); // 3 + 10 (15 capped at order 10)
    expect(Q.completedQty + Q.balanceQty).toBe(Q.orderQty);
    expect(Q.notPlannedQty).toBe(12); // 10 unplanned + 2 short on the 8-plan line
    expect(Q.jcNotReleasedQty).toBe(12); // 10 (planned no JC) + 2 (8 plan − 6 JC)
    expect(Q.inProcessQty).toBe(13); // 6 + 7 + 0
    expect(Q.pctCompleted).toBe(26);
  });

  it('empty day is all zero', () => {
    const s = summariseJwsoLines([]);
    expect(s.lineWise.lines).toBe(0);
    expect(s.qtyWise.pctCompleted).toBe(0);
  });

  it('decimal qty has no float noise', () => {
    const s = summariseJwsoLines([row({ orderQty: 0.1 }), row({ orderQty: 0.2 })]);
    expect(s.qtyWise.orderQty).toBe(0.3);
  });
});

describe('review fixes (ADR-333)', () => {
  it('a JC-only line (BOM / hand-raised, no plan) counts as planned with its JC qty', () => {
    const r = row({ jcCount: 1, jcQty: 6, rcState: 'ready' });
    expect(lineStage(r)).toBe('jc_not_started');
    const { lineWise: L, qtyWise: Q } = summariseJwsoLines([r]);
    expect([L.planned, L.notPlanned, L.jcReleased]).toEqual([1, 0, 1]);
    expect(Q.planQty).toBe(6);
    expect(Q.jcQty).toBe(6);
    expect(Q.inProcessQty + Q.completedQty).toBe(Q.jcQty);
  });
  it("no customer RM needed ('none') = Party GRN Done, nothing pending", () => {
    const { lineWise: L, qtyWise: Q } = summariseJwsoLines([row({ rmStatus: 'none' })]);
    expect(L.pgrnDone).toBe(1);
    expect(L.pgrnNotDone).toBe(0);
    expect(Q.rmPendingQty).toBe(0);
    expect(Q.rmReceivedQty).toBe(Q.orderQty);
  });
});

describe('pctSummary', () => {
  it('one reference: total lines / order qty, first row 100%', () => {
    const p = pctSummary(summariseJwsoLines([row({}), row(planned)]));
    expect(p.lines[0]).toMatchObject({ label: 'Total Lines', pct: 100, isTotal: true });
    expect(p.lines.find((r) => r.label === 'Planned')?.pct).toBe(50);
    expect(p.qty[0]).toMatchObject({ label: 'Order Qty', pct: 100 });
    expect(p.qty.some((r) => r.label === '% Completed')).toBe(false);
  });
});

describe('days query', () => {
  it('refuses From after To', () => {
    expect(
      jwsoLineStatusDaysQuerySchema.safeParse({ from: '2026-12-05', to: '2026-12-01' }).success,
    ).toBe(false);
    expect(
      jwsoLineStatusDaysQuerySchema.safeParse({ from: '2026-11-21', to: '2026-12-05' }).success,
    ).toBe(true);
  });
});
