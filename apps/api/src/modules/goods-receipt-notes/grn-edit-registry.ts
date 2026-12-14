// GoodsReceiptNote entry for the edit-approval engine (ADR-202; lines staged
// box by box since 2026-10, line approval phase 2).
//
// LIVE (goes for approval) = not deleted AND (IN USE — Incoming QC has recorded
// something on a line (which is also when stock posts, creditGrnQcStock) or an
// NC was raised on a line (the RTV / replacement chain hangs off that NC); the
// SAME lines the GRN Cancel refuses on, cancel.ts grnCancelBlockers — OR an edit
// is already waiting on it). A GRN nothing has used yet edits directly even with
// the gate on; one with a pending request keeps going through the engine, which
// refuses a second ("already has an edit waiting"). This narrows ADR-249 Step
// B1 ("every GRN not deleted") to the phase-1 rule the JWSO / SO follow.
//
// Boxes: the GRN's own header fields (GRN_HEADER_FIELDS) and, per received
// line (./grn-line-boxes.ts): `line:<id>:<attr>`, `line:add:<n>`,
// `line:remove:<id>`. applyEdit rebuilds the line array from the CURRENT lines,
// overwrites only the approved boxes, and replays it through
// updateGoodsReceiptNoteTx, so every GRN guard (vendor / PO existence, the
// ADR-189 QC-frozen line checks — an inspected line's qty / item / PO line
// cannot change and it cannot be removed —, the PO receipt gates and the
// received-over-PO-qty cap under the PO line locks, the before → after History
// diff) runs exactly as a direct edit. The same writer is rehearsed at request
// time (service.ts updateGoodsReceiptNoteOrStage), so a doomed change is
// refused before it is staged. This entry is registered CENTRALLY in
// document-edits/registry.ts; this file only exports it.

import { and, eq, inArray, isNull } from 'drizzle-orm';
import type {
  AccessFormKey,
  GoodsReceiptNoteLineInput,
  UpdateGoodsReceiptNoteInput,
} from '@innovic/shared';
import { goodsReceiptNotes, purchaseOrders, vendors } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import type { DiffField } from '../../lib/audit-trail';
import { isChildKey } from '../document-edits/line-boxes';
import { hasPendingDocumentEdit } from '../document-edits/pending';
import type { DocEditRegistryEntry, DocEditTarget } from '../document-edits/registry';
import {
  GRN_LINE_PREFIX,
  type GrnLineBoxFreeze,
  type GrnLineRow,
  grnLineDiffFields,
  grnLinesAfter,
  grnLinesBefore,
  loadGrnLinesForDiff,
  rebuildGrnLines,
} from './grn-line-boxes';
import { GRN_HEADER_FIELDS, readGrnAuditSnapshot, updateGoodsReceiptNoteTx } from './service';

const GRN_FORM_KEY: AccessFormKey = 'grn_create';
const ENTITY = 'GoodsReceiptNote';

/** The frozen payload: the edit input plus what the request-time precheck
 *  resolved (grn-line-boxes GrnLineBoxFreeze). */
type GrnStagedPayload = UpdateGoodsReceiptNoteInput & GrnLineBoxFreeze;

/** A GRN that is not deleted. A GRN has no cancelled status value — removal is
 *  the soft delete, and a Cancelled GRN (ADR-235) carries deleted_at too, so
 *  neither is ever loaded (loadForDiff filters it) and its writer refuses. */
export function grnIsLive(grn: { deletedAt: unknown }): boolean {
  return grn.deletedAt == null;
}

/**
 * THE GRN edit-approval "live" rule: an edit already waiting OR in use. In use
 * = the GRN Cancel's own line refusals (cancel.ts grnCancelBlockers, minus the
 * "made by a DC / JW DC / NC receipt" rule, which is about where the GRN came
 * from, not what uses it): a line Incoming QC has touched, or an NC raised on a
 * line. One rule, not a copy. Read by loadForDiff (the engine) and, under the
 * writer's header + line locks, by updateGoodsReceiptNoteTx's requireNotLive
 * re-check — so the two can never drift.
 */
