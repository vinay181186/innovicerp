// Goods Receipt Note shared schemas (T-036c).
//
// Header + lines with inline QC fields per ADR-015 #8 (legacy data co-locates
// them on the GRN line). Mirrors the legacy GRN flow (`legacy/InnovicERP_v82_12
// _3_DataLossFix_29-04-2026.html` — `renderGRN()` line 26444, `addGRN()` line
// 26515) on top of the Phase 5 storage layer (goods_receipt_notes +
// goods_receipt_note_lines, ADR-015).
//
// Key design notes:
//   - Header carries vendor + PO ref. PO line resolution on GRN lines uses
//     the (po_code, item_code) tuple via the migration loader, but in the UI
//     the form pre-populates lines from the selected PO.
//   - Inline QC fields per line: qc_status / qc_accepted_qty / qc_rejected_qty
//     / qc_date / qc_remarks. CHECK constraint on the table:
//       qc_accepted_qty + qc_rejected_qty <= received_qty
//   - Once a GRN line is qc_status='completed', its QC fields LOCK (form
//     disable + service rejects updates). Reason: the QC-completed transition
//     writes a store_transactions ledger row, and reversing that needs a
//     manual adjust txn (out of T-036c scope). To "undo" a wrong accept,
//     create a reversing GRN line.
//
// Three cascades fire on GRN write (all in the same DB transaction as the
// GRN write itself — handled in the service layer, not via DB triggers):
//   1. recalcPoLineReceivedQty(po_line_id) — sum of GRN-line received_qty
//      across non-deleted GRN lines for that PO line.
//   2. recalcPoHeaderStatus(po_id) — closed/qc_pending/partial/open based on
//      aggregate state of PO lines + their GRN lines.
//   3. writeStoreTxnOnQcAccept(grn_line) — when qc_status flips to
//      'completed' AND qc_accepted_qty > 0, INSERT a store_transactions row
//      of type='in', source='grn_qc'. stock_before/after computed from
//      v_item_stock under an item-row FOR UPDATE lock.

import { z } from 'zod';
import { qcEntryReportSchema } from './qc-entry-report';
import { GRN_QC_STATUSES } from '../enums/grn-qc-status';
import { sfRawParamSchema } from './list-query';
import { qcHoldsField } from './qc-hold';
import { expectedUpdatedAtSchema } from '../lib/edit-conflict';

export const grnQcStatusSchema = z.enum(GRN_QC_STATUSES);

const codeRegex = /^[A-Za-z0-9._/-]+$/;

// ─── Read shapes ───────────────────────────────────────────────────────────

export const goodsReceiptNoteLineSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  goodsReceiptNoteId: z.string().uuid(),
  lineNo: z.number().int().positive(),
  purchaseOrderLineId: z.string().uuid().nullable(),
  itemId: z.string().uuid().nullable(),
  itemCodeText: z.string().nullable(),
  itemName: z.string(),
  /** Decimal (KGS / MTR, 3 places) — 0172. */
  receivedQty: z.number().nonnegative(),
  /** The NC this replacement line settles (0237), copied from the return DC
   *  line at receipt; null on every other GRN line. Incoming QC reads this,
   *  falling back to the header `ncId` for GRNs made before 0237. */
  ncId: z.string().uuid().nullable().default(null),
  dcRefNo: z.string().nullable(),
  qcStatus: grnQcStatusSchema,
  qcAcceptedQty: z.number().nonnegative(),
  qcRejectedQty: z.number().nonnegative(),
  /** Open QC Holds (ADR-340); part of received − accepted − deviated. */
  qcHolds: qcHoldsField,
  qcDate: z.string().nullable(),
  qcRemarks: z.string().nullable(),
  /** The QC user this line's inspection is credited to. Until ADR-149 the GRN
   *  screen never asked, and the service stamped whoever SAVED the GRN — the
   *  typist, not the inspector. */
  qcInspectedBy: z.string().uuid().nullable(),
  /** The inspector's name as recorded on the day. Kept alongside the link, and
   *  deliberately not derived from it: a signed-off inspection must not change
   *  when that person is later renamed, moved or removed. */
  qcInspectedByText: z.string().nullable().default(null),
  // Incoming-QC report attachment (migration 0043) — Storage path (qc-docs
  // bucket) + original file name for the inspection report on this GRN line
  // (legacy _viewQCReport, HTML L23860).
  qcReportPath: z.string().nullable(),
  qcReportName: z.string().nullable(),
  /** ADR-372: every report of the GRN line, the first one on top. Read this;
   *  qcReportPath / qcReportName stay for browser tabs opened before the change. */
  reports: z.array(qcEntryReportSchema).default([]),
  remarks: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  updatedBy: z.string().uuid(),
  deletedAt: z.string().nullable(),
});
export type GoodsReceiptNoteLine = z.infer<typeof goodsReceiptNoteLineSchema>;

