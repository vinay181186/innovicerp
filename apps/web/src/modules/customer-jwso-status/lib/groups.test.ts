// Customer JWSO Status (ADR-337): one group per customer / JWSO / item, totals of
// distinct JWSOs, and the print rows (a line's own facts once).
import { type CjsPlan, type CustomerJwsoLine, summariseCustomerJwso } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import { countText, customerOptions, groupLines, itemOptions } from './groups';
import { PRINT_COLUMNS, customerJwsoSheet, printLine, printTotal } from './export';
import type { ReportLine } from '@/lib/print/report-sheet';
import ExcelJS from 'exceljs';
import { cellLook } from '@/ui/data/excel-cell-look';
import { addLookSheet, fitSpans } from '@/ui/data/excel-look';
import { groupColumns } from '../components/group-columns';
import { customerJwsoLook } from './excel';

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

/** Every main column id of the two views used below. */
const groupBandIds = [
  ...new Set(
    (['customer', 'item'] as const).flatMap((v) =>
      groupColumns(v, summariseCustomerJwso([]), () => undefined).map((c) => c.id!),
    ),
  ),
];

describe('Excel looks like the screen (ADR-339)', () => {
  const withPlan = line({
    jwId: 'd',
    plans: [
      plan('PLN-1', 20, [
        { code: 'JC-1', status: 'qc_pending', done: 5 },
        { code: 'JC-2', status: 'open', done: 0 },
      ]),
    ],
  });
  const look = (
    over: Partial<Parameters<typeof customerJwsoLook>[0]> = {},
    lines = [...LINES, withPlan],
  ) => {
    const view = over.view ?? 'item';
    return customerJwsoLook({
      view,
      groups: groupLines(view, lines),
      open: new Set(),
      layout: undefined,
      filter: { status: 'all', pending: 'all' },
      names: {},
      ...over,
    });
  };
  const sheetOf = async (l: ReturnType<typeof look>) => {
    const wb = new ExcelJS.Workbook();
    addLookSheet(wb, l);
    const back = new ExcelJS.Workbook();
    await back.xlsx.load(await wb.xlsx.writeBuffer());
    return back.worksheets[0]!;
  };
  const values = (ws: ExcelJS.Worksheet, r: number): unknown[] => {
    const out: unknown[] = [];
    ws.getRow(r).eachCell((c) => out.push(c.isMerged && c.master !== c ? undefined : c.value));
    return out.filter((v) => v !== undefined);
  };

  it('has the headings, the figures and the Total of the view', async () => {
    const ws = await sheetOf(look());
    expect(ws.name).toBe('Item-wise');
    expect(values(ws, 4)).toEqual([
      'ITEM',
      'PLAN',
      'ROUTE CARD',
      'PRODUCTION ORDER',
      'JOB CARD',
      'QTY',
    ]);
    expect(values(ws, 5).slice(0, 8)).toEqual([
      'SR NO',
      'ITEM CODE',
      'ITEM NAME',
      'JWSOS',
      'LINES',
      'ORDER QTY',
      'NOT PLANNED',
      'PLANNED',
    ]);
    expect(values(ws, 6).slice(0, 6)).toEqual([1, 'SMS-4402/A', 'Bearing Housing', 4, 4, 240]);
    const total = values(ws, ws.rowCount);
    const sum = summariseCustomerJwso([...LINES, withPlan]);
    expect(total.slice(1, 6)).toEqual(['Total', '', sum.jwso, sum.lines, sum.orderQty]);
    expect(total.at(-2)).toBe(sum.balanceQty);
  });

  it('puts the documents under their row, closed unless the row is open on screen', async () => {
    const l = look({ view: 'jwso', open: new Set(['d']) }, [LINES[3]!, withPlan]);
    const ws = await sheetOf(l);
    // 6 = JWSO c, 7-8 its closed detail, 9 = JWSO d, 10 headings, 11-12 its two Job Cards.
    expect([6, 7, 8, 9, 10, 11, 12].map((r) => ws.getRow(r).hidden)).toEqual([
      false,
      true,
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(values(ws, 10)).toContain('PRO NO.');
    expect(values(ws, 11)).toEqual(expect.arrayContaining(['PLN-1', 'PRO-JC-1', 'QC PENDING']));
    // The line's own facts stand once.
    expect(values(ws, 11)[0]).toBe('10');
    expect(values(ws, 12)[0]).toBe('');
    expect(ws.getCell('C6').value).toEqual(new Date('2026-12-09T00:00:00Z'));
  });

  it('follows the hidden and moved columns of the user', async () => {
    const ids = ['sr_no', 'customer', 'orderQty', 'lines'];
    const rest = groupBandIds.filter((id) => !ids.includes(id));
    const layout = {
      tableKey: 'x',
      updatedAt: null,
      columns: [...ids, ...rest].map((columnKey, position) => ({
        columnKey,
        position,
        pinned: position === 0,
        hidden: rest.includes(columnKey),
      })),
    };
    const ws = await sheetOf(look({ view: 'customer', layout }));
    expect(values(ws, 5)).toEqual(['SR NO', 'CUSTOMER', 'ORDER QTY', 'LINES']);
    expect(values(ws, 4)).toEqual(['CUSTOMER']);
    expect(ws.getRow(7).outlineLevel ?? 0).toBe(0);
  });

  it('survives more detail columns than shown main columns, and no rows', async () => {
    const layout = {
      tableKey: 'x',
      updatedAt: null,
      columns: groupBandIds.map((columnKey, position) => ({
        columnKey,
        position,
        pinned: false,
        hidden: true,
      })),
    };
    const ws = await sheetOf(look({ layout, open: new Set(['i1|A']) }));
    expect(values(ws, 7)).toHaveLength(16);
    const none = await sheetOf(look({}, []));
    expect(none.getRow(6).getCell(2).value).toBe('Total');
  });
});

describe('cell look', () => {
  it('reads a chip, a red figure and a plain word', () => {
    const l = customerJwsoLook({
      view: 'jwso',
      groups: groupLines('jwso', LINES),
      open: new Set(),
      layout: undefined,
      filter: { status: 'all', pending: 'all' },
      names: {},
    });
    const g = l.rows[0]!;
    const at = (id: string) => {
      const c = l.columns.find((x) => x.id === id)!;
      return cellLook(c.render!(g, 0), c.className, l.classes!);
    };
    expect(at('jwso_status')).toMatchObject({ text: 'Open', color: '--blue', fill: '--blue3' });
    expect(at('notPlanned')).toMatchObject({ text: '2', color: '--red2', bold: true });
    expect(at('so_no')).toMatchObject({ text: 'IN-JW-a', color: '--blue', mono: true });
    expect(at('client_po_no')).toEqual({ text: 'SMS/PO/2274' });
  });
});

describe('fitSpans', () => {
  it('gives wide details several columns and keeps same headings in line', () => {
    const main = [5, 10, 10, 10, 12].map((width, i) => ({ width, name: `M${i}` }));
    main[4]!.name = 'BALANCE QTY';
    expect(fitSpans([15, 20, 10], ['A', 'B', 'BALANCE QTY'], main)).toEqual([2, 2, 1]);
  });
});
