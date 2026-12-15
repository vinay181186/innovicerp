// JWSO Line / Qty Status (ADR-333) — the 5-sheet Excel file, a copy of the
// owner-approved sample (Reports/JWSO Line-Qty Status - export sample
// 2026-12-05 v4.xlsx): Line-wise, Qty-wise, % Summary, Lines, About.
// Plain data: one header row at A1, no merged cells, real dates and numbers,
// blank instead of "—", each data sheet an Excel Table. No weekday names.
// Headings come from the shared head lists; figures from summariseJwsoLines.

import {
  JWSO_LINE_STAGE_LABELS,
  JWSO_LINE_STATUS_EXCEL_SHEETS,
  JWSO_LINE_WISE_HEADS,
  JWSO_QTY_WISE_HEADS,
  lineQty,
  lineStage,
  pctSummary,
  planQtyOf,
  rmReceivedOf,
  sfTodayIst,
  summariseJwsoLines,
  type JwsoLineRow,
  type JwsoRcState,
  type JwsoRmStatus,
} from '@innovic/shared';
import ExcelJS from 'exceljs';
import { daysFromRows } from './day-rules';

export const DATE_FMT = 'dd-mm-yyyy';
const PCT_FMT = '0.0%';
const TABLE_STYLE = 'TableStyleMedium2';
const DATA_BAR_COLOR = 'FF5B9BD5';

const [SHEET_LINE, SHEET_QTY, SHEET_PCT, SHEET_LINES, SHEET_ABOUT] = JWSO_LINE_STATUS_EXCEL_SHEETS;

const RM_LABEL: Record<JwsoRmStatus, string> = {
  done: 'Done',
  part_done: 'Part Done',
  not_done: 'Not Done',
  // No customer RM needed: nothing pending — the summariser counts it as Done.
  none: 'Done',
};

const RC_LABEL: Record<JwsoRcState, string | null> = {
  ready: 'RC Ready',
  not_approved: 'RC Not Approved',
  pending: 'RC Pending',
  none: null,
};

/** A YYYY-MM-DD day as a real Excel date (UTC midnight, no time drift). */
export const xlDate = (d: string): Date => new Date(`${d}T00:00:00Z`);

export type Cell = string | number | Date | null;

const colWidth = (h: string): number => Math.max(10, Math.min(32, h.length + 4));

/** One header row at A1 + rows as an Excel Table; freeze B2. */
export function dataSheet(
  wb: ExcelJS.Workbook,
  name: string,
  tableName: string,
  header: readonly string[],
  rows: readonly Cell[][],
  formats: Record<number, string>,
): ExcelJS.Worksheet {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
  if (rows.length === 0) {
    ws.addRow([...header]).font = { bold: true };
  } else {
    ws.addTable({
      name: tableName,
      ref: 'A1',
      headerRow: true,
      style: { theme: TABLE_STYLE, showRowStripes: true },
      columns: header.map((h) => ({ name: h, filterButton: true })),
      rows: rows.map((r) => [...r]),
    });
  }
  header.forEach((h, i) => {
    const col = ws.getColumn(i + 1);
    col.width = colWidth(h);
    const fmt = formats[i + 1];
    if (fmt) {
      for (let r = 2; r <= rows.length + 1; r++) ws.getCell(r, i + 1).numFmt = fmt;
    }
  });
  return ws;
}

const LINE_HEADER = [
  'Date',
  'JWSO No.',
  'JWSO Created On',
  'JWSO Created By',
  'Customer',
  'POL',
  'Ln',
  'Item Code',
  'Drawing Rev',
  'Part Name',
  'Order Qty',
  'Plan No.',
  'Plan Qty',
  'Not Planned Qty',
  'RM Received Qty',
  'Party GRN Status',
  'RC State',
  'PRO No.',
  'JC No.',
  'JC Qty',
  'JC Not Released Qty',
  'Completed Qty',
  'Balance Qty',
  'Stage',
  'Dispatch Qty',
] as const;

/** One JWSO line on one day as a Lines-sheet row (same rules as the summariser). */
export function lineCells(date: string, r: JwsoLineRow): Cell[] {
  const q = lineQty(r);
  return [
    xlDate(date),
    r.jwCode,
    // The JWSO's Created On as its IST day (real date cell).
    xlDate(sfTodayIst(new Date(r.jwCreatedAt))),
    r.jwCreatedByName,
    r.customerName,
    r.clientPoLineNo,
    r.lineNo,
    r.itemCode,
    r.drawingRev,
    r.partName,
    r.orderQty,
    r.planNos,
    planQtyOf(r),
    q.notPlannedQty,
    rmReceivedOf(r),
    RM_LABEL[r.rmStatus],
    RC_LABEL[r.rcState],
    r.proNos,
    r.jcNos,
    r.jcQty,
    q.jcNotReleasedQty,
    Math.min(r.completedQty, r.orderQty),
    q.balanceQty,
    JWSO_LINE_STAGE_LABELS[lineStage(r)],
    r.returnedQty,
  ];
}

