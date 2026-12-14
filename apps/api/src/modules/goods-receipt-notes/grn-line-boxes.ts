// A GRN's received lines as edit-approval boxes (ADR-202 line approval, phase 2)
// — the GRN-side projection document-edits/line-boxes.ts needs:
//   line:<lineId>:<attr>   "Line 2 · Received Qty"
//   line:add:<n>           "Add line · ABC-12 × 20"
//   line:remove:<lineId>   "Remove line 3 · ABC-12"
// The attributes are the GRN History's own line fields (service.ts
// GRN_LINE_FIELDS: Item Code, Item Name, Received Qty, Vendor Challan No.,
// Remarks) plus the PO line a row is received against ("PO Ln"), the one
// other line fact the edit writer (mergeLines) changes. QC figures are never a
// box — Incoming QC writes them, this form never does (ADR-189).
//
// Proposed values mirror what mergeLines would STORE: an attribute the payload
// omits is left alone by the writer, so it is no box.

import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { GoodsReceiptNoteLineInput } from '@innovic/shared';
import { goodsReceiptNoteLines, items, purchaseOrderLines, purchaseOrders } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import type { DiffField } from '../../lib/audit-trail';
import {
  type ChildBoxSpec,
  type CurrentChild,
  type ProposedChild,
  approvedChildBoxes,
  childAfter,
  childBefore,
  childDiffFields,
  rebuildChildRows,
  rowSetContext,
} from '../document-edits/line-boxes';
import { GRN_LINE_FIELDS } from './service';

export const GRN_LINE_PREFIX = 'line';

/** One live GRN line as loadForDiff locks it, with its display facts. */
export interface GrnLineRow {
  id: string;
  lineNo: number;
  purchaseOrderLineId: string | null;
  itemId: string | null;
  itemCodeText: string | null;
  itemName: string;
  receivedQty: number;
  dcRefNo: string | null;
  remarks: string | null;
  qcStatus: string;
  qcAcceptedQty: number;
  qcRejectedQty: number;
  /** COALESCE(items.code, item_code_text) — what History shows. */
  itemCode: string | null;
  /** "IN-PO-00012 Ln 3" — the PO line it is received against. */
  poLine: string | null;
}

/** The staged payload's extra: the item codes of the ids it names (frozen at
 *  request time, so the add box can name its item) and the line ids the
 *  request was raised against (the add box's row-set ref). */
export interface GrnLineBoxFreeze {
  boxItemCodes?: Record<string, string>;
  boxRowIds?: { line?: string[] };
}

// Built on first use, not at import: this file and ./service.ts sit in an
// import cycle through the engine, so nothing of service.ts runs at load time.
let specMemo: ChildBoxSpec | null = null;
function lineSpec(): ChildBoxSpec {
  specMemo ??= {
    prefix: GRN_LINE_PREFIX,
    rowWord: 'Line',
    attrs: [
      ...GRN_LINE_FIELDS.filter((f) => f.key !== 'dcRefNo' && f.key !== 'remarks').map((f) => ({
        attr: f.key,
        label: f.label,
      })),
      { attr: 'poLine', label: 'PO Ln' },
      ...GRN_LINE_FIELDS.filter((f) => f.key === 'dcRefNo' || f.key === 'remarks').map((f) => ({
        attr: f.key,
        label: f.label,
      })),
    ],
  };
  return specMemo;
}

const trimmed = (v: string | null | undefined): string | null => v?.trim() || null;

/** id → item code, company-scoped (one read). */
export async function itemCodesById(
  tx: DbTransaction,
  companyId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const want = [...new Set(ids)];
  if (want.length === 0) return out;
  const rows = await tx
    .select({ id: items.id, code: items.code })
    .from(items)
    .where(and(inArray(items.id, want), eq(items.companyId, companyId)));
  for (const r of rows) out.set(r.id, r.code);
  return out;
}

/** PO line id → "IN-PO-00012 Ln 3", company-scoped (one read). */
async function poLineLabels(
  tx: DbTransaction,
  companyId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const want = [...new Set(ids)];
  if (want.length === 0) return out;
  const rows = await tx
    .select({
      id: purchaseOrderLines.id,
      lineNo: purchaseOrderLines.lineNo,
      code: purchaseOrders.code,
    })
    .from(purchaseOrderLines)
    .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
    .where(and(inArray(purchaseOrderLines.id, want), eq(purchaseOrderLines.companyId, companyId)));
  for (const r of rows) out.set(r.id, `${r.code} Ln ${r.lineNo}`);
  return out;
}