export async function grnEditGoesForApproval(
  tx: DbTransaction,
  companyId: string,
  id: string,
): Promise<boolean> {
  if (await hasPendingDocumentEdit(tx, companyId, ENTITY, id)) return true;
  // Imported on use: cancel.ts pulls in the activity log.
  const { grnCancelBlockers } = await import('./cancel');
  return (await grnCancelBlockers(tx, companyId, id, { viaReceipt: true })).length > 0;
}

const linesOf = (target: DocEditTarget): GrnLineRow[] =>
  (target.doc['lines'] as GrnLineRow[] | undefined) ?? [];

/** The PO code a master purchaseOrderId resolves to, company-scoped — the GRN
 *  diff reads COALESCE(po.code, poCodeText) under the `poNo` key, so the proposed
 *  value must resolve the same way the History snapshot does. */
async function poCodeOf(
  tx: DbTransaction,
  companyId: string,
  poId: string | null,
): Promise<string | null> {
  if (!poId) return null;
  const rows = await tx
    .select({ code: purchaseOrders.code })
    .from(purchaseOrders)
    .where(and(eq(purchaseOrders.id, poId), eq(purchaseOrders.companyId, companyId)))
    .limit(1);
  return rows[0]?.code ?? null;
}

/** The vendor code a master vendorId resolves to, company-scoped — same
 *  COALESCE(vendor.code, vendorCodeText) as the History snapshot's `vendor`. */
async function vendorCodeOf(
  tx: DbTransaction,
  companyId: string,
  vendorId: string | null,
): Promise<string | null> {
  if (!vendorId) return null;
  const rows = await tx
    .select({ code: vendors.code })
    .from(vendors)
    .where(and(eq(vendors.id, vendorId), eq(vendors.companyId, companyId)))
    .limit(1);
  return rows[0]?.code ?? null;
}