export const goodsReceiptNoteSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  code: z.string().min(1),
  grnDate: z.string(),
  purchaseOrderId: z.string().uuid().nullable(),
  poCodeText: z.string().nullable(),
  vendorId: z.string().uuid().nullable(),
  vendorCodeText: z.string().nullable(),
  dcNo: z.string().nullable(),
  /** The OSP delivery challan this GRN was raised against (migration 0075,
   *  ADR-080). Set by the DC receive path (`insertGrnForOspReceipt`) — which
   *  is what the GRN screen's "Against JWPO / DC" tab now calls — and null on
   *  a GRN booked straight against a purchase PO. Read-only: the client never
   *  sends it; the receive service stamps it. */
  deliveryChallanId: z.string().uuid().nullable().default(null),
  /** The NC whose return-to-vendor challan this GRN receives (migration 0122,
   *  ADR-161). Stamped by the DC receive path from the challan's own nc_id;
   *  null on every other GRN. Read-only for the client. */
  ncId: z.string().uuid().nullable().default(null),
  invoiceNo: z.string().nullable(),
  remarks: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  updatedBy: z.string().uuid(),
  deletedAt: z.string().nullable(),
  /** ADR-235 — the cancel's reason and time (null while live). */
  cancelReason: z.string().nullable().default(null),
  cancelledAt: z.string().nullable().default(null),
});
export type GoodsReceiptNote = z.infer<typeof goodsReceiptNoteSchema>;

/** Detail line includes the joined item code (from items.code) so the UI
 *  can render "MAT-001 — Steel block" without falling back to a "— linked —"
 *  placeholder. itemCodeText remains the snapshot for legacy / FK-less rows. */
