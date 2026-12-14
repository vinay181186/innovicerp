// PurchaseOrder entry for the edit-approval engine (ADR-202, Phase 1 + 1b).
//
// Phase 1 covered HEADER + tax + vendor changes. Phase 1b adds LINE-level changes
// on EXISTING lines, approved PER CHANGE: an approver may approve a line's rate
// change and reject its qty change in the same request, and only the approved
// attr is written. Every field the PO edit form can change on a line is a box
// (Item, Item Name, Order Qty, Rate, Due Date, PR No., Ram Remark, Remarks) — a
// field with no box would be dropped on approval without anyone being told.
// Phase 3 (2026-10) adds the line SET, through document-edits/line-boxes.ts:
//   line:<lineId>:<attr>   one field of an existing line ("Line 2 · Order Qty") —
//                          key format unchanged, so a request staged before
//                          Phase 3 still decides correctly
//   line:add:<n>           a whole new line ("Add line · BRK-01 × 10"); its
//                          "before" is the line set it was asked against, so a
//                          line added / removed by anyone else supersedes it
//   line:remove:<lineId>   a line removed ("Remove line 3 · BRK-01")
// Changing an EXISTING line's number or its SO line / Job Card op / NC link
// stays refused (the divert guard in service.ts) — the form never changes them.
//
// applyEdit rebuilds the line array from the CURRENT lines, overwrites only the
// approved boxes, and replays it through updatePurchaseOrderTx, so every PO §20
// guard (money-lock naming the GRN / DC, revision bump, back to Draft for
// re-approval on a commercial change, OSP-op line not removable, PR balance cap,
// line merge, optimistic lock) runs exactly as a direct edit. The same writer is
// rehearsed at request time for a line-set change (service.ts
// updatePurchaseOrderOrStage), so a doomed add / remove is refused before it is
// staged.

import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type {
  AccessFormKey,
  PurchaseOrderLineInput,
  UpdatePurchaseOrderInput,
} from '@innovic/shared';
import {
  items,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequests,
  vendors,
} from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { canSeeFormPrice } from '../../lib/access';
import type { DiffField } from '../../lib/audit-trail';
import {
  type ChildBoxSpec,
  type CurrentChild,
  type ProposedChild,
  addOrdinals,
  approvedChildBoxes,
  childAfter,
  childBefore,
  childDiffFields,
  isChildKey,
  parseChildKey,
  rebuildChildRows,
  rowSetContext,
} from '../document-edits/line-boxes';
import type { DocEditRegistryEntry, DocEditTarget } from '../document-edits/registry';
import { updatePurchaseOrderTx } from './service';

const PO_FORM_KEY: AccessFormKey = 'po_create';

const PO_TYPE_LABEL: Record<string, string> = {
  standard: 'Standard',
  job_work: 'Job Work',
  outsource: 'Outsource',
  service: 'Service',
};

// Header fields. Line fields are dynamic (one trio per current line) and are
// appended by diffFields() below, which is why diffFields is a function of the
// locked target rather than a static list.
const PO_HEADER_DIFF_FIELDS: readonly DiffField[] = [
  { key: 'poDate', label: 'PO Date' },
  { key: 'vendorId', label: 'Vendor' },
  {
    key: 'poType',
    label: 'PO Type',
    format: (v) => (v == null ? null : (PO_TYPE_LABEL[String(v)] ?? String(v))),
  },
  { key: 'dueDate', label: 'Due Date' },
  { key: 'prCodeText', label: 'PR No.' },
  { key: 'remarks', label: 'Remarks' },
  { key: 'approvalRemarks', label: 'Approval Remarks' },
  // ADR-246 — the buyer picks ONE GST %; the tax type and the SGST / CGST /
  // IGST split are the server's (vendor's State), decided when the approved
  // edit is applied, so they are not changes anyone approves.
  { key: 'gstPercent', label: 'GST %' },
];

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** ADR-246 — the GST % a proposed header asks for: gstPercent, else (legacy
 *  payload) the three % summed; undefined when it carries none of them. */
function proposedGstPercent(h: Record<string, unknown>): number | undefined {
  if (h['gstPercent'] !== undefined) return round2(Number(h['gstPercent']));
  const parts = ['sgstPct', 'cgstPct', 'igstPct'].map((k) => h[k]);
  if (parts.every((v) => v === undefined)) return undefined;
  return round2(parts.reduce<number>((sum, v) => sum + Number(v ?? 0), 0));
}