/** The GRN's live lines, LOCKED in mergeLines' own order (id) — the header is
 *  locked first by the caller, so the lock order is header → lines, as the
 *  writer, Incoming QC and the Cancel take them. Returned in Ln order. */
export async function loadGrnLinesForDiff(
  tx: DbTransaction,
  companyId: string,
  grnId: string,
): Promise<GrnLineRow[]> {
  const rows = await tx
    .select({
      id: goodsReceiptNoteLines.id,
      lineNo: goodsReceiptNoteLines.lineNo,
      purchaseOrderLineId: goodsReceiptNoteLines.purchaseOrderLineId,
      itemId: goodsReceiptNoteLines.itemId,
      itemCodeText: goodsReceiptNoteLines.itemCodeText,
      itemName: goodsReceiptNoteLines.itemName,
      receivedQty: goodsReceiptNoteLines.receivedQty,
      dcRefNo: goodsReceiptNoteLines.dcRefNo,
      remarks: goodsReceiptNoteLines.remarks,
      qcStatus: goodsReceiptNoteLines.qcStatus,
      qcAcceptedQty: goodsReceiptNoteLines.qcAcceptedQty,
      qcRejectedQty: goodsReceiptNoteLines.qcRejectedQty,
    })
    .from(goodsReceiptNoteLines)
    .where(
      and(
        eq(goodsReceiptNoteLines.goodsReceiptNoteId, grnId),
        eq(goodsReceiptNoteLines.companyId, companyId),
        isNull(goodsReceiptNoteLines.deletedAt),
      ),
    )
    .orderBy(asc(goodsReceiptNoteLines.id))
    .for('update');
  const codes = await itemCodesById(
    tx,
    companyId,
    rows.flatMap((r) => (r.itemId ? [r.itemId] : [])),
  );
  const pols = await poLineLabels(
    tx,
    companyId,
    rows.flatMap((r) => (r.purchaseOrderLineId ? [r.purchaseOrderLineId] : [])),
  );
  return rows
    .map((r) => ({
      ...r,
      itemCode: (r.itemId ? codes.get(r.itemId) : undefined) ?? r.itemCodeText,
      poLine: r.purchaseOrderLineId ? (pols.get(r.purchaseOrderLineId) ?? null) : null,
    }))
    .sort((a, b) => a.lineNo - b.lineNo);
}

function currentChildren(lines: readonly GrnLineRow[]): CurrentChild[] {
  return lines.map((l) => {
    const code = trimmed(l.itemCode) ?? l.itemName;
    return {
      id: l.id,
      no: l.lineNo,
      values: {
        itemCode: trimmed(l.itemCode),
        itemName: l.itemName,
        receivedQty: l.receivedQty,
        poLine: l.poLine,
        dcRefNo: trimmed(l.dcRefNo),
        remarks: trimmed(l.remarks),
      },
      summary: `${code} × ${l.receivedQty}`,
      removeName: code,
    };
  });
}

/** The item a payload line names, as History shows it: the master code of an
 *  id (mergeLines prefers the id), else the typed code; undefined = untouched. */
function proposedItemCode(
  l: GoodsReceiptNoteLineInput,
  codeOf: (itemId: string) => string | null,
): string | null | undefined {
  if (l.itemId) return codeOf(l.itemId);
  if (l.itemCodeText !== undefined) return trimmed(l.itemCodeText);
  return undefined;
}

function proposedChildren(
  lines: readonly GoodsReceiptNoteLineInput[],
  codeOf: (itemId: string) => string | null,
  poLineOf: (polId: string) => string | null,
): ProposedChild[] {
  return lines.map((l) => {
    const code = proposedItemCode(l, codeOf);
    const v: Record<string, unknown> = { itemName: l.itemName, receivedQty: l.receivedQty };
    if (code !== undefined) v['itemCode'] = code;
    if (l.purchaseOrderLineId !== undefined) v['poLine'] = poLineOf(l.purchaseOrderLineId);
    if (l.dcRefNo !== undefined) v['dcRefNo'] = trimmed(l.dcRefNo);
    if (l.remarks !== undefined) v['remarks'] = trimmed(l.remarks);
    return {
      id: l.id,
      values: v,
      summary: `${code ?? l.itemName} × ${l.receivedQty}`,
    };
  });
}

/** The line boxes: an attr + remove box per current line, an add box per new
 *  payload line. */
export function grnLineDiffFields(
  current: readonly GrnLineRow[],
  payload: (GrnLineBoxFreeze & { lines?: GoodsReceiptNoteLineInput[] | undefined }) | undefined,
): DiffField[] {
  const codes = payload?.boxItemCodes ?? {};
  const proposed = payload?.lines
    ? proposedChildren(
        payload.lines,
        (id) => codes[id] ?? null,
        () => null,
      )
    : null;
  return childDiffFields(lineSpec(), currentChildren(current), proposed);
}

