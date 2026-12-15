// ADR-333 — the pure rules behind /jwso-line-status/* and the Excel file.
// No database: run with `npx vitest run src/modules/jwso-line-status/service.unit.test.ts`.
import {
  JWSO_LINE_STATUS_EXCEL_SHEETS,
  summariseJwsoLines,
  type JwsoLineRow,
} from '@innovic/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { brokenChecks, daysFromRows, foldJcProgress, rangeProblem, rcStateOf } from './day-rules';
import { buildJwsoLineStatusWorkbook, lineCells } from './excel';

let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const JW_A = id();
const JW_B = id();

const row = (over: Partial<JwsoLineRow> = {}): JwsoLineRow => ({
  jwId: JW_A,
  jwCode: 'IN-JWSO-00001',
  jwCreatedAt: '2026-11-30T20:00:00.000Z',
  jwCreatedByName: 'E2E Creator',
  customerName: 'E2E Customer',
  jwLineId: id(),
  lineNo: 1,
  clientPoLineNo: '20',
  itemCode: '00123',
  drawingRev: '0',
  partName: 'Shaft',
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
  ...over,
});

/** Every stage and every RM / RC state once. */
const mixed: JwsoLineRow[] = [
  row(), // not planned, RM not done
  row({ rmStatus: 'none' }), // no RM requirement
  row({
    planCount: 1,
    planQty: 10,
    planNos: 'PL-1',
    rcState: 'pending',
    rmStatus: 'part_done',
    rmReceivedQty: 4,
  }),
  row({
    jwId: JW_B,
    planCount: 2,
    planQty: 8,
    rcState: 'not_approved',
    jcCount: 1,
    jcQty: 8,
    rmStatus: 'done',
    rmReceivedQty: 10,
  }),
  row({
    jwId: JW_B,
    planCount: 1,
    planQty: 10,
    rcState: 'ready',
    jcCount: 1,
    jcQty: 10,
    jcStarted: true,
    completedQty: 3,
  }),
  row({
    jwId: JW_B,
    planCount: 1,
    planQty: 10,
    rcState: 'ready',
    jcCount: 2,
    jcQty: 10,
    jcStarted: true,
    completedQty: 10,
    returnedQty: 6,
  }),
  row({
    orderQty: 2.5,
    planCount: 1,
    planQty: 3,
    rcState: 'ready',
    jcCount: 1,
    jcQty: 3,
    completedQty: 3,
  }),
];

describe('rcStateOf', () => {
  it('unplanned line → none', () => expect(rcStateOf(0, 0, null, null)).toBe('none'));
  it('no route-card plan → pending', () => expect(rcStateOf(1, 0, null, null)).toBe('pending'));
  it('a plan without a card → pending', () =>
    expect(rcStateOf(2, 2, false, false)).toBe('pending'));
  it('cards, one not approved → not_approved', () =>
    expect(rcStateOf(2, 2, true, false)).toBe('not_approved'));
  it('all approved → ready', () => expect(rcStateOf(1, 1, true, true)).toBe('ready'));
});

describe('rangeProblem', () => {
  const today = '2026-12-05';
  it('accepts a range ending today', () =>
    expect(rangeProblem('2026-11-21', today, today)).toBeNull());
  it('refuses To after today', () =>
    expect(rangeProblem('2026-11-21', '2026-12-06', today)).toMatch(/after today/));
  it('refuses From after To', () =>
    expect(rangeProblem('2026-12-05', '2026-12-01', today)).toMatch(/on or before/));
  it('refuses more than 92 days', () =>
    expect(rangeProblem('2026-09-01', today, today)).toMatch(/at most 92/));
});

describe('the always-holds checks', () => {
  it('hold on every stage / state mix', () => expect(brokenChecks(mixed)).toEqual([]));
  it('hold on no rows', () => expect(brokenChecks([])).toEqual([]));
  it('hold on every single row alone', () => {
    for (const r of mixed) expect(brokenChecks([r])).toEqual([]);
  });
});

describe('daysFromRows', () => {
  it('newest first, empty days left out', () => {
    const byDay = new Map([
      ['2026-12-01', mixed],
      ['2026-12-03', mixed.slice(0, 2)],
      ['2026-12-04', []],
    ]);
    const days = daysFromRows('2026-11-30', '2026-12-05', byDay);
    expect(days.map((d) => d.date)).toEqual(['2026-12-03', '2026-12-01']);
    expect(days[1]!.lineWise.lines).toBe(mixed.length);
    expect(days[1]!.lineWise.jwso).toBe(2);
    expect(days[0]!.lineWise.notPlanned).toBe(2);
  });
});

