// Goods Receipt Notes service (T-036c).
//
// Header + lines per ADR-015 #1, with inline QC fields per ADR-015 #8.
// Mirrors the legacy `addGRN()` line 26515 + `_editFullGRN()` flow.
//
// Three cascades fire on every GRN write (in the same DB tx as the write):
//   1. recalcPoLineReceivedQty — for every PO line touched (current + prior)
//   2. recalcPoHeaderStatus    — for every PO header touched
//   3. writeStoreTxnOnQcAccept — for every GRN line whose QC status went to
//      'completed' on this write
//
// Locks:
//   - QC fields on a GRN line are immutable once qc_status='completed' (the
//     completed transition wrote a store_transactions row that can't be
//     reversed automatically; the workaround is to create a reversing GRN
//     line). The update path raises ConflictError if the input would change
//     QC fields on a completed line.
//   - softDelete blocked if any line on the GRN has qc_status='completed'.
//
// Update merge follows the same option-C semantics as SO/JW/PO: if `lines`
// is present in the payload, run the merge; if omitted, only the header is
// updated (existing lines untouched).

import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  deliveryChallans,
  goodsReceiptNoteLines,
  goodsReceiptNotes,
  items,
  jwDcInward,
  jwDcOutward,
  ncRegister,
  purchaseOrderLines,
  purchaseOrders,
  vendors,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { assertPoLinesStillOrderable } from '../../lib/po-line-sent';
import { requireDeleteRight, requireFormAccess } from '../../lib/access';
import { liftLineFilters, readSf, sfOrderBy, sfWhere } from '../../lib/list-query';
import { assertActiveParty } from '../../lib/active-party';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { lockDocSeries } from '../../lib/doc-series-lock';
import { assertNotBefore } from '../../lib/doc-date-order';
import { fmtDate } from '../../lib/format-date';
import { grnLineReportsJsonSql } from '../../lib/grn-line-reports';
import { polSql } from '../../lib/pol';
import { receivedLineRevSql } from '../../lib/received-line-rev';
import { toEntryReports } from '../../lib/qc-entry-reports';
import { assertUnchangedSinceOpened } from '../../lib/edit-conflict';
import { editConflicts, rowChangedByName } from '../../lib/row-changed-by';
import { assertProductionOrderNotShortClosed } from '../../lib/production-order-stop';
import { assertLineQtysFitUom } from '../../lib/qty-uom';
import { noteReceiptOnHeldOp } from '../../lib/jc-op-hold';
import { type DiffField, diffFields, softDeleteStamp, valuesEqual } from '../../lib/audit-trail';
import { loadRelatedItems } from '../../lib/related-items';
import {
  buildTimeline,
  itemSection,
  type RelatedRow,
  section,
  toIsoDate,
} from '../../lib/traceability';
import { emitActivityLog } from '../activity-log/service';
import { assertNoPendingCancel } from '../cancel-requests/pending-guard';
import { assertNoOpenQcHolds, openQcHoldsSql, toQcHolds } from '../qc-holds/service';
import { grnSourceReceiptBlockers } from './cancel';
import {
  recalcPoHeaderStatus,
  recalcPoLineReceivedQty,
  resolveGrnLineJcOpIds,
  resolveGrnLineJobCardId,
} from './cascades';
import {
  ActivityAction,
  type DocumentEditStagedResult,
  type DocumentTraceability,
  poSendsMaterialOut,
} from '@innovic/shared';
import type { DocQcStatus } from '@innovic/shared';
import type {
  CreateGoodsReceiptNoteInput,
  GoodsReceiptNoteDetail,
  GoodsReceiptNoteLine,
  GoodsReceiptNoteLineInput,
  GoodsReceiptNoteListItem,
  ListGoodsReceiptNotesQuery,
  ListGoodsReceiptNotesResponse,
  UpdateGoodsReceiptNoteInput,
} from './schema';
import { createdByNameSql } from '../../lib/created-by-sql';
import { newestFirst } from '../../lib/list-order';
import { GRN_LINE_CODE_REV, GRN_LINE_ORDER_JOINS } from './list-lines';
import {
  GRN_DOC_QC_STATUS_SQL,
  GRN_DOC_QC_STATUS_SUB,
  GRN_FIRST_SO_CODE,
  GRN_FIRST_SO_INTERNAL_NO,
  GRN_LINE_LIFT,
  GRN_SO_EXTRA_COUNT,
  grnDocQcStatusOf,
  GRN_NC_CODES_SQL,
  GRN_SF_COLUMNS,
} from './sf-columns';

/** The Drawing Rev of a GRN line on the GRN page and its edit form. */
const GRN_LINE_REV = receivedLineRevSql({
  sol: 'rev_sol',
  jwl: 'rev_jwl',
  pol: 'rev_pol',
  jc: 'rev_pol_jc',
  line: 'gnl',
});

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

function grnDetail(code: string, vendorCodeText: string | null | undefined): string {
  return vendorCodeText ? `${code} — ${vendorCodeText}` : code;
}

// ─── Audit trail (ADR-197) ──────────────────────────────────────────────────
// An Edit logs before → after as a person reads it: the PO / vendor / item
// CODE (not a uuid), labels from docs/NAMING.md. Header and lines are compared
// on a display snapshot read inside the edit's transaction, once before and
// once after the UPDATE, so a code typed as text and a code picked from the
// master compare the same.

export const GRN_HEADER_FIELDS: readonly DiffField[] = [
  { key: 'grnDate', label: 'GRN Date' },
  { key: 'poNo', label: 'PO No.' },
  { key: 'vendor', label: 'Vendor' },
  { key: 'dcNo', label: 'Vendor Challan No.' },
  { key: 'invoiceNo', label: 'Vendor Invoice No.' },
  { key: 'remarks', label: 'Remarks' },
];

const GRN_LINE_FIELDS: readonly DiffField[] = [
  { key: 'itemCode', label: 'Item Code' },
  { key: 'itemName', label: 'Item Name' },
  { key: 'receivedQty', label: 'Received Qty' },
  { key: 'dcRefNo', label: 'Vendor Challan No.' },
  { key: 'remarks', label: 'Remarks' },
];

const EMPTY_GRN_LINE: Record<string, null> = Object.fromEntries(
  GRN_LINE_FIELDS.map((f) => [f.key, null]),
);

type GrnAuditLine = Record<string, unknown> & { lineNo: number; receivedQty: number };

interface GrnAuditSnapshot {
  header: Record<string, unknown>;
  lines: Map<string, GrnAuditLine>;
}

export async function readGrnAuditSnapshot(
  tx: DbTransaction,
  grnId: string,
): Promise<GrnAuditSnapshot> {
  const hdr = await tx
    .select({
      grnDate: goodsReceiptNotes.grnDate,
      poNo: sql<string | null>`COALESCE(${purchaseOrders.code}, ${goodsReceiptNotes.poCodeText})`,
      vendor: sql<string | null>`COALESCE(${vendors.code}, ${goodsReceiptNotes.vendorCodeText})`,
      dcNo: goodsReceiptNotes.dcNo,
      invoiceNo: goodsReceiptNotes.invoiceNo,
      remarks: goodsReceiptNotes.remarks,
    })
    .from(goodsReceiptNotes)
    .leftJoin(purchaseOrders, eq(purchaseOrders.id, goodsReceiptNotes.purchaseOrderId))
    .leftJoin(vendors, eq(vendors.id, goodsReceiptNotes.vendorId))
    .where(eq(goodsReceiptNotes.id, grnId))
    .limit(1);
  const lineRows = await tx
    .select({
      id: goodsReceiptNoteLines.id,
      lineNo: goodsReceiptNoteLines.lineNo,
      itemCode: sql<string | null>`COALESCE(${items.code}, ${goodsReceiptNoteLines.itemCodeText})`,
      itemName: goodsReceiptNoteLines.itemName,
      receivedQty: goodsReceiptNoteLines.receivedQty,
      dcRefNo: goodsReceiptNoteLines.dcRefNo,
      remarks: goodsReceiptNoteLines.remarks,
    })
    .from(goodsReceiptNoteLines)
    .leftJoin(items, eq(items.id, goodsReceiptNoteLines.itemId))
    .where(
      and(
        eq(goodsReceiptNoteLines.goodsReceiptNoteId, grnId),
        isNull(goodsReceiptNoteLines.deletedAt),
      ),
    );
  return {
    header: hdr[0] ?? {},
    lines: new Map(lineRows.map((r) => [r.id, r])),
  };
}

/** One EDIT row for the header (when it changed) and one per added / removed /
 *  changed line, each with its own `lineRef`. Nothing changed → no row. */
async function logGrnEdit(
  tx: DbTransaction,
  grn: { id: string; code: string },
  before: GrnAuditSnapshot,
  after: GrnAuditSnapshot,
  companyId: string,
  user: AuthContext,
): Promise<void> {
  const base = {
    action: ActivityAction.Edit,
    entity: 'GoodsReceiptNote',
    entityId: grn.id,
    refId: grn.code,
  } as const;
  const headerChanges = diffFields(before.header, after.header, GRN_HEADER_FIELDS);
  if (headerChanges.length > 0) {
    await emitActivityLog(
      tx,
      { ...base, changes: headerChanges, detail: `Edited ${grn.code}` },
      companyId,
      user,
    );
  }
  for (const [lineId, next] of after.lines) {
    const prev = before.lines.get(lineId);
    const lineRef = `Line ${next.lineNo}`;
    if (!prev) {
      await emitActivityLog(
        tx,
        {
          ...base,
          lineRef,
          qty: next.receivedQty,
          changes: diffFields(EMPTY_GRN_LINE, next, GRN_LINE_FIELDS),
          detail: `${grn.code} ${lineRef} added`,
        },
        companyId,
        user,
      );
      continue;
    }
    const changes = diffFields(prev, next, GRN_LINE_FIELDS);
    if (changes.length === 0) continue;
    await emitActivityLog(
      tx,
      { ...base, lineRef, changes, detail: `${grn.code} ${lineRef} edited` },
      companyId,
      user,
    );
  }
  for (const [lineId, prev] of before.lines) {
    if (after.lines.has(lineId)) continue;
    const lineRef = `Line ${prev.lineNo}`;
    await emitActivityLog(
      tx,
      {
        ...base,
        lineRef,
        qty: prev.receivedQty,
        changes: diffFields(prev, EMPTY_GRN_LINE, GRN_LINE_FIELDS),
        detail: `${grn.code} ${lineRef} removed`,
      },
      companyId,
      user,
    );
  }
}

// ─── FK helpers ───────────────────────────────────────────────────────────

/** Vendor exists, is in this company and — unless it is the GRN's current
 *  vendor (`keepVendorId`, on an edit) — is ACTIVE (A10 inactive-master rule;
 *  a new GRN is refused for a disabled vendor, as in ERPNext). */
async function assertVendorExists(
  tx: DbTransaction,
  vendorId: string,
  companyId: string,
  keepVendorId?: string | null,
): Promise<void> {
  await assertActiveParty(tx, 'vendor', vendorId, companyId, keepVendorId);
}

async function assertPurchaseOrderExists(
  tx: DbTransaction,
  purchaseOrderId: string,
  companyId: string,
): Promise<void> {
  const rows = await tx
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.id, purchaseOrderId),
        eq(purchaseOrders.companyId, companyId),
        isNull(purchaseOrders.deletedAt),
      ),
    )
    .limit(1);
  if (rows.length === 0) {
    throw new ValidationError('Selected PO was not found. Please select the PO again.');
  }
}

/** ADR-320 — a GRN is never dated before its PO. No PO (direct purchase): no check. */
async function assertGrnDateNotBeforePo(
  tx: DbTransaction,
  companyId: string,
  grnDate: string,
  purchaseOrderId: string | null | undefined,
  dateLabel = 'GRN date',
): Promise<void> {
  if (!purchaseOrderId) return;
  const po = (
    await tx
      .select({ code: purchaseOrders.code, poDate: purchaseOrders.poDate })
      .from(purchaseOrders)
      .where(and(eq(purchaseOrders.id, purchaseOrderId), eq(purchaseOrders.companyId, companyId)))
      .limit(1)
  )[0];
  if (!po) return;
  assertNotBefore(
    grnDate,
    po.poDate,
    `${dateLabel} ${fmtDate(grnDate)} cannot be before PO ${po.code} date ${fmtDate(po.poDate)}.`,
  );
}

async function assertItemIdsExist(
  tx: DbTransaction,
  itemIds: string[],
  companyId: string,
): Promise<void> {
  const unique = Array.from(new Set(itemIds));
  if (unique.length === 0) return;
  const rows = await tx
    .select({ id: items.id })
    .from(items)
    .where(and(eq(items.companyId, companyId), inArray(items.id, unique), isNull(items.deletedAt)));
  if (rows.length !== unique.length) {
    throw new ValidationError('Item not found. Please select the Item Code again.');
  }
}

async function assertPoLineIdsExist(
  tx: DbTransaction,
  poLineIds: string[],
  companyId: string,
): Promise<void> {
  const unique = Array.from(new Set(poLineIds));
  if (unique.length === 0) return;
  const rows = await tx
    .select({ id: purchaseOrderLines.id })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.companyId, companyId),
        inArray(purchaseOrderLines.id, unique),
        isNull(purchaseOrderLines.deletedAt),
      ),
    );
  if (rows.length !== unique.length) {
    throw new ValidationError('This PO line no longer exists. Please reload the PO.');
  }
}

/**
 * The "Against PO" guard on a manual GRN (create path only).
 *
 * `assertPurchaseOrderExists` / `assertPoLineIdsExist` only prove the ids are
 * real rows in this company. They do NOT prove the PO can take a receipt, that
 * the lines belong to THIS PO, that a PO line is not listed twice, or that the
 * qty fits the PO line's balance. Before this the only backstop was the DB
 * CHECK `received_qty <= qty + 10%` on purchase_order_lines, which surfaced as
 * a raw database error and still let a line be double-booked inside the 10%.
 *
 * The PO lines are read `FOR UPDATE` so two GRNs saved against the same line
 * at the same second serialise: the second waits, then sees the first one's
 * received_qty (recalcPoLineReceivedQty runs in the first tx) and is refused.
 *
 * `receivedQty` on purchase_order_lines is the same number the GRN form shows
 * as "already received", so the message the user reads matches the screen.
 *
 * Job-work / service POs (`poSendsMaterialOut`) are refused here on purpose:
 * their receipt is the DC receive path (`insertGrnForOspReceipt`), which does
 * not go through this function.
 */
