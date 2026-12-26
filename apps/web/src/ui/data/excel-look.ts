// An Excel sheet that LOOKS like the table on screen (ADR-339): the same
// columns in the user's order, the coloured band, headings, status chips, red
// figures and Total row. Rows a user can open carry their detail table under
// them as an Excel group (+ / −), open or closed as on screen.
//
// Everything is read from the screen's own DataTable columns, so a change on
// the screen changes the file. ExcelJS loads on the first Excel click only.

import { columnAlign, sfTodayIst } from '@innovic/shared';
import type { Cell, Fill, Workbook, Worksheet } from 'exceljs';
import type { ReactNode } from 'react';

import { safeSheetName, saveXlsx } from '@/lib/excel-export';

import { cellValue, colKind } from './data-table-cells';
import type { DataTableColumn } from './data-table-types';
import { type CellLook, type ClassLook, cellLook, classStyle, nodeLook } from './excel-cell-look';

export interface LookDetail<D> {
  columns: DataTableColumn<D>[];
  rows: D[];
  /** Starts a new line of the detail table: a darker rule above it. */
  startsLine?: ((row: D) => boolean) | undefined;
  open: boolean;
}

export interface LookTable<T, D> {
  /** Tab name. */
  sheet: string;
  title: string;
  /** The filters in words, under the title. */
  facts: ReadonlyArray<{ label: string; value: string }>;
  /** The columns shown, in the order shown. */
  columns: DataTableColumn<T>[];
  /** The band above each column; the same object for the columns of one band.
   *  Leave out when the screen has none. */
  band?: ReadonlyArray<{ label: string; color: string } | undefined> | undefined;
  rows: T[];
  /** Null = this row does not open. */
  detail?: ((row: T) => LookDetail<D>) | null | undefined;
  /** A row in bold (the newest day, a total row). */
  strong?: ((row: T, index: number) => boolean) | undefined;
  /** A dark line under this row (the last row of a day). */
  endsGroup?: ((row: T) => boolean) | undefined;
  /** The looks of the screen's own cell classes. */
  classes?: ClassLook | undefined;
  /** Column classes drawn with a rule on their left. */
  ruleClass?: string | undefined;
}

const TEXT_FONT = 'Calibri';
const CODE_FONT = 'Consolas';
const MAX_TEXT_WIDTH = 45;
/** Column widths (characters) that fill one landscape A4 page at 100 %. */
const PAGE_CHARS = 132;
const DATE_FORMAT = 'dd-mm-yyyy';

type Ink = (token: string) => { argb: string } | undefined;

/** Theme colours as Excel wants them, read from the page. */
function themeInk(): Ink {
  const css = getComputedStyle(document.documentElement);
  const seen = new Map<string, { argb: string } | undefined>();
  return (token) => {
    if (!seen.has(token)) {
      const hex = /^#([0-9a-f]{6})$/i.exec(css.getPropertyValue(token).trim())?.[1];
      seen.set(token, hex ? { argb: `FF${hex.toUpperCase()}` } : undefined);
    }
    return seen.get(token);
  };
}

const solid = (c: { argb: string } | undefined): Fill =>
  c ? { type: 'pattern', pattern: 'solid', fgColor: c } : { type: 'pattern', pattern: 'none' };

const heading = <R>(c: DataTableColumn<R>): string =>
  nodeLook(c.header).text.replace(/\s+/g, ' ').trim().toUpperCase();

function alignOf<R>(c: DataTableColumn<R>): 'left' | 'center' | 'right' {
  const kind = colKind(c);
  return columnAlign({
    heading: c.label ?? heading(c),
    numeric: kind === 'num',
    money: c.money === true,
    fixed: kind === 'date' || kind === 'badge',
  });
}

const PERCENT = /^-?\d+(\.\d+)?%$/;

/** A number, a date or the words shown. */
function valueOf<R>(c: DataTableColumn<R>, row: R, look: CellLook): string | number | Date {
  const kind = colKind(c);
  const text = look.text.trim();
  if (kind === 'num' && /^-?[\d,]*\.?\d+$/.test(text)) return Number(text.replace(/,/g, ''));
  // "41.5%" is a number too: 0.415 shown as a percentage.
  if (PERCENT.test(text)) return Number((Number(text.slice(0, -1)) / 100).toFixed(6));
  if (kind === 'date') {
    const shown = /^(\d\d)-(\d\d)-(\d{4})$/.exec(text);
    // Excel has no date before 1900 (an old 0001-01-01 placeholder): kept as words.
    if (shown && Number(shown[3]) < 1900) return text;
    if (shown) return new Date(`${shown[3]}-${shown[2]}-${shown[1]}T00:00:00Z`);
    const raw = c.filterValue?.(row);
    // Excel keeps no time zone: the India day, written as that day.
    if (typeof raw === 'string' && raw) return new Date(`${sfTodayIst(new Date(raw))}T00:00:00Z`);
  }
  return text;
}

