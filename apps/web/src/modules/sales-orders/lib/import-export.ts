// SO / WO Master — Excel export + the SO form's line-item import. Uses SheetJS.
//
// The bulk multi-SO import (one spreadsheet → many Sales Orders, grouped by
// "SO No") was removed on the user's instruction 2026-08-31: orders are raised
// through + New SO / WO. What remains is the LINE import inside the SO form —
// item code only, name/UOM fetched from Item Master by the form.

import {
  normalizeRevision,
  polError,
  SO_FULFILMENT_STATUS_LABEL,
  type SalesOrderLineListItem,
} from '@innovic/shared';
import * as XLSX from 'xlsx';
import { fmtDate, todayIst } from '@/lib/date';
import { itemCodeWithRev } from '@/lib/item-code';
import {
  coerceDate,
  findPriceHeading,
  NO_PRICE_COLUMN_MSG,
  readLinePrice,
} from '@/lib/xlsx-import';
import { soLinePendingQty } from '../components/so-list-columns';
import { SO_STATUS_LABEL, SO_TYPE_LABEL } from './so-status-label';
import { postExportLog } from '@/lib/excel-export';

// Minimal type for the File System Access API (Chromium-only), used to pop a
// real "Save As" file-explorer dialog. Absent in Firefox/Safari → we fall back.
type SaveFilePicker = (opts: {
  suggestedName?: string;
  types?: { description?: string; accept: Record<string, string[]> }[];
}) => Promise<{
  createWritable: () => Promise<{ write: (d: Blob) => Promise<void>; close: () => Promise<void> }>;
}>;

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Export the SO Master list (already filtered/searched by the caller) to an
// .xlsx — ADR-261: ONE ROW PER SO LINE, the same columns in the same order as
// the on-screen table (the locked lead block first). A line-less SO is one row
// with its line cells blank. Opens a Save-As dialog where the browser supports
// it, else downloads to Downloads.
export async function exportSoListExcel(rows: SalesOrderLineListItem[]): Promise<void> {
  const header = [
    'SO No.',
    'POL',
    'Created On',
    'Item Code',
    'Item Name',
    'SO Date',
    'SO Type',
    'Customer',
    'Client PO No.',
    'Order Qty',
    'JC Qty',
    'Dispatched',
    'Pending',
    'Due Date',
    'SO Status',
    'Fulfilment',
  ];
  const body = rows.map((r) => [
    r.code,
    r.clientPoLineNo ?? '',
    fmtDate(r.lineCreatedAt, ''),
    itemCodeWithRev(r.itemCode, r.itemRevision, ''),
    r.itemName,
    fmtDate(r.soDate, ''),
    SO_TYPE_LABEL[r.type],
    r.customerName ?? '',
    r.clientPoNo ?? '',
    r.lineOrderQty,
    r.lineJcQty,
    r.lineDispatchedQty,
    soLinePendingQty(r),
    fmtDate(r.lineDueDate, ''),
    SO_STATUS_LABEL[r.status],
    r.fulfilmentStatus ? SO_FULFILMENT_STATUS_LABEL[r.fulfilmentStatus] : '',
  ]);
  const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sales Orders');

  const stamp = todayIst();
  const filename = `Sales Orders Export ${stamp}.xlsx`;
  const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([buffer], { type: XLSX_MIME });

  // Preferred path (Chrome/Edge): a native Save-As dialog so the user picks the
  // folder and confirms the .xlsx name.
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  if (typeof picker === 'function') {
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [{ description: 'Excel Workbook', accept: { [XLSX_MIME]: ['.xlsx'] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      void postExportLog({ listTitle: 'SO Master', rowCount: rows.length });
      return;
    } catch (e) {
      // User cancelled the dialog → stop quietly. Any other error → fall back.
      if (e instanceof DOMException && e.name === 'AbortError') return;
    }
  }

  // Fallback (Firefox/Safari, or picker failed): trigger a normal download.
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  void postExportLog({ listTitle: 'SO Master', rowCount: rows.length });
}

// ── In-form line-items import (adds lines to the SO being created/edited) ──
// 'Drawing Rev' sits next to 'Drawing No.' because that is what it describes: the
// revision printed on the customer's drawing. It is compulsory on the form, so a
// sheet that omits the column leaves every imported line on the '0' default and
// the person then has to type each one by hand — which is the whole reason the
// column is here.
// Headers renamed 2026-09-26 (Drawing No → Drawing No., Rev → Drawing Rev,
// Qty → Order Qty); the parser still reads the old names so an older sheet imports.
// The blank template itself is built by the API (GET
// /import-templates/so-lines.xlsx, apps/api/src/modules/import-templates) so
// its columns can carry real Excel dropdowns — SheetJS silently drops data
// validation and cannot write one.

export interface SoLineImportRow {
  itemCodeText: string;
  material?: string | undefined;
  drawingNo?: string | undefined;
  /** Blank in the sheet means "not supplied" — the form falls back to its own
   *  default rather than writing an empty Rev, which the API would reject. */
  revision?: string | undefined;
  /** POL — compulsory (ADR-236); a row without one is skipped with a message. */
  clientPoLineNo: string;
  /** ADR-236: the line's own note (optional). */
  remarks?: string | undefined;
  orderQty: number;
  rate: number;
  dueDate?: string | undefined;
}

export async function parseSoLineFile(
  file: File,
): Promise<{ rows: SoLineImportRow[]; errors: string[]; warnings: string[] }> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]!];
  if (!ws) return { rows: [], errors: ['Workbook has no sheets'], warnings: [] };
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  const errors: string[] = [];
  const rows: SoLineImportRow[] = [];
  // Price problems never skip a row — the line imports at 0 and is named here.
  const warnings: string[] = [];
  const priceHeading = raw[0] ? findPriceHeading(raw[0]) : null;
  if (raw.length && priceHeading === null) warnings.push(NO_PRICE_COLUMN_MSG);
  raw.forEach((r, i) => {
    const itemCodeText = String(r['Item Code'] ?? '').trim();
    const orderQty = Math.round(Number(r['Order Qty'] ?? r['Qty']));
    if (!itemCodeText) {
      errors.push(
        `Row ${i + 2}: "Item Code" is empty. Write the item code only — the item name comes from Item Master. Row skipped.`,
      );
      return;
    }
    if (!Number.isFinite(orderQty) || orderQty <= 0) {
      errors.push(`Row ${i + 2}: "Order Qty" must be a number bigger than 0. Row skipped.`);
      return;
    }
    // 'POL' is the current header; 'CPO Line' is what sheets downloaded
    // before the rename still carry, so both are read. Compulsory (ADR-236).
    const clientPoLineNo = String(r['POL'] ?? r['CPO Line'] ?? '').trim();
    const polMsg = polError(clientPoLineNo);
    if (polMsg) {
      errors.push(`Row ${i + 2}: ${polMsg}. Row skipped.`);
      return;
    }
    rows.push({
      itemCodeText,
      material: String(r['Material'] ?? '').trim() || undefined,
      drawingNo: String(r['Drawing No.'] ?? r['Drawing No'] ?? '').trim() || undefined,
      // ADR-177: capital letters always — 'b' in the sheet lands as 'B'.
      revision: normalizeRevision(String(r['Drawing Rev'] ?? r['Rev'] ?? '')) || undefined,
      clientPoLineNo,
      // Optional (ADR-236). Never cut short here: an over-long note reaches the
      // form box and the save names the limit, rather than losing text silently.
      remarks: String(r['Remarks'] ?? '').trim() || undefined,
      orderQty,
      // ADR-302 + 2026-11-30 — any of LINE_PRICE_HEADINGS, matched without
      // regard to case or spaces; '₹ 1,250' reads as 1250; a bad cell says so.
      rate: readLinePrice(r, priceHeading, i + 2, warnings),
      dueDate: toDate(r['Due Date']),
    });
  });
  return { rows, errors, warnings };
}

/** A date cell → yyyy-mm-dd, or undefined when the cell is empty / unreadable.
 *
 *  Accepts a real Excel date cell, an ISO date, AND the Indian `dd/mm/yyyy` /
 *  `dd-mm-yyyy` written by hand — the last of which this parser used to drop on
 *  the floor, creating the line with a silently blank due date. The dd/mm rules
 *  live in the shared `coerceDate` that items / clients / vendors / operators
 *  already use, so all the importers now read a date the same way. */
function toDate(v: unknown): string | undefined {
  if (v == null || v === '') return undefined;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return coerceDate(String(v));
}