async function assertPoReceiptFits(
  tx: DbTransaction,
  companyId: string,
  headerPoId: string | null | undefined,
  lines: GoodsReceiptNoteLineInput[],
): Promise<void> {
  let poCode: string | null = null;
  if (headerPoId) {
    const poRows = await tx
      .select({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        status: purchaseOrders.status,
        poType: purchaseOrders.poType,
      })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, headerPoId),
          eq(purchaseOrders.companyId, companyId),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    const po = poRows[0];
    if (!po) throw new ValidationError('Selected PO was not found. Please select the PO again.');
    poCode = po.code;
    if (po.status === 'draft') {
      throw new ConflictError(`Cannot receive against PO ${po.code}: it is not approved yet.`);
    }
    if (po.status === 'cancelled' || po.status === 'closed') {
      throw new ConflictError(
        `PO ${po.code} is ${po.status === 'closed' ? 'Closed' : 'Cancelled'}. Nothing more can be received against it.`,
      );
    }
    if (poSendsMaterialOut(po.poType)) {
      throw new ConflictError(
        `PO ${po.code} is a Job Work PO. Receive it against its DC (GRN → Against JWPO / DC).`,
      );
    }
  }

  // Which input line (1-based position in the payload) claims which PO line.
  // A PO line listed twice would post its qty twice — combine into one line.
  const byPoLine = new Map<string, number[]>();
  lines.forEach((l, i) => {
    if (!l.purchaseOrderLineId) return;
    const arr = byPoLine.get(l.purchaseOrderLineId) ?? [];
    arr.push(i + 1);
    byPoLine.set(l.purchaseOrderLineId, arr);
  });
  for (const positions of byPoLine.values()) {
    if (positions.length > 1) {
      throw new ValidationError(
        `Row #${positions[0]}: the same PO line is also on row #${positions
          .slice(1)
          .join(', #')}. Combine them into one row.`,
      );
    }
  }
  if (byPoLine.size === 0) return;
  if (!headerPoId) {
    throw new ValidationError('Select the PO in the header before picking its PO lines.');
  }

  const poLineRows = await tx
    .select({
      id: purchaseOrderLines.id,
      purchaseOrderId: purchaseOrderLines.purchaseOrderId,
      lineNo: purchaseOrderLines.lineNo,
      itemName: purchaseOrderLines.itemName,
      qty: purchaseOrderLines.qty,
      receivedQty: purchaseOrderLines.receivedQty,
    })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.companyId, companyId),
        inArray(purchaseOrderLines.id, Array.from(byPoLine.keys())),
        isNull(purchaseOrderLines.deletedAt),
      ),
    )
    .for('update');
  // ADR-235 — a PO cancelled (or with a cancel pending) while we waited on the
  // line lock above is refused here, not received against.
  await assertPoLinesStillOrderable(tx, Array.from(byPoLine.keys()), companyId);
  const poLineById = new Map(poLineRows.map((r) => [r.id, r]));

  for (const [poLineId, positions] of byPoLine) {
    const n = positions[0]!;
    const poLine = poLineById.get(poLineId);
    // assertPoLineIdsExist already ran, so a miss here can only be a race
    // with a concurrent delete — refuse rather than post against nothing.
    if (!poLine)
      throw new ValidationError(`Row #${n}: this PO line no longer exists. Please reload the PO.`);
    if (poLine.purchaseOrderId !== headerPoId) {
      throw new ValidationError(
        `Row #${n}: this line is not on PO ${poCode}. Please pick it again.`,
      );
    }
    const incoming = lines[n - 1]!.receivedQty;
    const balance = poLine.qty - poLine.receivedQty;
    if (incoming > balance) {
      throw new ConflictError(
        `Row #${n} (${poLine.itemName}): Qty (${incoming}) cannot be more than Pending Qty (${Math.max(balance, 0)}) on PO ${poCode} — Qty ${poLine.qty}, Received ${poLine.receivedQty}.`,
      );
    }
  }
}

async function resolveItemCodes(
  tx: DbTransaction,
  codes: string[],
  companyId: string,
): Promise<Map<string, string>> {
  if (codes.length === 0) return new Map();
  const rows = await tx
    .select({ id: items.id, code: items.code })
    .from(items)
    .where(
      and(eq(items.companyId, companyId), inArray(items.code, codes), isNull(items.deletedAt)),
    );
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.code, r.id);
  return map;
}

function resolveLineItemRefs(
  line: GoodsReceiptNoteLineInput,
  resolved: Map<string, string>,
): { itemId: string | null; itemCodeText: string | null } {
  if (line.itemId) return { itemId: line.itemId, itemCodeText: null };
  const code = line.itemCodeText?.trim();
  if (!code) throw new ValidationError('Item Code is required.');
  const found = resolved.get(code);
  return found ? { itemId: found, itemCodeText: null } : { itemId: null, itemCodeText: code };
}

function assignLineNos(lines: GoodsReceiptNoteLineInput[], startFrom: number): number[] {
  const provided = lines.filter((l) => l.lineNo !== undefined);
  if (provided.length > 0 && provided.length !== lines.length) {
    throw new ValidationError('Ln is required on every row, or leave all blank.');
  }
  if (provided.length === 0) return lines.map((_, i) => startFrom + i);
  const seen = new Set<number>();
  const out: number[] = [];
  for (const l of lines) {
    const n = l.lineNo!;
    if (seen.has(n)) throw new ValidationError(`Ln ${n} is used twice. Each row needs its own Ln.`);
    seen.add(n);
    out.push(n);
  }
  return out;
}

