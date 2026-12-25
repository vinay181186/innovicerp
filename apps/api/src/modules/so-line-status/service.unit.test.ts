// ADR-357 — the pure rules and the access gate of /so-line-status/*. No database:
// npx vitest run --config vitest.unit.config.ts src/modules/so-line-status/service.unit.test.ts
import {
  emptyFormPerms,
  soLineRowSchema,
  summariseSoLines,
  type EffectiveAccess,
} from '@innovic/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../db/with-user-context';
import type { JcItemFact } from '../jwso-line-status/jc-facts';
import { foldSoLineRows, madeSets, type MadePart } from './figures';

const state = vi.hoisted(() => ({ access: null as EffectiveAccess | null, dbCalls: 0 }));
vi.mock('../access-control/service', () => ({ getMyAccess: async () => state.access }));
vi.mock('../../db/with-user-context', () => ({
  withUserContext: async () => {
    state.dbCalls++;
    return 'db';
  },
}));
const { getDay, getDays } = await import('./service');

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LINE = uid(1);

const part = (itemId: string, perSet = 1): MadePart => ({
  lineId: LINE,
  itemId,
  perSet,
});
let jcNo = 0;
const jc = (itemId: string, orderQty: number, doneQty = 0, ownItem = false): JcItemFact => ({
  jcId: `J${++jcNo}`,
  lineId: LINE,
  itemId,
  ownItem,
  orderQty,
  doneQty,
  started: doneQty > 0,
});

type Line = Parameters<typeof foldSoLineRows>[0][number];
const line = (over: Partial<Line> = {}): Line => ({
  soId: uid(2),
  soCode: 'SO-441',
  soCreatedAt: '2026-12-01T05:00:00.000Z',
  soCreatedByName: 'E2E Creator',
  customerName: 'E2E Customer',
  soLineId: LINE,
  lineNo: 1,
  clientPoLineNo: '10',
  itemCode: '00123',
  drawingRev: '0',
  partName: 'Machine',
  orderQty: 114,
  shortClosed: false,
  dispatchedQty: 0,
  isEquipment: true,
  planQty: '114',
  planCount: 5,
  planNos: 'PL-1',
  rcNeed: 5,
  rcHasCard: true,
  rcApproved: true,
  lineHasCard: false,
  lineApproved: false,
  proNos: null,
  jcNos: null,
  ...over,
});

describe('madeSets', () => {
  it('a made part with no JC gives 0 sets', () => {
    expect(madeSets([part('A'), part('B')], [jc('A', 10, 10)], 10)).toEqual({
      jcQty: 0,
      completed: 0,
    });
  });
  it('the least covered part decides, for JC qty and completed apart', () => {
    const jcs = [jc('A', 10, 2), jc('B', 6, 6), jc('B', 1, 0)];
    expect(madeSets([part('A'), part('B')], jcs, 10)).toEqual({ jcQty: 7, completed: 2 });
  });
  it('2 per set, whole sets only', () => {
    expect(madeSets([part('A', 2)], [jc('A', 9, 5)], 10)).toEqual({ jcQty: 4, completed: 2 });
  });
  it('a decimal qty per set loses no set', () => {
    expect(madeSets([part('A', 1.1)], [jc('A', 33, 33)], 100).jcQty).toBe(30);
  });
  it('completed is capped at each JC qty, sets at the order qty', () => {
    expect(madeSets([part('A')], [jc('A', 20, 50)], 12)).toEqual({ jcQty: 12, completed: 12 });
    expect(madeSets([part('A')], [jc('A', 5, 50), jc('A', 5, 0)], 12).completed).toBe(5);
  });
  it('no made parts is 0', () => {
    expect(madeSets([], [jc('A', 5)], 12).jcQty).toBe(0);
  });
});

