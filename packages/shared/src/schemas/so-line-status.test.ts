import { describe, expect, it } from 'vitest';
import { lineStage } from './jwso-line-status';
import { pctSummary } from './jwso-line-status-heads';
import {
  SO_LINE_WISE_HEADS,
  SO_QTY_WISE_HEADS,
  type SoLineRow,
  soAsLineRow,
  summariseSoLines,
} from './so-line-status';

let n = 0;
const row = (p: Partial<SoLineRow>): SoLineRow => {
  n += 1;
  const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    soId: id,
    soCode: `SO-${n}`,
    soCreatedAt: '2026-12-01T10:00:00.000Z',
    soCreatedByName: null,
    customerName: 'C',
    soLineId: id,
    lineNo: 1,
    clientPoLineNo: '10',
    itemCode: `ITEM-${n}`,
    drawingRev: '0',
    partName: 'P',
    orderQty: 10,
    planNos: null,
    planCount: 0,
    planQty: 0,
    rcState: 'none',
    proNos: null,
    jcNos: null,
    jcCount: 0,
    jcQty: 0,
    jcStarted: false,
    completedQty: 0,
    dispatchedQty: 0,
    ...p,
  };
};

describe('SO Line / Qty Status (ADR-357)', () => {
  it('has the JWSO heads without the Customer RM block, and a figure for each', () => {
    expect(SO_LINE_WISE_HEADS[0]).toMatchObject({ key: 'so', label: 'SO' });
    const heads = [...SO_LINE_WISE_HEADS, ...SO_QTY_WISE_HEADS];
    expect(heads.some((h) => h.block === 'Customer RM')).toBe(false);
    const { lineWise, qtyWise } = summariseSoLines([]);
    expect(Object.keys(lineWise).sort()).toEqual(SO_LINE_WISE_HEADS.map((h) => h.key).sort());
    expect(Object.keys(qtyWise).sort()).toEqual(SO_QTY_WISE_HEADS.map((h) => h.key).sort());
  });

  it('counts lines and pieces', () => {
    const { lineWise: L, qtyWise: Q } = summariseSoLines([
      row({}),
      row({ planCount: 1, planQty: 6, rcState: 'ready', jcCount: 1, jcQty: 4, jcStarted: true }),
      row({ planCount: 1, planQty: 10, rcState: 'pending', dispatchedQty: 3 }),
    ]);
    expect(L).toMatchObject({ so: 3, lines: 3, planned: 2, notPlanned: 1, jcRunning: 1 });
    expect(L).toMatchObject({ rcReady: 1, rcPending: 1, newPending: 1, linesDispatched: 1 });
    expect(Q).toMatchObject({ orderQty: 30, planQty: 16, notPlannedQty: 14, jcQty: 4 });
    expect(Q).toMatchObject({ jcNotReleasedQty: 12, balanceQty: 30, dispatchQty: 3 });
  });

  it('marks the later SO line of an Item + Rev as Duplicate', () => {
    const p = { planCount: 1, planQty: 10, rcState: 'pending' as const, itemCode: 'ABC' };
    const rows = [row(p), row({ ...p, soCreatedAt: '2026-12-02T10:00:00.000Z' })];
    expect(summariseSoLines(rows).lineWise).toMatchObject({ newPending: 1, duplicate: 1 });
  });

  it('an equipment line with a part still without a JC is running, never completed', () => {
    const eq = row({ planCount: 13, planQty: 10, jcCount: 4, jcQty: 0, jcStarted: true });
    expect(lineStage(soAsLineRow(eq))).toBe('jc_running');
  });

  it('% Summary uses the SO heads and leaves the SO count out', () => {
    const pct = pctSummary(summariseSoLines([row({}), row({ planCount: 1, planQty: 5 })]), {
      line: SO_LINE_WISE_HEADS,
      qty: SO_QTY_WISE_HEADS,
    });
    expect(pct.lines.map((r) => r.label)).not.toContain('SO');
    expect(pct.lines.find((r) => r.label === 'Planned')?.pct).toBe(50);
    expect(pct.qty.find((r) => r.isTotal)).toMatchObject({ label: 'Order Qty', figure: 20 });
  });
});