function dateLike(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

function tsLike(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function maybeTsLike(v: unknown): string | null {
  if (v == null) return null;
  return tsLike(v);
}

function maybeDateLike(v: unknown): string | null {
  if (v == null) return null;
  return dateLike(v);
}

// ─── Reads ────────────────────────────────────────────────────────────────

/** Escape the ILIKE metacharacters in a user's search term. Without this a
 *  user typing "50%" or "a_b" in the GRN search box gets a wildcard pattern
 *  instead of a literal search — and a bare "%" returns every row. The SQL side
 *  must pair it with an ESCAPE '\' clause on every ILIKE, or the escapes match
 *  literally.
 *  Deliberately a local copy of the sales-orders / purchase-orders helper rather
 *  than an export across modules: it is three lines, and each list must be free
 *  to change its own search behaviour without dragging the others with it. */
function escapeLikeTerm(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function listGoodsReceiptNotes(
  // includeCancelled optional for in-process callers (the route always parses
  // it to a boolean); absent = live GRNs only, as before ADR-235.
  input: Omit<ListGoodsReceiptNotesQuery, 'includeCancelled'> & { includeCancelled?: boolean },
  user: AuthContext,
): Promise<ListGoodsReceiptNotesResponse> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // Search covers every column the GRN register (goods-receipt-notes/routes/
    // list.tsx) actually shows: GRN No., Date, PO/JWPO (the resolved PO code the
    // cell falls back from), Vendor (resolved name, then the stored code), the
    // Close/Pending GRN Status badge, and the Ref cell (invoice no. + DC no.).
    //
    // Two aliases the page query has are NOT available here — this same
    // fragment is reused by the KPI summary query below, which joins only
    // `grn` + `v`. The PO code and the status badge are therefore reached with
    // their own subqueries on grn.id, so both queries stay valid.
    //
    // Deliberately NOT searched:
    //  - every quantity cell (Lines, Received, QC Accepted, QC Rejected, QC
    //    pending): numbers, so "2" would hit nearly every GRN.
    //  - money of any kind. There is none on this list (rate/amount live on the
    //    PO), and this module's prices are gated by `canSeeFormPrice` — a
    //    searchable amount would let a user without that right confirm a value
    //    by guessing it.
    //  (ADR-303: line item code / name and the lines' SO / JWSO / Internal SO
    //  No. ARE searched now, via EXISTS — the list is one row per GRN, and a
    //  user looks a receipt up by the part or the order it was for.)
    //  - remarks: not on the list screen.
    const term = input.search ? `%${escapeLikeTerm(input.search)}%` : null;
    const searchFrag = term
      ? sql`AND (
          grn.code ILIKE ${term} ESCAPE '\\'
          -- PO/JWPO cell renders poCode ?? poCodeText, so match both the live
          -- PO's code and the text this GRN stored when it was raised.
          OR grn.po_code_text ILIKE ${term} ESCAPE '\\'
          -- ADR-217: a return's cell shows the NC code. Before ADR-217 that WAS
          -- po_code_text, so this search found it by accident; now the column
          -- holds a real PO code and the NC has to be reached on its own.
          -- 0237: any NC the GRN's lines settle (line NC, header fallback).
          OR EXISTS (
            SELECT 1
            FROM public.goods_receipt_note_lines sgl
            JOIN public.nc_register snc
              ON snc.id = COALESCE(sgl.nc_id, grn.nc_id) AND snc.deleted_at IS NULL
            WHERE sgl.goods_receipt_note_id = grn.id
              AND sgl.deleted_at IS NULL
              AND grn.nc_id IS NOT NULL
              AND snc.code ILIKE ${term} ESCAPE '\\'
          )
          OR EXISTS (
            SELECT 1
            FROM public.purchase_orders spo
            WHERE spo.id = grn.purchase_order_id
              AND spo.deleted_at IS NULL
              AND spo.code ILIKE ${term} ESCAPE '\\'
          )
          -- Vendor cell renders vendorName ?? vendorCodeText.
          OR v.name ILIKE ${term} ESCAPE '\\'
          OR grn.vendor_code_text ILIKE ${term} ESCAPE '\\'
          OR grn.grn_date::text ILIKE ${term} ESCAPE '\\'
          OR grn.dc_no ILIKE ${term} ESCAPE '\\'
          OR grn.invoice_no ILIKE ${term} ESCAPE '\\'
          -- The GRN Status badge is derived, not stored: 'close' once every
          -- line is fully QC-inspected, else 'pending'. Same expression as the
          -- SELECT below, written as one subquery so it also works inside the
          -- summary query (which has no line_agg join).
          OR (
            SELECT CASE
                     WHEN COUNT(*) > 0
                      AND COALESCE(
                            SUM(sgl.received_qty - sgl.qc_accepted_qty - sgl.qc_rejected_qty), 0
                          ) <= 0
                     THEN 'close' ELSE 'pending'
                   END
            FROM public.goods_receipt_note_lines sgl
            WHERE sgl.goods_receipt_note_id = grn.id
              AND sgl.deleted_at IS NULL
          ) ILIKE ${term} ESCAPE '\\'
          OR EXISTS (
            SELECT 1
            FROM public.goods_receipt_note_lines gl
            LEFT JOIN public.items i ON i.id = gl.item_id AND i.deleted_at IS NULL
            ${GRN_LINE_ORDER_JOINS}
            WHERE gl.goods_receipt_note_id = grn.id
              AND (gl.deleted_at IS NULL OR gl.deleted_at = grn.deleted_at)
              AND (gl.item_code_text ILIKE ${term} ESCAPE '\\'
                OR i.code ILIKE ${term} ESCAPE '\\'
                OR ${GRN_LINE_CODE_REV} ILIKE ${term} ESCAPE '\\'
                OR gl.item_name ILIKE ${term} ESCAPE '\\'
                OR i.name ILIKE ${term} ESCAPE '\\'
                OR so.code ILIKE ${term} ESCAPE '\\'
                OR so.internal_so_no ILIKE ${term} ESCAPE '\\'
                OR jwo.code ILIKE ${term} ESCAPE '\\')
          )
        )`
      : sql``;
    const vendorFrag = input.vendorId ? sql`AND grn.vendor_id = ${input.vendorId}::uuid` : sql``;
    const poFrag = input.purchaseOrderId
      ? sql`AND grn.purchase_order_id = ${input.purchaseOrderId}::uuid`
      : sql``;
    // ADR-189 — a line is waiting while received − accepted − rejected > 0 (the
    // tile, the per-GRN count and Incoming QC use the same rule).
    // ADR-303 — the list is one row per GRN: the QC filter reads the
    // receipt's ONE status (GRN_DOC_QC_STATUS_SUB, the QC Status column's
    // rule). `docQcStatus` is the dropdown; an old `qcStatus` link still works:
    // pending → pending or partly done, in_progress → partly done,
    // completed → done.
    const qcWanted: readonly DocQcStatus[] | null = input.docQcStatus
      ? [input.docQcStatus]
      : input.qcStatus === 'pending'
        ? ['pending', 'partly_done']
        : input.qcStatus === 'in_progress'
          ? ['partly_done']
          : input.qcStatus === 'completed'
            ? ['done']
            : null;
    const qcStatusFrag = qcWanted
      ? sql`AND ${GRN_DOC_QC_STATUS_SUB} IN (${sql.join(
          qcWanted.map((v) => sql`${v}`),
          sql`, `,
        )})`
      : sql``;
    const fromFrag = input.fromDate ? sql`AND grn.grn_date >= ${input.fromDate}::date` : sql``;
    const toFrag = input.toDate ? sql`AND grn.grn_date <= ${input.toDate}::date` : sql``;
    // Per-GRN line totals. One row per GRN, so the summary (= pager count)
    // query joins it too without changing its counts — it must, since Sort &
    // Filter can filter on Received / Accepted / Rejected.
    // ADR-235 — `includeCancelled` adds the Cancelled GRNs (cancelled_at set;
    // a cancel stamps deleted_at too) with the lines cancelled WITH them (the
    // same deleted_at as the header — a line removed earlier keeps its own,
    // older stamp). A Cancelled GRN waits for nothing, so its lines never count
    // as QC pending. Off (the default), every fragment is exactly as before.
    const withCancelled = input.includeCancelled === true;
    const scopeFrag = withCancelled
      ? sql`(grn.deleted_at IS NULL OR grn.cancelled_at IS NOT NULL)`
      : sql`grn.deleted_at IS NULL`;
    const lineAggJoin = withCancelled
      ? sql`LEFT JOIN (
        SELECT gl.goods_receipt_note_id,
               COUNT(*) AS line_count,
               SUM(gl.received_qty) AS total_received_qty,
               SUM(gl.qc_accepted_qty) AS qc_accepted_qty,
               SUM(gl.qc_rejected_qty) AS qc_rejected_qty,
               SUM(CASE WHEN gh.deleted_at IS NULL
                         AND gl.received_qty - gl.qc_accepted_qty - gl.qc_rejected_qty > 0
                        THEN 1 ELSE 0 END) AS qc_pending_count,
               SUM(CASE WHEN gl.qc_accepted_qty + gl.qc_rejected_qty > 0
                        THEN 1 ELSE 0 END) AS qc_touched_count
        FROM public.goods_receipt_note_lines gl
        JOIN public.goods_receipt_notes gh ON gh.id = gl.goods_receipt_note_id
        WHERE gh.company_id = ${companyId}::uuid
          AND (gl.deleted_at IS NULL
               OR (gh.deleted_at IS NOT NULL AND gl.deleted_at = gh.deleted_at))
        GROUP BY gl.goods_receipt_note_id
      ) line_agg ON line_agg.goods_receipt_note_id = grn.id`
      : sql`LEFT JOIN (
        SELECT goods_receipt_note_id,
               COUNT(*) AS line_count,
               SUM(received_qty) AS total_received_qty,
               SUM(qc_accepted_qty) AS qc_accepted_qty,
               SUM(qc_rejected_qty) AS qc_rejected_qty,
               SUM(CASE WHEN received_qty - qc_accepted_qty - qc_rejected_qty > 0
                        THEN 1 ELSE 0 END) AS qc_pending_count,
               -- ADR-303 — lines with any piece inspected (the QC roll-up).
               SUM(CASE WHEN qc_accepted_qty + qc_rejected_qty > 0
                        THEN 1 ELSE 0 END) AS qc_touched_count
        FROM public.goods_receipt_note_lines
        WHERE deleted_at IS NULL
        GROUP BY goods_receipt_note_id
      ) line_agg ON line_agg.goods_receipt_note_id = grn.id`;
    const firstLineScope = withCancelled
      ? sql`(fl.deleted_at IS NULL
             OR (grn.deleted_at IS NOT NULL AND fl.deleted_at = grn.deleted_at))`
      : sql`fl.deleted_at IS NULL`;
    // Sort & Filter (ADR-200): the screen's column filters + sort, through the
    // list's own field whitelist (sf-columns.ts). Applied to the list AND the
    // summary, so the pager total and the QC counts follow the filters too.
    // ADR-303 — SO No. / Internal SO No. filters (the SO dropdown too,
    // ADR-267) keep a GRN when ANY of its lines matches: one row per GRN.
    const { docSf: sf, lineFrag } = liftLineFilters(readSf(input.sf), GRN_LINE_LIFT);
    const sfFrag = sql`${sfWhere(GRN_SF_COLUMNS, sf)} ${lineFrag}`;
    // The summary needs the line totals only when a ▾ filter reads them — an
    // unfiltered summary must not aggregate every GRN line a second time.
    const summaryLineAgg = sf && sf.filters.length > 0 ? lineAggJoin : sql``;
    const orderBy = sfOrderBy(GRN_SF_COLUMNS, sf, newestFirst('grn'));

    const result = await tx.execute(sql`
      SELECT
        grn.id, grn.company_id AS "companyId", grn.code,
        grn.grn_date AS "grnDate",
        grn.purchase_order_id AS "purchaseOrderId",
        grn.po_code_text AS "poCodeText",
        grn.vendor_id AS "vendorId",
        grn.vendor_code_text AS "vendorCodeText",
        grn.dc_no AS "dcNo", grn.invoice_no AS "invoiceNo", grn.remarks,
        grn.delivery_challan_id AS "deliveryChallanId",
        grn.nc_id AS "ncId",
        grn.created_at AS "createdAt", grn.created_by AS "createdBy",
        grn.updated_at AS "updatedAt", grn.updated_by AS "updatedBy",
        grn.deleted_at AS "deletedAt",
        grn.cancel_reason AS "cancelReason", grn.cancelled_at AS "cancelledAt",
        v.name AS "vendorName",
        po.code AS "poCode",
        -- ADR-217: resolved, never read off po_code_text. A return raised
        -- before ADR-217 put the NC code in that column; one raised after it
        -- puts a real PO code there. (No backticks in here: this whole SELECT
        -- is a TypeScript template literal and one would close it.)
        -- 0237 — every NC the lines settle (GRN_NC_CODES_SQL), else the header's.
        COALESCE(${GRN_NC_CODES_SQL},
          (SELECT n.code FROM public.nc_register n
            WHERE n.id = grn.nc_id AND n.deleted_at IS NULL)) AS "ncCode",
        COALESCE(line_agg.line_count, 0)::int AS "lineCount",
        first_line.item_code AS "firstItemCode",
        first_line.item_name AS "firstItemName",
        COALESCE(line_agg.total_received_qty, 0)::float8 AS "totalReceivedQty",
        COALESCE(line_agg.qc_accepted_qty, 0)::float8 AS "totalQcAcceptedQty",
        COALESCE(line_agg.qc_rejected_qty, 0)::float8 AS "totalQcRejectedQty",
        COALESCE(line_agg.qc_pending_count, 0)::int AS "qcPendingCount",
        -- GRN is 'close' once every line is fully QC-inspected (no qty left to
        -- accept/reject); 'pending' while any line still has QC qty remaining
        -- (including a line approved for only part of its received qty).
        CASE
          WHEN COALESCE(line_agg.line_count, 0) > 0
            AND COALESCE(line_agg.total_received_qty, 0)
                - COALESCE(line_agg.qc_accepted_qty, 0)
                - COALESCE(line_agg.qc_rejected_qty, 0) <= 0
          THEN 'close' ELSE 'pending'
        END AS "grnStatus",
        -- ADR-303 — one QC status for the receipt, rolled up from its lines.
        ${GRN_DOC_QC_STATUS_SQL} AS "docQcStatus",
        ${GRN_FIRST_SO_CODE} AS "soCode",
        ${GRN_FIRST_SO_INTERNAL_NO} AS "soInternalNo",
        ${GRN_SO_EXTRA_COUNT} AS "soExtraCount",
        ${createdByNameSql(sql`grn.created_by`)} AS "createdByName"
      FROM public.goods_receipt_notes grn
      LEFT JOIN public.vendors v ON v.id = grn.vendor_id AND v.deleted_at IS NULL
      LEFT JOIN public.purchase_orders po
        ON po.id = grn.purchase_order_id AND po.deleted_at IS NULL
      ${lineAggJoin}
      -- Item Code / Item Name columns: the GRN's first live line (by line_no).
      -- Page query only — one row per GRN, so no count changes.
      LEFT JOIN LATERAL (
        SELECT
          COALESCE(fi.code, fl.item_code_text) AS item_code,
          COALESCE(fl.item_name, fi.name) AS item_name
        FROM public.goods_receipt_note_lines fl
        LEFT JOIN public.items fi ON fi.id = fl.item_id AND fi.deleted_at IS NULL
        WHERE fl.goods_receipt_note_id = grn.id
          AND ${firstLineScope}
        ORDER BY fl.line_no ASC
        LIMIT 1
      ) first_line ON TRUE
      WHERE grn.company_id = ${companyId}::uuid
        AND ${scopeFrag}
        ${searchFrag}
        ${vendorFrag}
        ${poFrag}
        ${qcStatusFrag}
        ${fromFrag}
        ${toFrag}
        ${sfFrag}
      ORDER BY ${orderBy}
      LIMIT ${input.limit} OFFSET ${input.offset}
    `);

    // ADR-303 — the receipt's ONE QC status over the summary's per_grn counts.
    const PER_GRN_QC = grnDocQcStatusOf(
      sql`per_grn.line_count`,
      sql`per_grn.pending_count`,
      sql`per_grn.touched_count`,
    );
    // PL-GRN-1b — KPI summary across the SAME filter set (no LIMIT). Mirrors
    // legacy renderGRN L26483–26488 four-tile strip. A GRN counts as
    // QC-pending if any line still has qty waiting (received − accepted −
    // rejected > 0, the ADR-189 rule the filter and Incoming QC use);
    // QC-cleared if none has. "Today" is the IST calendar date (a bare
    // CURRENT_DATE is UTC, which is still yesterday before 05:30 IST).
    const summaryRows = await tx.execute(sql`
      -- ADR-235: total_rows (the pager) counts every listed row; the tiles
      -- count live GRNs only — a Cancelled GRN received nothing. Without
      -- includeCancelled every row is live, so the two totals are equal.
      SELECT
        COUNT(*)::int AS total_rows,
        COUNT(*) FILTER (WHERE grn.deleted_at IS NULL)::int AS total,
        COUNT(*) FILTER (WHERE grn.deleted_at IS NULL AND per_grn.has_pending)::int AS qc_pending,
        COUNT(*) FILTER (
          WHERE grn.deleted_at IS NULL AND NOT per_grn.has_pending AND per_grn.line_count > 0
        )::int AS qc_cleared,
        COUNT(*) FILTER (
          WHERE grn.deleted_at IS NULL
            AND grn.grn_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
        )::int AS today,
        -- ADR-303 — the QC Status dropdown's counts: the receipt's ONE status
        -- (same rule as the column; NULL on a Cancelled GRN, so not counted).
        COUNT(*) FILTER (WHERE ${PER_GRN_QC} = 'pending')::int AS doc_qc_pending,
        COUNT(*) FILTER (WHERE ${PER_GRN_QC} = 'partly_done')::int AS doc_qc_partly_done,
        COUNT(*) FILTER (WHERE ${PER_GRN_QC} = 'done')::int AS doc_qc_done
      FROM public.goods_receipt_notes grn
      LEFT JOIN public.vendors v ON v.id = grn.vendor_id AND v.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*) AS line_count,
          BOOL_OR(received_qty - qc_accepted_qty - qc_rejected_qty > 0) AS has_pending,
          COUNT(*) FILTER (WHERE received_qty - qc_accepted_qty - qc_rejected_qty > 0)
            AS pending_count,
          COUNT(*) FILTER (WHERE qc_accepted_qty + qc_rejected_qty > 0) AS touched_count
        FROM public.goods_receipt_note_lines gnl
        WHERE gnl.goods_receipt_note_id = grn.id
          AND gnl.deleted_at IS NULL
      ) per_grn ON TRUE
      -- For the Sort & Filter fields only (PO/NC No. and, when filtered, the
      -- line totals); both are one row per GRN, so no count changes.
      LEFT JOIN public.purchase_orders po
        ON po.id = grn.purchase_order_id AND po.deleted_at IS NULL
      ${summaryLineAgg}
      WHERE grn.company_id = ${companyId}::uuid
        AND ${scopeFrag}
        ${searchFrag}
        ${vendorFrag}
        ${poFrag}
        ${qcStatusFrag}
        ${fromFrag}
        ${toFrag}
        ${sfFrag}
    `);
    const sumRow = (summaryRows as unknown as Array<Record<string, unknown>>)[0] ?? {};
    const summary = {
      total: Number(sumRow['total'] ?? 0),
      qcPending: Number(sumRow['qc_pending'] ?? 0),
      qcCleared: Number(sumRow['qc_cleared'] ?? 0),
      today: Number(sumRow['today'] ?? 0),
      docQcPending: Number(sumRow['doc_qc_pending'] ?? 0),
      docQcPartlyDone: Number(sumRow['doc_qc_partly_done'] ?? 0),
      docQcDone: Number(sumRow['doc_qc_done'] ?? 0),
    };

    // Pager total comes from the summary above, which already runs the SAME
    // fragments over the SAME filter set with no LIMIT — so it is exactly the
    // number of rows the search returns. The separate Drizzle count() that
    // used to stand here skipped the search and the dates, so the header
    // counted every GRN in the company while the list showed the one that
    // matched. Reusing the summary keeps one predicate and removes a query.
    // (ADR-235: its total_rows, which also counts listed Cancelled GRNs.)
    const total = Number(sumRow['total_rows'] ?? 0);

    const rowsList = (result as unknown as Array<Record<string, unknown>>).map(toListItem);
    return { items: rowsList, total, limit: input.limit, offset: input.offset, summary };
  });
}

function toListItem(r: Record<string, unknown>): GoodsReceiptNoteListItem {
  return {
    id: r['id'] as string,
    companyId: r['companyId'] as string,
    code: r['code'] as string,
    grnDate: dateLike(r['grnDate']),
    purchaseOrderId: (r['purchaseOrderId'] as string | null) ?? null,
    poCodeText: (r['poCodeText'] as string | null) ?? null,
    vendorId: (r['vendorId'] as string | null) ?? null,
    vendorCodeText: (r['vendorCodeText'] as string | null) ?? null,
    dcNo: (r['dcNo'] as string | null) ?? null,
    deliveryChallanId: (r['deliveryChallanId'] as string | null) ?? null,
    ncId: (r['ncId'] as string | null) ?? null,
    invoiceNo: (r['invoiceNo'] as string | null) ?? null,
    remarks: (r['remarks'] as string | null) ?? null,
    createdAt: tsLike(r['createdAt']),
    createdBy: r['createdBy'] as string,
    updatedAt: tsLike(r['updatedAt']),
    updatedBy: r['updatedBy'] as string,
    deletedAt: maybeTsLike(r['deletedAt']),
    cancelReason: (r['cancelReason'] as string | null) ?? null,
    cancelledAt: maybeTsLike(r['cancelledAt']),
    vendorName: (r['vendorName'] as string | null) ?? null,
    poCode: (r['poCode'] as string | null) ?? null,
    ncCode: (r['ncCode'] as string | null) ?? null,
    lineCount: Number(r['lineCount'] ?? 0),
    firstItemCode: (r['firstItemCode'] as string | null) ?? null,
    firstItemName: (r['firstItemName'] as string | null) ?? null,
    totalReceivedQty: Number(r['totalReceivedQty'] ?? 0),
    totalQcAcceptedQty: Number(r['totalQcAcceptedQty'] ?? 0),
    totalQcRejectedQty: Number(r['totalQcRejectedQty'] ?? 0),
    qcPendingCount: Number(r['qcPendingCount'] ?? 0),
    grnStatus: r['grnStatus'] === 'close' ? 'close' : 'pending',
    soCode: (r['soCode'] as string | null) ?? null,
    soInternalNo: (r['soInternalNo'] as string | null) ?? null,
    soExtraCount: Number(r['soExtraCount'] ?? 0),
    // ADR-303 — NULL on a Cancelled GRN (shown as "Cancelled", never "Done").
    docQcStatus:
      r['docQcStatus'] === 'done' ||
      r['docQcStatus'] === 'partly_done' ||
      r['docQcStatus'] === 'pending'
        ? r['docQcStatus']
        : null,
    createdByName: (r['createdByName'] as string | null) ?? null,
  };
}