/** Current values of every line box (and the add boxes' row-set ref). */
export function grnLinesBefore(
  current: readonly GrnLineRow[],
  payload: (GrnLineBoxFreeze & { lines?: GoodsReceiptNoteLineInput[] | undefined }) | undefined,
  priorApproved: Iterable<string> | undefined,
): Record<string, unknown> {
  return childBefore(
    lineSpec(),
    currentChildren(current),
    rowSetContext(payload?.lines, payload?.boxRowIds?.line, priorApproved),
  );
}

/** Proposed values of the line boxes the payload touches. Codes: the frozen
 *  ones, then the current lines'; only an id neither knows is read here. */
export async function grnLinesAfter(
  tx: DbTransaction,
  companyId: string,
  current: readonly GrnLineRow[],
  payload: GrnLineBoxFreeze & { lines: GoodsReceiptNoteLineInput[] },
): Promise<Record<string, unknown>> {
  const codeById = new Map<string, string>(Object.entries(payload.boxItemCodes ?? {}));
  const polById = new Map<string, string>();
  for (const l of current) {
    if (l.itemId && l.itemCode && !codeById.has(l.itemId)) codeById.set(l.itemId, l.itemCode);
    if (l.purchaseOrderLineId && l.poLine) polById.set(l.purchaseOrderLineId, l.poLine);
  }
  const missingItems = payload.lines.flatMap((l) =>
    l.itemId && !codeById.has(l.itemId) ? [l.itemId] : [],
  );
  for (const [id, code] of await itemCodesById(tx, companyId, missingItems)) codeById.set(id, code);
  const missingPols = payload.lines.flatMap((l) =>
    l.purchaseOrderLineId && !polById.has(l.purchaseOrderLineId) ? [l.purchaseOrderLineId] : [],
  );
  for (const [id, label] of await poLineLabels(tx, companyId, missingPols)) polById.set(id, label);
  const proposed = proposedChildren(
    payload.lines,
    (id) => codeById.get(id) ?? null,
    (id) => polById.get(id) ?? null,
  );
  return childAfter(lineSpec(), currentChildren(current), proposed);
}

/** A current line as a writer input carrying ONLY what keeps it as it is: its
 *  id, name and qty, and its QC figures exactly as stored (mergeLines compares
 *  them with `!==` to refuse a change on a QC-completed line). Item, PO line,
 *  challan and remarks are left out — absent = untouched for the writer. */
function lineInputFromRow(l: GrnLineRow): GoodsReceiptNoteLineInput {
  return {
    id: l.id,
    itemName: l.itemName,
    receivedQty: l.receivedQty,
    qcStatus: l.qcStatus as GoodsReceiptNoteLineInput['qcStatus'],
    qcAcceptedQty: l.qcAcceptedQty,
    qcRejectedQty: l.qcRejectedQty,
  };
}

/** One approved line box copied onto the rebuilt line. */
function applyLineAttr(
  row: GoodsReceiptNoteLineInput,
  p: GoodsReceiptNoteLineInput,
  attr: string,
): void {
  switch (attr) {
    case 'itemCode':
      // The item fact travels as id or typed code, whichever the form sent.
      if (p.itemId !== undefined) row.itemId = p.itemId;
      if (p.itemCodeText !== undefined) row.itemCodeText = p.itemCodeText;
      return;
    case 'itemName':
      row.itemName = p.itemName;
      return;
    case 'receivedQty':
      row.receivedQty = p.receivedQty;
      return;
    case 'poLine':
      if (p.purchaseOrderLineId !== undefined) row.purchaseOrderLineId = p.purchaseOrderLineId;
      return;
    case 'dcRefNo':
      if (p.dcRefNo !== undefined) row.dcRefNo = p.dcRefNo;
      return;
    case 'remarks':
      if (p.remarks !== undefined) row.remarks = p.remarks;
      return;
  }
}

/** The full line array to replay through updateGoodsReceiptNoteTx: every
 *  current line (minus an approved removal) kept as it is, overwritten only by
 *  its approved boxes, plus the approved new lines. */
export function rebuildGrnLines(
  approvedFields: Iterable<string>,
  current: readonly GrnLineRow[],
  proposed: readonly GoodsReceiptNoteLineInput[],
): GoodsReceiptNoteLineInput[] {
  return rebuildChildRows(
    approvedChildBoxes(GRN_LINE_PREFIX, approvedFields),
    current.map((l) => ({ id: l.id, input: lineInputFromRow(l) })),
    proposed,
    applyLineAttr,
  );
}