describe('foldSoLineRows', () => {
  it('equipment line with one made part still without a JC (SO-441)', () => {
    const jcs = ['A', 'B', 'C', 'D'].map((i) => jc(i, 114));
    const [r] = foldSoLineRows(
      [line()],
      jcs,
      ['A', 'B', 'C', 'D', 'E'].map((i) => part(i)),
    );
    expect(soLineRowSchema.strict().parse(r)).toMatchObject({
      orderQty: 114,
      planQty: 114,
      jcCount: 4,
      jcQty: 0,
      completedQty: 0,
      rcState: 'ready',
    });
  });
  it("equipment line: finished parts do not finish the machine's own JC", () => {
    const jcs = [jc('A', 114, 114), jc('M', 114, 0, true)];
    const [r] = foldSoLineRows([line()], jcs, [part('A')]);
    expect(r).toMatchObject({ jcCount: 2, jcQty: 114, completedQty: 0, jcStarted: true });
  });
  it('ordinary line: a child-part JC counts but adds no qty', () => {
    const [r] = foldSoLineRows(
      [line({ isEquipment: false })],
      [jc('A', 40, 40), jc('M', 20, 25, true)],
      [],
    );
    expect(r).toMatchObject({ jcCount: 2, jcQty: 20, completedQty: 20 });
  });
  it('JC-only line reads the route card of its own Item + Rev', () => {
    const l = line({ isEquipment: false, planCount: 0, rcNeed: 0, lineHasCard: true });
    expect(foldSoLineRows([l], [jc('M', 5, 0, true)], [])[0]?.rcState).toBe('not_approved');
    expect(foldSoLineRows([l], [], [])[0]?.rcState).toBe('none');
  });
  it('short-closed line shipped from stock with no JC keeps its dispatched qty', () => {
    const l = line({ isEquipment: false, shortClosed: true, orderQty: 10, dispatchedQty: 8 });
    const [r] = foldSoLineRows([l], [], []);
    expect(r).toMatchObject({ orderQty: 8, completedQty: 8, dispatchedQty: 8 });
  });
  it('short-closed line owes only what was completed', () => {
    const [r] = foldSoLineRows(
      [line({ isEquipment: false, shortClosed: true, orderQty: 10, dispatchedQty: 4 })],
      [jc('M', 10, 6, true)],
      [],
    );
    expect(r).toMatchObject({ orderQty: 6, completedQty: 6, dispatchedQty: 4 });
    const { lineWise, qtyWise } = summariseSoLines([r!]);
    expect(qtyWise.balanceQty).toBe(0);
    expect(lineWise.so).toBe(1);
    expect(lineWise.linesDispatched).toBe(1);
  });
});

describe('access', () => {
  const viewer: AuthContext = {
    id: 'u1',
    email: 'u1@innovic.test',
    companyId: uid(99),
    role: 'viewer',
    isActive: true,
  };
  const access = (forms: EffectiveAccess['forms']): EffectiveAccess => ({
    fullAccess: false,
    auditor: false,
    drawingDownload: false,
    drawingPrint: false,
    drawingRelease: false,
    undoChain: false,
    departments: {},
    forms,
  });
  const day = '2026-12-01';
  beforeEach(() => {
    state.dbCalls = 0;
  });

  it('no View right: refused before any SQL', async () => {
    state.access = access({});
    const text = 'You do not have access to SO Line / Qty Status';
    await expect(getDays(viewer, { from: day, to: day })).rejects.toThrow(text);
    await expect(getDay(viewer, day)).rejects.toThrow(text);
    expect(state.dbCalls).toBe(0);
  });
  it('View right, or admin, reads', async () => {
    state.access = access({ solinestatus_view: { ...emptyFormPerms(), view: true } });
    await expect(getDay(viewer, day)).resolves.toBe('db');
    await expect(getDay({ ...viewer, role: 'admin' }, day)).resolves.toBe('db');
  });
  it('a bad range is refused', async () => {
    await expect(getDays(viewer, { from: '2099-01-01', to: '2099-01-02' })).rejects.toThrow(
      /after today/,
    );
    expect(state.dbCalls).toBe(0);
  });
});