/** Read one GRN on an EXISTING transaction. Callers already inside
 *  `withUserContext` MUST use this, not `getGoodsReceiptNote` — nesting
 *  `withUserContext` opens a second transaction on a second pooled connection,
 *  which cannot see the outer transaction's uncommitted rows (ADR-057). */
async function getGoodsReceiptNoteInternal(
  tx: DbTransaction,
  id: string,
  companyId: string,
  /** ADR-235 — the detail page only: also return a Cancelled GRN (read-only)
   *  with the lines cancelled with it. A trashed GRN stays not-found. */
  opts: { includeCancelled?: boolean } = {},
): Promise<GoodsReceiptNoteDetail> {
  const headerScope =
    opts.includeCancelled === true
      ? sql`(grn.deleted_at IS NULL OR grn.cancelled_at IS NOT NULL)`
      : sql`grn.deleted_at IS NULL`;
  // Per docs/PARITY/linked-display-audit (memory project_linked_display_audit):
  // when an FK is set (vendor_id / purchase_order_id / line.item_id) we
  // resolve the joined display value here so the UI can render the actual
  // name/code rather than falling back to a "— linked —" placeholder.
  const headerRows = await tx.execute(sql`
      SELECT
        grn.id, grn.company_id AS "companyId", grn.code,
        grn.grn_date AS "grnDate",
        grn.purchase_order_id AS "purchaseOrderId",
        grn.po_code_text AS "poCodeText",
        grn.vendor_id AS "vendorId",
        grn.vendor_code_text AS "vendorCodeText",
        grn.dc_no AS "dcNo", grn.invoice_no AS "invoiceNo", grn.remarks,
        grn.created_at AS "createdAt", grn.created_by AS "createdBy",
        grn.updated_at AS "updatedAt", grn.updated_by AS "updatedBy",
        grn.deleted_at AS "deletedAt",
        grn.cancel_reason AS "cancelReason", grn.cancelled_at AS "cancelledAt",
        grn.delivery_challan_id AS "deliveryChallanId",
        grn.nc_id AS "ncId",
        po.code AS "poCode",
        v.name AS "vendorName",
        v.code AS "vendorCode",
        dc.code AS "dcCode",
        -- 0237 — every NC the lines settle, in line order; header NC fallback.
        COALESCE(${GRN_NC_CODES_SQL}, nc.code) AS "ncCode"
      FROM public.goods_receipt_notes grn
      LEFT JOIN public.purchase_orders po
        ON po.id = grn.purchase_order_id AND po.deleted_at IS NULL
      LEFT JOIN public.vendors v
        ON v.id = grn.vendor_id AND v.deleted_at IS NULL
      LEFT JOIN public.delivery_challans dc
        ON dc.id = grn.delivery_challan_id AND dc.deleted_at IS NULL
      -- One NC per GRN header FK (grn.nc_id); a single-row join, cannot multiply.
      LEFT JOIN public.nc_register nc
        ON nc.id = grn.nc_id AND nc.deleted_at IS NULL
      WHERE grn.id = ${id}::uuid
        AND grn.company_id = ${companyId}::uuid
        AND ${headerScope}
      LIMIT 1
    `);
  const headerRow = (headerRows as unknown as Array<Record<string, unknown>>)[0];
  if (!headerRow) throw new NotFoundError('GRN not found. It may have been moved to Trash.');
  // A Cancelled GRN: its lines are those stamped with the header's deleted_at.
  const lineScope =
    headerRow['deletedAt'] != null
      ? sql`gnl.deleted_at = grn.deleted_at`
      : sql`gnl.deleted_at IS NULL`;

  const lineResult = await tx.execute(sql`
      SELECT
        gnl.id, gnl.company_id AS "companyId",
        gnl.goods_receipt_note_id AS "goodsReceiptNoteId",
        gnl.line_no AS "lineNo",
        gnl.purchase_order_line_id AS "purchaseOrderLineId",
        gnl.item_id AS "itemId",
        gnl.item_code_text AS "itemCodeText",
        gnl.item_name AS "itemName",
        gnl.received_qty AS "receivedQty",
        -- 0237 — the NC this replacement line settles; header for old rows.
        COALESCE(gnl.nc_id, grn.nc_id) AS "ncId",
        gnl.dc_ref_no AS "dcRefNo",
        gnl.qc_status AS "qcStatus",
        gnl.qc_accepted_qty AS "qcAcceptedQty",
        gnl.qc_rejected_qty AS "qcRejectedQty",
        ${openQcHoldsSql('grn_line', sql`gnl.id`)} AS "qcHolds",
        gnl.qc_date AS "qcDate",
        gnl.qc_remarks AS "qcRemarks",
        gnl.qc_inspected_by AS "qcInspectedBy",
        gnl.qc_inspected_by_text AS "qcInspectedByText",
        gnl.qc_report_path AS "qcReportPath",
        gnl.qc_report_name AS "qcReportName",
        ${grnLineReportsJsonSql('gnl')} AS "reports",
        gnl.remarks, gnl.created_at AS "createdAt", gnl.created_by AS "createdBy",
        gnl.updated_at AS "updatedAt", gnl.updated_by AS "updatedBy",
        gnl.deleted_at AS "deletedAt",
        i.code AS "itemCode",
        i.name AS "masterItemName",
        i.uom::text AS "uom",
        -- ADR-177: the order line's drawing revision, read LIVE through
        -- whichever chain this GRN line came in on (never a snapshot, never
        -- items.revision — that is a different column about the item master):
        --   1. GRN line -> PO line -> its source SO line
        --   2. GRN line -> PO line -> the JC op the OSP PO was raised for
        --      -> that job card's source SO / JWSO line
        --   3. GRN header -> the DC it was received against -> the DC's SO
        --      line, or the DC's job card -> its source SO / JWSO line
        --   4. GRN header -> the return-to-vendor NC it replaces -> the NC's
        --      JC op / job card -> its source SO / JWSO line
        -- A job card is sourced from an SO line OR a JW line, never both, so
        -- the SO-line value wins wherever one exists and the JW-line value is
        -- the fallback. Null when nothing traces. ::text for the same pre-0119
        -- reason as delivery-challans (the column was integer before then).
        ${GRN_LINE_REV} AS "itemRevision",
        -- The customer's own PO line number, off the SAME rev_sol / rev_jwl
        -- joins the revision above already resolves: SO line first, else the
        -- Job Work SO line (ADR-236).
        ${polSql('rev_sol', 'rev_jwl')} AS "clientPoLineNo",
        -- "PO Qty" / "Received Earlier" — DISPLAY ONLY (nothing below writes
        -- them). The CREATE screen can show the receipt account (PO Qty ->
        -- Received Earlier -> Received -> Balance) because it reads the PO
        -- detail while the GRN is being typed; the edit and view screens had
        -- no equivalent figure once the GRN was saved, so they get it here.
        --
        -- Both are NULL on exactly the same rows -- a line that traces to no
        -- PO line (a GRN booked against a DC or against an NC return) has no
        -- ordered qty to account against. For "poLineQty" that falls out of
        -- the LEFT JOIN; for "poLineReceivedQty" it is forced by the
        -- "rev_pol.id IS NOT NULL" ON clause on the lateral below, so a
        -- missing PO line reads NULL ("not applicable") and a PO line with no
        -- other receipts reads 0 ("none yet"). Those are different facts and
        -- the UI must be able to tell them apart.
        --
        -- "Received Earlier" is DERIVED FROM purchase_order_lines.received_qty
        -- rather than re-summed here. CLAUDE.md 20.1: that column has one
        -- writer, recalcPoLineReceivedQty in cascades.ts, and its formula is
        -- not a plain sum (it drops replacement receipts and nets off the
        -- return-to-vendor qty still open at the vendor). A second sum here
        -- would be a rival definition of the same counted fact and would
        -- disagree with the CREATE screen -- which reads that very column --
        -- the first time an NC or a replacement GRN touched the line.
        --
        -- "poLineReceivedQty" is SIGNED: it can come back NEGATIVE, because
        -- that column is net of the return-to-vendor qty still open at the
        -- vendor. See the lateral's comment for the worked example. Callers
        -- must subtract it as a signed number; nothing here clamps it.
        rev_pol.qty AS "poLineQty",
        other_rcpt.received_qty AS "poLineReceivedQty"
      FROM public.goods_receipt_note_lines gnl
      JOIN public.goods_receipt_notes grn ON grn.id = gnl.goods_receipt_note_id
      LEFT JOIN public.items i ON i.id = gnl.item_id AND i.deleted_at IS NULL
      -- Every join below is a single row per GRN line (each FK points at one
      -- parent), so none of them can multiply the lines.
      -- company_id on rev_pol as well as the id: this join feeds itemRevision,
      -- clientPoLineNo and poLineQty, so a cross-company purchase_order_line_id
      -- would read another company's ordered qty straight out. Nobody has shown
      -- that reachable -- it is defence in depth, and it makes this join match
      -- the convention the lateral below states.
      LEFT JOIN public.purchase_order_lines rev_pol
        ON rev_pol.id = gnl.purchase_order_line_id
       AND rev_pol.company_id = ${companyId}::uuid
       AND rev_pol.deleted_at IS NULL
      LEFT JOIN public.jc_ops rev_pol_op
        ON rev_pol_op.id = rev_pol.source_jc_op_id AND rev_pol_op.deleted_at IS NULL
      LEFT JOIN public.job_cards rev_pol_jc
        ON rev_pol_jc.id = rev_pol_op.job_card_id AND rev_pol_jc.deleted_at IS NULL
      LEFT JOIN public.delivery_challans rev_dc
        ON rev_dc.id = grn.delivery_challan_id AND rev_dc.deleted_at IS NULL
      LEFT JOIN public.job_cards rev_dc_jc
        ON rev_dc_jc.id = rev_dc.job_card_id AND rev_dc_jc.deleted_at IS NULL
      -- 0237 — the LINE's NC (one replacement GRN may settle several NCs, each
      -- with its own job card), header as old-row fallback; it is read ahead of
      -- the DC's header SO line / job card, which name only the FIRST NC's.
      LEFT JOIN public.nc_register rev_nc
        ON rev_nc.id = COALESCE(gnl.nc_id, grn.nc_id) AND rev_nc.deleted_at IS NULL
      LEFT JOIN public.jc_ops rev_nc_op
        ON rev_nc_op.id = rev_nc.jc_op_id AND rev_nc_op.deleted_at IS NULL
      LEFT JOIN public.job_cards rev_nc_jc
        ON rev_nc_jc.id = COALESCE(rev_nc_op.job_card_id, rev_nc.job_card_id)
       AND rev_nc_jc.deleted_at IS NULL
      LEFT JOIN public.sales_order_lines rev_sol
        ON rev_sol.id = COALESCE(
             rev_pol.source_so_line_id,
             rev_pol_jc.source_so_line_id,
             rev_nc_jc.source_so_line_id,
             rev_dc.sales_order_line_id,
             rev_dc_jc.source_so_line_id
           )
       AND rev_sol.deleted_at IS NULL
      LEFT JOIN public.job_work_order_lines rev_jwl
        ON rev_jwl.id = COALESCE(
             rev_pol_jc.source_jw_line_id,
             rev_nc_jc.source_jw_line_id,
             rev_dc_jc.source_jw_line_id
           )
       AND rev_jwl.deleted_at IS NULL
      -- "Received Earlier" = the maintained column MINUS this GRN's own
      -- contribution to it. The column is what the CREATE screen reads, so
      -- both screens now quote one number from one writer; all this does is
      -- take our own row back out of it so the account does not count this
      -- line twice.
      --
      --   - PER PO LINE, not per GRN line: one GRN may carry two lines against
      --     the same PO line, so sum this GRN's lines on rev_pol.id instead of
      --     using gnl.received_qty.
      --   - Subtract only what the column actually contains. The predicate is
      --     copied from recalcPoLineReceivedQty's first term:
      --         grl.deleted_at IS NULL AND grn.nc_id IS NULL
      --     so a soft-deleted line never counted, and a REPLACEMENT receipt (a
      --     GRN whose header carries nc_id) was never in the column at all --
      --     for one of those we subtract nothing and "Received Earlier" is the
      --     column as it stands. Say it plainly, because it surprises people:
      --     on a replacement GRN this line's own Received sits OUTSIDE the
      --     account. Those pieces rejoin the supplied qty only as they clear
      --     QC, via the NC's cleared_qty term in that same writer. So on a
      --     replacement GRN, PO Qty - Received Earlier - Received UNDERSTATES
      --     the balance by exactly this line's own Received (measured on TEST:
      --     PO line of 100 with 25 open at the vendor, column 75, a
      --     replacement receipt of 10 shows 15 where the PO itself still owes
      --     25). It is not a shortfall and must not be read as one.
      --   - NOT clamped at zero, and that is deliberate -- an earlier revision
      --     of this query clamped it and the clamp was a BUG. The column is NET
      --     of the return-to-vendor qty still open at the vendor, so
      --     column - our own receipt can be legitimately negative, and that
      --     negative is real information about what the PO line still owes:
      --       PO line qty 100, this GRN receives 60, QC rejects 20, NC
      --       return_to_vendor with its challan issued -> the writer sets the
      --       column to 60 - 20 = 40. Received Earlier = 40 - 60 = -20, and
      --       Pending = 100 - (-20) - 60 = 60, which is what the line still
      --       owes. Clamped to 0 it read Pending = 100 - 0 - 60 = 40 -- short
      --       by the 20 sitting at the vendor.
      --     The clamp did not stay in its own cell; it propagated into the
      --     result. So the SIGNED value is what this query returns, Pending
      --     must be computed from the signed value, and how to PRESENT a
      --     negative is the screen's decision, not this query's.
      --   - Company-scoped like every other read in this module. It cannot
      --     change the figure (a GRN's lines all carry its own company_id) --
      --     it is there so a cross-company id can never widen the sum.
      LEFT JOIN LATERAL (
        SELECT rev_pol.received_qty
                 - CASE
                     WHEN grn.nc_id IS NULL THEN COALESCE((
                       SELECT SUM(t_gnl.received_qty)
                       FROM public.goods_receipt_note_lines t_gnl
                       WHERE t_gnl.purchase_order_line_id = rev_pol.id
                         AND t_gnl.goods_receipt_note_id = gnl.goods_receipt_note_id
                         AND t_gnl.company_id = ${companyId}::uuid
                         AND t_gnl.deleted_at IS NULL
                     ), 0)
                     ELSE 0
                   END AS received_qty
      ) other_rcpt ON rev_pol.id IS NOT NULL
      WHERE gnl.goods_receipt_note_id = ${id}::uuid
        AND ${lineScope}
      ORDER BY gnl.line_no ASC
    `);
  const lineRows = lineResult as unknown as Array<Record<string, unknown>>;

  return {
    id: headerRow['id'] as string,
    companyId: headerRow['companyId'] as string,
    code: headerRow['code'] as string,
    grnDate: dateLike(headerRow['grnDate']),
    purchaseOrderId: (headerRow['purchaseOrderId'] as string | null) ?? null,
    poCodeText: (headerRow['poCodeText'] as string | null) ?? null,
    vendorId: (headerRow['vendorId'] as string | null) ?? null,
    vendorCodeText: (headerRow['vendorCodeText'] as string | null) ?? null,
    dcNo: (headerRow['dcNo'] as string | null) ?? null,
    deliveryChallanId: (headerRow['deliveryChallanId'] as string | null) ?? null,
    ncId: (headerRow['ncId'] as string | null) ?? null,
    invoiceNo: (headerRow['invoiceNo'] as string | null) ?? null,
    remarks: (headerRow['remarks'] as string | null) ?? null,
    createdAt: tsLike(headerRow['createdAt']),
    createdBy: headerRow['createdBy'] as string,
    updatedAt: tsLike(headerRow['updatedAt']),
    updatedBy: headerRow['updatedBy'] as string,
    deletedAt: maybeTsLike(headerRow['deletedAt']),
    cancelReason: (headerRow['cancelReason'] as string | null) ?? null,
    cancelledAt: maybeTsLike(headerRow['cancelledAt']),
    poCode: (headerRow['poCode'] as string | null) ?? null,
    vendorName: (headerRow['vendorName'] as string | null) ?? null,
    vendorCode: (headerRow['vendorCode'] as string | null) ?? null,
    dcCode: (headerRow['dcCode'] as string | null) ?? null,
    ncCode: (headerRow['ncCode'] as string | null) ?? null,
    lines: lineRows.map((r) => ({
      id: r['id'] as string,
      companyId: r['companyId'] as string,
      goodsReceiptNoteId: r['goodsReceiptNoteId'] as string,
      lineNo: Number(r['lineNo']),
      purchaseOrderLineId: (r['purchaseOrderLineId'] as string | null) ?? null,
      itemId: (r['itemId'] as string | null) ?? null,
      itemCodeText: (r['itemCodeText'] as string | null) ?? null,
      itemName: String(r['itemName'] ?? ''),
      receivedQty: Number(r['receivedQty'] ?? 0),
      ncId: (r['ncId'] as string | null) ?? null,
      dcRefNo: (r['dcRefNo'] as string | null) ?? null,
      qcStatus: r['qcStatus'] as GoodsReceiptNoteLine['qcStatus'],
      qcAcceptedQty: Number(r['qcAcceptedQty'] ?? 0),
      qcRejectedQty: Number(r['qcRejectedQty'] ?? 0),
      qcHolds: toQcHolds(r['qcHolds']),
      qcDate: maybeDateLike(r['qcDate']),
      qcRemarks: (r['qcRemarks'] as string | null) ?? null,
      qcInspectedBy: (r['qcInspectedBy'] as string | null) ?? null,
      qcInspectedByText: (r['qcInspectedByText'] as string | null) ?? null,
      qcReportPath: (r['qcReportPath'] as string | null) ?? null,
      qcReportName: (r['qcReportName'] as string | null) ?? null,
      reports: toEntryReports(r['reports']),
      remarks: (r['remarks'] as string | null) ?? null,
      createdAt: tsLike(r['createdAt']),
      createdBy: r['createdBy'] as string,
      updatedAt: tsLike(r['updatedAt']),
      updatedBy: r['updatedBy'] as string,
      deletedAt: maybeTsLike(r['deletedAt']),
      itemCode: (r['itemCode'] as string | null) ?? null,
      itemRevision: (r['itemRevision'] as string | null) ?? null,
      clientPoLineNo: (r['clientPoLineNo'] as string | null) ?? null,
      uom: (r['uom'] as string | null) ?? null,
      masterItemName: (r['masterItemName'] as string | null) ?? null,
      // numeric(14,3) arrives as a string on a raw execute(); null stays null
      // (no PO line behind the row) rather than collapsing to 0 -- see the
      // note on the two columns in the SELECT above.
      poLineQty: r['poLineQty'] == null ? null : Number(r['poLineQty']),
      poLineReceivedQty: r['poLineReceivedQty'] == null ? null : Number(r['poLineReceivedQty']),
    })),
  };
}

