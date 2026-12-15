// ADR-336 — the document fold and the Excel file of Customer JWSO Status.
// No database: npx vitest run --config vitest.unit.config.ts src/modules/customer-jwso-status
import {
  cjsWorkOf,
  customerJwsoFilterSchema,
  customerJwsoLineSchema,
  type CustomerJwsoLine,
  type JwsoLineRow,
} from '@innovic/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import type { JcFact } from '../jwso-line-status/day-rules';
import {
  foldJwsoDocuments,
  type JcDocRow,
  type JwsoDocuments,
  type LineMetaRow,
  type PlanRow,
  type ProRow,
} from './documents';
import { buildCustomerJwsoWorkbook, filterInWords } from './excel';

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const LINE = uid(1);
const PLAN_1 = uid(11);
const PLAN_2 = uid(12);
const JC_1 = uid(31);
const JC_2 = uid(32);
const JC_3 = uid(33);

const row: JwsoLineRow = {
  jwId: uid(2),
  jwCode: 'IN-JWSO-00001',
  jwCreatedAt: '2026-11-30T20:00:00.000Z',
  jwCreatedByName: 'E2E Creator',
  customerName: 'E2E Customer',
  jwLineId: LINE,
  lineNo: 1,
  clientPoLineNo: '020',
  itemCode: '00123',
  drawingRev: '0',
  partName: 'Shaft',
  orderQty: 10,
  planNos: 'PL-1, PL-2',
  planCount: 2,
  planQty: 8,
  rmReceivedQty: 0,
  rmStatus: 'none',
  rcState: 'pending',
  proNos: null,
  jcNos: null,
  jcCount: 1,
  jcQty: 5,
  jcStarted: true,
  completedQty: 4,
  returnedQty: 3,
};

const card = { rcId: uid(41), rcCode: 'IN-RC-1', rcStatus: 'approved' as const };
const noCard = { rcId: null, rcCode: null, rcStatus: null };
const meta: LineMetaRow = {
  lineId: LINE,
  clientId: uid(3),
  clientCode: 'C-1',
  jwStatus: 'open',
  clientPoNo: 'PO-9',
  itemId: uid(4),
  ...card,
};
const plan = (id: string, code: string, over: Partial<PlanRow> = {}): PlanRow => ({
  id,
  lineId: LINE,
  code,
  qty: '4.000',
  jcId: null,
  ...card,
  ...over,
});
const pro = (n: number, planId: string, jcId: string | null): ProRow => ({
  id: uid(20 + n),
  planId,
  code: `PRO-${n}`,
  status: 'open',
  jcId,
});
const jc = (id: string, code: string): JcDocRow => ({ id, lineId: LINE, code, status: 'open' });
const fact = (jcId: string, over: Partial<JcFact> = {}): JcFact => ({
  jcId,
  lineId: LINE,
  ownItem: true,
  orderQty: 5,
  doneQty: 4,
  started: true,
  ...over,
});

const fold = (docs: Partial<JwsoDocuments>, facts: JcFact[] = []): CustomerJwsoLine[] =>
  foldJwsoDocuments([row], { meta: [meta], plans: [], pros: [], jcs: [], ...docs }, facts);
/** "PRO/JC" of each step of work. */
const steps = (work: CustomerJwsoLine['otherWork']) =>
  work.map((w) => `${w.pro?.code ?? '-'}/${w.jc?.code ?? '-'}`);

describe('foldJwsoDocuments', () => {
  it('two plans, each with its own order and Job Card; the result fits the contract', () => {
    const [l] = fold(
      {
        plans: [plan(PLAN_1, 'PL-1'), plan(PLAN_2, 'PL-2', noCard)],
        pros: [pro(1, PLAN_1, JC_1), pro(2, PLAN_2, JC_2)],
        jcs: [jc(JC_1, 'JC-1'), jc(JC_2, 'JC-2')],
      },
      [fact(JC_1), fact(JC_2, { doneQty: 9 })],
    );
    expect(l!.plans.map((p) => steps(p.work))).toEqual([['PRO-1/JC-1'], ['PRO-2/JC-2']]);
    expect(l!.plans.map((p) => p.rc?.code ?? null)).toEqual(['IN-RC-1', null]);
    expect(l!.plans[0]!.qty).toBe(4);
    expect(l!.plans[0]!.work[0]!.jc!.completedQty).toBe(4);
    expect(l!.plans[1]!.work[0]!.jc!.completedQty).toBe(5); // capped at the JC qty
    expect(l!.otherWork).toEqual([]);
    expect(customerJwsoLineSchema.parse(l)).toEqual(l);
  });

  it('a plan naming a Job Card with no order shows it on that plan', () => {
    const [l] = fold({ plans: [plan(PLAN_1, 'PL-1', { jcId: JC_1 })], jcs: [jc(JC_1, 'JC-1')] });
    expect(steps(l!.plans[0]!.work)).toEqual(['-/JC-1']);
    expect(l!.otherWork).toEqual([]);
  });

  it('Job Cards with no plan are other work, in JC order', () => {
    const [l] = fold({ jcs: [jc(JC_1, 'JC-1'), jc(JC_2, 'JC-2')] });
    expect(l!.plans).toEqual([]);
    expect(steps(l!.otherWork)).toEqual(['-/JC-1', '-/JC-2']);
    expect(l!.lineRc?.code).toBe('IN-RC-1');
  });

  it('a child-part Job Card has no completed qty', () => {
    const [l] = fold({ jcs: [jc(JC_1, 'JC-1')] }, [fact(JC_1, { ownItem: false })]);
    expect(l!.otherWork[0]!.jc!.completedQty).toBeNull();
  });

  it('an order whose Job Card is not live shows the order alone', () => {
    const [l] = fold({ plans: [plan(PLAN_1, 'PL-1')], pros: [pro(1, PLAN_1, JC_3)] });
    expect(steps(l!.plans[0]!.work)).toEqual(['PRO-1/-']);
  });

  it('no Job Card is listed twice, and the order wins over another plan naming it', () => {
    const [l] = fold({
      plans: [plan(PLAN_1, 'PL-1', { jcId: JC_2 }), plan(PLAN_2, 'PL-2', { jcId: JC_2 })],
      pros: [pro(1, PLAN_2, JC_2)],
      jcs: [jc(JC_1, 'JC-1'), jc(JC_2, 'JC-2')],
    });
    expect(l!.plans.map((p) => steps(p.work))).toEqual([[], ['PRO-1/JC-2']]);
    expect(steps(l!.otherWork)).toEqual(['-/JC-1']);
    expect(cjsWorkOf(l!).filter((w) => w.jc)).toHaveLength(2);
  });

  it('a line missing from the second read is left out', () => {
    expect(fold({ meta: [] })).toEqual([]);
  });
});