export const goodsReceiptNoteLineDetailSchema = goodsReceiptNoteLineSchema.extend({
  /** Resolved item code from items.code via the FK; null when no FK is set. */
  itemCode: z.string().nullable(),
  /** ADR-178: the SO line's drawing revision, traced GRN line → PO line →
   *  source SO line (or the DC / NC the GRN was made against). Null when the
   *  line traces to no SO line. Rendered as CODE/REV. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to — the same fact the Sales Order line carries, shown beside the item
   *  code on every downstream document (user rule, 2026-09-23). Null when the
   *  row has no SO line behind it (a stock-replenishment purchase, a vendor
   *  return, a line whose SO line was deleted). Read-only: the Sales Order is
   *  the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  /** The item's unit off the item master (items.uom) — shown on the GRN
   *  screen and print (A26). Null when the line has no linked item. */
  uom: z.string().nullable().optional(),
  /** The item master's name (items.name by itemId) — what the GRN SCREENS
   *  show (plan v3 Step 4, same as Incoming QC). `itemName` stays the line's
   *  saved copy, read only by the GRN print. Null when the line has no item. */
  masterItemName: z.string().nullable().optional(),
  /** `PO Qty` — the ordered quantity on the purchase-order line this row was
   *  received against. READ-ONLY, joined for display: the edit and view screens
   *  show the same receipt account the CREATE screen already shows (PO Qty →
   *  Received Earlier → Received → `Pending`), which until now only existed
   *  while the GRN was being typed. Null when the line traces to no PO line. */
  poLineQty: z.number().nullable().optional(),
  /** `Received Earlier` — what the PO line had already taken in before THIS
   *  receipt, so `poLineQty − poLineReceivedQty − receivedQty` is the line's
   *  `Pending`. Named for the fact, not for the column: §18 forbids reusing
   *  `receivedQty`, which is this line's own figure.
   *
   *  IT IS NOT A PLAIN SUM OF OTHER GRNs, and it is SIGNED — both of those
   *  matter, and an earlier version of this comment got both wrong:
   *
   *  - It is `purchase_order_lines.received_qty` (the figure
   *    `recalcPoReceivedQty` maintains and the CREATE screen reads) MINUS this
   *    GRN's own contribution to it. Deriving it from the one writer is what
   *    keeps create, edit and view quoting the same number; a second hand-rolled
   *    sum drifted the moment an NC or a replacement receipt existed (§20.1).
   *  - It CAN BE NEGATIVE, because that column is net of return-to-vendor qty
   *    still open at the vendor. PO line 100, this GRN receives 60, QC rejects
   *    20 and the return challan goes out → the column is 40, this field is
   *    40 − 60 = −20, and `Pending` is 100 − (−20) − 60 = 60, which is what the
   *    line really still owes. Clamping it at zero was tried and REMOVED: it
   *    read 40. Subtract it as a signed number. How a negative is PRESENTED is
   *    the screen's decision; do not "fix" it here.
   *
   *  A replacement receipt (header `nc_id` set) was never in the column, so
   *  nothing is subtracted and its own `Received` sits outside the account —
   *  which is why the screens show no account on the NC and challan types.
   *  Null when the line traces to no PO line. */
  poLineReceivedQty: z.number().nullable().optional(),
});
export type GoodsReceiptNoteLineDetail = z.infer<typeof goodsReceiptNoteLineDetailSchema>;

export const goodsReceiptNoteDetailSchema = goodsReceiptNoteSchema.extend({
  /** Resolved PO code from purchase_orders.code via FK; null when not linked. */
  poCode: z.string().nullable(),
  /** Resolved vendor name from vendors.name via FK; null when not linked. */
  vendorName: z.string().nullable(),
  /** Vendor Code off the vendor master (vendors.code) when linked (A26). */
  vendorCode: z.string().nullable().optional(),
  /** Resolved DC code from delivery_challans.code via deliveryChallanId; null
   *  when the GRN is not DC-sourced. Lets the detail page link "Open DC". */
  dcCode: z.string().nullable().default(null),
  /** Resolved NC code from nc_register.code via ncId; null unless NC-sourced. */
  ncCode: z.string().nullable().default(null),
  lines: z.array(goodsReceiptNoteLineDetailSchema),
});
export type GoodsReceiptNoteDetail = z.infer<typeof goodsReceiptNoteDetailSchema>;

/** ADR-303 — a receiving document's QC status rolled up from its lines (GRN
 *  and Party GRN lists): `pending` = no line inspected yet, `partly_done` =
 *  some lines done or part-inspected, `done` = every line done. A line that
 *  needs no QC (nothing left to inspect) counts as done. */
export const DOC_QC_STATUSES = ['pending', 'partly_done', 'done'] as const;
export const docQcStatusSchema = z.enum(DOC_QC_STATUSES);
export type DocQcStatus = z.infer<typeof docQcStatusSchema>;