export async function getGoodsReceiptNote(
  id: string,
  user: AuthContext,
): Promise<GoodsReceiptNoteDetail> {
  const companyId = requireCompany(user);
  return withUserContext(user, (tx) =>
    getGoodsReceiptNoteInternal(tx, id, companyId, { includeCancelled: true }),
  );
}

// ─── Writes ───────────────────────────────────────────────────────────────

/** Next IN-GRN-##### code in the company series (mirrors nextSoCode). Used when
 *  the create payload omits a code (document-number override: blank = auto). */
async function nextGrnCode(tx: DbTransaction, companyId: string): Promise<string> {
  // S2: queue behind any other save numbering a GRN (lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'goods_receipt_notes');
  const rows = await tx
    .select({ code: goodsReceiptNotes.code })
    .from(goodsReceiptNotes)
    .where(eq(goodsReceiptNotes.companyId, companyId));
  let max = 0;
  for (const r of rows) {
    const m = (r.code || '').match(/IN-GRN-(\d+)\s*$/i);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `IN-GRN-${String(max + 1).padStart(5, '0')}`;
}

export async function createGoodsReceiptNote(
  input: CreateGoodsReceiptNoteInput,
  user: AuthContext,
): Promise<GoodsReceiptNoteDetail> {
  // Tier gate (was requireWriteRole, which only knew admin/manager). Booking a
  // receipt is `entry`, so an L2 Data Entry storekeeper can raise a GRN; an L1
  // Viewer and an L4 Approver cannot.
  await requireFormAccess(user, 'grn_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    if (input.header.vendorId) {
      await assertVendorExists(tx, input.header.vendorId, companyId);
    }
    if (input.header.purchaseOrderId) {
      await assertPurchaseOrderExists(tx, input.header.purchaseOrderId, companyId);
      await assertGrnDateNotBeforePo(
        tx,
        companyId,
        input.header.grnDate,
        input.header.purchaseOrderId,
      );
    }

    const directIds = input.lines.flatMap((l) => (l.itemId ? [l.itemId] : []));
    await assertItemIdsExist(tx, directIds, companyId);
    const codesToResolve = input.lines
      .filter((l) => !l.itemId && l.itemCodeText)
      .map((l) => l.itemCodeText!.trim());
    const resolved = await resolveItemCodes(tx, codesToResolve, companyId);
    const poLineIds = input.lines
      .map((l) => l.purchaseOrderLineId)
      .filter((id): id is string => Boolean(id));
    await assertPoLineIdsExist(tx, poLineIds, companyId);
    await assertPoReceiptFits(tx, companyId, input.header.purchaseOrderId, input.lines);

    // S2: the GRN No. is picked (blank = next number) and checked under the
    // GRN series lock, AFTER the PO-line locks above — the same order the OSP
    // DC receive takes them in (PO lines, then its auto-GRN number), so the
    // two can never wait on each other.
    await lockDocSeries(tx, companyId, 'goods_receipt_notes');
    const code = input.header.code?.trim() || (await nextGrnCode(tx, companyId));
    const dup = await tx
      .select({ id: goodsReceiptNotes.id })
      .from(goodsReceiptNotes)
      .where(
        and(
          eq(goodsReceiptNotes.companyId, companyId),
          eq(goodsReceiptNotes.code, code),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .limit(1);
    if (dup.length > 0) {
      throw new ConflictError(
        `GRN No. "${code}" already exists — duplicate not allowed. Please use a unique number.`,
      );
    }

    const lineNos = assignLineNos(input.lines, 1);

    const inserted = await tx
      .insert(goodsReceiptNotes)
      .values({
        companyId,
        code,
        grnDate: input.header.grnDate,
        purchaseOrderId: input.header.purchaseOrderId ?? null,
        poCodeText: input.header.poCodeText ?? null,
        vendorId: input.header.vendorId ?? null,
        vendorCodeText: input.header.vendorCodeText ?? null,
        dcNo: input.header.dcNo ?? null,
        invoiceNo: input.header.invoiceNo ?? null,
        remarks: input.header.remarks ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const header = inserted[0]!;

    const lineValues = input.lines.map((l, i) => {
      const refs = resolveLineItemRefs(l, resolved);
      return {
        companyId,
        goodsReceiptNoteId: header.id,
        lineNo: lineNos[i]!,
        purchaseOrderLineId: l.purchaseOrderLineId ?? null,
        itemId: refs.itemId,
        itemCodeText: refs.itemCodeText,
        itemName: l.itemName,
        receivedQty: l.receivedQty,
        dcRefNo: l.dcRefNo ?? null,
        // ADR-189 — a GRN RECEIVES; Incoming QC INSPECTS. Every new line starts
        // pending and only Incoming QC moves it, so an inspection always leaves
        // its record, NC and job-card cascade, and stock is credited in one
        // place (creditGrnQcStock). QC fields in the payload are ignored.
        qcStatus: 'pending' as const,
        qcAcceptedQty: 0,
        qcRejectedQty: 0,
        qcDate: null,
        qcRemarks: null,
        qcInspectedBy: null,
        qcInspectedByText: null,
        qcReportPath: null,
        qcReportName: null,
        remarks: l.remarks ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      };
    });
    // Decimal Received Qty is for KGS / MTR items; NOS / SET stay whole (0172).
    await assertLineQtysFitUom(
      tx,
      companyId,
      lineValues.map((l) => ({ itemId: l.itemId, qty: l.receivedQty })),
      'Received Qty',
    );
    const insertedLines = await tx.insert(goodsReceiptNoteLines).values(lineValues).returning();

    // ADR-182 — a receipt against a short-closed Production Order's Job Card is
    // refused. The line must exist before it can be traced back to its jc_op
    // (resolveGrnLineJobCardId reads the stored row), so the check sits here,
    // immediately after the INSERT and BEFORE any cascade: throwing rolls the
    // whole transaction back, so nothing is left behind. A plain purchase GRN
    // resolves to no jc_op and is never blocked.
    for (const ln of insertedLines) {
      const guardJcId = await resolveGrnLineJobCardId(tx, ln.id);
      if (guardJcId) await assertProductionOrderNotShortClosed(tx, guardJcId);
      // ADR-291 — an OSP return is goods already back from the vendor: a hold
      // or a not-released Rev does NOT refuse it; the Job Card's history notes it.
      for (const opId of await resolveGrnLineJcOpIds(tx, ln.id)) {
        await noteReceiptOnHeldOp(tx, { companyId, jcOpId: opId, userId: user.id, docRef: code });
      }
    }

    // Fire cascades for every newly-inserted line.
    await runCascades(tx, companyId, user.id, insertedLines, []);

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'GoodsReceiptNote',
        entityId: header.id,
        refId: header.code,
        qty: insertedLines.reduce((s, l) => s + Number(l.receivedQty), 0),
        detail: grnDetail(header.code, header.vendorCodeText),
      },
      companyId,
      user,
    );

    // Refetch with joins so the response carries vendorName / poCode /
    // per-line itemCode (matches getGoodsReceiptNote shape). Must run on `tx`:
    // a nested withUserContext could not see this transaction's uncommitted
    // INSERT and would throw NotFoundError, rolling the whole create back
    // (ADR-057).
    return getGoodsReceiptNoteInternal(tx, header.id, companyId);
  });
}

/**
 * Create a GRN (pending QC) from an OSP delivery-challan receipt, INSIDE an
 * existing transaction (the caller's — delivery-challans receive). Lines are
 * qc_status='pending' with 0 accepted/rejected, so nothing is credited to stock
 * here; stock credits later when Incoming QC accepts the line (parity with the
 * regular GRN path). Returns the new GRN id + code. See the OSP-receive flow.
 */
export async function insertGrnForOspReceipt(
  tx: DbTransaction,
  companyId: string,
  user: AuthContext,
  args: {
    grnDate: string;
    purchaseOrderId: string | null;
    poCodeText: string | null;
    vendorId: string | null;
    vendorCodeText: string | null;
    dcNo: string | null;
    deliveryChallanId?: string;
    invoiceNo?: string | null;
    remarks: string | null;
    /** The return-to-vendor NC this receipt is the replacement for (design
     *  §5, migration 0122). Incoming QC reads it off the GRN header to settle
     *  the NC instead of raising a fresh one. Absent on an ordinary OSP DC. */
    ncId?: string | null;
    lines: Array<{
      purchaseOrderLineId: string | null;
      itemId: string | null;
      itemCodeText: string | null;
      itemName: string;
      receivedQty: number;
      /** 0237 — the NC this replacement line settles (the return DC line's
       *  own NC). Absent → the header `ncId` (single-NC callers). */
      ncId?: string | null;
    }>;
  },
): Promise<{ id: string; code: string }> {
  // ADR-320 — the DC-receive GRN follows the same date rule as a typed one.
  await assertGrnDateNotBeforePo(tx, companyId, args.grnDate, args.purchaseOrderId, 'Receipt date');
  const code = await nextGrnCode(tx, companyId);
  const inserted = await tx
    .insert(goodsReceiptNotes)
    .values({
      companyId,
      code,
      grnDate: args.grnDate,
      purchaseOrderId: args.purchaseOrderId,
      poCodeText: args.poCodeText,
      vendorId: args.vendorId,
      vendorCodeText: args.vendorCodeText,
      dcNo: args.dcNo,
      deliveryChallanId: args.deliveryChallanId ?? null,
      invoiceNo: args.invoiceNo ?? null,
      remarks: args.remarks,
      ncId: args.ncId ?? null,
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning();
  const header = inserted[0]!;
  // Resolve free-text item codes to the Item Master, exactly as the manual GRN
  // create path does via resolveLineItemRefs. Without this the auto-GRN copied
  // whatever the DC line held, and a DC line sourced from a PO line that was
  // never linked to the master carried a bare code. A GRN line with no item_id
  // can never credit stock — creditGrnQcStock returns early on `!itemId` — so
  // QC accept silently moved nothing (IN-GRN-00002 / IN-GRN-00003).
  const ospCodes = args.lines
    .filter((l) => !l.itemId && l.itemCodeText)
    .map((l) => l.itemCodeText!.trim());
  const ospResolved = await resolveItemCodes(tx, ospCodes, companyId);
  const lineValues = args.lines.map((l, i) => {
    const code = l.itemCodeText?.trim();
    const resolvedId = l.itemId ?? (code ? (ospResolved.get(code) ?? null) : null);
    return {
      companyId,
      goodsReceiptNoteId: header.id,
      lineNo: i + 1,
      purchaseOrderLineId: l.purchaseOrderLineId,
      itemId: resolvedId,
      itemCodeText: resolvedId ? null : (code ?? null),
      itemName: l.itemName,
      receivedQty: l.receivedQty,
      ncId: l.ncId ?? args.ncId ?? null,
      qcStatus: 'pending' as const,
      qcAcceptedQty: 0,
      qcRejectedQty: 0,
      createdBy: user.id,
      updatedBy: user.id,
    };
  });
  // Decimal Received Qty is for KGS / MTR items; NOS / SET stay whole (0172).
  await assertLineQtysFitUom(
    tx,
    companyId,
    lineValues.map((l) => ({ itemId: l.itemId, qty: l.receivedQty })),
    'Received Qty',
  );
  const insertedLines = await tx.insert(goodsReceiptNoteLines).values(lineValues).returning();
  // Recompute PO-line received qty / PO status; no stock (all lines pending).
  await runCascades(tx, companyId, user.id, insertedLines, []);
  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Create,
      entity: 'GoodsReceiptNote',
      entityId: header.id,
      refId: code,
      qty: insertedLines.reduce((s, l) => s + Number(l.receivedQty), 0),
      detail: `${code} — created from OSP receipt (DC ${args.dcNo ?? ''})`,
    },
    companyId,
    user,
  );
  return { id: header.id, code };
}

export async function updateGoodsReceiptNote(
  id: string,
  input: UpdateGoodsReceiptNoteInput,
  user: AuthContext,
): Promise<GoodsReceiptNoteDetail> {
  // Changing a saved GRN is `edit`, so L2 (create-only) is correctly refused —
  // that is the whole point of the Data Entry tier. Checked HERE, not in the tx
  // body, so the edit-approval engine's applyEdit (ADR-202) can replay an
  // approved edit for an approver who holds `approve` but not the edit tier.
  await requireFormAccess(user, 'grn_create', 'edit');
  return withUserContext(user, (tx) => updateGoodsReceiptNoteTx(tx, id, input, user));
}

/**
 * ADR-249 Step B1 — the GRN HEADER refusals, in ONE place: a vendor / PO picked
 * on the form must still exist (the vendor check keeps the GRN's current vendor
 * even if it has since gone inactive). Called by updateGoodsReceiptNoteTx (every
 * save, the approval replay included) and by the staging pre-check in
 * updateGoodsReceiptNoteOrStage, so an edit the writer would refuse never stages
 * — a fully QC-inspected GRN's header edit goes for approval since B1.
 */
export async function assertGrnHeaderEditAllowed(
  tx: DbTransaction,
  companyId: string,
  header: UpdateGoodsReceiptNoteInput['header'],
  currentVendorId: string | null,
): Promise<void> {
  if (header.vendorId !== undefined && header.vendorId !== null) {
    await assertVendorExists(tx, header.vendorId, companyId, currentVendorId);
  }
  if (header.purchaseOrderId !== undefined && header.purchaseOrderId !== null) {
    await assertPurchaseOrderExists(tx, header.purchaseOrderId, companyId);
  }
}

/**
 * The body of a GRN edit, inside a caller-supplied transaction. Called by
 * updateGoodsReceiptNote (which opens the tx and ran the access check) and by the
 * edit-approval engine's applyEdit, which already holds a tx with the GRN row
 * locked FOR UPDATE — nesting withUserContext there would read a connection that
 * cannot see the uncommitted lock. Every existing guard is unchanged: vendor /
 * PO existence, the ADR-189 QC-frozen per-line checks in mergeLines, and the
 * before → after History diff.
 */
export async function updateGoodsReceiptNoteTx(
  tx: DbTransaction,
  id: string,
  input: UpdateGoodsReceiptNoteInput,
  user: AuthContext,
): Promise<GoodsReceiptNoteDetail> {
  const companyId = requireCompany(user);
  {
    const existingHdrRows = await tx
      .select()
      .from(goodsReceiptNotes)
      .where(
        and(
          eq(goodsReceiptNotes.id, id),
          eq(goodsReceiptNotes.companyId, companyId),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .limit(1)
      // §20.4 — lock the GRN header so the check-then-write below is atomic: a
      // second editor waits here, then reads the first one's new updated_at and
      // is refused. This does NOT add a new lock order: the header UPDATE a few
      // lines down already took this same row lock before mergeLines locks the
      // lines, so header → lines is unchanged.
      .for('update');
    if (existingHdrRows.length === 0) {
      throw new NotFoundError('GRN not found. It may have been moved to Trash.');
    }
    // ADR-235 — no edit (direct, or an approved staged edit replaying here)
    // while a Cancel Request waits on this GRN.
    await assertNoPendingCancel(tx, 'grn', id);

    // §20.4 / ADR-226 — refuse the save if someone else changed this GRN after
    // the form loaded it, and say who. The name lookup runs only on the refusal
    // path (see lib/row-changed-by.ts), so a normal save pays nothing for it.
    if (editConflicts(existingHdrRows[0]!.updatedAt, input.expectedUpdatedAt)) {
      assertUnchangedSinceOpened(
        existingHdrRows[0]!.updatedAt,
        input.expectedUpdatedAt,
        await rowChangedByName(tx, existingHdrRows[0]!.updatedBy),
      );
    }

    await assertGrnHeaderEditAllowed(
      tx,
      companyId,
      input.header,
      existingHdrRows[0]!.vendorId ?? null,
    );

    // ADR-320 — GRN date vs its PO, only when this save moves the date or the
    // PO, so an old GRN already out of order still saves otherwise.
    {
      const before = existingHdrRows[0]!;
      const nextDate = input.header.grnDate ?? before.grnDate;
      const nextPoId =
        input.header.purchaseOrderId !== undefined
          ? (input.header.purchaseOrderId ?? null)
          : (before.purchaseOrderId ?? null);
      if (nextDate !== before.grnDate || nextPoId !== (before.purchaseOrderId ?? null)) {
        await assertGrnDateNotBeforePo(tx, companyId, nextDate, nextPoId);
      }
    }

    // Before → after (ADR-197): read inside this transaction, before the UPDATE.
    const auditBefore = await readGrnAuditSnapshot(tx, id);

    const updates: Record<string, unknown> = { updatedBy: user.id };
    const h = input.header;
    if (h.grnDate !== undefined) updates['grnDate'] = h.grnDate;
    if (h.purchaseOrderId !== undefined) updates['purchaseOrderId'] = h.purchaseOrderId ?? null;
    if (h.poCodeText !== undefined) updates['poCodeText'] = h.poCodeText ?? null;
    if (h.vendorId !== undefined) updates['vendorId'] = h.vendorId ?? null;
    if (h.vendorCodeText !== undefined) updates['vendorCodeText'] = h.vendorCodeText ?? null;
    if (h.dcNo !== undefined) updates['dcNo'] = h.dcNo ?? null;
    if (h.invoiceNo !== undefined) updates['invoiceNo'] = h.invoiceNo ?? null;
    if (h.remarks !== undefined) updates['remarks'] = h.remarks ?? null;

    await tx.update(goodsReceiptNotes).set(updates).where(eq(goodsReceiptNotes.id, id));

    if (input.lines !== undefined) {
      // The PO the lines are received against after this save (a header PO
      // change in the same payload wins over the stored one).
      const headerPoId =
        input.header.purchaseOrderId !== undefined
          ? (input.header.purchaseOrderId ?? null)
          : (existingHdrRows[0]!.purchaseOrderId ?? null);
      await mergeLines(tx, id, companyId, input.lines, user, headerPoId);
    }

    const updatedHdrRows = await tx
      .select()
      .from(goodsReceiptNotes)
      .where(eq(goodsReceiptNotes.id, id))
      .limit(1);
    const updatedHdr = updatedHdrRows[0]!;
    const auditAfter = await readGrnAuditSnapshot(tx, id);
    await logGrnEdit(tx, updatedHdr, auditBefore, auditAfter, companyId, user);

    // Refetch with joins to match getGoodsReceiptNote shape. Must run on `tx`
    // (ADR-057) — a nested withUserContext would read a connection that cannot
    // see this transaction's uncommitted UPDATE and return stale rows.
    return getGoodsReceiptNoteInternal(tx, updatedHdr.id, companyId);
  }
}

/**
 * GRN children — the received lines — are NOT staged in this edit-approval pass
 * (ADR-202 record/header level only). This detects any add / remove / field
 * change so updateGoodsReceiptNoteOrStage can REFUSE it clearly instead of
 * silently dropping it. Mirrors soChildRowsChanged: compares by id with
 * valuesEqual (the exact null / empty / numeric / date rules the History diff
 * uses), so a form that resends unchanged lines — which the GRN edit form always
 * does (option-C merge) — reads as "no child change" and a header-only edit
 * still stages. GRN lines carry no price, so there is no money-gated field.
 */
function grnChildRowsChanged(
  currentLines: Array<{
    id: string;
    purchaseOrderLineId: string | null;
    itemId: string | null;
    itemCodeText: string | null;
    itemName: string;
    receivedQty: number;
    dcRefNo: string | null;
    qcStatus: string;
    qcAcceptedQty: number;
    qcRejectedQty: number;
    qcDate: string | null;
    qcRemarks: string | null;
    remarks: string | null;
  }>,
  inputLines: GoodsReceiptNoteLineInput[],
): boolean {
  if (inputLines.length !== currentLines.length) return true;
  const byId = new Map(currentLines.map((l) => [l.id, l]));
  const seen = new Set<string>();
  for (const p of inputLines) {
    if (!p.id) return true; // a new line
    const c = byId.get(p.id);
    if (!c) return true;
    seen.add(p.id);
    if (
      p.purchaseOrderLineId !== undefined &&
      !valuesEqual(p.purchaseOrderLineId, c.purchaseOrderLineId)
    )
      return true;
    if (p.itemId !== undefined && !valuesEqual(p.itemId, c.itemId)) return true;
    if (p.itemCodeText !== undefined && !valuesEqual(p.itemCodeText, c.itemCodeText)) return true;
    if (!valuesEqual(p.itemName, c.itemName)) return true;
    if (!valuesEqual(p.receivedQty, c.receivedQty)) return true;
    if (p.dcRefNo !== undefined && !valuesEqual(p.dcRefNo, c.dcRefNo)) return true;
    if (p.qcStatus !== undefined && !valuesEqual(p.qcStatus, c.qcStatus)) return true;
    if (p.qcAcceptedQty !== undefined && !valuesEqual(p.qcAcceptedQty, c.qcAcceptedQty))
      return true;
    if (p.qcRejectedQty !== undefined && !valuesEqual(p.qcRejectedQty, c.qcRejectedQty))
      return true;
    if (p.qcDate !== undefined && !valuesEqual(p.qcDate, c.qcDate)) return true;
    if (p.qcRemarks !== undefined && !valuesEqual(p.qcRemarks, c.qcRemarks)) return true;
    if (p.remarks !== undefined && !valuesEqual(p.remarks, c.remarks)) return true;
  }
  for (const c of currentLines) if (!seen.has(c.id)) return true; // a removed line
  return false;
}

/**
 * The GRN edit entry point the PATCH route calls (ADR-202). When the Document
 * Edit Approval gate is ON and the GRN is LIVE — since ADR-249 Step B1 every GRN
 * that is not deleted, fully QC-inspected ones included — the header edit is
 * staged for approval and the request row is returned; otherwise (gate off) the
 * edit applies directly through updateGoodsReceiptNote. Line changes are out of
 * scope this pass and refused clearly so nothing is dropped unapproved.
 */
export async function updateGoodsReceiptNoteOrStage(
  id: string,
  input: UpdateGoodsReceiptNoteInput,
  user: AuthContext,
): Promise<GoodsReceiptNoteDetail | DocumentEditStagedResult> {
  await requireFormAccess(user, 'grn_create', 'edit');

  // Engine imported dynamically to avoid a static import cycle with
  // grn-edit-registry (which imports updateGoodsReceiptNoteTx from this file).
  const { requestDocumentEdit } = await import('../document-edits/service');
  // "Live" is grnEditRegistryEntry's own rule (grnIsLive — ADR-249 Step B1:
  // every GRN not deleted, so a fully QC-inspected GRN's header edit goes for
  // approval too), read through the registry so the two can never drift. The
  // pre-check below refuses whatever updateGoodsReceiptNoteTx would refuse when
  // the approval replays the header, so nothing stages that cannot be applied.
  // ADR-226 — the staged route gets the same version check as the direct one
  // (the engine refuses to stage an edit raised against a stale version), which
  // is what Delivery Challan and Dispatch already pass here.
  const request = await requestDocumentEdit(
    'GoodsReceiptNote',
    id,
    input,
    input.expectedUpdatedAt ?? null,
    user,
    async (tx, target) => {
      // ADR-235 — nothing stages while a Cancel Request waits on this GRN.
      await assertNoPendingCancel(tx, 'grn', id);
      // ADR-249 Step B1 — the writer's header refusals, through the SAME helper
      // updateGoodsReceiptNoteTx calls. applyEdit replays the header only, so
      // these — plus the version check the engine already ran — are every
      // refusal it can meet; line changes never stage (below). The stored
      // vendor comes from the row loadForDiff already locked (target.doc).
      await assertGrnHeaderEditAllowed(
        tx,
        requireCompany(user),
        input.header,
        (target.doc['storedVendorId'] as string | null | undefined) ?? null,
      );
      if (input.lines !== undefined) {
        const currentLines = await tx
          .select({
            id: goodsReceiptNoteLines.id,
            purchaseOrderLineId: goodsReceiptNoteLines.purchaseOrderLineId,
            itemId: goodsReceiptNoteLines.itemId,
            itemCodeText: goodsReceiptNoteLines.itemCodeText,
            itemName: goodsReceiptNoteLines.itemName,
            receivedQty: goodsReceiptNoteLines.receivedQty,
            dcRefNo: goodsReceiptNoteLines.dcRefNo,
            qcStatus: goodsReceiptNoteLines.qcStatus,
            qcAcceptedQty: goodsReceiptNoteLines.qcAcceptedQty,
            qcRejectedQty: goodsReceiptNoteLines.qcRejectedQty,
            qcDate: goodsReceiptNoteLines.qcDate,
            qcRemarks: goodsReceiptNoteLines.qcRemarks,
            remarks: goodsReceiptNoteLines.remarks,
          })
          .from(goodsReceiptNoteLines)
          .where(
            and(
              eq(goodsReceiptNoteLines.goodsReceiptNoteId, id),
              isNull(goodsReceiptNoteLines.deletedAt),
            ),
          );
        if (grnChildRowsChanged(currentLines, input.lines)) {
          throw new ConflictError(
            "Editing GRN lines isn't available while Document Edit Approval is on yet — only the GRN's own fields go for approval. Turn the gate off to edit lines.",
          );
        }
      }
    },
  );
  if (request) return { staged: true, request };

  return updateGoodsReceiptNote(id, input, user);
}

async function mergeLines(
  tx: DbTransaction,
  grnId: string,
  companyId: string,
  inputLines: GoodsReceiptNoteLineInput[],
  user: AuthContext,
  headerPoId: string | null,
): Promise<void> {
  // ADR-189 review — lock this GRN's lines: Incoming QC locks the same rows,
  // so an edit and an inspection can never both act on a stale read.
  const existing = await tx
    .select()
    .from(goodsReceiptNoteLines)
    .where(
      and(
        eq(goodsReceiptNoteLines.goodsReceiptNoteId, grnId),
        isNull(goodsReceiptNoteLines.deletedAt),
      ),
    )
    .orderBy(asc(goodsReceiptNoteLines.id))
    .for('update');
  const existingById = new Map(existing.map((e) => [e.id, e]));

  const directIds = inputLines.flatMap((l) => (l.itemId ? [l.itemId] : []));
  await assertItemIdsExist(tx, directIds, companyId);
  const codesToResolve = inputLines
    .filter((l) => !l.itemId && l.itemCodeText)
    .map((l) => l.itemCodeText!.trim());
  const resolved = await resolveItemCodes(tx, codesToResolve, companyId);
  const poLineIds = inputLines
    .map((l) => l.purchaseOrderLineId)
    .filter((id): id is string => Boolean(id));
  await assertPoLineIdsExist(tx, poLineIds, companyId);

  const seenInputIds = new Set<string>();
  const toInsert: GoodsReceiptNoteLineInput[] = [];
  const toUpdate: Array<{
    id: string;
    data: GoodsReceiptNoteLineInput;
    prev: typeof goodsReceiptNoteLines.$inferSelect;
  }> = [];

  for (const l of inputLines) {
    if (l.id && existingById.has(l.id)) {
      seenInputIds.add(l.id);
      toUpdate.push({ id: l.id, data: l, prev: existingById.get(l.id)! });
    } else {
      toInsert.push(l);
    }
  }

  // ADR-189 — once Incoming QC has inspected any of a line, what was received
  // on it (qty, item, PO line) is a settled fact: the inspection and its
  // stock credit were made against it. Such a line can no longer be changed
  // or removed here; QC figures themselves are never taken from this form.
  const heldFactIds: string[] = [];
  for (const u of toUpdate) {
    const inspected = Number(u.prev.qcAcceptedQty) + Number(u.prev.qcRejectedQty) > 0;
    // The item as it will be SAVED: the form may send a code rather than an id.
    const itemTouched = u.data.itemId !== undefined || u.data.itemCodeText !== undefined;
    const nextItemId = itemTouched ? resolveLineItemRefs(u.data, resolved).itemId : u.prev.itemId;
    const factsChange =
      (u.data.receivedQty !== undefined && u.data.receivedQty !== u.prev.receivedQty) ||
      (u.data.purchaseOrderLineId !== undefined &&
        (u.data.purchaseOrderLineId ?? null) !== (u.prev.purchaseOrderLineId ?? null)) ||
      (nextItemId ?? null) !== (u.prev.itemId ?? null);
    if (factsChange) heldFactIds.push(u.id);
    if (inspected && factsChange) {
      throw new ConflictError(
        `Row #${u.prev.lineNo}: Incoming QC has already inspected this line, so its qty, item and PO line cannot be changed.`,
      );
    }
  }
  // Block QC field changes on already-completed lines.
  for (const u of toUpdate) {
    if (u.prev.qcStatus === 'completed') {
      const qcChanged =
        u.data.qcStatus !== u.prev.qcStatus ||
        u.data.qcAcceptedQty !== u.prev.qcAcceptedQty ||
        u.data.qcRejectedQty !== u.prev.qcRejectedQty ||
        u.data.receivedQty !== u.prev.receivedQty;
      if (qcChanged) {
        throw new ConflictError(
          `Row #${u.prev.lineNo}: QC is Completed, so this line cannot be edited.`,
        );
      }
    }
  }

  // Block soft-deleting already-QC-completed lines.
  const absentIds = existing.map((e) => e.id).filter((eid) => !seenInputIds.has(eid));
  for (const aid of absentIds) {
    const prev = existingById.get(aid)!;
    if (
      prev.qcStatus === 'completed' ||
      Number(prev.qcAcceptedQty) + Number(prev.qcRejectedQty) > 0
    ) {
      throw new ConflictError(
        `Row #${prev.lineNo}: Incoming QC has already inspected this line, so it cannot be removed.`,
      );
    }
  }

  // ADR-340 — nor while pieces of the line are on QC Hold (its row is locked above).
  await assertNoOpenQcHolds(
    tx,
    companyId,
    { kind: 'grn_line', ids: heldFactIds },
    'its qty, item and PO line cannot be changed',
  );
  await assertNoOpenQcHolds(
    tx,
    companyId,
    { kind: 'grn_line', ids: absentIds },
    'the line cannot be removed',
  );

  // ADR-189 review — a line added, or moved to another PO line, on edit passes
  // the same PO gates as create: PO approved and still open (not draft /
  // closed / short-closed / cancelled), not a job-work PO, line on the header
  // PO, qty within its Pending.
  const gateLines: GoodsReceiptNoteLineInput[] = [
    ...toInsert,
    ...toUpdate
      .filter(
        (u) =>
          u.data.purchaseOrderLineId !== undefined &&
          (u.data.purchaseOrderLineId ?? null) !== (u.prev.purchaseOrderLineId ?? null),
      )
      .map((u) => u.data),
  ];
  if (gateLines.some((l) => l.purchaseOrderLineId)) {
    await assertPoReceiptFits(tx, companyId, headerPoId, gateLines);
  }

  // Track every PO line that needs received_qty recompute and every PO header
  // that needs status recompute (current + prior, for the case where a line's
  // PO-line-link changed).
  const touchedPoLineIds = new Set<string>();
  const touchedPoHeaderIds = new Set<string>();

  // Apply soft-deletes.
  if (absentIds.length > 0) {
    for (const aid of absentIds) {
      const prev = existingById.get(aid)!;
      if (prev.purchaseOrderLineId) touchedPoLineIds.add(prev.purchaseOrderLineId);
    }
    await tx
      .update(goodsReceiptNoteLines)
      .set({ deletedAt: new Date(), updatedBy: user.id })
      .where(inArray(goodsReceiptNoteLines.id, absentIds));
  }

  // Apply updates and collect touched PO-line/header sets.
  const cascadeQcUpdates: Array<typeof goodsReceiptNoteLines.$inferSelect> = [];
  for (const u of toUpdate) {
    const refs = resolveLineItemRefs(u.data, resolved);
    const lineUpdate: Record<string, unknown> = { updatedBy: user.id };
    if (u.data.lineNo !== undefined) lineUpdate['lineNo'] = u.data.lineNo;
    if (u.data.purchaseOrderLineId !== undefined) {
      lineUpdate['purchaseOrderLineId'] = u.data.purchaseOrderLineId ?? null;
      if (u.prev.purchaseOrderLineId) touchedPoLineIds.add(u.prev.purchaseOrderLineId);
      if (u.data.purchaseOrderLineId) touchedPoLineIds.add(u.data.purchaseOrderLineId);
    } else if (u.prev.purchaseOrderLineId) {
      touchedPoLineIds.add(u.prev.purchaseOrderLineId);
    }
    if (u.data.itemId !== undefined || u.data.itemCodeText !== undefined) {
      lineUpdate['itemId'] = refs.itemId;
      lineUpdate['itemCodeText'] = refs.itemCodeText;
    }
    if (u.data.itemName !== undefined) lineUpdate['itemName'] = u.data.itemName;
    if (u.data.receivedQty !== undefined) lineUpdate['receivedQty'] = u.data.receivedQty;
    if (u.data.dcRefNo !== undefined) lineUpdate['dcRefNo'] = u.data.dcRefNo ?? null;
    // ADR-189 — QC status, accepted / rejected qty, QC date / remarks / report
    // and the inspector are Incoming QC's to write; this form never sets them.
    if (u.data.remarks !== undefined) lineUpdate['remarks'] = u.data.remarks ?? null;

    await tx
      .update(goodsReceiptNoteLines)
      .set(lineUpdate)
      .where(eq(goodsReceiptNoteLines.id, u.id));

    // Re-read for the cascade — only the QC-accept cascade needs this; for
    // received_qty/header recompute the SQL re-scans authoritatively.
    const reread = await tx
      .select()
      .from(goodsReceiptNoteLines)
      .where(eq(goodsReceiptNoteLines.id, u.id))
      .limit(1);
    const after = reread[0]!;
    cascadeQcUpdates.push(after);

    // ADR-189 — no stock credit from an edit: stock is credited only by
    // Incoming QC (creditGrnQcStock), once per accepted piece. Crediting the
    // cumulative accepted qty here on a pending→completed flip double-credited
    // what Incoming QC had already credited in deltas.
  }

  // Apply inserts.
  if (toInsert.length > 0) {
    const survivingMax = existing
      .filter((e) => !absentIds.includes(e.id))
      .reduce((m, e) => Math.max(m, e.lineNo), 0);
    const startFrom = survivingMax + 1;
    const newLineNos = assignLineNos(toInsert, startFrom);
    const values = toInsert.map((l, i) => {
      const refs = resolveLineItemRefs(l, resolved);
      return {
        companyId,
        goodsReceiptNoteId: grnId,
        lineNo: newLineNos[i]!,
        purchaseOrderLineId: l.purchaseOrderLineId ?? null,
        itemId: refs.itemId,
        itemCodeText: refs.itemCodeText,
        itemName: l.itemName,
        receivedQty: l.receivedQty,
        dcRefNo: l.dcRefNo ?? null,
        // ADR-189 — a GRN RECEIVES; Incoming QC INSPECTS. Every new line starts
        // pending and only Incoming QC moves it, so an inspection always leaves
        // its record, NC and job-card cascade, and stock is credited in one
        // place (creditGrnQcStock). QC fields in the payload are ignored.
        qcStatus: 'pending' as const,
        qcAcceptedQty: 0,
        qcRejectedQty: 0,
        qcDate: null,
        qcRemarks: null,
        qcInspectedBy: null,
        qcInspectedByText: null,
        qcReportPath: null,
        qcReportName: null,
        remarks: l.remarks ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      };
    });
    // Decimal Received Qty is for KGS / MTR items; NOS / SET stay whole (0172).
    await assertLineQtysFitUom(
      tx,
      companyId,
      values.map((l) => ({ itemId: l.itemId, qty: l.receivedQty })),
      'Received Qty',
    );
    const insertedLines = await tx.insert(goodsReceiptNoteLines).values(values).returning();
    for (const r of insertedLines) {
      if (r.purchaseOrderLineId) touchedPoLineIds.add(r.purchaseOrderLineId);
    }
  }

  // ADR-189 — the same PO cap as create, under a lock. Lock every touched PO
  // line FIRST (a concurrent GRN edit / create waits here), then recompute
  // received from the GRN lines and refuse anything above the PO qty.
  if (touchedPoLineIds.size > 0) {
    await tx
      .select({ id: purchaseOrderLines.id })
      .from(purchaseOrderLines)
      .where(inArray(purchaseOrderLines.id, Array.from(touchedPoLineIds)))
      .orderBy(asc(purchaseOrderLines.id))
      .for('update');
  }

  // Recompute received_qty for every touched PO line, then header status for
  // the union of their parent POs.
  for (const polId of touchedPoLineIds) {
    await recalcPoLineReceivedQty(tx, polId, user.id);
    const polRows = await tx
      .select({ purchaseOrderId: purchaseOrderLines.purchaseOrderId })
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.id, polId))
      .limit(1);
    if (polRows[0]) touchedPoHeaderIds.add(polRows[0].purchaseOrderId);
  }
  if (touchedPoLineIds.size > 0) {
    const over = await tx
      .select({
        lineNo: purchaseOrderLines.lineNo,
        itemName: purchaseOrderLines.itemName,
        qty: purchaseOrderLines.qty,
        receivedQty: purchaseOrderLines.receivedQty,
      })
      .from(purchaseOrderLines)
      .where(inArray(purchaseOrderLines.id, Array.from(touchedPoLineIds)));
    const bad = over.find((r) => r.receivedQty > r.qty);
    if (bad) {
      throw new ConflictError(
        `PO line ${bad.lineNo} (${bad.itemName}): received would be ${bad.receivedQty}, more than its Qty ${bad.qty}.`,
      );
    }
  }
  for (const poId of touchedPoHeaderIds) {
    await recalcPoHeaderStatus(tx, poId, user.id);
  }
}

/** Internal helper used by createGoodsReceiptNote to fan out cascades for a
 *  fresh batch of inserted lines. */
async function runCascades(
  tx: DbTransaction,
  companyId: string,
  adminUserId: string,
  insertedLines: Array<typeof goodsReceiptNoteLines.$inferSelect>,
  _existingPoLineIds: string[],
): Promise<void> {
  const touchedPoLineIds = new Set<string>();
  for (const r of insertedLines) {
    // ADR-189 — new lines are always QC pending; stock is credited only by
    // Incoming QC, so there is nothing to credit here.
    if (r.purchaseOrderLineId) touchedPoLineIds.add(r.purchaseOrderLineId);
  }
  const touchedPoHeaderIds = new Set<string>();
  for (const polId of touchedPoLineIds) {
    await recalcPoLineReceivedQty(tx, polId, adminUserId);
    const polRows = await tx
      .select({ purchaseOrderId: purchaseOrderLines.purchaseOrderId })
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.id, polId))
      .limit(1);
    if (polRows[0]) touchedPoHeaderIds.add(polRows[0].purchaseOrderId);
  }
  for (const poId of touchedPoHeaderIds) {
    await recalcPoHeaderStatus(tx, poId, adminUserId);
  }
}

