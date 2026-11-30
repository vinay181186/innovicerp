// JW line-items Excel import (in-form). Mirror of the SO form's in-form line
// import, with JW columns. Since ADR-236 it reads the same compulsory 'POL'
// (the customer's PO line number) and optional line 'Remarks' as the SO sheet.
// Adds parsed rows as line items to the JW being created/edited. Uses SheetJS
// to READ a filled sheet.
//
// The blank template itself is built by the API (GET
// /import-templates/jw-lines.xlsx, apps/api/src/modules/import-templates) so
// its columns can carry real Excel dropdowns — SheetJS silently drops data
// validation and cannot write one.
//
// No Part Name column — same as the SO template. Item Code is the key: the
// importer resolves it against Item Master and fills the name from there, so a
// name typed in the sheet was always overwritten. Asking for it invited a
// mismatch between the sheet and the master with no way to tell which won.
// Old sheets that still carry the column import fine; it's ignored.

import { normalizeRevision, polError } from '@innovic/shared';
import * as XLSX from 'xlsx';
import { findPriceHeading, NO_PRICE_COLUMN_MSG, readLinePrice } from '@/lib/xlsx-import';

export interface JwLineImportRow {
  itemCodeText: string;
  material?: string | undefined;
  drawingNo?: string | undefined;
  revision?: string | undefined;
  /** POL — compulsory (ADR-236); a row without one is skipped with a message. */
  clientPoLineNo: string;
  /** ADR-236: the line's own note (optional). */
  remarks?: string | undefined;
  orderQty: number;
  rate: number;
  dueDate?: string | undefined;
}

function toDate(v: unknown): string | undefined {
  if (v == null || v === '') return undefined;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  const m = String(v)
    .trim()
    .match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[0] : undefined;
}

// 'Drawing Rev' = the revision printed on the customer's drawing (migration 0120).
// It is compulsory on the form, so it is offered in the sheet too; a sheet without
// the column still imports and leaves the Rev box empty for the person to fill in.
// Headers renamed 2026-09-26 (Drawing No → Drawing No., Rev → Drawing Rev,
// Qty → Order Qty); the parser still reads the old names so an older sheet imports.

export async function parseJwLineFile(
  file: File,
): Promise<{ rows: JwLineImportRow[]; errors: string[]; warnings: string[] }> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { cellDates: true });
  const ws = wb.Sheets[wb.SheetNames[0]!];
  if (!ws) return { rows: [], errors: ['Workbook has no sheets'], warnings: [] };
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  const errors: string[] = [];
  const rows: JwLineImportRow[] = [];
  // Price problems never skip a row — the line imports at 0 and is named here.
  const warnings: string[] = [];
  const priceHeading = raw[0] ? findPriceHeading(raw[0]) : null;
  if (raw.length && priceHeading === null) warnings.push(NO_PRICE_COLUMN_MSG);
  raw.forEach((r, i) => {
    const itemCodeText = String(r['Item Code'] ?? '').trim();
    const orderQty = Math.round(Number(r['Order Qty'] ?? r['Qty']));
    // Item Code is the only key now. A row without one used to be parsed on its
    // Part Name, then dropped further down for having no master match — with no
    // message, so it vanished silently. Say so here instead.
    if (!itemCodeText) {
      errors.push(`Row ${i + 2}: missing Item Code — skipped`);
      return;
    }
    if (!Number.isFinite(orderQty) || orderQty <= 0) {
      errors.push(`Row ${i + 2}: Order Qty must be a positive number — skipped`);
      return;
    }
    // ADR-236: POL is compulsory, as on the SO sheet ('CPO Line' = older header).
    const clientPoLineNo = String(r['POL'] ?? r['CPO Line'] ?? '').trim();
    const polMsg = polError(clientPoLineNo);
    if (polMsg) {
      errors.push(`Row ${i + 2}: ${polMsg} — skipped`);
      return;
    }
    rows.push({
      itemCodeText,
      material: String(r['Material'] ?? '').trim() || undefined,
      drawingNo: String(r['Drawing No.'] ?? r['Drawing No'] ?? '').trim() || undefined,
      // ADR-177: capital letters always — 'b' in the sheet lands as 'B'.
      revision: normalizeRevision(String(r['Drawing Rev'] ?? r['Rev'] ?? '')) || undefined,
      clientPoLineNo,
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