// The editable attrs of an existing line, each with the PO form's own label
// (NAMING.md where it has a row). 'pr' is the line's PR link, shown as its code.
const LINE_ATTRS = [
  'item',
  'itemName',
  'qty',
  'rate',
  'dueDate',
  'pr',
  'ramRemark',
  'lineRemarks',
] as const;
type LineAttr = (typeof LINE_ATTRS)[number];
const LINE_ATTR_LABEL: Record<LineAttr, string> = {
  item: 'Item',
  itemName: 'Item Name',
  qty: 'Order Qty',
  rate: 'Rate',
  dueDate: 'Due Date',
  pr: 'PR No.',
  ramRemark: 'Ram Remark',
  lineRemarks: 'Remarks',
};
const LINE_PREFIX = 'line';
// The ONE spec behind every line box. Labels come out as before Phase 3
// ("Line 2 · Order Qty"), plus "Add line · …" / "Remove line 3 · …".
const LINE_SPEC: ChildBoxSpec = {
  prefix: LINE_PREFIX,
  rowWord: 'Line',
  attrs: LINE_ATTRS.map((attr) => ({ attr, label: LINE_ATTR_LABEL[attr] })),
};

/** The frozen payload: the edit input plus what the request-time precheck
 *  resolved — the item codes (so the add box can name its item without a
 *  lookup) and the line ids the request was raised against (the add box's
 *  row-set ref). A request staged before Phase 3 carries neither; it has no add
 *  box, and its attr boxes never read them. */
type PoStagedPayload = UpdatePurchaseOrderInput & {
  boxItemCodes?: Record<string, string>;
  boxRowIds?: { line?: string[] };
};

/** Text boxes compare trimmed on both sides, so stray spaces in a stored value
 *  never make a box nobody asked for. Blank = empty. */
const trimmed = (v: string | null | undefined): string | null => v?.trim() || null;

/** A PO line projected into target.doc — just what diffFields / beforeSnapshot
 *  need. `itemCode` is the resolved master code (fallback: the free-text snapshot)
 *  so the item attr compares/displays a CODE on both sides, like vendor. */
interface PoEditLine {
  id: string;
  lineNo: number;
  itemId: string | null;
  itemCodeText: string | null;
  itemCode: string | null;
  itemName: string;
  qty: string | number;
  rate: string | number;
  dueDate: string | null;
  ramRemark: string | null;
  lineRemarks: string | null;
  sourcePrId: string | null;
  /** The PR's code (fallback: the id), so the PR No. box reads a code. */
  sourcePrCode: string | null;
  // Read by the divert guard in service.ts (a change to one is refused there).
  sourceSoLineId: string | null;
  sourceJcOpId: string | null;
  sourceNcId: string | null;
}

