// Workbook builder for report exports (T-045).
//
// Mirrors legacy `_rbGenExcel` (legacy HTML L17638-17671) — 3 sheets:
//   1. Report Data — header + rows + total row for numeric columns
//   2. Summary    — only when groupBy is set (group / count / aggregate)
//   3. Report Info — metadata (slug, generatedAt, filters, generatedBy)
//
// Returns a Node Buffer ready for `reply.send()`. Content-type is set
// by the caller via reply.type().

import { columnAlign } from '@innovic/shared';
import ExcelJS from 'exceljs';
import { excelDateValue, fmtDate, fmtDateTime, isIsoDateLike } from './format-date';

export interface ExcelColumn {
  key: string;
  label: string;
  type: 'text' | 'number' | 'date' | 'datetime';
  /** false = no total in the TOTAL row (an Op number, a repeated JC Qty, a cycle time). */
  sum?: boolean | undefined;
}

export interface ExcelRow {
  [key: string]: string | number | null;
}

export interface ExcelSummaryRow {
  group: string;
  count: number;
  aggregate: string | null;
}

export interface BuildWorkbookInput {
  /** Report slug or saved-report id — used in the Info sheet. */
  id: string;
  title: string;
  columns: ExcelColumn[];
  rows: ExcelRow[];
  /** Optional summary section (mirrors legacy "Summary" sheet). */
  summary?: ExcelSummaryRow[];
  summaryFunction?: string | null;
  summaryColumn?: string | null;
  /** Filters echoed back in the Info sheet. */
  filters?: Record<string, string>;
  /** Email of the user who triggered the export. */
  generatedBy?: string | null;
  generatedAt: string;
}

// Real Excel date cells so a date column sorts as dates (owner 2026-11-03).
const DATE_CELL_FORMAT = 'dd-mm-yyyy';
const DATETIME_CELL_FORMAT = 'dd-mm-yyyy hh:mm AM/PM';
/** Wide enough for `03-11-2026 02:35 PM`; a narrower column shows #####. */
const DATETIME_MIN_WIDTH = 20;

/** A text cell holding a date reads like every other date: 03-11-2026. */
function dateText(s: string): string {
  return isIsoDateLike(s) ? fmtDate(s) : s;
}

// Screen words for the summary aggregate (wording clean-up 2026-09-26).
// Display only — the stored function codes (SUM, AVG …) are unchanged.
const AGG_FUNCTION_LABELS: Record<string, string> = {
  SUM: 'Sum',
  COUNT: 'Count',
  AVG: 'Average',
  MIN: 'Min',
  MAX: 'Max',
};

/** "Sum of Order Qty" — the aggregate in words, using the column's label
 *  (the raw key only if the column is not among the exported ones). */
function aggregateLabel(input: BuildWorkbookInput): string | null {
  if (!input.summaryColumn) return null;
  const fn = input.summaryFunction ?? 'SUM';
  const fnLabel = AGG_FUNCTION_LABELS[fn] ?? fn;
  const colLabel =
    input.columns.find((c) => c.key === input.summaryColumn)?.label ?? input.summaryColumn;
  return `${fnLabel} of ${colLabel}`;
}