export async function softDeleteGoodsReceiptNote(
  id: string,
  user: AuthContext,
  /** Why it was moved to Trash — required at the route (ADR-197). */
  reason?: string,
): Promise<{ ok: true }> {
  // ADR-232: deleting any record needs L6 Super Admin — no tier or tick grants it.
  await requireDeleteRight(user, 'GRNs');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const existingHdr = await tx
      .select({
        id: goodsReceiptNotes.id,
        code: goodsReceiptNotes.code,
        vendorCodeText: goodsReceiptNotes.vendorCodeText,
        deliveryChallanId: goodsReceiptNotes.deliveryChallanId,
        ncId: goodsReceiptNotes.ncId,
      })
      .from(goodsReceiptNotes)
      .where(
        and(
          eq(goodsReceiptNotes.id, id),
          eq(goodsReceiptNotes.companyId, companyId),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .limit(1)
      // ADR-235 — header first (the Cancel worker's order: header → lines →
      // PO lines), so a delete and a cancel on the same GRN queue here.
      .for('update');
    const hdr = existingHdr[0];
    if (!hdr) {
      throw new NotFoundError('GRN not found. It may have been moved to Trash.');
    }
    await assertNoPendingCancel(tx, 'grn', hdr.id);
    // ADR-235 — a GRN another receipt MADE (DC receipt, JW DC receipt, NC
    // replacement) belongs to that receipt: deleting it left the receipt
    // pointing at a vanished GRN. Same rule the Cancel uses.
    const madeBy = await grnSourceReceiptBlockers(tx, companyId, hdr);
    if (madeBy[0]) {
      throw new ConflictError(`Cannot delete GRN ${hdr.code}: it was ${madeBy[0].reason}.`);
    }

    // Locked (ADR-189 review): an inspection cannot land between the guard
    // below and the delete.
    const linesToDelete = await tx
      .select()
      .from(goodsReceiptNoteLines)
      .where(
        and(
          eq(goodsReceiptNoteLines.goodsReceiptNoteId, id),
          isNull(goodsReceiptNoteLines.deletedAt),
        ),
      )
      .orderBy(asc(goodsReceiptNoteLines.id))
      .for('update');
    // ADR-189 — refused once Incoming QC has inspected ANY qty on a line, not
    // only when a line is fully completed: a partly inspected line has already
    // credited stock, and deleting the GRN would leave that credit with no
    // document behind it.
    const completed = linesToDelete.find(
      (l) => l.qcStatus === 'completed' || Number(l.qcAcceptedQty) + Number(l.qcRejectedQty) > 0,
    );
    if (completed) {
      throw new ConflictError(
        `Cannot delete GRN ${hdr.code}: Incoming QC has already inspected row #${completed.lineNo}.`,
      );
    }
    await assertNoOpenQcHolds(
      tx,
      companyId,
      { kind: 'grn_line', ids: linesToDelete.map((l) => l.id) },
      `GRN ${hdr.code} cannot be deleted`,
    );

    const touchedPoLineIds = new Set<string>();
    for (const l of linesToDelete) {
      if (l.purchaseOrderLineId) touchedPoLineIds.add(l.purchaseOrderLineId);
    }

    // One stamp for header + lines, so Trash restores them together (ADR-197:
    // deleted_by names who moved it to Trash).
    const stamp = softDeleteStamp(user);
    await tx
      .update(goodsReceiptNoteLines)
      .set({ ...stamp, updatedBy: user.id })
      .where(
        and(
          eq(goodsReceiptNoteLines.goodsReceiptNoteId, id),
          isNull(goodsReceiptNoteLines.deletedAt),
        ),
      );
    await tx
      .update(goodsReceiptNotes)
      .set({ ...stamp, updatedBy: user.id })
      .where(eq(goodsReceiptNotes.id, id));

    // Recompute received_qty + PO header status for every PO line that lost
    // a contribution from the deleted GRN lines.
    const touchedPoHeaderIds = new Set<string>();
    for (const polId of touchedPoLineIds) {
      await recalcPoLineReceivedQty(tx, polId, user.id);
      const polRows = await tx
        .select({ purchaseOrderId: purchaseOrderLines.purchaseOrderId })
        .from(purchaseOrderLines)
        .where(eq(purchaseOrderLines.id, polId))
        .limit(1);
      if (polRows[0]) touchedPoHeaderIds.add(polRows[0].purchaseOrderId);
    }
    for (const poId of touchedPoHeaderIds) {
      await recalcPoHeaderStatus(tx, poId, user.id);
    }

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Delete,
        entity: 'GoodsReceiptNote',
        entityId: hdr.id,
        refId: hdr.code,
        qty: linesToDelete.reduce((s, l) => s + Number(l.receivedQty), 0),
        reason: reason ?? null,
        detail: grnDetail(hdr.code, hdr.vendorCodeText),
      },
      companyId,
      user,
    );

    return { ok: true };
  });
}