export const grnEditRegistryEntry: DocEditRegistryEntry = {
  formKey: GRN_FORM_KEY,

  diffFields(target, proposedInput): readonly DiffField[] {
    // The same header fields the History tab shows, then the line boxes.
    return [
      ...GRN_HEADER_FIELDS,
      ...grnLineDiffFields(linesOf(target), proposedInput as GrnStagedPayload | undefined),
    ];
  },

  async loadForDiff(tx, companyId, id, ctx): Promise<DocEditTarget | null> {
    // Header first, then its lines — the writer's lock order.
    const rows = await tx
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
      .for('update');
    const grn = rows[0];
    if (!grn) return null;
    const lines = await loadGrnLinesForDiff(tx, companyId, id);
    // The display header (poNo / vendor resolved via COALESCE) the diff compares.
    const snap = await readGrnAuditSnapshot(tx, id);
    return {
      // storedVendorId: the vendor as stored (the row locked above). Not a diff
      // key — beforeSnapshot never emits it.
      doc: { ...snap.header, storedVendorId: grn.vendorId ?? null, lines },
      updatedAt: grn.updatedAt,
      docCode: grn.code,
      // THE live rule (grnEditGoesForApproval). The decide path never reads
      // isLive, so it skips the in-use reads.
      isLive:
        ctx?.purpose === 'decide'
          ? false
          : grnIsLive(grn) && (await grnEditGoesForApproval(tx, companyId, id)),
    };
  },

  beforeSnapshot(target, proposedPayload, priorApproved) {
    const d = target.doc;
    return {
      grnDate: d['grnDate'] ?? null,
      poNo: d['poNo'] ?? null,
      vendor: d['vendor'] ?? null,
      dcNo: d['dcNo'] ?? null,
      invoiceNo: d['invoiceNo'] ?? null,
      remarks: d['remarks'] ?? null,
      ...grnLinesBefore(
        linesOf(target),
        proposedPayload as GrnStagedPayload | undefined,
        priorApproved,
      ),
    };
  },

  async afterSnapshot(tx, companyId, input, _user, target) {
    const i = input as GrnStagedPayload;
    const h = i.header ?? {};
    const out: Record<string, unknown> = {};
    if (h.grnDate !== undefined) out['grnDate'] = h.grnDate;
    if (h.dcNo !== undefined) out['dcNo'] = h.dcNo ?? null;
    if (h.invoiceNo !== undefined) out['invoiceNo'] = h.invoiceNo ?? null;
    if (h.remarks !== undefined) out['remarks'] = h.remarks ?? null;
    // PO No. and Vendor render as COALESCE(master code, typed text) — the same
    // display the History diff reads. The GRN edit form sends the id and its
    // code-text together, so the proposed value is computed from the submitted
    // pair: the master code when an id is set, else the typed text.
    if (h.purchaseOrderId !== undefined || h.poCodeText !== undefined) {
      const poId = h.purchaseOrderId ?? null;
      out['poNo'] = poId ? await poCodeOf(tx, companyId, poId) : (h.poCodeText ?? null);
    }
    if (h.vendorId !== undefined || h.vendorCodeText !== undefined) {
      const vId = h.vendorId ?? null;
      out['vendor'] = vId ? await vendorCodeOf(tx, companyId, vId) : (h.vendorCodeText ?? null);
    }
    if (i.lines !== undefined && target) {
      Object.assign(
        out,
        await grnLinesAfter(tx, companyId, linesOf(target), { ...i, lines: i.lines }),
      );
    }
    return out;
  },

  buildFilteredInput(proposedPayload, approvedFields) {
    const input = proposedPayload as GrnStagedPayload;
    const h = (input.header ?? {}) as Record<string, unknown>;
    const fh: Record<string, unknown> = {};
    const copy = (k: string): void => {
      if (h[k] !== undefined) fh[k] = h[k];
    };
    const lineFields: string[] = [];
    for (const field of approvedFields) {
      if (isChildKey(GRN_LINE_PREFIX, field)) {
        lineFields.push(field);
      } else if (field === 'poNo') {
        // The PO fact travels as the id (+ its code-text snapshot).
        copy('purchaseOrderId');
        copy('poCodeText');
      } else if (field === 'vendor') {
        // The vendor fact travels as the id (+ its code-text snapshot).
        copy('vendorId');
        copy('vendorCodeText');
      } else {
        copy(field); // grnDate, dcNo, invoiceNo, remarks
      }
    }
    if (Object.keys(fh).length === 0 && lineFields.length === 0) return null;
    if (lineFields.length === 0) return { header: fh };
    return { header: fh, approvedLineFields: lineFields, proposedLines: input.lines ?? [] };
  },

  async applyEdit(tx, companyId, id, filteredInput, _expectedUpdatedAt, user, target) {
    const filtered = filteredInput as {
      header: Record<string, unknown>;
      approvedLineFields?: string[];
      proposedLines?: GoodsReceiptNoteLineInput[];
    };
    const payload: UpdateGoodsReceiptNoteInput = {
      header: filtered.header as UpdateGoodsReceiptNoteInput['header'],
    };
    if (filtered.approvedLineFields && filtered.approvedLineFields.length > 0) {
      // The CURRENT lines — the rows loadForDiff locked in this same tx (read
      // again only when called without them) — each kept as it is unless a box
      // on it was approved.
      const current = target ? linesOf(target) : await loadGrnLinesForDiff(tx, companyId, id);
      payload.lines = rebuildGrnLines(
        filtered.approvedLineFields,
        current,
        filtered.proposedLines ?? [],
      );
    }
    // The replay deliberately sends NO expectedUpdatedAt. The writer accepts one
    // (§20.4) and refuses a stale save, but the engine already holds this GRN row
    // FOR UPDATE (loadForDiff, same tx), which serialises concurrent approvals,
    // and per-box drift was resolved by the engine under those locks — so the
    // token is not needed here and would only refuse an approval whose staged
    // change is still perfectly valid.
    await updateGoodsReceiptNoteTx(tx, id, payload, user);
  },

  async loadUpdatedAts(tx, companyId, ids) {
    const map = new Map<string, Date | string | null>();
    if (ids.length === 0) return map;
    const rows = await tx
      .select({ id: goodsReceiptNotes.id, updatedAt: goodsReceiptNotes.updatedAt })
      .from(goodsReceiptNotes)
      .where(and(inArray(goodsReceiptNotes.id, ids), eq(goodsReceiptNotes.companyId, companyId)));
    for (const r of rows) map.set(r.id, r.updatedAt);
    return map;
  },
};