function pctSheet(wb: ExcelJS.Workbook, asOn: string | null, rows: readonly JwsoLineRow[]): void {
  const ws = wb.addWorksheet(SHEET_PCT, { views: [{ showGridLines: false }] });
  ws.getCell('A1').value = 'As on';
  ws.getCell('A1').font = { bold: true };
  if (asOn) {
    ws.getCell('B1').value = xlDate(asOn);
    ws.getCell('B1').numFmt = DATE_FMT;
    ws.getCell('B1').font = { bold: true };
  }
  const pct = pctSummary(summariseJwsoLines(rows));
  const small = (
    col: number,
    tableName: string,
    header: [string, string, string],
    items: ReturnType<typeof pctSummary>['lines'],
  ) => {
    const letter = (c: number) => ws.getColumn(c).letter;
    ws.addTable({
      name: tableName,
      ref: `${letter(col)}3`,
      headerRow: true,
      style: { theme: TABLE_STYLE, showRowStripes: true },
      columns: header.map((h) => ({ name: h, filterButton: true })),
      rows: items.map((it) => [it.label, it.figure, it.pct / 100]),
    });
    const end = 3 + items.length;
    for (let r = 4; r <= end; r++) {
      ws.getCell(r, col + 1).alignment = { horizontal: 'center' };
      ws.getCell(r, col + 2).numFmt = PCT_FMT;
      if (items[r - 4]?.isTotal) {
        for (let c = col; c <= col + 2; c++) ws.getCell(r, c).font = { bold: true };
      }
    }
    ws.addConditionalFormatting({
      ref: `${letter(col + 2)}4:${letter(col + 2)}${end}`,
      rules: [
        {
          type: 'dataBar',
          priority: 1,
          minLength: 0,
          maxLength: 100,
          gradient: true,
          border: false,
          negativeBarColorSameAsPositive: true,
          negativeBarBorderColorSameAsPositive: true,
          axisPosition: 'auto',
          direction: 'leftToRight',
          cfvo: [
            { type: 'num', value: 0 },
            { type: 'num', value: 1 },
          ],
          color: { argb: DATA_BAR_COLOR },
        } as unknown as ExcelJS.ConditionalFormattingRule,
      ],
    });
    ws.getColumn(col).width = 22;
    ws.getColumn(col + 1).width = 9;
    ws.getColumn(col + 2).width = 20;
  };
  small(1, 'PctLines', ['Lines Head', 'Lines', '% of Total Lines'], pct.lines);
  ws.getColumn(4).width = 4;
  small(5, 'PctQty', ['Qty Head', 'Qty', '% of Order Qty'], pct.qty);
}

const ABOUT_LINES = [
  'JWSO Line / Qty Status — Innovic ERP export (Reports › JWSO Line / Qty Status).',
  'Line-wise: one row per date, every figure = count of JWSO lines. Qty-wise: one row per date, every figure = pieces. Dates with no saved copy are left out.',
  '% Summary: the latest date of the export range only (As on). Two small tables side by side: Lines (every head as % of Total Lines) and Qty (every head as % of Order Qty). One reference for every %.',
  'Lines: one row per JWSO line per date. Blank cell = nothing to show. Party GRN Status, RC State and Stage use the same rules as the screen.',
  'Checks that always hold: Planned + Not Planned = Total Lines · Party GRN Done + Part Done + Not Done = Total Lines · RC Ready + RC Pending = Planned · JC Released + JC Not Released = Planned · JC Not Started + JC Running + Fully Completed = JC Released · RM Received Qty + RM Pending Qty = Order Qty · RC Ready Qty + RC Pending Qty = Plan Qty · Completed Qty + Balance Qty = Order Qty.',
  'Today is worked out live; earlier dates are the copy saved every 10 minutes (the last copy of the day stands). Dates before the saved copy started were rebuilt from document dates — those use today’s Drawing Rev links and today’s line qty.',
  'Plain data: one header row, no merged cells, real dates and numbers. Each data sheet is an Excel Table (filter, sort, PivotTable and charts work directly).',
];

/** The workbook for the days in from..to (rows per day; empty days left out). */
export async function buildJwsoLineStatusWorkbook(
  from: string,
  to: string,
  byDay: ReadonlyMap<string, readonly JwsoLineRow[]>,
): Promise<{ buffer: Buffer; lineRows: number; dayCount: number }> {
  const days = daysFromRows(from, to, byDay).reverse(); // oldest first
  const wb = new ExcelJS.Workbook();

  dataSheet(
    wb,
    SHEET_LINE,
    'LineWise',
    ['Date', ...JWSO_LINE_WISE_HEADS.map((h) => h.label)],
    days.map((d) => [xlDate(d.date), ...JWSO_LINE_WISE_HEADS.map((h) => d.lineWise[h.key])]),
    { 1: DATE_FMT },
  );

  const pctCol = 2 + JWSO_QTY_WISE_HEADS.findIndex((h) => h.key === 'pctCompleted');
  dataSheet(
    wb,
    SHEET_QTY,
    'QtyWise',
    ['Date', ...JWSO_QTY_WISE_HEADS.map((h) => h.label)],
    days.map((d) => [
      xlDate(d.date),
      ...JWSO_QTY_WISE_HEADS.map((h) =>
        h.key === 'pctCompleted' ? d.qtyWise.pctCompleted / 100 : d.qtyWise[h.key],
      ),
    ]),
    { 1: DATE_FMT, [pctCol]: PCT_FMT },
  );

  const latest = days.length > 0 ? days[days.length - 1]!.date : null;
  pctSheet(wb, latest, latest ? (byDay.get(latest) ?? []) : []);

  const lineRows: Cell[][] = [];
  for (const d of days)
    for (const r of byDay.get(d.date) ?? []) lineRows.push(lineCells(d.date, r));
  const ws = dataSheet(wb, SHEET_LINES, 'Lines', LINE_HEADER, lineRows, {
    1: DATE_FMT,
    3: DATE_FMT,
    6: '@',
    8: '@',
    9: '@',
  });
  ws.getColumn(5).width = 28;
  ws.getColumn(10).width = 28;

  const about = wb.addWorksheet(SHEET_ABOUT);
  for (const line of ABOUT_LINES) about.addRow([line]);
  about.getColumn(1).width = 160;

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, lineRows: lineRows.length, dayCount: days.length };
}