describe('lineCells', () => {
  it('blank (null) for missing values, labels for states, caps at order qty', () => {
    const c = lineCells('2026-12-05', mixed[6]!);
    expect((c[2] as Date).toISOString().slice(0, 10)).toBe('2026-12-01'); // IST day of Created On
    expect(c[3]).toBe('E2E Creator');
    expect(c[5]).toBe('20'); // POL, not our line no
    expect(c[6]).toBe(1);
    expect(c[15]).toBe('Not Done');
    expect(c[16]).toBe('RC Ready');
    expect(c[21]).toBe(2.5); // completed capped at order
    expect(c[22]).toBe(0); // balance
    expect(c[23]).toBe('Fully Completed');
    const u = lineCells('2026-12-05', mixed[0]!);
    expect(u[11]).toBeNull();
    expect(u[16]).toBeNull();
    expect(u).not.toContain('—');
  });
});

describe('buildJwsoLineStatusWorkbook', () => {
  it('5 sheets in order, header at A1, real dates, % as fraction, no weekday names', async () => {
    const byDay = new Map([
      ['2026-12-04', mixed.slice(0, 3)],
      ['2026-12-05', mixed],
    ]);
    const { buffer, lineRows, dayCount } = await buildJwsoLineStatusWorkbook(
      '2026-12-01',
      '2026-12-05',
      byDay,
    );
    expect(dayCount).toBe(2);
    expect(lineRows).toBe(3 + mixed.length);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual([...JWSO_LINE_STATUS_EXCEL_SHEETS]);
    const lw = wb.getWorksheet('Line-wise')!;
    expect(lw.getCell('A1').value).toBe('Date');
    expect(lw.getCell('B1').value).toBe('JWSO');
    expect(lw.getCell('A2').value).toBeInstanceOf(Date);
    expect((lw.getCell('A2').value as Date).toISOString().slice(0, 10)).toBe('2026-12-04'); // oldest first
    const qw = wb.getWorksheet('Qty-wise')!;
    const pctCol = (qw.getRow(1).values as unknown[]).indexOf('% Completed');
    const pct = qw.getCell(3, pctCol).value as number;
    expect(pct).toBeGreaterThan(0);
    expect(pct).toBeLessThanOrEqual(1);
    const ps = wb.getWorksheet('% Summary')!;
    expect(ps.getCell('A1').value).toBe('As on');
    expect(ps.getCell('A3').value).toBe('Lines Head');
    expect(ps.getCell('A4').value).toBe('Total Lines');
    expect(ps.getCell('C4').value).toBe(1);
    expect(ps.getCell('E3').value).toBe('Qty Head');
    const li = wb.getWorksheet('Lines')!;
    expect(li.getCell('H1').value).toBe('Item Code');
    expect(li.getCell('H2').value).toBe('00123');
    expect(li.getCell('C1').value).toBe('JWSO Created On');
    expect(li.getCell('F1').value).toBe('POL');
    expect(li.getCell('D1').value).toBe('JWSO Created By');
    const text: string[] = [];
    for (const ws of wb.worksheets)
      ws.eachRow((r) => r.eachCell((c) => text.push(String(c.value ?? ''))));
    expect(text.join(' ')).not.toMatch(/Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday/);
  });
});

describe('foldJcProgress (§26.2 level: own item only adds qty)', () => {
  it('a child-part JC counts and starts the line but adds no qty', () => {
    const m = foldJcProgress([
      { jcId: 'J1', lineId: 'L1', ownItem: true, orderQty: 5, doneQty: 7, started: false },
      { jcId: 'J2', lineId: 'L1', ownItem: false, orderQty: 40, doneQty: 40, started: true },
    ]);
    expect(m.get('L1')).toEqual({ count: 2, qty: 5, started: true, completed: 5 });
  });
  it('only child-part JCs: counted, started, zero qty', () => {
    const m = foldJcProgress([
      { jcId: 'J3', lineId: 'L2', ownItem: false, orderQty: 12, doneQty: 3, started: true },
    ]);
    expect(m.get('L2')).toEqual({ count: 1, qty: 0, started: true, completed: 0 });
  });
});

describe('JC-only and short-closed lines keep the checks', () => {
  it('JC-only line (no plan) with a real RC state', () => {
    const r = row({
      jcCount: 1,
      jcQty: 10,
      rcState: 'not_approved',
      jcStarted: true,
      completedQty: 4,
    });
    expect(rcStateOf(1, 1, true, false)).toBe('not_approved');
    expect(brokenChecks([r])).toEqual([]);
  });
  it('short-closed line: order = completed, nothing pending', () => {
    const r = row({
      orderQty: 6,
      planCount: 1,
      planQty: 10,
      rcState: 'ready',
      jcCount: 1,
      jcQty: 10,
      completedQty: 6,
      rmStatus: 'done',
      rmReceivedQty: 6,
    });
    const { qtyWise } = summariseJwsoLines([r]);
    expect(qtyWise.balanceQty).toBe(0);
    expect(qtyWise.rmPendingQty).toBe(0);
    expect(brokenChecks([r])).toEqual([]);
  });
});