describe('filterInWords', () => {
  it('names the customer and item, and skips an empty search', () => {
    const all = fold({});
    const f = (q: Record<string, string>) => filterInWords(all, customerJwsoFilterSchema.parse(q));
    expect(f({ search: ' ' })).toBe('Customer All · Item All · JWSO Status All · Pending All');
    expect(
      f({ customer: uid(3), item: `${uid(4)}|0`, status: 'open', pending: 'rc', search: ' x ' }),
    ).toBe('Customer E2E Customer · Item 00123/0 · JWSO Status Open · Pending RC · Search "x"');
  });
});

describe('buildCustomerJwsoWorkbook', () => {
  it('three sheets: headers at A1, real dates and numbers, blanks stay blank', async () => {
    const lines = fold(
      {
        plans: [plan(PLAN_1, 'PL-1'), plan(PLAN_2, 'PL-2', noCard)],
        pros: [pro(1, PLAN_1, JC_1)],
        jcs: [jc(JC_1, 'JC-1'), jc(JC_2, 'JC-2')],
      },
      [fact(JC_1), fact(JC_2, { ownItem: false })],
    );
    const buffer = await buildCustomerJwsoWorkbook(lines, 'Customer All', '2026-12-15');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Lines', 'Documents', 'About']);
    const cells = (sheet: string, r: number, n: number) =>
      Array.from({ length: n }, (_, i) => wb.getWorksheet(sheet)!.getCell(r, i + 1).value ?? null);

    expect(cells('Lines', 1, 19)).toEqual(
      (
        'JWSO No.|JWSO Created On|JWSO Status|Customer|Client PO No.|POL|Item Code|Item Name|' +
        'Order Qty|Plan No.|Plan Qty|Not Planned Qty|RC No.|RC Status|PRO Count|JC Count|' +
        'Completed Qty|Balance Qty|Dispatch Qty'
      ).split('|'),
    );
    expect(cells('Lines', 2, 19)).toEqual([
      'IN-JWSO-00001',
      new Date('2026-12-01T00:00:00Z'), // IST day
      'Open',
      'E2E Customer',
      'PO-9',
      '020',
      '00123/0',
      'Shaft',
      10,
      'PL-1, PL-2',
      8,
      2,
      'IN-RC-1',
      'Approved, Pending',
      1,
      2,
      4,
      6,
      3,
    ]);
    expect(wb.getWorksheet('Lines')!.getCell('B2').numFmt).toBe('dd-mm-yyyy');
    expect(wb.getWorksheet('Lines')!.getCell('F2').numFmt).toBe('@');

    expect(cells('Documents', 1, 14)).toEqual(
      (
        'JWSO No.|Customer|POL|Item Code|Item Name|Plan No.|Plan Qty|RC No.|RC Status|PRO No.|' +
        'PRO Status|JC No.|JC Status|JC Completed Qty'
      ).split('|'),
    );
    const lead = ['IN-JWSO-00001', 'E2E Customer', '020', '00123/0', 'Shaft'];
    const approved = ['IN-RC-1', 'Approved'];
    expect([2, 3, 4].map((r) => cells('Documents', r, 14))).toEqual([
      [...lead, 'PL-1', 4, ...approved, 'PRO-1', 'Open', 'JC-1', 'Open', 4],
      [...lead, 'PL-2', 4, null, 'Pending', null, 'Pending', null, 'Pending', null],
      [...lead, null, null, ...approved, null, 'Pending', 'JC-2', 'Open', null],
    ]);
    expect(wb.getWorksheet('About')!.getCell('A2').value).toBe('Made on: 15-12-2026');
  });

  it('no lines: the headers alone', async () => {
    const wb = new ExcelJS.Workbook();
    const buffer = await buildCustomerJwsoWorkbook([], 'Customer All', '2026-12-15');
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(wb.getWorksheet('Lines')!.rowCount).toBe(1);
    expect(wb.getWorksheet('Documents')!.rowCount).toBe(1);
  });
});
