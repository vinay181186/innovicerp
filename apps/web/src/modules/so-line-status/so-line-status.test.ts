// ADR-357: SO Line / Qty Status is the JWSO screen without the Customer RM block.
import {
  type SoLineRow,
  pctSummary,
  rcPendingLines,
  soAsLineRow,
  summariseSoLines,
} from '@innovic/shared';
import ExcelJS from 'exceljs';
import { expect, it, vi } from 'vitest';

vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/date', async (load) => ({
  ...(await load<typeof import('@/lib/date')>()),
  todayIst: () => '2026-12-25',
}));
const { LINE_TRAIL_COLUMNS, dayFigureColumns, lineColumnBlocks, lineColumns } =
  await import('@/modules/jwso-line-status/components/columns');
const { headBand, headBlocks } = await import('@/modules/jwso-line-status/lib/days');
const { dayLook, daysLooks } = await import('@/modules/jwso-line-status/lib/excel');
const { dayFileName, dayTitle, daysFileName, daysSheet } =
  await import('@/modules/jwso-line-status/lib/export');
const { JWSO_LINE_REPORT, SO_LINE_REPORT } =
  await import('@/modules/jwso-line-status/lib/line-report');
const { duplicateOfText } = await import('@/modules/jwso-line-status/lib/rc-choice');

const SO = SO_LINE_REPORT;
const RM = /\bRM\b|Party GRN/i;
const line = (over: Partial<SoLineRow> = {}): SoLineRow => ({
  soId: 's',
  soCode: 'SO-517',
  soCreatedAt: '2026-12-09T06:00:00.000Z',
  soCreatedByName: null,
  customerName: 'SMS',
  soLineId: 's-4',
  lineNo: 4,
  clientPoLineNo: '40',
  itemCode: 'FC01',
  drawingRev: 'A',
  partName: 'Housing',
  orderQty: 10,
  planNos: 'P-1',
  planCount: 1,
  planQty: 10,
  rcState: 'pending',
  proNos: null,
  jcNos: null,
  jcCount: 0,
  jcQty: 0,
  jcStarted: false,
  completedQty: 0,
  dispatchedQty: 0,
  ...over,
});
const DAY = { date: '2026-12-25', ...summariseSoLines([line()]) };
const R = { from: '2026-12-11', to: '2026-12-25', table: 'both', summary: false } as const;

it.each([JWSO_LINE_REPORT, SO])('$title: one band cell per day-page column', (report) => {
  const columns = lineColumns(new Map(), report);
  const blocks = lineColumnBlocks(report);
  expect(columns).toHaveLength(blocks.length + LINE_TRAIL_COLUMNS);
  // Each block after Order starts on the column that carries its band class.
  const starts = columns.flatMap((c, i) =>
    (c.className ?? '').includes('jls-band-') ? [blocks[i]] : [],
  );
  expect(starts).toEqual([...new Set(blocks)].slice(1));
  const ids = columns.map((c) => c.id);
  expect(report.dayHidden.filter((id) => !ids.includes(id))).toEqual([]);
});

it('has no Customer RM column, head or band', () => {
  const names = [
    ...lineColumns(new Map(), SO).map((c) => c.label ?? String(c.header)),
    ...[...SO.heads.line, ...SO.heads.qty].map((h) => `${h.block} ${h.label}`),
    ...headBand(2, headBlocks(SO.heads.line)).map((g) => String(g.label ?? '')),
    ...daysSheet([DAY], R, null, SO).sections.flatMap((s) =>
      s.columns.map((c) => `${c.group ?? ''} ${c.label}`),
    ),
  ];
  expect(names.filter((n) => RM.test(n))).toEqual([]);
});

it('opens with SO No., and every head has a figure', () => {
  expect(lineColumns(new Map(), SO).find((c) => c.id === 'so_no')?.header).toBe('SO No.');
  const figures = [
    ...dayFigureColumns(SO.heads.line, (d) => d.lineWise).slice(2),
    ...dayFigureColumns(SO.heads.qty, (d) => d.qtyWise).slice(2),
  ];
  expect(figures.filter((c) => typeof c.exportValue?.(DAY) !== 'number')).toEqual([]);
});

it('names its day, its files and a duplicate in SO words', () => {
  expect(dayTitle('2026-12-25', SO)).toBe('SO lines on 25-12-2026');
  expect(dayFileName('2026-12-20', SO)).toBe('SO Line Qty Status - 20-12-2026');
  expect(daysFileName({ ...R, table: 'line' }, SO)).toBe(
    'SO Line Qty Status - 11-12 to 25-12 - 25-12-2026',
  );
  const rows = [line(), line({ soLineId: 's-5', lineNo: 5 })].map(soAsLineRow);
  expect(duplicateOfText(rows[1]!, rcPendingLines(rows))).toBe('SO-517 L4');
});

it('writes the SO Excel: SO words and SO bands, no JWSO', () => {
  const wb = new ExcelJS.Workbook();
  const pct = { date: DAY.date, ...pctSummary(DAY, SO.heads) };
  const base = { report: SO, days: [DAY], pct, layoutOf: () => undefined, readAt: null };
  for (const draw of daysLooks({ ...base, range: R })) draw(wb);
  for (const draw of daysLooks({ ...base, range: { ...R, summary: true } })) draw(wb);
  expect(wb.worksheets.map((w) => w.name)).toEqual([
    'Line-wise',
    'Qty-wise',
    '% Summary Lines',
    '% Summary Qty',
  ]);
  const text = JSON.stringify(wb.worksheets.map((w) => w.getSheetValues()));
  expect(text).toContain('count of SO lines');
  expect(text).not.toMatch(/JWSO|Customer RM|Party GRN|RM (Received|Pending)/i);

  const day = dayLook({
    report: SO,
    date: DAY.date,
    columns: lineColumns(new Map(), SO),
    band: headBand(0, lineColumnBlocks(SO), LINE_TRAIL_COLUMNS),
    defaultHidden: SO.dayHidden,
    layout: undefined,
    rows: [soAsLineRow(line())],
    filters: [],
    count: '1 of 1 lines',
    readAt: null,
  });
  expect([day.sheet, day.title]).toEqual(['SO lines', 'SO lines on 25-12-2026']);
  const bandOf = (id: string) => day.band?.[day.columns.findIndex((c) => c.id === id)]?.label;
  expect(['rc_state', 'stage', 'dispatch_qty'].map(bandOf)).toEqual([
    'ROUTE CARD',
    'PRODUCTION',
    'DISPATCH',
  ]);
});