/** List row: header + line aggregates + vendor/PO joins. */
export const goodsReceiptNoteListItemSchema = goodsReceiptNoteSchema.extend({
  /** ADR-217 — the NC this receipt answers, resolved from `ncId`.
   *
   *  The list used to read `poCodeText` for an NC-return GRN, because before
   *  ADR-217 that column CARRIED the NC code (there was no purchase order). A
   *  return now hangs off a real zero-value job-work order, so that column holds
   *  a PO code and the NC number would have vanished from the list. The code is
   *  resolved here instead of inferred from a text field. */
  ncCode: z.string().nullable().default(null),
  vendorName: z.string().nullable(),
  poCode: z.string().nullable(),
  lineCount: z.number().int().nonnegative(),
  /** First live line's item code / name (by line_no) for the list's Item columns. */
  firstItemCode: z.string().nullable().default(null),
  firstItemName: z.string().nullable().default(null),
  totalReceivedQty: z.number().nonnegative(),
  /** Σ qcAcceptedQty across lines. Legacy renderGRN L26468 column. */
  totalQcAcceptedQty: z.number().nonnegative(),
  /** Σ qcRejectedQty across lines. Legacy renderGRN L26469 column. */
  totalQcRejectedQty: z.number().nonnegative(),
  qcPendingCount: z.number().int().nonnegative(),
  /** 'close' once every line is fully QC-inspected; 'pending' while any line
   *  still has QC qty remaining (incl. a partially-approved line). */
  grnStatus: z.enum(['pending', 'close']),
  /** ADR-303 — the first line's (by line no.) SO No. (else JWSO No.), its
   *  Internal SO No., and how many MORE distinct orders the lines cover. */
  soCode: z.string().nullable().default(null),
  soInternalNo: z.string().nullable().default(null),
  soExtraCount: z.number().int().nonnegative().default(0),
  /** ADR-303 — ONE QC status for the receipt, rolled up from its lines; null
   *  on a Cancelled GRN (it waits for nothing and is not done either). */
  docQcStatus: docQcStatusSchema.nullable().default(null),
  /** The ONE Created By name (full name, else e-mail before '@'). */
  createdByName: z.string().nullable().default(null),
});
export type GoodsReceiptNoteListItem = z.infer<typeof goodsReceiptNoteListItemSchema>;

// ─── Write inputs ──────────────────────────────────────────────────────────

export const goodsReceiptNoteLineInputSchema = z
  .object({
    id: z.string().uuid().optional(),
    lineNo: z.number().int().positive().optional(),
    purchaseOrderLineId: z.string().uuid().optional(),
    itemId: z.string().uuid().optional(),
    itemCodeText: z.string().min(1).max(64).optional(),
    itemName: z.string().min(1).max(255),
    /** Decimal for KGS / MTR (3 places); NOS / SET stay whole (API rule, 0172). */
    receivedQty: z.number().nonnegative().multipleOf(0.001),
    dcRefNo: z.string().max(64).optional(),
    qcStatus: grnQcStatusSchema.default('pending'),
    qcAcceptedQty: z.number().nonnegative().multipleOf(0.001).default(0),
    qcRejectedQty: z.number().nonnegative().multipleOf(0.001).default(0),
    qcDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'qcDate must be YYYY-MM-DD')
      .optional(),
    qcRemarks: z.string().max(2000).optional(),
    /** Who did the QC on this line, picked from the Access Control QC list
     *  (ADR-147). Both are optional: a GRN saved without touching QC sends
     *  neither, and the line keeps whatever it already had.
     *
     *  Before this the GRN screen collected no inspector at all and the
     *  service stamped `user.id` on the completed transition — which recorded
     *  whoever saved the GRN, routinely a storekeeper rather than the person
     *  who actually inspected the goods. */
    qcInspectedByUserId: z.string().uuid().nullable().optional(),
    qcInspectedByName: z.string().max(120).nullable().optional(),
    // QC report attachment (migration 0043) — set when an inspector attaches a
    // report on this GRN line. qcReportPath is the qc-docs Storage path.
    qcReportPath: z.string().nullable().optional(),
    qcReportName: z.string().nullable().optional(),
    remarks: z.string().max(2000).optional(),
  })
  .refine((l) => Boolean(l.itemId) || Boolean(l.itemCodeText?.trim()), {
    message: 'itemId or itemCodeText is required (per ADR-012 #10)',
  })
  .refine((l) => l.qcAcceptedQty + l.qcRejectedQty <= l.receivedQty, {
    message: 'Accepted + Deviated cannot be more than Received',
  });
export type GoodsReceiptNoteLineInput = z.infer<typeof goodsReceiptNoteLineInputSchema>;