/** 1,25,000.5 — Indian commas, and only the decimals the number has. */
function numberFormat(n: number, text: string): string {
  if (PERCENT.test(text)) return text.replace(/^-/, '').replace(/^\d+/, '0').replace(/\d/g, '0');
  const dec = String(n).split('.')[1]?.length ?? 0;
  const tail = dec > 0 ? `.${'0'.repeat(dec)}` : '';
  return `[>=10000000]##\\,##\\,##\\,##0${tail};[>=100000]##\\,##\\,##0${tail};#,##0${tail}`;
}

/** Merges `span` cells of a row into the first. ExcelJS's own `mergeCells`
 *  compares each merge with every earlier one: minutes on a long list. Here the
 *  blocks never overlap, so only the record it writes to the file is added. */
function mergeAcross(ws: Worksheet, row: number, first: number, span: number): void {
  if (span < 2) return;
  const master = ws.getCell(row, first);
  for (let i = 1; i < span; i++) ws.getCell(row, first + i).merge(master);
  const last = ws.getCell(row, first + span - 1);
  const { _merges } = ws as unknown as { _merges: Record<string, { range: string }> };
  _merges[master.address] = { range: `${master.address}:${last.address}` };
}

interface Shown {
  look: CellLook;
  value: string | number | Date;
}

const shownCell = <R>(c: DataTableColumn<R>, row: R, i: number, own: ClassLook): Shown => {
  const look = cellLook(cellValue(c, row, i), c.className, own);
  return { look, value: valueOf(c, row, look) };
};

/** Room for a value, in Excel's characters. */
function room({ look, value }: Shown): number {
  if (value instanceof Date) return DATE_FORMAT.length + 2;
  return look.text.length * (look.mono ? 1.1 : 1) + 2;
}

/** Room for a column: its widest value and its heading on two lines. */
function widthOf<R>(c: DataTableColumn<R>, cells: Shown[]): number {
  const words = heading(c).split(' ');
  // The row is two lines high: the split whose longer line is shortest.
  const lines = words.map((_w, i) =>
    Math.max(words.slice(0, i).join(' ').length, words.slice(i).join(' ').length),
  );
  const head = Math.min(...lines) * 1.2 + 2;
  const widest = cells.reduce((w, x) => Math.max(w, room(x)), head);
  return colKind(c) === 'text' ? Math.min(widest, MAX_TEXT_WIDTH) : widest;
}

/** Lays the detail columns over the main ones: how many main columns each takes.
 *  Wide ones take several; a heading that is also the main one stays under it. */
export function fitSpans(
  need: readonly number[],
  names: readonly string[],
  main: ReadonlyArray<{ width: number; name: string }>,
): number[] {
  const n = need.length;
  const m = main.length;
  if (m < n) return need.map(() => 1);
  // best[i][j]: the first i detail columns over exactly the first j main ones.
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(Infinity));
  const took = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  best[0]![0] = 0;
  for (let i = 1; i <= n; i++)
    for (let j = i; j <= m - (n - i); j++) {
      let width = 0;
      for (let span = 1; j - span >= i - 1; span++) {
        width += main[j - span]!.width;
        const short = Math.max(0, need[i - 1]! - width);
        const spare = Math.max(0, width - need[i - 1]!);
        const under = span === 1 && main[j - 1]!.name === names[i - 1] ? 400 : 0;
        const cost = best[i - 1]![j - span]! + short * short * 4 + spare * spare * 0.2 - under;
        if (cost < best[i]![j]!) {
          best[i]![j] = cost;
          took[i]![j] = span;
        }
      }
    }
  const spans: number[] = [];
  for (let i = n, j = m; i > 0; i--) {
    const span = took[i]![j]!;
    spans.unshift(span);
    j -= span;
  }
  return spans;
}