async function resolveVendorCode(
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

/** Master codes for a set of item ids (id → code), company-scoped. */
async function resolveItemCodesByIds(
  tx: DbTransaction,
  companyId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return map;
  const rows = await tx
    .select({ id: items.id, code: items.code })
    .from(items)
    .where(and(eq(items.companyId, companyId), inArray(items.id, unique)));
  for (const r of rows) map.set(r.id, r.code);
  return map;
}

/** PR codes for a set of PR ids (id → code), company-scoped. Not filtered on
 *  deleted_at: a line may still point at a PR that was later removed, and its
 *  code is still the readable name for it. */
async function resolvePrCodesByIds(
  tx: DbTransaction,
  companyId: string,
  ids: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return map;
  const rows = await tx
    .select({ id: purchaseRequests.id, code: purchaseRequests.code })
    .from(purchaseRequests)
    .where(and(eq(purchaseRequests.companyId, companyId), inArray(purchaseRequests.id, unique)));
  for (const r of rows) map.set(r.id, r.code);
  return map;
}

/** The item CODE a proposed line resolves to: its master code when it carries an
 *  itemId, else its free-text snapshot (matches resolveLineItemRefs in service). */
function proposedItemCode(
  line: PurchaseOrderLineInput,
  codeById: Map<string, string>,
): string | null {
  if (line.itemId) return codeById.get(line.itemId) ?? null;
  return line.itemCodeText?.trim() ?? null;
}

const linesOf = (target: DocEditTarget): PoEditLine[] =>
  (target.doc['lines'] as PoEditLine[] | undefined) ?? [];

/** "BRK-01 × 10" — a line's item CODE (else its name) and Order Qty, the text
 *  of its add / remove box. No money: the box is never masked. */
function lineSummary(code: string | null, itemName: string, qty: string | number): string {
  return `${code ?? trimmed(itemName) ?? '—'} × ${Number(qty)}`;
}

/** The current lines as flat maps — the SAME values the attr boxes compared
 *  before Phase 3 (item by CODE, PR by code, text trimmed). */
function currentChildren(target: DocEditTarget): CurrentChild[] {
  return linesOf(target).map((l) => ({
    id: l.id,
    no: l.lineNo,
    values: {
      item: l.itemCode ?? null,
      itemName: trimmed(l.itemName),
      qty: l.qty,
      rate: l.rate,
      dueDate: l.dueDate,
      pr: l.sourcePrCode,
      ramRemark: trimmed(l.ramRemark),
      lineRemarks: trimmed(l.lineRemarks),
    },
    summary: lineSummary(l.itemCode, l.itemName, l.qty),
    removeName: l.itemCode ?? trimmed(l.itemName),
  }));
}

/** The proposed lines as flat maps. Only fields the payload carries are set
 *  (absent = not touched): Item, Item Name and Order Qty always; Rate only when
 *  `showMoney` (a price-blind payload's rate is ignored by the writer, so it
 *  must not read as a change); the paperwork fields only when sent (mergeLines
 *  leaves an omitted one alone). */
function proposedChildren(
  lines: readonly PurchaseOrderLineInput[],
  codeById: ReadonlyMap<string, string>,
  prCodeById: ReadonlyMap<string, string>,
  showMoney: boolean,
): ProposedChild[] {
  return lines.map((l) => {
    const code = proposedItemCode(l, codeById);
    const v: Record<string, unknown> = {
      item: code,
      itemName: trimmed(l.itemName),
      qty: l.qty,
    };
    if (showMoney) v['rate'] = l.rate;
    if (l.dueDate !== undefined) v['dueDate'] = l.dueDate;
    if (l.sourcePrId !== undefined) v['pr'] = prCodeById.get(l.sourcePrId) ?? l.sourcePrId;
    if (l.ramRemark !== undefined) v['ramRemark'] = trimmed(l.ramRemark);
    if (l.lineRemarks !== undefined) v['lineRemarks'] = trimmed(l.lineRemarks);
    return { id: l.id, values: v, summary: lineSummary(code, l.itemName, l.qty) };
  });
}

/** A current line as a writer input carrying its CURRENT values — the base an
 *  approved box overwrites (unchanged from Phase 1b). */
function lineInputFromRow(c: typeof purchaseOrderLines.$inferSelect): PurchaseOrderLineInput {
  return {
    id: c.id,
    lineNo: c.lineNo,
    itemName: c.itemName,
    qty: Number(c.qty),
    rate: Number(c.rate),
    ...(c.itemId ? { itemId: c.itemId } : {}),
    ...(c.itemId ? {} : c.itemCodeText ? { itemCodeText: c.itemCodeText } : {}),
    ...(c.dueDate ? { dueDate: c.dueDate } : {}),
    ...(c.sourcePrId ? { sourcePrId: c.sourcePrId } : {}),
    ...(c.sourceJcOpId ? { sourceJcOpId: c.sourceJcOpId } : {}),
    ...(c.sourceSoLineId ? { sourceSoLineId: c.sourceSoLineId } : {}),
    ...(c.ramRemark != null ? { ramRemark: c.ramRemark } : {}),
    ...(c.lineRemarks != null ? { lineRemarks: c.lineRemarks } : {}),
  };
}

/** One approved attr box copied onto the rebuilt line (same rules as Phase 1b). */
function applyLineAttr(
  line: PurchaseOrderLineInput,
  proposed: PurchaseOrderLineInput,
  attr: string,
): void {
  switch (attr as LineAttr) {
    case 'item':
      if (proposed.itemId) {
        line.itemId = proposed.itemId;
        delete line.itemCodeText;
      } else if (proposed.itemCodeText) {
        delete line.itemId;
        line.itemCodeText = proposed.itemCodeText;
      }
      return;
    case 'itemName':
      line.itemName = proposed.itemName;
      return;
    case 'qty':
      line.qty = proposed.qty;
      return;
    case 'rate':
      line.rate = proposed.rate;
      return;
    // These four have a box only when the proposal sent the field.
    case 'dueDate':
      if (proposed.dueDate !== undefined) line.dueDate = proposed.dueDate;
      return;
    case 'pr':
      if (proposed.sourcePrId !== undefined) line.sourcePrId = proposed.sourcePrId;
      return;
    case 'ramRemark':
      if (proposed.ramRemark !== undefined) line.ramRemark = proposed.ramRemark;
      return;
    case 'lineRemarks':
      if (proposed.lineRemarks !== undefined) line.lineRemarks = proposed.lineRemarks;
      return;
  }
}

export const poEditRegistryEntry: DocEditRegistryEntry = {
  formKey: PO_FORM_KEY,

  // A line ADDED with a rate: approving it writes that rate, so a price-blind
  // approver may reject it but not approve it. The box itself shows no money.
  carriesPrice(field, proposedPayload) {
    const k = parseChildKey(LINE_PREFIX, field);
    if (k?.kind !== 'add') return false;
    const lines = (proposedPayload as PoStagedPayload).lines ?? [];
    const added = addOrdinals(lines).find((a) => a.n === k.n)?.row;
    return Number(added?.rate ?? 0) !== 0;
  },

  diffFields(target, proposedInput) {
    const payload = proposedInput as PoStagedPayload | undefined;
    // Only the add boxes read the proposed lines here (for their label), so
    // the frozen codes are enough — no lookup.
    const proposed = payload?.lines
      ? proposedChildren(
          payload.lines,
          new Map(Object.entries(payload.boxItemCodes ?? {})),
          new Map(),
          false,
        )
      : null;
    return [
      ...PO_HEADER_DIFF_FIELDS,
      ...childDiffFields(LINE_SPEC, currentChildren(target), proposed),
    ];
  },

  async loadForDiff(tx, companyId, id): Promise<DocEditTarget | null> {
    const rows = await tx
      .select()
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.companyId, companyId),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    const po = rows[0];
    if (!po) return null;
    // Vendor compared + displayed by CODE on both sides, so the inbox shows a
    // readable name and the drift check never compares a uuid to a code.
    const vendorCode = (await resolveVendorCode(tx, companyId, po.vendorId)) ?? po.vendorCodeText;

    // Lines locked under the SAME FOR UPDATE scope — the dynamic diffFields,
    // snapshots and apply all read from this one projection.
    const lineRows = await tx
      .select({
        id: purchaseOrderLines.id,
        lineNo: purchaseOrderLines.lineNo,
        itemId: purchaseOrderLines.itemId,
        itemCodeText: purchaseOrderLines.itemCodeText,
        itemName: purchaseOrderLines.itemName,
        qty: purchaseOrderLines.qty,
        rate: purchaseOrderLines.rate,
        dueDate: purchaseOrderLines.dueDate,
        ramRemark: purchaseOrderLines.ramRemark,
        lineRemarks: purchaseOrderLines.lineRemarks,
        sourcePrId: purchaseOrderLines.sourcePrId,
        sourceSoLineId: purchaseOrderLines.sourceSoLineId,
        sourceJcOpId: purchaseOrderLines.sourceJcOpId,
        sourceNcId: purchaseOrderLines.sourceNcId,
      })
      .from(purchaseOrderLines)
      .where(
        and(
          eq(purchaseOrderLines.purchaseOrderId, id),
          eq(purchaseOrderLines.companyId, companyId),
          isNull(purchaseOrderLines.deletedAt),
        ),
      )
      .orderBy(asc(purchaseOrderLines.lineNo))
      .for('update');
    const codeById = await resolveItemCodesByIds(
      tx,
      companyId,
      lineRows.flatMap((l) => (l.itemId ? [l.itemId] : [])),
    );
    const prCodeById = await resolvePrCodesByIds(
      tx,
      companyId,
      lineRows.flatMap((l) => (l.sourcePrId ? [l.sourcePrId] : [])),
    );
    const lines: PoEditLine[] = lineRows.map((l) => ({
      id: l.id,
      lineNo: l.lineNo,
      itemId: l.itemId,
      itemCodeText: l.itemCodeText,
      itemCode: (l.itemId ? codeById.get(l.itemId) : null) ?? l.itemCodeText,
      itemName: l.itemName,
      qty: l.qty,
      rate: l.rate,
      dueDate: l.dueDate,
      ramRemark: l.ramRemark,
      lineRemarks: l.lineRemarks,
      sourcePrId: l.sourcePrId,
      sourcePrCode: l.sourcePrId ? (prCodeById.get(l.sourcePrId) ?? l.sourcePrId) : null,
      sourceSoLineId: l.sourceSoLineId,
      sourceJcOpId: l.sourceJcOpId,
      sourceNcId: l.sourceNcId,
    }));

    return {
      doc: { ...po, vendorCode, lines },
      updatedAt: po.updatedAt,
      docCode: po.code,
      // Draft edits apply directly; a cancelled PO is not editable. Everything
      // between is a LIVE document whose edits must be staged.
      isLive: po.status !== 'draft' && po.status !== 'cancelled',
    };
  },

  beforeSnapshot(target, proposedPayload, priorApproved) {
    const d = target.doc;
    const p = proposedPayload as PoStagedPayload | undefined;
    const out: Record<string, unknown> = {
      poDate: d['poDate'],
      vendorId: d['vendorCode'] ?? null,
      poType: d['poType'],
      dueDate: d['dueDate'],
      prCodeText: d['prCodeText'],
      remarks: d['remarks'],
      approvalRemarks: d['approvalRemarks'],
      gstPercent: round2(
        Number(d['sgstPct'] ?? 0) + Number(d['cgstPct'] ?? 0) + Number(d['igstPct'] ?? 0),
      ),
    };
    Object.assign(
      out,
      childBefore(
        LINE_SPEC,
        currentChildren(target),
        rowSetContext(p?.lines, p?.boxRowIds?.line, priorApproved),
      ),
    );
    return out;
  },

  async afterSnapshot(tx, companyId, input, user, target, opts) {
    const i = input as PoStagedPayload;
    const h = i.header ?? {};
    const showMoney = opts?.allPrices || (await canSeeFormPrice(user, PO_FORM_KEY));
    const out: Record<string, unknown> = {};
    if (h.poDate !== undefined) out['poDate'] = h.poDate;
    if (h.poType !== undefined) out['poType'] = h.poType;
    if (h.dueDate !== undefined) out['dueDate'] = h.dueDate ?? null;
    if (h.prCodeText !== undefined) out['prCodeText'] = h.prCodeText ?? null;
    if (h.remarks !== undefined) out['remarks'] = h.remarks ?? null;
    if (h.approvalRemarks !== undefined) out['approvalRemarks'] = h.approvalRemarks ?? null;
    // Vendor = the master code, else the typed text — the same read as
    // loadForDiff. Each half moves only when sent (as in updatePurchaseOrderTx),
    // so a free-text vendor change (vendorCodeText alone) is a change too.
    if (h.vendorId !== undefined || h.vendorCodeText !== undefined) {
      const d: Record<string, unknown> = target?.doc ?? {};
      const nextId =
        h.vendorId !== undefined
          ? (h.vendorId ?? null)
          : ((d['vendorId'] as string | null) ?? null);
      const nextText =
        h.vendorCodeText !== undefined
          ? (h.vendorCodeText ?? null)
          : ((d['vendorCodeText'] as string | null) ?? null);
      out['vendorId'] = (await resolveVendorCode(tx, companyId, nextId)) ?? nextText;
    }
    // Money fields only when the actor may see prices — a price-blind payload
    // carries zod defaults that would otherwise read as a tax change.
    if (showMoney) {
      const gst = proposedGstPercent(h as Record<string, unknown>);
      if (gst !== undefined) out['gstPercent'] = gst;
    }

    // Line boxes (line-boxes.ts): touched attrs of kept lines, an add box per
    // id-less line, a remove box per current line the payload leaves out. A key
    // for an id that is no longer a current line has no field and is dropped.
    const lines = i.lines;
    if (lines !== undefined && target) {
      // Codes: the ones the precheck froze, then the current lines' (already
      // resolved by loadForDiff); only an id neither knows is read here.
      const codeById = new Map<string, string>(Object.entries(i.boxItemCodes ?? {}));
      for (const l of linesOf(target)) {
        if (l.itemId && l.itemCode && !codeById.has(l.itemId)) codeById.set(l.itemId, l.itemCode);
      }
      const missing = lines.flatMap((l) => (l.itemId && !codeById.has(l.itemId) ? [l.itemId] : []));
      for (const [itemId, code] of await resolveItemCodesByIds(tx, companyId, missing)) {
        codeById.set(itemId, code);
      }
      const prCodeById = await resolvePrCodesByIds(
        tx,
        companyId,
        lines.flatMap((l) => (l.id && l.sourcePrId ? [l.sourcePrId] : [])),
      );
      const proposed = proposedChildren(lines, codeById, prCodeById, showMoney);
      Object.assign(out, childAfter(LINE_SPEC, currentChildren(target), proposed));
    }
    return out;
  },

  buildFilteredInput(proposedPayload, approvedFields) {
    const input = proposedPayload as PoStagedPayload;
    const h = (input.header ?? {}) as Record<string, unknown>;
    const fh: Record<string, unknown> = {};
    const approvedLineFields: string[] = [];
    for (const field of approvedFields) {
      if (isChildKey(LINE_PREFIX, field)) {
        approvedLineFields.push(field);
      } else if (field === 'vendorId') {
        if (h['vendorId'] !== undefined) fh['vendorId'] = h['vendorId'];
        if (h['vendorCodeText'] !== undefined) fh['vendorCodeText'] = h['vendorCodeText'];
      } else if (field === 'gstPercent') {
        // ADR-246 — replayed as the ONE GST %, even from a legacy three-%
        // payload; the server splits it by the vendor's State on apply.
        const gst = proposedGstPercent(h);
        if (gst !== undefined) fh['gstPercent'] = gst;
      } else if (field in h) {
        fh[field] = h[field];
      }
    }
    if (Object.keys(fh).length === 0 && approvedLineFields.length === 0) return null;
    // Carry the proposed lines so applyEdit can reconstruct each line from the
    // CURRENT values overwritten only by the approved boxes. The frozen box
    // extras (boxItemCodes / boxRowIds) are not writer input and stay behind.
    return {
      header: fh,
      approvedLineFields,
      proposedLines: input.lines ?? [],
      expectedUpdatedAt: input.expectedUpdatedAt,
    };
  },

  async applyEdit(tx, companyId, id, filteredInput, expectedUpdatedAt, user) {
    const filtered = filteredInput as {
      header: Record<string, unknown>;
      approvedLineFields: string[];
      proposedLines: PurchaseOrderLineInput[];
      expectedUpdatedAt?: string;
    };
    const approved = approvedChildBoxes(LINE_PREFIX, filtered.approvedLineFields);
    // Per-change drift was already resolved by the engine under this tx's PO row
    // lock, so the whole-row updated_at check inside updatePurchaseOrderTx must
    // see the CURRENT token (a no-op match), not the request's original —
    // otherwise an unrelated field moving would block a valid partial apply.
    const payload: UpdatePurchaseOrderInput = {
      header: filtered.header as UpdatePurchaseOrderInput['header'],
      expectedUpdatedAt: expectedUpdatedAt ?? undefined,
    };

    if (approved.any) {
      // Reload the CURRENT lines and rebuild the full line array
      // (line-boxes.ts rebuildChildRows): every current line WITH its id at its
      // current values, overwritten ONLY by its approved attr boxes; an
      // approved removal left out (mergeLines soft-deletes it — and refuses an
      // OSP-op line); an approved new line appended without an id (mergeLines
      // inserts it). An unapproved / rejected / superseded box is NEVER applied.
      const current = await tx
        .select()
        .from(purchaseOrderLines)
        .where(
          and(
            eq(purchaseOrderLines.purchaseOrderId, id),
            eq(purchaseOrderLines.companyId, companyId),
            isNull(purchaseOrderLines.deletedAt),
          ),
        )
        .orderBy(asc(purchaseOrderLines.lineNo));
      payload.lines = rebuildChildRows(
        approved,
        current.map((c) => ({ id: c.id, input: lineInputFromRow(c) })),
        filtered.proposedLines,
        applyLineAttr,
      );
    }

    await updatePurchaseOrderTx(tx, id, payload, user);
  },

  async loadUpdatedAts(tx, companyId, ids) {
    const map = new Map<string, Date | string | null>();
    if (ids.length === 0) return map;
    const rows = await tx
      .select({ id: purchaseOrders.id, updatedAt: purchaseOrders.updatedAt })
      .from(purchaseOrders)
      .where(and(inArray(purchaseOrders.id, ids), eq(purchaseOrders.companyId, companyId)));
    for (const r of rows) map.set(r.id, r.updatedAt);
    return map;
  },
};
