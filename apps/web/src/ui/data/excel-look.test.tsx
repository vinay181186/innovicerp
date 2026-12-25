// ADR-339: the Excel sheet that looks like the table on screen.
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';

import type { DataTableColumn } from './data-table-types';
import { cellLook, nodeLook } from './excel-cell-look';
import { type LookTable, fitSpans, lookSheet } from './excel-look';

// excel-look → … → api.ts → env.ts throws without VITE_* vars (CI has none) — same mocks as dept-order.test.ts.
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

interface Row {
  day: string;
  live: boolean;
  qty: number | null;
}
const COLS: DataTableColumn<Row>[] = [
  {
    id: 'day',
    header: 'Date',
    kind: 'date',
    render: (r) => (
      <>
        {r.day}
        {r.live ? <span className="live"> Live</span> : null}
      </>
    ),
  },
  {
    id: 'qty',
    header: 'Order Qty',
    kind: 'num',
    render: (r) => (r.qty === null ? '—' : r.qty.toLocaleString('en-IN')),
  },
];
const ROWS: Row[] = [
  { day: '17-12-2026 Thu', live: true, qty: 125000.5 },
  { day: '16-12-2026 Wed', live: false, qty: null },
];
const table = (over: Partial<LookTable<Row, never>> = {}): LookTable<Row, never> => ({
  sheet: 'Days',
  title: 'SO / JWSO Status',
  facts: [{ label: '', value: 'Every day' }],
  columns: COLS,
  rows: ROWS,
  classes: { live: { color: '--green2', bold: true } },
  ...over,
});
async function book(...tables: LookTable<Row, never>[]): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  for (const t of tables) lookSheet(t)(wb);
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(await wb.xlsx.writeBuffer());
  return back;
}

describe('a plain table', () => {
  it('has no band and no Total row when the screen has none', async () => {
    const ws = (await book(table())).worksheets[0]!;
    expect([1, 2].map((c) => ws.getCell(4, c).value)).toEqual(['DATE', 'ORDER QTY']);
    expect(ws.rowCount).toBe(6);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', ySplit: 4 });
  });

  it('keeps numbers as numbers, a dash as a dash and both looks of one cell', async () => {
    const ws = (await book(table())).worksheets[0]!;
    expect([ws.getCell('B5').value, ws.getCell('B6').value]).toEqual([125000.5, '—']);
    expect(ws.getCell('B5').numFmt).toContain(',##0.0');
    const cell = ws.getCell('A5').value as ExcelJS.CellRichTextValue;
    expect(cell.richText.map((t) => [t.text, t.font?.bold ?? false])).toEqual([
      ['17-12-2026 Thu', false],
      [' Live', true],
    ]);
    expect(ws.getCell('A6').value).toBe('16-12-2026 Wed');
  });

  it('draws the group line, and the Total of the rows given', async () => {
    const withTotal = COLS.map((c) =>
      c.id === 'qty' ? { ...c, total: (r: Row[]) => r.length } : { ...c, total: 'Total' },
    );
    const ws = (await book(table({ columns: withTotal, endsGroup: (r) => !r.live })))
      .worksheets[0]!;
    expect(ws.getCell('A5').border.bottom?.style).toBe('thin');
    expect(ws.getCell('A6').border.bottom?.style).toBe('medium');
    expect([ws.getCell('A7').value, ws.getCell('B7').value]).toEqual(['Total', 2]);
  });

  it('writes a percentage as a number, and a strong row in bold', async () => {
    const columns: DataTableColumn<Row>[] = [
      { id: 'pct', header: '% Done', kind: 'num', render: (r) => (r.live ? '41.5%' : '0%') },
    ];
    const ws = (await book(table({ columns, strong: (_r, i) => i === 0 }))).worksheets[0]!;
    const [a, b] = [ws.getCell('A5'), ws.getCell('A6')];
    expect([a.value, a.numFmt, a.font.bold]).toEqual([0.415, '0.0%', true]);
    expect([b.value, b.numFmt, b.font.bold ?? false]).toEqual([0, '0%', false]);
  });

  it('makes a column wide enough for its heading on two lines', async () => {
    const columns: DataTableColumn<Row>[] = [
      { id: 'a', header: 'Party GRN Part Done', kind: 'num', render: () => 1 },
    ];
    const ws = (await book(table({ columns }))).worksheets[0]!;
    expect(ws.getColumn(1).width).toBeGreaterThan('PARTY GRN'.length * 1.2);
  });

  it('puts several tables in one file', async () => {
    const wb = await book(table({ sheet: 'SO' }), table({ sheet: 'JWSO', rows: [] }));
    expect(wb.worksheets.map((w) => [w.name, w.rowCount])).toEqual([
      ['SO', 6],
      ['JWSO', 4],
    ]);
  });
});

describe('cell look', () => {
  it('a small grey time under a date does not turn the date grey', () => {
    const node = (
      <span>
        17-12-2026<span style={{ color: 'var(--text3)' }}>02:35 PM</span>
      </span>
    );
    expect(cellLook(node, 'mono', {})).toMatchObject({ mono: true });
    expect(cellLook(node, 'mono', {}).color).toBeUndefined();
  });
  it('reads a heading of two lines with a space', () => {
    expect(
      nodeLook(
        <>
          Created
          <br />
          On
        </>,
      ).text,
    ).toBe('Created On');
  });
});

describe('fitSpans', () => {
  it('gives wide details several columns and keeps the same heading in line', () => {
    const main = [5, 10, 10, 10, 12].map((width, i) => ({ width, name: `M${i}` }));
    main[4]!.name = 'BALANCE QTY';
    expect(fitSpans([15, 20, 10], ['A', 'B', 'BALANCE QTY'], main)).toEqual([2, 2, 1]);
  });
});