const _grnHeaderInputBase = z.object({
  // Optional: the server auto-generates the next IN-GRN-##### when omitted
  // (document-number override — blank = auto). A caller may still pass a code.
  code: z
    .string()
    .min(1)
    .max(64)
    .regex(codeRegex, 'code may contain only letters, digits, dot, slash, underscore, hyphen')
    .optional(),
  grnDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'grnDate must be YYYY-MM-DD'),
  // ADR-226 — `.nullable()` as well as `.optional()`, so a CLEARED box can be
  // told apart from an UNTOUCHED one. They mean different things now that an
  // edit sends only what changed: an absent key is "leave it alone", and null
  // is "the user emptied it". Without null there was no way to say the second,
  // so deleting a wrongly-typed Vendor Invoice No. was silently discarded and
  // the screen reported "Nothing changed on this GRN" while the number stayed.
  // The service has always written `?? null` for these, so nothing on the
  // server changes. Delivery Challan and Customer Dispatch got this in the same
  // release; GRN was left behind.
  poCodeText: z.string().max(64).nullable().optional(),
  vendorCodeText: z.string().max(64).nullable().optional(),
  dcNo: z.string().max(64).nullable().optional(),
  invoiceNo: z.string().max(64).nullable().optional(),
  remarks: z.string().max(2000).nullable().optional(),
  // NOT nullable: these two are id links, and clearing one is "unlink", which
  // this screen cannot do — the PO is a read-only fact on an Against-PO GRN and
  // the vendor follows it.
  purchaseOrderId: z.string().uuid().optional(),
  vendorId: z.string().uuid().optional(),
});

/** CREATE — `{header, lines}`. ≥ 1 line; service runs both in tx. Header
 *  requires `vendorId` OR `vendorCodeText` (mirrors purchase-order.ts +
 *  migration 0080 goods_receipt_notes_vendor_one_of CHECK). The OSP auto-GRN
 *  (insertGrnForOspReceipt) copies the vendor from the DC and does not pass
 *  through this schema, so it is unaffected. */
export const createGoodsReceiptNoteInputSchema = z.object({
  header: _grnHeaderInputBase.refine(
    (h) => Boolean(h.vendorId) || Boolean(h.vendorCodeText?.trim()),
    { message: 'A vendor (id or code) is required' },
  ),
  lines: z.array(goodsReceiptNoteLineInputSchema).min(1, 'At least one line is required'),
});
export type CreateGoodsReceiptNoteInput = z.infer<typeof createGoodsReceiptNoteInputSchema>;

/** UPDATE — same shape; lines optional (option C merge). `code` immutable.
 *  Lines whose existing qc_status is already 'completed' will be rejected
 *  by the service if the input attempts to change their QC fields. */
export const updateGoodsReceiptNoteInputSchema = z.object({
  /** §20.4 — the version this form loaded; a save over someone else's newer
   *  edit is refused 409 `edit_conflict` (ADR-226). */
  expectedUpdatedAt: expectedUpdatedAtSchema,
  header: _grnHeaderInputBase.partial().omit({ code: true }),
  lines: z.array(goodsReceiptNoteLineInputSchema).optional(),
});
export type UpdateGoodsReceiptNoteInput = z.infer<typeof updateGoodsReceiptNoteInputSchema>;

// ─── Query filters ─────────────────────────────────────────────────────────