export async function buildWorkbookBuffer(input: BuildWorkbookInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Innovic ERP';
  wb.created = new Date(input.generatedAt);

  // ─── Sheet 1: Report Data ──────────────────────────────────────────────
  const data = wb.addWorksheet('Report Data');
  data.columns = input.columns.map((c) => ({
    header: c.label,
    key: c.key,
    width:
      c.type === 'number'
        ? 14
        : Math.max(
            c.type === 'datetime' ? DATETIME_MIN_WIDTH : 12,
            Math.min(30, c.label.length + 6),
          ),
  }));
  data.getRow(1).font = { bold: true };

  for (const r of input.rows) {
    data.addRow(
      Object.fromEntries(
        input.columns.map((c) => {
          const v = r[c.key];
          // A date column's blank is a truly empty cell: text would sort above every date.
          if (v === null || v === undefined || v === '') {
            return [c.key, c.type === 'date' || c.type === 'datetime' ? null : ''];
          }
          if (c.type === 'number') return [c.key, Number(v)];
          if (c.type === 'date' || c.type === 'datetime') {
            return [c.key, excelDateValue(String(v), c.type === 'datetime') ?? v];
          }
          return [c.key, v];
        }),
      ),
    );
  }

  // Totals row for numeric columns + a count tag in column 0.
  if (input.rows.length > 0) {
    const totalsRow: Record<string, string | number> = {};
    let firstWritten = false;
    for (const c of input.columns) {
      if (c.type === 'number') {
        if (c.sum === false) continue;
        const total = input.rows.reduce((s, r) => s + Number(r[c.key] ?? 0), 0);
        totalsRow[c.key] = total;
      } else if (!firstWritten) {
        totalsRow[c.key] = `TOTAL (${input.rows.length})`;
        firstWritten = true;
      }
    }
    const row = data.addRow(totalsRow);
    row.font = { bold: true };
  }

  // THE alignment rule (ADR-280) + number format.
  input.columns.forEach((c, i) => {
    const col = data.getColumn(i + 1);
    const isDate = c.type === 'date' || c.type === 'datetime';
    col.alignment = {
      horizontal: columnAlign({ heading: c.label, numeric: c.type === 'number', fixed: isDate }),
    };
    if (c.type === 'number') col.numFmt = '#,##0.00';
    else if (isDate) col.numFmt = c.type === 'date' ? DATE_CELL_FORMAT : DATETIME_CELL_FORMAT;
  });

  // ─── Sheet 2: Summary (only when groupBy is set) ───────────────────────
  if (input.summary && input.summary.length > 0) {
    const summary = wb.addWorksheet('Summary');
    const aggLabel = aggregateLabel(input);
    summary.columns = [
      { header: 'Group', key: 'group', width: 24 },
      { header: 'Count', key: 'count', width: 14 },
      ...(aggLabel ? [{ header: aggLabel, key: 'aggregate', width: 20 }] : []),
    ];
    summary.getRow(1).font = { bold: true };

    let groupTotal = 0;
    let aggTotal = 0;
    for (const s of input.summary) {
      const aggValue = s.aggregate != null ? Number(s.aggregate) : null;
      summary.addRow({
        group: dateText(s.group),
        count: s.count,
        ...(aggLabel ? { aggregate: aggValue ?? 0 } : {}),
      });
      groupTotal += s.count;
      if (aggValue != null) aggTotal += aggValue;
    }
    const totalsRow = summary.addRow({
      group: 'TOTAL',
      count: groupTotal,
      ...(aggLabel ? { aggregate: aggTotal } : {}),
    });
    totalsRow.font = { bold: true };

    if (aggLabel) {
      summary.getColumn(3).alignment = {
        horizontal: columnAlign({ heading: aggLabel, numeric: true }),
      };
      summary.getColumn(3).numFmt = '#,##0.00';
    }
    summary.getColumn(2).alignment = { horizontal: 'center' };
  }

  // ─── Sheet 3: Report Info ──────────────────────────────────────────────
  const info = wb.addWorksheet('Report Info');
  info.columns = [
    { header: 'Field', key: 'k', width: 22 },
    { header: 'Value', key: 'v', width: 50 },
  ];
  info.getRow(1).font = { bold: true };

  info.addRow({ k: 'Report', v: input.title });
  info.addRow({ k: 'Report ID', v: input.id });
  info.addRow({ k: 'Records', v: input.rows.length });
  info.addRow({
    k: 'Columns',
    v: input.columns.map((c) => c.label).join(', '),
  });
  if (input.summary && input.summary.length > 0) {
    info.addRow({
      k: 'Summary',
      v: input.summaryColumn ? `${aggregateLabel(input)} by group` : 'Group count only',
    });
  }
  info.addRow({ k: '', v: '' });
  info.addRow({ k: 'Filters', v: '' });
  if (input.filters && Object.keys(input.filters).length > 0) {
    for (const [k, v] of Object.entries(input.filters)) {
      info.addRow({ k, v: dateText(v) });
    }
  } else {
    info.addRow({ k: '(none)', v: '' });
  }
  info.addRow({ k: '', v: '' });
  info.addRow({ k: 'Generated by', v: input.generatedBy ?? 'system' });
  info.addRow({ k: 'Generated at', v: fmtDateTime(input.generatedAt) });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export const XLSX_CONTENT_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export function xlsxFilename(prefix: string, generatedAt: string): string {
  const stamp = generatedAt.slice(0, 19).replaceAll(':', '-');
  const safe = prefix.replace(/[^a-z0-9-]/gi, '_').toLowerCase();
  return `${safe}-${stamp}.xlsx`;
}