/** The finished sheet, added to `wb`. */
export function addLookSheet<T, D>(wb: Workbook, t: LookTable<T, D>): Worksheet {
  const ink = themeInk();
  const own = t.classes ?? {};
  const cols = t.columns;
  const ruled = (c: { className?: string | undefined }): boolean =>
    !!t.ruleClass && (c.className ?? '').split(' ').includes(t.ruleClass);

  const body = t.rows.map((r, i) => {
    const strong = t.strong?.(r, i) === true;
    return cols.map((c) => {
      const x = shownCell(c, r, i, own);
      return strong ? { ...x, look: { ...x.look, bold: true } } : x;
    });
  });
  const hasTotal = cols.some((c) => c.total !== undefined);
  const total = cols.map((c): Shown => {
    const node = (typeof c.total === 'function' ? c.total(t.rows) : c.total) as ReactNode;
    const look = cellLook(node, c.className, own);
    const n = colKind(c) === 'num' && look.text ? Number(look.text.replace(/,/g, '')) : NaN;
    return { look: { ...look, bold: true }, value: Number.isFinite(n) ? n : look.text };
  });
  const widths = cols.map((c, i) => widthOf(c, [...body.map((r) => r[i]!), total[i]!]));

  // The detail tables share one layout, whatever rows they hold.
  const details = t.detail ? t.rows.map(t.detail) : [];
  const subCols = details[0]?.columns ?? [];
  const subBody = details.map((d) =>
    d.rows.map((r, i) => subCols.map((c) => shownCell(c, r, i, own))),
  );
  const need = subCols.map((c, i) =>
    widthOf(
      c,
      subBody.flatMap((rows) => rows.map((r) => r[i]!)),
    ),
  );
  while (subCols.length > widths.length) widths.push(0);
  const spans = fitSpans(
    need,
    subCols.map(heading),
    widths.map((width, i) => ({ width, name: cols[i] ? heading(cols[i]!) : '' })),
  );
  const starts: number[] = [];
  spans.reduce((at, span, i) => {
    starts.push(at);
    const last = at + span - 1;
    const have = widths.slice(at, last + 1).reduce((a, w) => a + w, 0);
    // A long name may be cut, as on screen; a number or a status never is.
    if (have < need[i]! && (colKind(subCols[i]!) !== 'text' || last >= cols.length))
      widths[last]! += need[i]! - have;
    return at + span;
  }, 0);

  const headAt = t.band ? 5 : 4;
  const ws = wb.addWorksheet(safeSheetName(t.sheet), {
    views: [{ state: 'frozen', xSplit: 2, ySplit: headAt, showGridLines: false }],
    pageSetup: {
      orientation: 'landscape',
      paperSize: 9,
      // Not fitToPage: with the group setting below, ExcelJS then writes a file
      // Excel refuses to open.
      scale: Math.max(
        10,
        Math.min(100, Math.floor((PAGE_CHARS * 100) / widths.reduce((a, w) => a + w, 0))),
      ),
      printTitlesRow: `4:${headAt}`,
      margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
    },
  });
  ws.properties.outlineProperties = { summaryBelow: false, summaryRight: false };
  if (details.length > 0) ws.properties.outlineLevelRow = 1;
  widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));

  const line = (token: string, style: 'thin' | 'medium' = 'thin') => {
    const color = ink(token);
    return color ? { style, color } : { style };
  };
  const font = (look: Omit<CellLook, 'text'>, size = 10) => {
    const color = ink(look.color ?? '--text');
    return {
      name: look.mono ? CODE_FONT : TEXT_FONT,
      size,
      bold: look.bold ?? false,
      ...(color ? { color } : {}),
    };
  };
  const write = (cell: Cell, x: Shown, align: 'left' | 'center' | 'right', back?: string): void => {
    const chip = x.look.fill !== undefined;
    cell.value = typeof x.value === 'string' && chip ? x.value.toUpperCase() : x.value;
    if (x.look.runs && !chip && x.value === x.look.text.trim())
      cell.value = {
        // Excel refuses a file with an empty piece of text.
        richText: x.look.runs
          .filter((run) => run.text !== '')
          .map((run) => ({ text: run.text, font: font({ ...x.look, ...run }) })),
      };
    if (typeof x.value === 'number') cell.numFmt = numberFormat(x.value, x.look.text.trim());
    if (x.value instanceof Date) cell.numFmt = DATE_FORMAT;
    cell.font = font(x.look, chip ? 9 : 10);
    const fill = x.look.fill ?? back;
    if (fill) cell.fill = solid(ink(fill));
    cell.alignment = { vertical: 'middle', horizontal: align };
  };
  const writeHead = <R>(cell: Cell, c: DataTableColumn<R>, size: number): void => {
    cell.value = heading(c);
    const color =
      /^var\((--[\w-]+)\)$/.exec(c.headColor ?? '')?.[1] ??
      classStyle(c.headClassName, own).color ??
      '--blue2';
    cell.font = font({ bold: true, color }, size);
    cell.fill = solid(ink('--bg4'));
    cell.alignment = { vertical: 'middle', horizontal: alignOf(c), wrapText: true };
  };

  ws.getCell(1, 1).value = t.title;
  ws.getCell(1, 1).font = font({ bold: true, color: '--blue2' }, 16);
  ws.getRow(1).height = 24;
  ws.getCell(2, 1).value = {
    // Excel refuses a file with an empty piece of text.
    richText: t.facts.flatMap((f) =>
      [
        { text: f.label && `${f.label} `, font: font({ color: '--text2' }) },
        { text: `${f.value}      `, font: font({ bold: true }) },
      ].filter((x) => x.text !== ''),
    ),
  };
  ws.getRow(3).height = 6;
  if (t.band) ws.getRow(4).height = 16;
  ws.getRow(headAt).height = 28;

  for (let i = 0; t.band && i < cols.length; ) {
    const band = t.band[i];
    let end = i + 1;
    while (end < cols.length && t.band[end] === band) end++;
    mergeAcross(ws, 4, i + 1, end - i);
    const cell = ws.getCell(4, i + 1);
    cell.value = band?.label ?? '';
    cell.fill = solid(ink(band?.color ?? '--blue2'));
    cell.font = font({ bold: true, color: '--bg2' });
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    if (i > 0) cell.border = { left: line('--bg2', 'medium') };
    i = end;
  }
  cols.forEach((c, i) => {
    const cell = ws.getCell(headAt, i + 1);
    writeHead(cell, c, 9);
    cell.border = {
      bottom: line('--blue2'),
      right: line('--border'),
      ...(ruled(c) ? { left: line('--border2', 'medium') } : {}),
    };
  });

  let at = headAt + 1;
  const subRow = (open: boolean, height: number, put: (cell: Cell, i: number) => void): void => {
    subCols.forEach((c, i) => {
      const first = starts[i]! + 1;
      mergeAcross(ws, at, first, spans[i]!);
      put(ws.getCell(at, first), i);
      if (ruled(c)) {
        const cell = ws.getCell(at, first);
        cell.border = { ...cell.border, left: line('--border2', 'medium') };
      }
    });
    const row = ws.getRow(at);
    row.height = height;
    row.outlineLevel = 1;
    row.hidden = !open;
    at++;
  };
  body.forEach((cells, r) => {
    const d = details[r];
    const ends = t.endsGroup?.(t.rows[r]!) === true;
    cells.forEach((x, i) => {
      const cell = ws.getCell(at, i + 1);
      write(cell, x, alignOf(cols[i]!), d?.open ? '--blue3' : undefined);
      cell.border = {
        bottom: ends ? line('--blue2', 'medium') : line('--border'),
        right: line('--border'),
        ...(ruled(cols[i]!) ? { left: line('--border2', 'medium') } : {}),
      };
    });
    ws.getRow(at).height = 18;
    at++;
    if (!d) return;
    subRow(d.open, 24, (cell, i) => {
      writeHead(cell, subCols[i]!, 8);
      cell.border = { top: line('--blue2'), bottom: line('--blue2'), right: line('--border') };
    });
    subBody[r]!.forEach((sub, k) => {
      const top = d.startsLine?.(d.rows[k]!) === true;
      subRow(d.open, 17, (cell, i) => {
        write(cell, sub[i]!, alignOf(subCols[i]!));
        cell.border = {
          bottom: line('--border'),
          right: line('--border'),
          ...(top ? { top: line('--border3') } : {}),
        };
      });
    });
  });
  if (!hasTotal) return ws;
  total.forEach((x, i) => {
    const cell = ws.getCell(at, i + 1);
    write(cell, x, alignOf(cols[i]!), '--bg4');
    cell.border = {
      top: line('--border2', 'medium'),
      bottom: line('--blue2', 'medium'),
      right: line('--border'),
      ...(ruled(cols[i]!) ? { left: line('--border2', 'medium') } : {}),
    };
  });
  ws.getRow(at).height = 20;
  return ws;
}

/** One sheet of the file; each may hold its own kind of rows. */
export type LookSheet = (wb: Workbook) => void;
export const lookSheet =
  <T, D>(t: LookTable<T, D>): LookSheet =>
  (wb) =>
    void addLookSheet(wb, t);

/** Makes and saves the file as `<fileName>.xlsx`; the name comes from
 *  `reportFileName` (ADR-355). Null = the user cancelled the Save box. */
export async function exportLook(
  fileName: string,
  sheets: readonly LookSheet[],
): Promise<string | null> {
  const mod = await import('exceljs');
  const wb = new (mod.default ?? mod).Workbook();
  for (const draw of sheets) draw(wb);
  return saveXlsx(`${fileName}.xlsx`, await wb.xlsx.writeBuffer());
}
