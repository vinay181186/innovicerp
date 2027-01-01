// ADR-354 — the fold and the access gate of the SO / JWSO Sales Report.
// No database: npx vitest run --config vitest.unit.config.ts src/modules/sales-report
import { emptyFormPerms, salesReportResponseSchema, type EffectiveAccess } from '@innovic/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../db/with-user-context';
import type { LineSqlRow, ProSqlRow } from './figures';

const state = vi.hoisted(() => ({
  access: null as EffectiveAccess | null,
  results: [] as unknown[][],
  queries: 0,
}));

vi.mock('../access-control/service', () => ({ getMyAccess: async () => state.access }));
vi.mock('../../db/with-user-context', () => ({
  withUserContext: async (_u: unknown, fn: (tx: unknown) => unknown) =>
    fn({ execute: async () => state.results[state.queries++] ?? [] }),
}));

const { getSalesReport } = await import('./service');
const { AuthorizationError } = await import('../../lib/errors');

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const user: AuthContext = {
  id: 'u1',
  email: 'u1@innovic.test',
  companyId: uid(99),
  role: 'viewer',
  isActive: true,
};
const admin: AuthContext = { ...user, role: 'admin' };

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

const line = (n: number, over: Partial<LineSqlRow> = {}): LineSqlRow => ({
  lineId: uid(n),
  orderId: uid(50),
  orderCode: 'IN-SO-00001',
  orderDate: '2026-11-02',
  customerId: uid(60),
  customerName: 'E2E Customer',
  clientPoLineNo: '10',
  itemCode: 'FC01',
  itemRev: '0',
  itemName: 'Bush',
  lineStatus: 'open',
  plannedEndDate: '2026-12-31',
  customerDeliveryDate: '2026-12-20',
  orderQty: '10',
  planQty: '9.500',
  proClosedQty: '4',
  partsOnly: false,
  unitPrice: '125.50',
  ...over,
});
const pro = (n: number, lineId: string, targetDate = '2026-12-28'): ProSqlRow => ({
  lineId,
  id: uid(20 + n),
  code: `IN-PRO-${n}`,
  status: 'partially_closed',
  orderQty: 5,
  closedQty: 2,
  targetDate,
});

beforeEach(() => {
  state.access = null;
  state.queries = 0;
  state.results = [
    [line(1), line(2, { customerId: null, customerName: null, itemCode: null })],
    [pro(1, uid(1)), pro(2, uid(1))],
  ];
});

describe('getSalesReport', () => {
  it('gives each line its own PROs and fits the contract', async () => {
    const res = await getSalesReport('SO', admin);
    expect(salesReportResponseSchema.strict().parse(res)).toEqual(res);
    expect(res.priceVisible).toBe(true);
    expect(res.rows[0]).toMatchObject({
      orderDate: '2026-11-02',
      itemCode: 'FC01/0',
      orderQty: 10,
      planQty: 9.5,
      proClosedQty: 4,
      unitPrice: 125.5,
    });
    expect(res.rows[0]!.pros.map((p) => p.code)).toEqual(['IN-PRO-1', 'IN-PRO-2']);
    expect(res.rows[1]).toMatchObject({ customerName: '', itemCode: null, pros: [] });
  });

  it("gives the latest Target Date of the line's PROs, null with no PRO", async () => {
    state.results[1] = [
      pro(1, uid(1), '2026-12-30'),
      pro(2, uid(1), '2027-01-09'),
      pro(3, uid(1), '2027-01-02'),
    ];
    const res = await getSalesReport('SO', admin);
    expect(res.rows.map((r) => r.proTargetDate)).toEqual(['2027-01-09', null]);
  });

  it('sends no price to a reader without See ₹ on the order page', async () => {
    state.access = access({ sosalesreport_view: { ...emptyFormPerms(), view: true } });
    const res = await getSalesReport('SO', user);
    expect(res.priceVisible).toBe(false);
    expect(res.rows.map((r) => r.unitPrice)).toEqual([null, null]);
  });

  it('View on one report does not open the other, and no query runs', async () => {
    state.access = access({ sosalesreport_view: { ...emptyFormPerms(), view: true } });
    await expect(getSalesReport('JWSO', user)).rejects.toThrow(
      new AuthorizationError('You do not have access to JWSO Sales Report'),
    );
    expect(state.queries).toBe(0);
  });
});