// ─── Related documents (read-only traceability) ────────────────────────────

/**
 * Read-only document traceability for one GRN. Mirrors getSalesOrderRelated:
 * a single withUserContext transaction, an existence check that throws
 * NotFoundError, and company-scoped + soft-delete-filtered subqueries.
 *
 * Stock credited by a GRN goes through the append-only ledger (store_transactions),
 * which is not a navigable document. The one document a GRN raises is the NC its
 * QC rejection opens.
 *
 * Upstream (source) relationships:
 *   - goods_receipt_notes.purchase_order_id      → purchase_orders (the source PO)
 *   - goods_receipt_notes.vendor_id              → vendors (master, nullable)
 *   - goods_receipt_note_lines                   → the items received, free text too
 *   - goods_receipt_notes.delivery_challan_id    → delivery_challans (OSP return, 0075)
 *   - jw_dc_inward.goods_receipt_note_id         → jw_dc_outward (JW DC receipt, 0172)
 *   - goods_receipt_note_lines.nc_id / goods_receipt_notes.nc_id → the NC it settles
 *
 * Downstream:
 *   - nc_register.grn_line_id ∈ this GRN's lines → the NC raised on it
 */
export async function getGrnRelated(id: string, user: AuthContext): Promise<DocumentTraceability> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // Confirm the GRN is visible before gathering related docs; grab the FK
    // header ids for the upstream PO / vendor links.
    const headers = await tx
      .select({
        id: goodsReceiptNotes.id,
        code: goodsReceiptNotes.code,
        grnDate: goodsReceiptNotes.grnDate,
        purchaseOrderId: goodsReceiptNotes.purchaseOrderId,
        vendorId: goodsReceiptNotes.vendorId,
        deliveryChallanId: goodsReceiptNotes.deliveryChallanId,
        ncId: goodsReceiptNotes.ncId,
      })
      .from(goodsReceiptNotes)
      .where(
        and(
          eq(goodsReceiptNotes.id, id),
          eq(goodsReceiptNotes.companyId, companyId),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .limit(1);
    const header = headers[0];
    if (!header) throw new NotFoundError('GRN not found. It may have been moved to Trash.');

    // The links this GRN's own lines carry.
    const grnLines = await tx
      .select({
        id: goodsReceiptNoteLines.id,
        purchaseOrderLineId: goodsReceiptNoteLines.purchaseOrderLineId,
        ncId: goodsReceiptNoteLines.ncId,
      })
      .from(goodsReceiptNoteLines)
      .where(
        and(
          eq(goodsReceiptNoteLines.goodsReceiptNoteId, id),
          isNull(goodsReceiptNoteLines.deletedAt),
        ),
      );
    const poLineIds = grnLines.map((l) => l.purchaseOrderLineId);

    // ── Upstream: source purchase order (plain header FK) ───────────────────
    const poRows = header.purchaseOrderId
      ? await tx
          .select({
            id: purchaseOrders.id,
            code: purchaseOrders.code,
            status: purchaseOrders.status,
            date: purchaseOrders.poDate,
          })
          .from(purchaseOrders)
          .where(
            and(
              eq(purchaseOrders.id, header.purchaseOrderId),
              eq(purchaseOrders.companyId, companyId),
              isNull(purchaseOrders.deletedAt),
            ),
          )
          .limit(1)
      : [];

    // ── Upstream: source vendor (master, nullable) ──────────────────────────
    const vendorRows = header.vendorId
      ? await tx
          .select({ id: vendors.id, code: vendors.code, name: vendors.name })
          .from(vendors)
          .where(
            and(
              eq(vendors.id, header.vendorId),
              eq(vendors.companyId, companyId),
              isNull(vendors.deletedAt),
            ),
          )
          .limit(1)
      : [];
    const vendor = vendorRows[0] ?? null;

    // ── Upstream: the Delivery Challan this GRN received back (OSP return) ──
    const dcRows = header.deliveryChallanId
      ? await tx
          .select({
            id: deliveryChallans.id,
            code: deliveryChallans.code,
            status: deliveryChallans.status,
            date: deliveryChallans.dcDate,
          })
          .from(deliveryChallans)
          .where(
            and(
              eq(deliveryChallans.id, header.deliveryChallanId),
              eq(deliveryChallans.companyId, companyId),
              isNull(deliveryChallans.deletedAt),
            ),
          )
          .limit(1)
      : [];

    // ── Upstream: the JW DC whose inward receipt raised this GRN ────────────
    // jw_dc_outward has no status column.
    const jwDcRows = await tx
      .selectDistinct({
        id: jwDcOutward.id,
        code: jwDcOutward.code,
        date: jwDcOutward.dcDate,
      })
      .from(jwDcInward)
      .innerJoin(jwDcOutward, eq(jwDcOutward.id, jwDcInward.jwDcOutwardId))
      .where(
        and(
          eq(jwDcInward.goodsReceiptNoteId, id),
          eq(jwDcInward.companyId, companyId),
          isNull(jwDcInward.deletedAt),
          eq(jwDcOutward.companyId, companyId),
          isNull(jwDcOutward.deletedAt),
        ),
      )
      .orderBy(desc(jwDcOutward.dcDate));

    // ── Upstream: the NC this GRN settles (a replacement receipt) ───────────
    const settledNcIds = [...grnLines.map((l) => l.ncId), header.ncId].filter((v): v is string =>
      Boolean(v),
    );
    const ncColumns = {
      id: ncRegister.id,
      code: ncRegister.code,
      status: ncRegister.status,
      date: ncRegister.ncDate,
    };
    const settledNcRows =
      settledNcIds.length === 0
        ? []
        : await tx
            .select(ncColumns)
            .from(ncRegister)
            .where(
              and(
                inArray(ncRegister.id, settledNcIds),
                eq(ncRegister.companyId, companyId),
                isNull(ncRegister.deletedAt),
              ),
            )
            .orderBy(desc(ncRegister.ncDate));

    // ── Downstream: the NC raised on this GRN's lines ───────────────────────
    const raisedNcRows =
      grnLines.length === 0
        ? []
        : await tx
            .select(ncColumns)
            .from(ncRegister)
            .where(
              and(
                inArray(
                  ncRegister.grnLineId,
                  grnLines.map((l) => l.id),
                ),
                eq(ncRegister.companyId, companyId),
                isNull(ncRegister.deletedAt),
              ),
            )
            .orderBy(desc(ncRegister.ncDate));

    const row = (
      id_: string,
      code: string,
      status: string | null,
      date: unknown,
      extra?: { linkId?: string; label?: string },
    ): RelatedRow => ({
      id: id_,
      code,
      status,
      date: toIsoDate(date),
      linkId: extra?.linkId ?? null,
      label: extra?.label ?? null,
    });

    // ── Upstream sections (what this GRN was built FROM) ────────────────────
    const poSection = section(
      'purchase-order',
      'Purchase Order',
      '🧾',
      'purchase-order',
      poRows.map((r) => row(r.id, r.code, r.status, r.date)),
      {
        items: await loadRelatedItems(
          tx,
          'purchaseOrder',
          poRows.map((r) => r.id),
          { column: 'id', ids: poLineIds },
        ),
      },
    );
    const vendorSection = section(
      'vendor',
      'Vendor',
      '🏭',
      'vendor',
      vendor ? [row(vendor.id, vendor.code, null, null, { label: vendor.name })] : [],
      { noItems: 'party', codeHeading: 'Vendor Code', labelHeading: 'Vendor Name' },
    );
    const grnItems = (await loadRelatedItems(tx, 'grn', [id])).get(id) ?? [];
    const itemTab = itemSection('item', 'Items', '📦', grnItems);
    const dcSection = section(
      'delivery-challan',
      'Delivery Challan',
      '🚚',
      'delivery-challan',
      dcRows.map((r) => row(r.id, r.code, r.status, r.date)),
      {
        items: await loadRelatedItems(
          tx,
          'deliveryChallan',
          dcRows.map((r) => r.id),
          { column: 'purchase_order_line_id', ids: poLineIds },
        ),
      },
    );
    const jwDcSection = section(
      'jw-dc',
      'JW DC Outward',
      '📦',
      'jw-dc',
      jwDcRows.map((r) => row(r.id, r.code, null, r.date)),
      {
        items: await loadRelatedItems(
          tx,
          'jwDcOutward',
          jwDcRows.map((r) => r.id),
          { column: 'purchase_order_line_id', ids: poLineIds },
        ),
      },
    );
    const settledNcSection = section(
      'nc-settled',
      'NC Settled',
      '🔁',
      'nc',
      settledNcRows.map((r) => row(r.id, r.code, r.status, r.date)),
      {
        items: await loadRelatedItems(
          tx,
          'nc',
          settledNcRows.map((r) => r.id),
        ),
      },
    );

    // ── Downstream sections (raised from this GRN) ──────────────────────────
    const raisedNcSection = section(
      'nc-raised',
      'NC Raised',
      '⚠️',
      'nc',
      raisedNcRows.map((r) => row(r.id, r.code, r.status, r.date)),
      {
        items: await loadRelatedItems(
          tx,
          'nc',
          raisedNcRows.map((r) => r.id),
        ),
      },
    );

    const upstream = [poSection, vendorSection, itemTab, dcSection, jwDcSection, settledNcSection];
    const downstream = [raisedNcSection];
    return {
      self: { module: 'goods-receipt-notes', code: header.code },
      upstream,
      downstream,
      related: [],
      timeline: buildTimeline(
        {
          ts: toIsoDate(header.grnDate),
          label: 'Goods Receipt Note created',
          code: header.code,
          routeKind: 'grn',
          linkId: id,
          items: grnItems,
        },
        [...upstream, ...downstream],
      ),
    };
  });
}