export const listGoodsReceiptNotesQuerySchema = z.object({
  search: z.string().min(1).max(100).optional(),
  vendorId: z.string().uuid().optional(),
  purchaseOrderId: z.string().uuid().optional(),
  /** Filter to GRNs with at least one line in this QC status. On GET
   *  /goods-receipt-notes (one row per GRN, ADR-303) the old values are read
   *  through the receipt's ONE status: pending → pending or partly done,
   *  in_progress → partly done, completed → done. */
  qcStatus: grnQcStatusSchema.optional(),
  /** ADR-303 — the receipt's ONE QC status (the QC Status column): the QC
   *  Status dropdown of the one-row-per-GRN list. Wins over `qcStatus`. */
  docQcStatus: docQcStatusSchema.optional(),
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  toDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  /** Sort & Filter (ADR-200): JSON sort + column filters, see list-query.ts. */
  sf: sfRawParamSchema,
  /** ADR-235 — 'true' adds Cancelled ones (the list screen only; a cancel
   *  stamps deleted_at too, so every other reader keeps live rows alone). */
  includeCancelled: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type ListGoodsReceiptNotesQuery = z.infer<typeof listGoodsReceiptNotesQuerySchema>;

/** PL-GRN-1b — 4-tile stat strip data. Mirrors legacy renderGRN L26483–26488:
 *  Total / QC Pending / QC Cleared / Today. Pending counts GRN docs with
 *  any line still in pending or partial QC status. */
export const grnSummarySchema = z.object({
  total: z.number().int().nonnegative(),
  qcPending: z.number().int().nonnegative(),
  qcCleared: z.number().int().nonnegative(),
  today: z.number().int().nonnegative(),
  /** ADR-303 — live GRNs per ONE QC status (the QC Status dropdown's counts;
   *  GET /goods-receipt-notes only). */
  docQcPending: z.number().int().nonnegative().optional(),
  docQcPartlyDone: z.number().int().nonnegative().optional(),
  docQcDone: z.number().int().nonnegative().optional(),
});
export type GrnSummary = z.infer<typeof grnSummarySchema>;

export interface ListGoodsReceiptNotesResponse {
  items: GoodsReceiptNoteListItem[];
  total: number;
  limit: number;
  offset: number;
  /** PL-GRN-1b — KPI strip totals across all (non-deleted) GRNs in the
   *  filter set. */
  summary: GrnSummary;
}

// ─── ADR-261 — GRN list, one row per GRN LINE (GET /goods-receipt-notes/lines)
//
// The GRN list screen shows one row per live line of a live GRN (plus, with
// includeCancelled, the lines cancelled with a Cancelled GRN), opening with the
// six lead columns. Same query params as GET /goods-receipt-notes; `qcStatus`
// is read per LINE here (pending = still waiting; in_progress = waiting and part
// inspected; completed = nothing waiting). `summary` stays DOCUMENT counts — the
// GRNs that have at least one matching line. Row click / ⋯ act on `docId`.

export const goodsReceiptNoteLineListItemSchema = z.object({
  lineId: z.string().uuid(),
  lineNo: z.number().int(),
  docId: z.string().uuid(),
  docCode: z.string(),
  docDate: z.string(),
  vendorId: z.string().uuid().nullable(),
  vendorName: z.string().nullable(),
  vendorCodeText: z.string().nullable(),
  purchaseOrderId: z.string().uuid().nullable(),
  deliveryChallanId: z.string().uuid().nullable(),
  ncId: z.string().uuid().nullable(),
  poCode: z.string().nullable(),
  poCodeText: z.string().nullable(),
  ncCode: z.string().nullable(),
  dcNo: z.string().nullable(),
  invoiceNo: z.string().nullable(),
  cancelledAt: z.string().nullable(),
  /** Lines of this GRN still waiting for QC (Assign Task gate). */
  docQcPendingCount: z.number().int().nonnegative(),
  /** SO code via the GRN line's PO line, else the JWSO code. */
  soCode: z.string().nullable(),
  soInternalNo: z.string().nullable(),
  jwCode: z.string().nullable(),
  clientPoLineNo: z.string().nullable(),
  /** The line's own created_at (falls back to the GRN's). */
  createdAt: z.string(),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  itemCode: z.string().nullable(),
  itemRevision: z.string().nullable(),
  itemName: z.string().nullable(),
  receivedQty: z.number(),
  qcAcceptedQty: z.number(),
  qcRejectedQty: z.number(),
  /** This LINE's QC state (see the note above). */
  lineQcStatus: grnQcStatusSchema,
});
export type GoodsReceiptNoteLineListItem = z.infer<typeof goodsReceiptNoteLineListItemSchema>;

export interface ListGoodsReceiptNoteLinesResponse {
  items: GoodsReceiptNoteLineListItem[];
  total: number;
  limit: number;
  offset: number;
  summary: GrnSummary;
}
