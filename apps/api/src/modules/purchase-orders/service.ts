// Purchase Orders service (T-036b).
//
// Header + lines per ADR-015 #1. Mirrors the legacy `addPO()` line 25728 +
// `_editFullPO()` flow but enforces CLAUDE.md §6 contracts: validation here,
// RLS at DB, soft-delete only, no business logic in routes.
//
// Update merge follows the same option-C semantics as sales-orders /
// job-work-orders: if `lines` is present in the payload, run the legacy merge;
// if omitted, only the header is updated. `received_qty` on lines is mutated
// by the GRN cascade in T-036c — the update path here will preserve it
// untouched on existing lines (we never re-write received_qty from the form).
//
// Plus a third entry-point — `createPurchaseOrderFromPr` — that builds a
// single-line PO from a PR row in one transaction, also setting
// PR.status='po_created' (and PR.poId / poCreatedAt on the FIRST PO only, since
// a PR may be covered by several — ADR-152 phase 2). Mirrors legacy `addPO()`
// line 25728.

import { and, asc, desc, eq, inArray, isNull, notInArray, sql, type SQL } from 'drizzle-orm';
import {
  approvalConfig,
  deliveryChallans,
  goodsReceiptNoteLines,
  goodsReceiptNotes,
  items,
  jcOpPoLines,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  jwDcOutward,
  ncRegister,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequests,
  salesOrderLines,
  salesOrders,
  users,
  vendors,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { canSeeFormPrice, requireFormAccess } from '../../lib/access';
import { readSf, sfOrderBy, sfWhere } from '../../lib/list-query';
import { requireWriteRole } from '../../lib/auth';
import { assertActiveParty } from '../../lib/active-party';
import { buildTimeline, section, toIsoDate } from '../../lib/traceability';
import { poLineBackRaw, poLineSentGroupedSql, poLineSentRaw } from '../../lib/po-line-sent';
import { assertLineQtysFitUom } from '../../lib/qty-uom';
import { assertRowUpdated } from '../../lib/row-lock';
import { lockDocSeries } from '../../lib/doc-series-lock';
import { assertUnchangedSinceOpened } from '../../lib/edit-conflict';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { emitActivityLog } from '../activity-log/service';
import { diffFields, softDeleteStamp, type DiffField } from '../../lib/audit-trail';
import { linkJcOpToPoLine } from '../job-cards/jc-op-po-links';
import { loadPrBalances } from '../purchase-requests/service';
import {
  ActivityAction,
  ITEM_TYPE_RULES,
  type ItemType,
  type PoType,
  bumpDocRevision,
  opSrNo,
  parseDocRevision,
  poCodePrefix,
  roundQty,
  withDocRevision,
} from '@innovic/shared';
import type {
  ActivityChange,
  DocumentEditStagedResult,
  DocumentTraceability,
  ShortClosePurchaseOrderInput,
} from '@innovic/shared';
import { PO_SHORT_CLOSE_REASON_MIN } from '@innovic/shared';
import type {
  CreatePurchaseOrderFromPrInput,
  CreatePurchaseOrderInput,
  ListPurchaseOrdersQuery,
  ListPurchaseOrdersResponse,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseOrderLine,
  PurchaseOrderLineInput,
  PurchaseOrderListItem,
  UpdatePurchaseOrderInput,
} from './schema';
import { PO_SF_COLUMNS } from './sf-columns';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

/** Total ordered qty across a PO's lines — the Activity Qty on its CREATE row. */
function sumLineQty(lines: ReadonlyArray<{ qty: string | number }>): number {
  return lines.reduce((acc, l) => acc + Number(l.qty), 0);
}

// Screen words for PO status codes, for error text only (matches the web's
// po-labels.ts). Unknown codes fall back to Title Case.
const PO_STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  open: 'Open',
  partial: 'Partly Received',
  qc_pending: 'QC Pending',
  closed: 'Closed',
  cancelled: 'Cancelled',
};
const poStatusLabel = (status: string): string =>
  PO_STATUS_LABEL[status] ?? status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

function poDetail(code: string, vendorCodeText: string | null | undefined): string {
  return vendorCodeText ? `${code} — ${vendorCodeText}` : code;
}

// ─── PR balance guards (ADR-152 phase 2) ──────────────────────────────────
//
// One PR may now be covered by SEVERAL purchase orders. The old rule was a
// BOOLEAN — "does this PR already have a PO?" — which meant a PR for 100
// bought 10 at a time was finished after the first order and its other 90
// unbuyable. What replaces it is a QUANTITY: how much of the PR is already on
// a live PO, and therefore how much is still fair game.
//
// The arithmetic itself deliberately lives in the purchase-requests module and
// is imported, not copied: a second implementation here would drift from the
// legacy pre-0103 rule and quietly re-open the three PRs that rule protects.

/** The ONE gate every path goes through before it may take more quantity off a
 *  purchase request.
 *
 *  Refuses a PR that has nothing left to buy — either because every piece is
 *  already on a live purchase order, or because a buyer short-closed the
 *  remainder (0117). ConflictError, not ValidationError: this is the
 *  state-of-the-document refusal that replaces "already linked to a PO", so the
 *  HTTP status callers already handle (409) does not move.
 *
 *  `balance` is what is available TO THIS purchase order. On the edit path that
 *  is not the raw balance — a PO's own existing lines are added back, or a PO
 *  could never be edited without appearing to double-order itself. */
function assertPrCanTakeAnotherPo(
  pr: { code: string; qty: number },
  balance: { orderedQty: number; balanceQty: number; balanceClosed: boolean },
): void {
  if (balance.balanceClosed) {
    throw new ConflictError(
      `PR ${pr.code} is Short Closed. Nothing more can be ordered against it.`,
    );
  }
  if (balance.balanceQty <= 0) {
    throw new ConflictError(
      `PR ${pr.code} has no Pending Qty (${balance.orderedQty} of ${pr.qty} already on a PO).`,
    );
  }
}

/** Cap what this PO may take from one PR at that PR's remaining balance. No
 *  tolerance: over-ordering is how a request for 100 quietly becomes 190.
 *  `lineCount` is how many lines of THIS purchase order draw on the PR, so a
 *  buyer who split one PR across two lines is told about both. */
function assertPrQtyWithinBalance(
  pr: { code: string },
  balanceQty: number,
  askedQty: number,
  lineCount: number,
): void {
  // 3 places — decimal quantities (0172) must not trip on 0.1 + 0.2 drift.
  if (Math.round(askedQty * 1000) / 1000 > balanceQty) {
    const onLines = lineCount > 1 ? ` (across ${lineCount} lines)` : '';
    throw new ValidationError(
      `Qty (${askedQty})${onLines} cannot be more than Pending Qty (${balanceQty}) on PR ${pr.code}.`,
    );
  }
}

/** The PR's legacy header link, written ONLY the first time.
 *
 *  `purchase_requests.po_id` holds ONE purchase order, so on a PR covered by
 *  several it can only ever be a pointer to the FIRST — which is what the older
 *  screens that still read it expect. Overwriting it with each new PO would
 *  silently lose the earlier link. The real, complete link is per line:
 *  `purchase_order_lines.source_pr_id` (0103, and deprecated-as-source-of-truth
 *  in the shared contract).
 *
 *  Expressed as COALESCE in SQL rather than an if in TypeScript so it is decided
 *  by the database at write time, on the row's actual current value. */
function firstPoStamp(poId: string): {
  poId: SQL;
  poCreatedAt: SQL;
} {
  return {
    poId: sql`coalesce(${purchaseRequests.poId}, ${poId}::uuid)`,
    poCreatedAt: sql`coalesce(${purchaseRequests.poCreatedAt}, now())`,
  };
}

/**
 * The same quantity cap as the create paths, for the PO EDIT path.
 *
 * Editing a purchase order can add a line against a PR, or raise an existing
 * line's quantity, and until now nothing checked either — so the cap the create
 * paths enforce could be walked straight around by saving the PO and then
 * editing it.
 *
 * The arithmetic has one wrinkle the create paths do not. This PO's own live
 * lines are ALREADY counted in the PR's ordered quantity, so they have to be
 * added back before asking "is there room?" — otherwise editing a line of 10 up
 * to 12 would be measured as 22 against a balance of 10 and wrongly refused.
 * What each PR must accommodate is this PO's FINAL total for it, not its
 * increment.
 *
 * Checks run only where the payload asks for MORE than this PO already holds
 * against that PR. A neutral edit (fixing an item name) or a reduction must
 * never be blocked — including on a PR whose balance was short-closed after
 * this PO was raised, where the quantity already ordered is legitimately still
 * on this document.
 */
async function assertLinesWithinPrBalances(
  tx: DbTransaction,
  companyId: string,
  po: { id: string; status: string },
  inputLines: PurchaseOrderLineInput[],
): Promise<void> {
  const askedByPr = new Map<string, number>();
  const lineCountByPr = new Map<string, number>();
  for (const l of inputLines) {
    if (!l.sourcePrId) continue;
    askedByPr.set(l.sourcePrId, (askedByPr.get(l.sourcePrId) ?? 0) + l.qty);
    lineCountByPr.set(l.sourcePrId, (lineCountByPr.get(l.sourcePrId) ?? 0) + 1);
  }
  const prIds = [...askedByPr.keys()];
  if (prIds.length === 0) return;

  const prRows = await tx
    .select()
    .from(purchaseRequests)
    .where(
      and(
        inArray(purchaseRequests.id, prIds),
        // Company filter, not decoration: a PR id from another company must not
        // be linkable, so it is treated as not found.
        eq(purchaseRequests.companyId, companyId),
        isNull(purchaseRequests.deletedAt),
      ),
    )
    // S5 — lock the PRs (id order: no deadlock) before their balance is read.
    .orderBy(asc(purchaseRequests.id))
    .for('update');
  const prById = new Map(prRows.map((r) => [r.id, r]));
  for (const prId of prIds) {
    if (!prById.has(prId))
      throw new NotFoundError('PR not found. It may have been moved to Trash.');
  }

  // What THIS purchase order already contributes to each PR's ordered quantity.
  // A cancelled PO contributes nothing (its lines are excluded from the ordered
  // sum), so nothing is added back for one.
  const mineByPr = new Map<string, number>();
  if (po.status !== 'cancelled') {
    const mine = await tx
      .select({ sourcePrId: purchaseOrderLines.sourcePrId, qty: purchaseOrderLines.qty })
      .from(purchaseOrderLines)
      .where(
        and(
          eq(purchaseOrderLines.purchaseOrderId, po.id),
          inArray(purchaseOrderLines.sourcePrId, prIds),
          isNull(purchaseOrderLines.deletedAt),
        ),
      );
    for (const l of mine) {
      if (!l.sourcePrId) continue;
      mineByPr.set(l.sourcePrId, (mineByPr.get(l.sourcePrId) ?? 0) + l.qty);
    }
  }

  // One round trip for every PR on the form — not one per PR.
  const balances = await loadPrBalances(tx, prRows);
  const switches = await readApprovalSwitches(tx, companyId);
  for (const pr of prRows) {
    if (pr.status === 'cancelled') {
      throw new ConflictError(`Cannot create a PO from PR ${pr.code}: it is Cancelled.`);
    }
    const balance = balances.get(pr.id)!;
    const mine = mineByPr.get(pr.id) ?? 0;
    const asked = askedByPr.get(pr.id) ?? 0;
    // Neutral or a reduction — nothing new is being taken, so nothing to refuse.
    if (asked <= mine) continue;
    // ADR-189 review — taking MORE from a PR on edit is a conversion too.
    assertPrConvertible(pr, switches);
    // Everything below is measured EXCLUDING this PO's own lines, so the
    // refusals read the same way they do on the create paths.
    assertPrCanTakeAnotherPo(pr, {
      orderedQty: balance.orderedQty - mine,
      balanceQty: balance.balanceQty + mine,
      balanceClosed: balance.balanceClosed,
    });
    assertPrQtyWithinBalance(pr, balance.balanceQty + mine, asked, lineCountByPr.get(pr.id) ?? 0);
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────

async function assertVendorExists(
  tx: DbTransaction,
  vendorId: string,
  companyId: string,
  /** The PO's current vendor on an edit — an inactive vendor is refused only
   *  when it is being newly linked (A10 inactive-master rule). */
  keepVendorId?: string | null,
): Promise<void> {
  await assertActiveParty(tx, 'vendor', vendorId, companyId, keepVendorId);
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

/** ADR-195: Party Supplied Material is the CUSTOMER's own material — never
 *  bought on a Purchase Order. Reject any PO line that resolves to such an item,
 *  whether it was picked by itemId or matched by code. Reads the item type's
 *  `partyOwned` flag (ITEM_TYPE_RULES) so a future party-owned type is covered
 *  without touching this guard. Called on both create and update after the line
 *  items have been resolved to their master ids. */
async function assertNoPartyMaterialLines(
  tx: DbTransaction,
  itemIds: Array<string | null | undefined>,
  companyId: string,
): Promise<void> {
  const unique = Array.from(new Set(itemIds.filter((x): x is string => Boolean(x))));
  if (unique.length === 0) return;
  const rows = await tx
    .select({ code: items.code, itemType: items.itemType })
    .from(items)
    .where(and(eq(items.companyId, companyId), inArray(items.id, unique), isNull(items.deletedAt)));
  const offending = rows.find((r) => ITEM_TYPE_RULES[r.itemType as ItemType]?.partyOwned);
  if (offending) {
    throw new ValidationError(
      `${offending.code} is Party Supplied Material (the customer's own material) and cannot be bought on a Purchase Order. Remove it from the PO.`,
    );
  }
}

/** ADR-217 — a PO line may name the non-conformance it answers instead of a
 *  Purchase Request. The NC must be THIS company's and still live: an id from
 *  another company must not be linkable, so it is treated as not found — the
 *  same rule, and the same wording shape, as the PR guard on the create path.
 *
 *  No quantity cap is applied, deliberately: what a return sends back is the
 *  NC's own rejected qty, and the NC — unlike a PR — is not a balance several
 *  purchase orders draw down. The one-order-per-NC rule lives on the NC row
 *  (`replacement_po_id` + its partial unique index), not here. */
async function assertNcIdsExist(
  tx: DbTransaction,
  ncIds: readonly string[],
  companyId: string,
): Promise<void> {
  const unique = Array.from(new Set(ncIds));
  if (unique.length === 0) return;
  const rows = await tx
    .select({ id: ncRegister.id })
    .from(ncRegister)
    .where(
      and(
        eq(ncRegister.companyId, companyId),
        inArray(ncRegister.id, unique),
        isNull(ncRegister.deletedAt),
      ),
    );
  if (rows.length !== unique.length) {
    throw new NotFoundError('NC not found. It may have been moved to Trash.');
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
  line: PurchaseOrderLineInput,
  resolved: Map<string, string>,
): { itemId: string | null; itemCodeText: string | null } {
  if (line.itemId) {
    return { itemId: line.itemId, itemCodeText: null };
  }
  const code = line.itemCodeText?.trim();
  if (!code) {
    throw new ValidationError('Item Code is required.');
  }
  const found = resolved.get(code);
  return found ? { itemId: found, itemCodeText: null } : { itemId: null, itemCodeText: code };
}

function assignLineNos(lines: PurchaseOrderLineInput[], startFrom: number): number[] {
  const provided = lines.filter((l) => l.lineNo !== undefined);
  if (provided.length > 0 && provided.length !== lines.length) {
    throw new ValidationError('Ln is required on every row, or leave all blank.');
  }
  if (provided.length === 0) {
    return lines.map((_, i) => startFrom + i);
  }
  const seen = new Set<number>();
  const out: number[] = [];
  for (const l of lines) {
    const n = l.lineNo!;
    if (seen.has(n)) {
      throw new ValidationError(`Ln ${n} is used twice. Each row needs its own Ln.`);
    }
    seen.add(n);
    out.push(n);
  }
  return out;
}

function rateToString(input: PurchaseOrderLineInput): string {
  return (input.rate ?? 0).toFixed(2);
}

function pctToString(p: number): string {
  return p.toFixed(2);
}

/** Header money roll-up — mirror of the PO form's `_poUpdateTotal()` preview
 *  (purchase-order-form.tsx L118-135) and the invoices header. Returns 2dp
 *  numeric strings ready for the DB:
 *    subtotal   = Σ(qty × rate)
 *    taxAmount  = subtotal × (sgstPct + cgstPct + igstPct) / 100
 *    totalAmount = subtotal + taxAmount
 *  Internal roll-up only — NOT the legal CGST/SGST/IGST split (out of scope).
 *  Rounds subtotal and taxAmount to 2dp first, matching migration 0078's
 *  backfill so create/update and the backfill agree to the paisa. */
function computePoTotals(
  lines: Array<{ qty: number; rate: string | number }>,
  sgstPct: number,
  cgstPct: number,
  igstPct: number,
): { subtotal: string; taxAmount: string; totalAmount: string } {
  const rawSubtotal = lines.reduce((s, l) => s + Number(l.qty) * Number(l.rate), 0);
  const subtotal = Number(rawSubtotal.toFixed(2));
  const taxAmount = Number(((subtotal * (sgstPct + cgstPct + igstPct)) / 100).toFixed(2));
  const totalAmount = subtotal + taxAmount;
  return {
    subtotal: subtotal.toFixed(2),
    taxAmount: taxAmount.toFixed(2),
    totalAmount: totalAmount.toFixed(2),
  };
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

// Money-hiding for L1 Viewers (ADR: "Can See Price"). When the caller may not
// see prices on Purchase Orders, the rupee amounts are nulled before they
// leave the server — lists, detail, prints and exports all build from these,
// so nulling here hides money everywhere at once. GST percentages are kept:
// they are not the confidential figures and revealing them alone is harmless.
function hidePoHeaderMoney<
  T extends {
    subtotal: number | null;
    taxAmount: number | null;
    totalAmount: number | null;
    sgstPct: string | null;
    cgstPct: string | null;
    igstPct: string | null;
  },
>(h: T): T {
  return {
    ...h,
    // Also STATE it: the reader must not have to infer 'hidden' from the nulls.
    priceVisible: false,
    subtotal: null,
    taxAmount: null,
    totalAmount: null,
    sgstPct: null,
    cgstPct: null,
    igstPct: null,
  };
}

function hidePoLineMoney<T extends { rate: string | null }>(l: T): T {
  return { ...l, rate: null };
}

/** Escape the ILIKE metacharacters in a user's search term. Without this a
 *  user typing "50%" or "a_b" in the Purchase Order search box gets a wildcard
 *  pattern instead of a literal search. The SQL side must pair it with an
 *  ESCAPE '\' clause on every ILIKE, or the escapes match literally.
 *  Deliberately a local copy of the sales-orders helper rather than an export
 *  across modules: it is three lines, and the two lists must be free to change
 *  their own search behaviour without dragging the other one with them. */
function escapeLikeTerm(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

// ADR-189 — the company's approval switches (approval_config). A company with
// no row takes the column defaults, which are ON: approval is the safe default,
// switched off deliberately on the Approval Configuration screen. Read inside
// the caller's transaction.
async function readApprovalSwitches(
  tx: DbTransaction,
  companyId: string,
): Promise<{ poApproval: boolean; prApproval: boolean }> {
  const rows = await tx
    .select({ poApproval: approvalConfig.poApproval, prApproval: approvalConfig.prApproval })
    .from(approvalConfig)
    .where(and(eq(approvalConfig.companyId, companyId), isNull(approvalConfig.deletedAt)))
    .limit(1);
  return { poApproval: rows[0]?.poApproval ?? true, prApproval: rows[0]?.prApproval ?? true };
}

/** ADR-189 — only an approved PR may become a PO while PR approval is on.
 *  A PR the SYSTEM raised from a job-card op (outsourced routing: pr_type
 *  'jw_osp' / source_jc_op_id) is exempt: nobody asked for it by hand, and the
 *  PO raised from it still goes through PO approval. */
function assertPrConvertible(
  pr: { code: string; status: string; prType?: string | null; sourceJcOpId?: string | null },
  switches: { prApproval: boolean },
): void {
  if (pr.status === 'cancelled') {
    throw new ConflictError(`Cannot create a PO from PR ${pr.code}: it is Cancelled.`);
  }
  const machineRaised = pr.prType === 'jw_osp' || Boolean(pr.sourceJcOpId);
  if (switches.prApproval && pr.status === 'open' && !machineRaised) {
    throw new ConflictError(
      `Cannot create a PO from PR ${pr.code}: it is not approved yet. Approve the PR first.`,
    );
  }
}

export async function listPurchaseOrders(
  input: ListPurchaseOrdersQuery,
  user: AuthContext,
): Promise<ListPurchaseOrdersResponse> {
  const companyId = requireCompany(user);
  const showMoney = await canSeeFormPrice(user, 'po_create');
  return withUserContext(user, async (tx) => {
    // Search covers every field the PO list card actually shows — the header
    // cells (PO code, PR code, vendor code and the resolved vendor name the
    // card falls back from), the PO date and the two badges (status, PO type).
    // It also reaches the lines via EXISTS. The PO list card has no
    // expand-to-lines, so item code / item name are NOT visible on this screen;
    // they are searched anyway because users look an order up by the part it is
    // for. One matching line surfaces its whole order.
    // Deliberately NOT searched: remarks, approval remarks, rejection reason,
    // due date — none are on the card. And no money or quantity column
    // (subtotal, tax_amount, total_amount, rate, qty, received_qty): this
    // module hides money behind `canSeeFormPrice`, so letting a search match on
    // an amount would tell a user who may not see prices that a given value
    // exists. Money must never be searchable here.
    const term = input.search ? `%${escapeLikeTerm(input.search)}%` : null;
    const searchFrag = term
      ? sql`AND (
          po.code ILIKE ${term} ESCAPE '\\'
          OR po.pr_code_text ILIKE ${term} ESCAPE '\\'
          OR po.vendor_code_text ILIKE ${term} ESCAPE '\\'
          -- The card renders vendorName ?? vendorCodeText; v is the vendors
          -- join already in the SELECT below, so the name is matched too.
          OR v.name ILIKE ${term} ESCAPE '\\'
          OR v.code ILIKE ${term} ESCAPE '\\'
          OR po.status::text ILIKE ${term} ESCAPE '\\'
          OR po.po_type::text ILIKE ${term} ESCAPE '\\'
          OR po.po_date::text ILIKE ${term} ESCAPE '\\'
          OR EXISTS (
            SELECT 1
            FROM public.purchase_order_lines pol
            LEFT JOIN public.items it ON it.id = pol.item_id AND it.deleted_at IS NULL
            WHERE pol.purchase_order_id = po.id
              AND pol.deleted_at IS NULL
              AND (
                -- Item code and name are matched on BOTH the text the line
                -- stored and the live master row: an item renamed after the PO
                -- was raised keeps the old text on the line, and users search
                -- either one.
                pol.item_code_text ILIKE ${term} ESCAPE '\\'
                OR it.code ILIKE ${term} ESCAPE '\\'
                OR pol.item_name ILIKE ${term} ESCAPE '\\'
                OR it.name ILIKE ${term} ESCAPE '\\'
              )
          )
        )`
      : sql``;
    const statusFrag = input.status ? sql`AND po.status = ${input.status}::po_status` : sql``;
    const typeFrag = input.poType ? sql`AND po.po_type = ${input.poType}::po_type` : sql``;
    const vendorFrag = input.vendorId ? sql`AND po.vendor_id = ${input.vendorId}::uuid` : sql``;
    const fromFrag = input.fromDate ? sql`AND po.po_date >= ${input.fromDate}::date` : sql``;
    const toFrag = input.toDate ? sql`AND po.po_date <= ${input.toDate}::date` : sql``;
    // ADR-190 addendum — `?jobWorkOrderId=`: only the job-work / service POs
    // that carry work for that JWSO. A PO line reaches the JWSO through the JC
    // op it sends out (pol.source_jc_op_id, or the source PR's
    // source_jc_op_id) → jc_ops.job_card_id → job_cards.source_jw_line_id →
    // job_work_order_lines.job_work_order_id. There is no direct PO → JWSO link.
    const jwFrag = input.jobWorkOrderId
      ? sql`AND po.po_type IN ('job_work', 'service')
          AND EXISTS (
            SELECT 1
            FROM public.purchase_order_lines jpol
            LEFT JOIN public.purchase_requests jpr
              ON jpr.id = jpol.source_pr_id AND jpr.deleted_at IS NULL
            JOIN public.jc_ops jop
              ON jop.id = COALESCE(jpol.source_jc_op_id, jpr.source_jc_op_id)
            JOIN public.job_cards jjc ON jjc.id = jop.job_card_id AND jjc.deleted_at IS NULL
            JOIN public.job_work_order_lines jjwl
              ON jjwl.id = jjc.source_jw_line_id AND jjwl.deleted_at IS NULL
            WHERE jpol.purchase_order_id = po.id
              AND jpol.deleted_at IS NULL
              AND jjwl.job_work_order_id = ${input.jobWorkOrderId}::uuid
          )`
      : sql``;
    // Per-PO line totals (Qty / Received / Pending). One row per PO, so the
    // count query can join it too without changing the count — it must, since
    // Sort & Filter can filter on those three figures.
    const lineAggJoin = sql`LEFT JOIN (
        SELECT purchase_order_id,
               COUNT(*) AS line_count,
               SUM(qty) AS total_qty,
               SUM(received_qty) AS received_qty,
               SUM(GREATEST(0, qty - COALESCE(received_qty, 0))) AS pending_qty
        FROM public.purchase_order_lines
        WHERE deleted_at IS NULL
        GROUP BY purchase_order_id
      ) line_agg ON line_agg.purchase_order_id = po.id`;
    // Sort & Filter (ADR-200): the screen's column filters + sort, through the
    // list's own field whitelist (sf-columns.ts). Applied to list AND count;
    // Value is sortable / filterable only by a user who may see PO prices.
    const sf = readSf(input.sf);
    const sfFrag = sfWhere(PO_SF_COLUMNS, sf, { canSeePrice: showMoney });
    // The count needs the line totals only when a ▾ filter reads them — an
    // unfiltered count must not aggregate every PO line a second time.
    const countLineAgg = sf && sf.filters.length > 0 ? lineAggJoin : sql``;
    const orderBy = sfOrderBy(PO_SF_COLUMNS, sf, sql`po.po_date DESC, po.code DESC`, {
      canSeePrice: showMoney,
    });

    const result = await tx.execute(sql`
      SELECT
        po.id, po.company_id AS "companyId", po.code,
        po.po_date AS "poDate", po.po_type AS "poType",
        po.vendor_id AS "vendorId", po.vendor_code_text AS "vendorCodeText",
        po.status,
        po.due_date AS "dueDate", po.tax_type AS "taxType",
        po.sgst_pct::text AS "sgstPct",
        po.cgst_pct::text AS "cgstPct",
        po.igst_pct::text AS "igstPct",
        po.subtotal::text AS "subtotal",
        po.tax_amount::text AS "taxAmount",
        po.total_amount::text AS "totalAmount",
        po.pr_code_text AS "prCodeText",
        po.approved_by AS "approvedBy", po.approved_at AS "approvedAt",
        po.approval_remarks AS "approvalRemarks",
        po.rejected_by AS "rejectedBy", po.rejected_at AS "rejectedAt",
        po.rejection_reason AS "rejectionReason", po.remarks,
        po.short_closed_at AS "shortClosedAt", po.short_closed_by AS "shortClosedBy",
        po.short_close_reason AS "shortCloseReason",
        po.created_at AS "createdAt", po.created_by AS "createdBy",
        po.updated_at AS "updatedAt", po.updated_by AS "updatedBy",
        po.deleted_at AS "deletedAt",
        v.name AS "vendorName",
        v.code AS "vendorCode",
        cu.full_name AS "createdByName",
        COALESCE(line_agg.line_count, 0)::int  AS "lineCount",
        COALESCE(line_agg.total_qty, 0)::float8   AS "totalQty",
        COALESCE(line_agg.received_qty, 0)::float8 AS "receivedQty",
        -- ADR-189 — the one Pending rule (lib/po-pending.ts): per line, clamped,
        -- and nothing once the PO is closed / short-closed / cancelled.
        (CASE WHEN po.status IN ('draft', 'open', 'partial', 'qc_pending')
              THEN COALESCE(line_agg.pending_qty, 0) ELSE 0 END)::float8 AS "pendingQty",
        COALESCE(dc_agg.sent_qty, 0)::float8      AS "dcSentQty",
        nc_agg.code AS "sourceNcCode"
      FROM public.purchase_orders po
      LEFT JOIN public.vendors v ON v.id = po.vendor_id AND v.deleted_at IS NULL
      LEFT JOIN public.users cu ON cu.id = po.created_by
      ${lineAggJoin}
      -- What has already gone OUT against this PO's lines — the ONE sent
      -- figure (OSP DCs + JW DC Outwards, lib/po-line-sent.ts) the per-line
      -- sendable check uses — so the +New DC picker can drop a PO whose lines
      -- are all fully sent without asking the sendable route per PO.
      -- One GROUP BY over the two challan line tables, joined once (not a
      -- correlated sum per PO line).
      LEFT JOIN (
        SELECT pl.purchase_order_id, SUM(ls.sent) AS sent_qty
        FROM ${poLineSentGroupedSql(companyId)} ls
        JOIN public.purchase_order_lines pl
          ON pl.id = ls.purchase_order_line_id AND pl.deleted_at IS NULL
        GROUP BY pl.purchase_order_id
      ) dc_agg ON dc_agg.purchase_order_id = po.id
      -- ADR-219 — the deviation this ORDER answers, when it is the zero-value
      -- replacement a return to vendor raised. Header grain so +New DC can
      -- leave a replacement order out of the "parts going out" picker from the
      -- list alone, instead of asking per PO for the 200 rows it offers.
      -- A replacement order has exactly one line, so LIMIT 1 is the whole
      -- answer; the ORDER BY is what keeps it the SAME line on the day someone
      -- types a second one onto that order.
      LEFT JOIN LATERAL (
        SELECT nc.code
        FROM public.purchase_order_lines pol
        JOIN public.nc_register nc
          ON nc.id = pol.source_nc_id
          AND nc.company_id = ${companyId}::uuid
          AND nc.deleted_at IS NULL
        WHERE pol.purchase_order_id = po.id
          AND pol.deleted_at IS NULL
          -- ...and nothing else on this order is sendable. Without this, an
          -- order carrying ONE deviation line beside ordinary ones would be
          -- dropped from the +New DC picker wholesale, hiding lines that CAN
          -- go out. Over-excluding is the one direction this change must not
          -- fail in: a replacement order wrongly offered only repeats today's
          -- dead end, while a working order wrongly hidden stops real work.
          -- No form posts source_nc_id today (only createReplacementPoForNc
          -- sets it, and it writes exactly one line), so this guards a shape
          -- the UI cannot yet produce rather than one seen in the data.
          AND NOT EXISTS (
            SELECT 1 FROM public.purchase_order_lines other
             WHERE other.purchase_order_id = po.id
               AND other.deleted_at IS NULL
               AND other.source_nc_id IS NULL
          )
        ORDER BY pol.line_no
        LIMIT 1
      ) nc_agg ON TRUE
      WHERE po.company_id = ${companyId}::uuid
        AND po.deleted_at IS NULL
        ${searchFrag}
        ${statusFrag}
        ${typeFrag}
        ${vendorFrag}
        ${fromFrag}
        ${toFrag}
        ${jwFrag}
        ${sfFrag}
      ORDER BY ${orderBy}
      LIMIT ${input.limit} OFFSET ${input.offset}
    `);

    // Total = exactly the rows the query above returns without its LIMIT: same
    // FROM, same vendor join, the SAME fragment objects. It used to be a
    // Drizzle count() that skipped the search and the dates, so the header
    // counted every PO in the company while the list showed the one that
    // matched. A Drizzle count on purchase_orders alone cannot express this
    // predicate (it reads v.name and the lines via EXISTS), so the count is
    // raw SQL too and the predicate stays defined once, used twice. The
    // line_agg join is one row per PO and cannot change the count; it is here
    // because Sort & Filter may filter on the line totals.
    const totalRows = await tx.execute(sql`
      SELECT COUNT(*)::int AS total
      FROM public.purchase_orders po
      LEFT JOIN public.vendors v ON v.id = po.vendor_id AND v.deleted_at IS NULL
      ${countLineAgg}
      WHERE po.company_id = ${companyId}::uuid
        AND po.deleted_at IS NULL
        ${searchFrag}
        ${statusFrag}
        ${typeFrag}
        ${vendorFrag}
        ${fromFrag}
        ${toFrag}
        ${jwFrag}
        ${sfFrag}
    `);
    const total = Number(
      (totalRows as unknown as Array<Record<string, unknown>>)[0]?.['total'] ?? 0,
    );

    const mapped = (result as unknown as Array<Record<string, unknown>>).map(toListItem);
    const rowsList = showMoney ? mapped : mapped.map(hidePoHeaderMoney);
    return { items: rowsList, total, limit: input.limit, offset: input.offset };
  });
}

function toListItem(r: Record<string, unknown>): PurchaseOrderListItem {
  return {
    id: r['id'] as string,
    companyId: r['companyId'] as string,
    code: r['code'] as string,
    poDate: dateLike(r['poDate']),
    poType: r['poType'] as PurchaseOrder['poType'],
    vendorId: (r['vendorId'] as string | null) ?? null,
    vendorCodeText: (r['vendorCodeText'] as string | null) ?? null,
    status: r['status'] as PurchaseOrder['status'],
    dueDate: maybeDateLike(r['dueDate']),
    taxType: (r['taxType'] as PurchaseOrder['taxType'] | undefined) ?? null,
    sgstPct: r['sgstPct'] as string,
    cgstPct: r['cgstPct'] as string,
    igstPct: r['igstPct'] as string,
    subtotal: Number(r['subtotal'] ?? 0),
    taxAmount: Number(r['taxAmount'] ?? 0),
    totalAmount: Number(r['totalAmount'] ?? 0),
    prCodeText: (r['prCodeText'] as string | null) ?? null,
    approvedBy: (r['approvedBy'] as string | null) ?? null,
    approvedAt: maybeTsLike(r['approvedAt']),
    approvalRemarks: (r['approvalRemarks'] as string | null) ?? null,
    rejectedBy: (r['rejectedBy'] as string | null) ?? null,
    rejectedAt: maybeTsLike(r['rejectedAt']),
    rejectionReason: (r['rejectionReason'] as string | null) ?? null,
    shortClosedAt: maybeTsLike(r['shortClosedAt']),
    shortClosedBy: (r['shortClosedBy'] as string | null) ?? null,
    shortCloseReason: (r['shortCloseReason'] as string | null) ?? null,
    remarks: (r['remarks'] as string | null) ?? null,
    createdAt: tsLike(r['createdAt']),
    createdBy: r['createdBy'] as string,
    createdByName: (r['createdByName'] as string | null) ?? null,
    updatedAt: tsLike(r['updatedAt']),
    updatedBy: r['updatedBy'] as string,
    deletedAt: maybeTsLike(r['deletedAt']),
    vendorName: (r['vendorName'] as string | null) ?? null,
    vendorCode: (r['vendorCode'] as string | null) ?? null,
    lineCount: Number(r['lineCount'] ?? 0),
    totalQty: Number(r['totalQty'] ?? 0),
    receivedQty: Number(r['receivedQty'] ?? 0),
    pendingQty: Number(r['pendingQty'] ?? 0),
    dcSentQty: Number(r['dcSentQty'] ?? 0),
    // ADR-219 — deliberately NOT registered in sf-columns.ts: the ▾ filters
    // run against the COUNT query too, and that query joins only v and
    // line_agg. Offering a filter on this column would make the count query
    // reference a lateral it does not have. dcSentQty is left out for the
    // same reason.
    sourceNcCode: (r['sourceNcCode'] as string | null) ?? null,
  };
}

export async function getPurchaseOrder(
  id: string,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  const companyId = requireCompany(user);
  const showMoney = await canSeeFormPrice(user, 'po_create');
  return withUserContext(user, async (tx) => {
    const headerRows = await tx
      .select({ row: purchaseOrders, vendorName: vendors.name, vendorCode: vendors.code })
      .from(purchaseOrders)
      .leftJoin(vendors, and(eq(vendors.id, purchaseOrders.vendorId), isNull(vendors.deletedAt)))
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.companyId, companyId),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    const headerRow = headerRows[0];
    if (!headerRow) throw new NotFoundError('PO not found. It may have been moved to Trash.');

    const lineRows = await tx
      .select({
        row: purchaseOrderLines,
        itemCode: items.code,
        // The customer's drawing revision for THIS line, off the SO line it was
        // raised against; for an OSP line raised off a JWSO-sourced job card
        // there is no SO line, so the job-work line the card came from is the
        // fallback (ADR-177 -- a card has one source, never both). Cast to
        // text because the contract types it as a string and the column is
        // only text on a database that has had migration 0119; without the
        // cast a pre-0119 database would hand the UI a number wearing a string
        // type. Never items.revision -- a different column about the item
        // master, which would print a plausible-looking wrong revision on the
        // vendor's copy of the PO.
        itemRevision: sql<
          string | null
        >`COALESCE(${salesOrderLines.revision}::text, ${jobWorkOrderLines.revision}::text)`,
        // The customer's own PO line number, off the SAME SO line the revision
        // came from. No COALESCE with the job-work fallback: a JW line belongs
        // to a job-work order, not to a customer PO, so it has no client PO
        // line number to offer -- an OSP line sourced that way stays null.
        clientPoLineNo: salesOrderLines.clientPoLineNo,
        // The item's unit off the master, for the printed UOM column. A PO line
        // stores none of its own; null on a hand-typed line with no item.
        uom: sql<string | null>`${items.uom}::text`,
        sourcePrCode: purchaseRequests.code,
        // ADR-219 — NC No. of the deviation this line answers, on the
        // zero-value replacement order a return to vendor raised. Same
        // join-the-code pattern as sourcePrCode above: the line stores a uuid
        // and no screen could render it, which is why +New DC could not tell a
        // replacement order from a working one.
        sourceNcCode: ncRegister.code,
      })
      .from(purchaseOrderLines)
      .leftJoin(items, and(eq(items.id, purchaseOrderLines.itemId), isNull(items.deletedAt)))
      // LEFT, never inner: a line typed by hand on the PO form has no SO behind
      // it and must still come back, with itemRevision null.
      .leftJoin(
        salesOrderLines,
        and(
          eq(salesOrderLines.id, purchaseOrderLines.sourceSoLineId),
          isNull(salesOrderLines.deletedAt),
        ),
      )
      // JWSO fallback: PO line -> the JC op the OSP PO was raised for -> its
      // job card -> the job-work line it was sourced from. Each hop is a
      // single-row FK, so nothing here can multiply the PO lines.
      .leftJoin(jcOps, and(eq(jcOps.id, purchaseOrderLines.sourceJcOpId), isNull(jcOps.deletedAt)))
      .leftJoin(jobCards, and(eq(jobCards.id, jcOps.jobCardId), isNull(jobCards.deletedAt)))
      .leftJoin(
        jobWorkOrderLines,
        and(eq(jobWorkOrderLines.id, jobCards.sourceJwLineId), isNull(jobWorkOrderLines.deletedAt)),
      )
      // Same join-the-code pattern as items above: the line stores a uuid, the
      // reader needs the PR number it can actually read.
      .leftJoin(
        purchaseRequests,
        and(
          eq(purchaseRequests.id, purchaseOrderLines.sourcePrId),
          isNull(purchaseRequests.deletedAt),
        ),
      )
      // ADR-219 — the NC behind a replacement line, joined exactly like the PR
      // above. LEFT and single-row (source_nc_id is one FK), so an ordinary
      // line comes back untouched with sourceNcCode null.
      .leftJoin(
        ncRegister,
        and(eq(ncRegister.id, purchaseOrderLines.sourceNcId), isNull(ncRegister.deletedAt)),
      )
      .where(and(eq(purchaseOrderLines.purchaseOrderId, id), isNull(purchaseOrderLines.deletedAt)))
      .orderBy(asc(purchaseOrderLines.lineNo));

    // The SO behind this PO, through the first line that carries one. A
    // Planning-raised PO (OSP/job-work PR off a Job Card) stamps
    // source_so_line_id on every line; a hand-raised PO has none, and stays null.
    const soLineId = lineRows.find((r) => r.row.sourceSoLineId)?.row.sourceSoLineId ?? null;
    let soCode: string | null = null;
    let soInternalNo: string | null = null;
    let soLineNo: number | null = null;
    if (soLineId) {
      const soRows = await tx
        .select({
          code: salesOrders.code,
          internalSoNo: salesOrders.internalSoNo,
          lineNo: salesOrderLines.lineNo,
        })
        .from(salesOrderLines)
        .innerJoin(salesOrders, eq(salesOrders.id, salesOrderLines.salesOrderId))
        .where(and(eq(salesOrderLines.id, soLineId), isNull(salesOrderLines.deletedAt)))
        .limit(1);
      soCode = soRows[0]?.code ?? null;
      soLineNo = soRows[0]?.lineNo ?? null;
      soInternalNo = soRows[0]?.internalSoNo ?? null;
    }

    const header = toPurchaseOrder(headerRow.row);
    const lines = lineRows.map((r) =>
      toPurchaseOrderLine(
        r.row,
        r.itemCode,
        r.sourcePrCode,
        r.itemRevision,
        r.clientPoLineNo,
        r.uom,
        r.sourceNcCode,
      ),
    );
    return {
      ...(showMoney ? header : hidePoHeaderMoney(header)),
      vendorName: headerRow.vendorName,
      vendorCode: headerRow.vendorCode,
      soCode,
      soInternalNo,
      soLineNo,
      lines: showMoney ? lines : lines.map(hidePoLineMoney),
    };
  });
}

function toPurchaseOrder(row: typeof purchaseOrders.$inferSelect): PurchaseOrder {
  return {
    id: row.id,
    companyId: row.companyId,
    code: row.code,
    poDate: row.poDate,
    poType: row.poType,
    vendorId: row.vendorId,
    vendorCodeText: row.vendorCodeText,
    status: row.status,
    dueDate: row.dueDate,
    taxType: row.taxType,
    sgstPct: row.sgstPct,
    cgstPct: row.cgstPct,
    igstPct: row.igstPct,
    subtotal: Number(row.subtotal),
    taxAmount: Number(row.taxAmount),
    totalAmount: Number(row.totalAmount),
    prCodeText: row.prCodeText,
    approvedBy: row.approvedBy,
    approvedAt: maybeTsLike(row.approvedAt),
    approvalRemarks: row.approvalRemarks,
    rejectedBy: row.rejectedBy,
    rejectedAt: maybeTsLike(row.rejectedAt),
    rejectionReason: row.rejectionReason,
    shortClosedAt: maybeTsLike(row.shortClosedAt),
    shortClosedBy: row.shortClosedBy ?? null,
    shortCloseReason: row.shortCloseReason ?? null,
    remarks: row.remarks,
    // A bare purchase_orders row carries no join, so there is no creator NAME
    // to report here -- only the uuid in createdBy. The list and detail reads
    // join users.full_name for it; these write-back paths return null, which
    // the field already allows (see its note in packages/shared).
    createdByName: null,
    createdAt: tsLike(row.createdAt),
    createdBy: row.createdBy,
    updatedAt: tsLike(row.updatedAt),
    updatedBy: row.updatedBy,
    deletedAt: maybeTsLike(row.deletedAt),
  };
}

function toPurchaseOrderLine(
  row: typeof purchaseOrderLines.$inferSelect,
  itemCode: string | null = null,
  /** Live PR code joined from purchase_requests.code on source_pr_id — same
   *  join-the-code pattern as `itemCode`. Null when the line has no PR behind
   *  it, and on the write-back paths that return a freshly inserted row. */
  sourcePrCode: string | null = null,
  /** The customer's drawing revision joined from sales_order_lines.revision on
   *  source_so_line_id -- same join-the-value pattern again. Null when the line
   *  has no SO line behind it, and on the write-back paths that return a
   *  freshly inserted row without the join. */
  itemRevision: string | null = null,
  /** The customer's PO line number, joined from sales_order_lines.client_po_line_no
   *  on source_so_line_id -- the same join that supplies `itemRevision`. Null
   *  when the line has no SO line behind it (a hand-typed line, or an OSP line
   *  sourced from a job-work order), and on the write-back paths that return a
   *  freshly inserted row without the join. */
  clientPoLineNo: string | null = null,
  /** items.uom joined on item_id -- detail read only, null elsewhere. */
  uom: string | null = null,
  /** ADR-219 — NC No. joined from nc_register.code on source_nc_id. Null on
   *  every ordinary line, and on the write-back paths that return a freshly
   *  inserted row without the join (the id below still identifies it). */
  sourceNcCode: string | null = null,
): PurchaseOrderLine {
  return {
    id: row.id,
    companyId: row.companyId,
    purchaseOrderId: row.purchaseOrderId,
    lineNo: row.lineNo,
    itemId: row.itemId,
    itemCodeText: row.itemCodeText,
    itemCode,
    itemRevision,
    clientPoLineNo,
    uom,
    itemName: row.itemName,
    qty: row.qty,
    rate: row.rate,
    receivedQty: row.receivedQty,
    dueDate: row.dueDate,
    sourceSoLineId: row.sourceSoLineId,
    sourceJcOpId: row.sourceJcOpId,
    sourcePrId: row.sourcePrId,
    sourcePrCode,
    sourceNcId: row.sourceNcId,
    sourceNcCode,
    ramRemark: row.ramRemark,
    lineRemarks: row.lineRemarks,
    createdAt: tsLike(row.createdAt),
    createdBy: row.createdBy,
    updatedAt: tsLike(row.updatedAt),
    updatedBy: row.updatedBy,
    deletedAt: maybeTsLike(row.deletedAt),
  };
}

// ─── Writes ───────────────────────────────────────────────────────────────

/** Escape a literal string for use inside a RegExp. The series prefixes are
 *  constants today, so nothing here needs escaping — it is here so that a
 *  prefix gaining a '.' or '+' later cannot silently turn into a wildcard. */
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A code the CALLER typed, stored the way every other PO is stored: at a
 *  revision. `IN-MPO-00005` becomes `IN-MPO-00005/R1`; one that already carries
 *  a revision is kept exactly as typed. Without this a hand-numbered PO would
 *  be the only one in the system without a /R, and its first edit would jump it
 *  straight to /R2. */
function codeWithRevision(supplied: string): string {
  const { base, revision } = parseDocRevision(supplied);
  return withDocRevision(base, revision);
}

/** Next code in ONE purchase-order series — IN-MPO-##### for a material buy,
 *  IN-JWPO- for job work, IN-SPO- for a service, IN-OPO- for outsourcing
 *  (user, 2026-09-11). Used when the create payload omits a code
 *  (document-number override: blank = auto).
 *
 *  Each series counts on its own, so the scan is anchored to the EXACT prefix
 *  of the series being numbered. That anchoring is the point of the function:
 *  the legacy IN-PO- rows must not feed the IN-MPO- counter — they would hand a
 *  new material PO a number the old series already used, and vice versa — and a
 *  loose "ends with digits" match would pour all five series into one count.
 *
 *  The optional `/R<n>` tail is matched and then ignored, because the running
 *  number is the part in FRONT of it: IN-MPO-00005/R3 is still order 5. Miss
 *  that and the counter would skip every revised PO and re-issue its number.
 *
 *  A brand-new PO is born at revision 1 — IN-MPO-00006/R1. */
async function nextPoCode(tx: DbTransaction, companyId: string, poType: PoType): Promise<string> {
  // S2: queue behind any other save numbering a PO (see lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'purchase_orders');
  const prefix = poCodePrefix(poType);
  const rows = await tx
    .select({ code: purchaseOrders.code })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.companyId, companyId));
  const re = new RegExp(`^${escapeRe(prefix)}(\\d+)(?:\\/R\\d+)?$`, 'i');
  let max = 0;
  for (const r of rows) {
    const m = (r.code || '').trim().match(re);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return withDocRevision(`${prefix}${String(max + 1).padStart(5, '0')}`, 1);
}

/** ADR-217 — everything a replacement order needs from its non-conformance.
 *  Passed IN rather than re-read here: `disposeNcCascade` already holds this
 *  row under `SELECT … FOR UPDATE` and is mid-write on it, so a second read
 *  would be a second opinion on the same row. */
export interface NcForReplacementPo {
  id: string;
  code: string;
  itemId: string;
  itemCodeText: string;
  itemNameText: string | null;
  /** AFTER any partial-disposition split: the qty THIS NC row owns. */
  rejectedQty: string;
  replacementPoId: string | null;
  dispositionRemarks: string | null;
}

/**
 * ADR-217 — a return to vendor is an ordinary job-work order that happens to
 * cost nothing.
 *
 * Creates the zero-value `job_work` purchase order the rejected pieces go back
 * on, so the return challan and the vendor's replacement receipt hang off a
 * REAL purchase order like every other outsourcing movement — instead of the
 * pre-ADR-217 shape, where a return was the only material movement in the
 * system with no order behind it and two documents compensated by writing the
 * NC number into a column named `po_code_text`.
 *
 * Called ONLY from `disposeNcCascade`'s two `return_to_vendor` branches, inside
 * the transaction and the `FOR UPDATE` lock that function already holds on the
 * NC row (§20.1 one writer; §20.3 the check and the insert in one transaction).
 *
 * Numbering comes from `nextPoCode(…, 'job_work')` — the same function, and so
 * the same IN-JWPO-#####/R1 series under the same PO series lock, that
 * `createPurchaseOrderFromPr` numbers a hand-raised job-work PO with. The one
 * deliberate difference is the STATUS: that path opens a PO 'draft' while PO
 * approval is on, this one is always born 'open'. ADR-217 decided that
 * explicitly ("No approval step on the replacement order… there is no money in
 * it, so an approval gate is ceremony"), and a draft order would also stop the
 * store issuing the very challan the disposition just asked for.
 *
 * Returns null — WITHOUT failing the disposition — when the return cannot carry
 * an order: no resolvable source vendor, a source vendor since disabled, a
 * non-positive qty, or a party-supplied item (ADR-195). The NC then keeps
 * `replacement_po_id` null and the pre-ADR-217 challan path runs exactly as it
 * did before, which is also what every NC disposed before ADR-217 does.
 *
 * Idempotent: an NC that already names a replacement order gets THAT order
 * back, never a second one. The partial unique index
 * `nc_register_replacement_po_uq` (migration 0200) is the database backstop,
 * not the guard.
 */
export async function createReplacementPoForNc(
  tx: DbTransaction,
  companyId: string,
  nc: NcForReplacementPo,
  /** The NC's source vendor, exactly as `resolveNcSource` resolved it — never
   *  re-derived here, so the order and the return challan can never end up
   *  naming two different vendors. */
  vendorId: string | null,
  /** The disposition date, so the order is dated the day the decision was made. */
  poDate: string,
  user: AuthContext,
): Promise<{ id: string; code: string } | null> {
  // §20.1 — one replacement order per NC. Already has one (a re-run, or a row
  // that somehow arrives twice): hand back the order it already names.
  if (nc.replacementPoId) {
    const existing = await tx
      .select({ id: purchaseOrders.id, code: purchaseOrders.code })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, nc.replacementPoId),
          eq(purchaseOrders.companyId, companyId),
          // A trashed order is not an order. Without this the NC names a
          // document nobody can open, the challan silently reverts to the
          // pre-ADR-217 shape, and nothing can ever put it right: the NC is
          // `disposed`, so the disposition cannot run again.
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    // Found it: hand it back (§20.1, one order per NC). Gone: fall through and
    // raise a fresh one, overwriting the dangling pointer.
    if (existing[0]) return existing[0];
  }
  // No vendor to send it back to. The NC is still vendor-sourced (a GRN line, or
  // an outsource op) — `isVendorSourced` is true even when no vendor row
  // resolves — so the disposition stands; it just cannot carry an order.
  if (!vendorId) return null;
  const qty = roundQty(Number(nc.rejectedQty));
  // `purchase_order_lines_qty_positive` is a CHECK constraint. A non-positive
  // qty would take the whole disposition down with the line insert, so it
  // simply raises no order (nc_register_rejected_qty_positive means a stored NC
  // cannot have one, and disposeNcCascade refuses qty <= 0 before this).
  if (!(qty > 0)) return null;
  // A10 inactive-master rule: a disabled vendor must take no NEW link. A SKIP,
  // not a refusal — the disposition decision is QC's and must not be blocked by
  // the vendor master, and the challan path already refuses a disabled vendor at
  // DC time (createNcDc → assertActiveParty), which is where the user sees it.
  const vendorRows = await tx
    .select({ id: vendors.id, isActive: vendors.isActive })
    .from(vendors)
    .where(
      and(eq(vendors.id, vendorId), eq(vendors.companyId, companyId), isNull(vendors.deletedAt)),
    )
    .limit(1);
  if (!vendorRows[0]?.isActive) return null;

  const itemRows = await tx
    .select({ code: items.code, name: items.name, itemType: items.itemType })
    .from(items)
    .where(and(eq(items.id, nc.itemId), eq(items.companyId, companyId), isNull(items.deletedAt)))
    .limit(1);
  const item = itemRows[0];
  // ADR-195 — Party Supplied Material is the customer's own material and is
  // never bought on a purchase order. Sending it back is still a real movement,
  // so it keeps the pre-ADR-217 challan path rather than being refused.
  if (item && ITEM_TYPE_RULES[item.itemType as ItemType]?.partyOwned) return null;

  // S2 — number AND duplicate-check under the PO series lock nextPoCode takes,
  // exactly as the two hand paths do.
  const code = await nextPoCode(tx, companyId, 'job_work');
  const dup = await tx
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.companyId, companyId),
        eq(purchaseOrders.code, code),
        isNull(purchaseOrders.deletedAt),
      ),
    )
    .limit(1);
  if (dup.length > 0) {
    throw new ConflictError(`PO No. "${code}" already exists.`);
  }

  const insertedPos = await tx
    .insert(purchaseOrders)
    .values({
      companyId,
      code,
      poDate,
      poType: 'job_work',
      vendorId,
      // The vendor is a real master row (checked above), so there is nothing to
      // snapshot in the free-text column — same rule as every other path: a
      // real link beats carried text.
      vendorCodeText: null,
      // ADR-217 — ready to act on the moment it exists; see the note above.
      status: 'open',
      // No PR behind it, by design (ADR-217 §2): the NC is the document that
      // asked for it, and it is named on the line's source_nc_id. Raising a
      // zero-value PR alongside was considered and rejected — it would file a
      // purchase request for something nobody is buying into the buyer's queue,
      // once per rejection.
      prId: null,
      prCodeText: null,
      // Zero value: subtotal / tax_amount / total_amount keep their 0 defaults.
      remarks:
        `Return to vendor — ${nc.code} (zero value)` +
        (nc.dispositionRemarks?.trim() ? ` — ${nc.dispositionRemarks.trim()}` : ''),
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning({ id: purchaseOrders.id, code: purchaseOrders.code });
  const header = insertedPos[0];
  if (!header) throw new ValidationError('Could not raise the replacement order. Try again.');

  const lineValues = {
    companyId,
    purchaseOrderId: header.id,
    lineNo: 1,
    itemId: nc.itemId,
    // nc_register.item_id is NOT NULL, so the link is always there and the text
    // column stays empty (purchase_order_lines_item_one_of is satisfied by it).
    itemCodeText: null,
    itemName: item?.name ?? nc.itemNameText ?? nc.itemCodeText,
    qty,
    // ADR-217 — zero value. The rate stays editable: a vendor who charges for
    // the rework can be priced on this order without a second document.
    rate: '0.00',
    receivedQty: 0,
    // ADR-217 — the rejection is this line's reason for existing, in place of
    // the source_pr_id an ordinary line carries.
    sourceNcId: nc.id,
    // DELIBERATELY NOT source_jc_op_id / source_so_line_id, even on an NC that
    // has both. Those two links are what the outsourcing cascades count: an op
    // linked to a second PO line would have its sent / received quantities
    // counted twice (§20.1 one number, one writer), and an SO line would show
    // this zero-value order as fresh procurement against the customer's order.
    // The return's own ledger is nc_register.rtv_sent_qty / rtv_received_qty.
    lineRemarks: `Return to vendor — ${nc.code}`,
    createdBy: user.id,
    updatedBy: user.id,
  };
  // Decimal Qty is for KGS / MTR items; a NOS / SET item stays whole (0172).
  // disposeNcCascade already ran the same rule (qtyUomProblem) on this qty and
  // this item, so this cannot refuse what it let through.
  await assertLineQtysFitUom(tx, companyId, [lineValues]);
  await tx.insert(purchaseOrderLines).values(lineValues);

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Create,
      entity: 'PurchaseOrder',
      entityId: header.id,
      refId: header.code,
      qty,
      detail: `${header.code} [Return to Vendor] zero value — ${nc.code}, ${qty} pcs`,
    },
    companyId,
    user,
  );

  return { id: header.id, code: header.code };
}

/**
 * Creates a PO from the PO form — header + N lines, each line naming its own
 * Purchase Request.
 *
 * HISTORY: ADR-138/ADR-139 said "a PO is always raised against a PR", and the
 * only way to express that link was the header's single `pr_id` — so this
 * primitive was taken off HTTP entirely and the only client doors were
 * `createPurchaseOrderFromPr` (one PR) and `createPurchaseOrderFromPrBatch`
 * (many PRs). It survived as the fixture dozens of GRN / DC / approval tests
 * build a PO with.
 *
 * That invariant now lives at LINE level instead: `purchase_order_lines
 * .source_pr_id` (migration 0103) plus the shared contract's rule that at least
 * one line on a create must carry a `sourcePrId`. A PO can therefore cover
 * several PRs — one per line — and still never be PR-less, so the route is back
 * (`POST /purchase-orders`).
 *
 * Every distinct PR named by a line is loaded in the SAME transaction, guarded
 * exactly as the from-PR path guards its single PR (already-converted /
 * cancelled / wrong company), and stamped with poId + poCreatedAt +
 * status='po_created'. It is NOT re-vendored: unlike the batch path, this
 * leaves the source PR's own vendor alone.
 */
export async function createPurchaseOrder(
  input: CreatePurchaseOrderInput,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  // Raising a PO is the `entry` action — L2 Data Entry and up.
  await requireFormAccess(user, 'po_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    // ADR-189 — approval switches, read once for the whole create.
    const switches = await readApprovalSwitches(tx, companyId);
    // The PO type decides WHICH SERIES numbers this order, so it is resolved
    // before the code. Same expression (and same default) the insert below
    // writes to the po_type column — the two must never drift apart, or a PO
    // would be filed in one series and numbered in another.
    const headerType = input.header.poType ?? 'standard';
    // S2: the number is picked AND checked under the PO series lock, so two
    // saves at the same moment get consecutive numbers, never the same one.
    await lockDocSeries(tx, companyId, 'purchase_orders');
    const suppliedCode = input.header.code?.trim();
    const code = suppliedCode
      ? codeWithRevision(suppliedCode)
      : await nextPoCode(tx, companyId, headerType);
    const dup = await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.companyId, companyId),
          eq(purchaseOrders.code, code),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    if (dup.length > 0) {
      throw new ConflictError(
        `Purchase Order No. "${code}" already exists — duplicate not allowed. Please use a unique number.`,
      );
    }

    if (input.header.vendorId) {
      await assertVendorExists(tx, input.header.vendorId, companyId);
    }

    const directIds = input.lines.flatMap((l) => (l.itemId ? [l.itemId] : []));
    await assertItemIdsExist(tx, directIds, companyId);
    const codesToResolve = input.lines
      .filter((l) => !l.itemId && l.itemCodeText)
      .map((l) => l.itemCodeText!.trim());
    const resolved = await resolveItemCodes(tx, codesToResolve, companyId);
    // ADR-195: a customer's party-supplied material must never go on a PO.
    await assertNoPartyMaterialLines(tx, [...directIds, ...resolved.values()], companyId);
    // ADR-217: a line may be raised against an NC instead of a PR. The shared
    // create contract already accepts either as the "documented reason" ADR-138
    // requires; this checks the NCs named are real, live and ours.
    await assertNcIdsExist(
      tx,
      input.lines.flatMap((l) => (l.sourceNcId ? [l.sourceNcId] : [])),
      companyId,
    );
    const lineNos = assignLineNos(input.lines, 1);

    // ── The PRs this PO is raised against ─────────────────────────
    // DISTINCT, in line order: a buyer picks PR-1, adds a line, picks PR-2,
    // adds another, and may well add a second line off PR-1. Each PR is
    // stamped once.
    //
    // The guards are quantity-based now (ADR-152 phase 2), not "has a PO at
    // all": a PR keeps its place in the picker until its balance is used up,
    // and this PO may take no more than that balance — counting EVERY line of
    // this PO that draws on the same PR, or two lines of 60 would each pass a
    // 100 check and together buy 120.
    const distinctPrIds: string[] = [];
    for (const l of input.lines) {
      if (l.sourcePrId && !distinctPrIds.includes(l.sourcePrId)) distinctPrIds.push(l.sourcePrId);
    }
    const sourcePrs: Array<typeof purchaseRequests.$inferSelect> = [];
    if (distinctPrIds.length > 0) {
      const prRows = await tx
        .select()
        .from(purchaseRequests)
        .where(
          and(
            inArray(purchaseRequests.id, distinctPrIds),
            // Company filter, not decoration: a PR id from another company must
            // not be linkable, so it is treated as not found.
            eq(purchaseRequests.companyId, companyId),
            isNull(purchaseRequests.deletedAt),
          ),
        )
        // S5 — lock the PRs (id order: no deadlock) before their balance is
        // read, so two POs cannot both take the same PR balance.
        .orderBy(asc(purchaseRequests.id))
        .for('update');
      const prById = new Map(prRows.map((r) => [r.id, r]));
      for (const prId of distinctPrIds) {
        const pr = prById.get(prId);
        if (!pr) throw new NotFoundError('PR not found. It may have been moved to Trash.');
        assertPrConvertible(pr, switches);
        sourcePrs.push(pr);
      }
      // What this PO asks of each PR, summed over its own lines.
      const askedByPr = new Map<string, number>();
      const lineCountByPr = new Map<string, number>();
      for (const l of input.lines) {
        if (!l.sourcePrId) continue;
        askedByPr.set(l.sourcePrId, (askedByPr.get(l.sourcePrId) ?? 0) + l.qty);
        lineCountByPr.set(l.sourcePrId, (lineCountByPr.get(l.sourcePrId) ?? 0) + 1);
      }
      // One round trip for every PR on the form — not one per PR.
      const balances = await loadPrBalances(tx, sourcePrs);
      for (const pr of sourcePrs) {
        const balance = balances.get(pr.id)!;
        assertPrCanTakeAnotherPo(pr, balance);
        assertPrQtyWithinBalance(
          pr,
          balance.balanceQty,
          askedByPr.get(pr.id) ?? 0,
          lineCountByPr.get(pr.id) ?? 0,
        );
      }
    }
    // Header `pr_id` can only hold ONE PR, so it is stamped only when there IS
    // one — same rule (and same reason) as the batch path. `pr_code_text` is the
    // readable audit trail that carries all of them.
    const headerPrId = sourcePrs.length === 1 ? sourcePrs[0]!.id : null;
    const headerPrCodeText =
      sourcePrs.length > 0
        ? sourcePrs
            .map((p) => p.code)
            .join(', ')
            .slice(0, 500)
        : (input.header.prCodeText ?? null);

    // A new PO is ALWAYS born 'open'. Any status on the payload is ignored,
    // the same way updatePurchaseOrder ignores it — status is the state
    // machine's to move (approve / reject / cancel + the GRN cascade), never
    // the caller's to choose. The create form no longer offers the field.
    //
    // This replaces legacy `_poInitialStatus()` L21589, which opened a PO in
    // 'draft' whenever Approval Configuration had PO approval on. That branch
    // was already unreachable: the shared schema defaults `status` to 'draft',
    // so `!input.header.status` was never true and the config was never read.
    // ADR-189 supersedes that: the switch IS read now. With PO approval on (the
    // default) a new PO is born 'draft' and goes through approvePurchaseOrder
    // (amount ceiling, not self); with it off it opens straight away.
    const headerStatus = switches.poApproval ? ('draft' as const) : ('open' as const);
    const totals = computePoTotals(
      input.lines,
      input.header.sgstPct ?? 0,
      input.header.cgstPct ?? 0,
      input.header.igstPct ?? 0,
    );
    const inserted = await tx
      .insert(purchaseOrders)
      .values({
        companyId,
        code,
        poDate: input.header.poDate,
        poType: headerType,
        vendorId: input.header.vendorId ?? null,
        vendorCodeText: input.header.vendorCodeText ?? null,
        status: headerStatus,
        dueDate: input.header.dueDate ?? null,
        taxType: input.header.taxType ?? null,
        sgstPct: pctToString(input.header.sgstPct ?? 0),
        cgstPct: pctToString(input.header.cgstPct ?? 0),
        igstPct: pctToString(input.header.igstPct ?? 0),
        subtotal: totals.subtotal,
        taxAmount: totals.taxAmount,
        totalAmount: totals.totalAmount,
        prId: headerPrId,
        prCodeText: headerPrCodeText,
        approvalRemarks: input.header.approvalRemarks ?? null,
        remarks: input.header.remarks ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const header = inserted[0]!;

    // A purchase request remembers BOTH the job-card operation it was raised for
    // and the sales-order line that ultimately pays for it. The PR-screen
    // "Create PO" path copies both onto its PO line; this path copied neither,
    // so a PO built on the +New PO screen produced a line with no provenance:
    //
    //   * no op link -> the operation had no PO line to point back at, which
    //     silently disabled the outward-DC quantity guard (it finds the op BY
    //     that link) and stopped the vendor's returned pieces ever reaching the
    //     job card. IN-JC-26-00008 op 8 / IN-PO-00004: 30 sent and accepted,
    //     card frozen at "PR raised".
    //   * no SO line -> the OSP delivery challan could not name its Sales Order.
    //     The DC read resolves the SO through `pol.source_so_line_id` and has no
    //     other route, so IN-DC-00002/3/4 all printed "-" for SO even though the
    //     chain PO line -> PR -> SO line was intact one hop away.
    //
    // Carry both off the source PR unless the caller named one explicitly.
    const jcOpIdByPrId = new Map<string, string>();
    const soLineIdByPrId = new Map<string, string>();
    // An OSP PR's operation is the vendor's process; the OSP DC shows it as
    // "Process" and the JW DC copies it as processText — both from lineRemarks.
    const operationByPrId = new Map<string, string>();
    for (const pr of sourcePrs) {
      if (pr.sourceJcOpId) jcOpIdByPrId.set(pr.id, pr.sourceJcOpId);
      if (pr.sourceSoLineId) soLineIdByPrId.set(pr.id, pr.sourceSoLineId);
      if (pr.operation?.trim()) operationByPrId.set(pr.id, pr.operation.trim());
    }

    const lineValues = input.lines.map((l, i) => {
      const refs = resolveLineItemRefs(l, resolved);
      return {
        companyId,
        purchaseOrderId: header.id,
        lineNo: lineNos[i]!,
        itemId: refs.itemId,
        itemCodeText: refs.itemCodeText,
        itemName: l.itemName,
        qty: l.qty,
        rate: rateToString(l),
        receivedQty: l.receivedQty ?? 0,
        dueDate: l.dueDate ?? null,
        sourceSoLineId:
          l.sourceSoLineId ?? (l.sourcePrId ? (soLineIdByPrId.get(l.sourcePrId) ?? null) : null),
        sourceJcOpId:
          l.sourceJcOpId ?? (l.sourcePrId ? (jcOpIdByPrId.get(l.sourcePrId) ?? null) : null),
        sourcePrId: l.sourcePrId ?? null,
        // ADR-217 — the non-conformance this line answers, when it was raised
        // against one instead of a PR.
        sourceNcId: l.sourceNcId ?? null,
        ramRemark: l.ramRemark ?? null,
        lineRemarks:
          l.lineRemarks?.trim() ||
          (l.sourcePrId ? (operationByPrId.get(l.sourcePrId) ?? null) : null),
        createdBy: user.id,
        updatedBy: user.id,
      };
    });
    // Decimal Qty is for KGS / MTR items; a NOS / SET item stays whole (0172).
    await assertLineQtysFitUom(tx, companyId, lineValues);
    const insertedLines = await tx.insert(purchaseOrderLines).values(lineValues).returning();

    // Advance every linked outsource op, exactly as the from-PR path does at
    // createPurchaseOrderFromPr. Once the op knows its PO line, the outward-DC
    // cascade can find it -- which is what caps the send at the qty upstream has
    // actually cleared, and what lets the GRN / incoming-QC return flow back
    // onto the job card.
    //
    // Every line writes a jc_op_po_lines row (0118), so an op covered by two
    // purchase orders is reachable from BOTH. The legacy
    // jc_ops.outsource_po_line_id column keeps only the FIRST link -- a second
    // PO must not re-point the op and lose the first.
    for (const line of insertedLines) {
      if (!line.sourceJcOpId) continue;
      await linkJcOpToPoLine(tx, {
        companyId,
        jcOpId: line.sourceJcOpId,
        purchaseOrderLineId: line.id,
        qty: line.qty,
        userId: user.id,
      });
    }

    // Stamp every source PR: converted, in the same tx as the PO itself.
    // Deliberately NOT touching the PR's vendorId / vendorCodeText — the buyer
    // may order from a different vendor than the one the requester named, and
    // rewriting the source document to match the PO would destroy what was
    // actually asked for.
    //
    // po_id / po_created_at record the FIRST purchase order only (firstPoStamp);
    // 'po_created' is now a workflow marker — "buying has started" — not the
    // claim that the whole PR is bought. What is actually bought is the sum of
    // the PO lines, and the balance is derived from it on every read.
    for (const pr of sourcePrs) {
      await tx
        .update(purchaseRequests)
        .set({
          ...firstPoStamp(header.id),
          status: 'po_created',
          updatedBy: user.id,
        })
        .where(eq(purchaseRequests.id, pr.id));
    }

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'PurchaseOrder',
        entityId: header.id,
        detail: poDetail(header.code, header.vendorCodeText),
        refId: header.code,
        qty: sumLineQty(insertedLines),
      },
      companyId,
      user,
    );
    // One PR_CONVERT per PR, same shape the from-PR path emits, so each PR's
    // own audit trail records the conversion from its side too.
    for (const pr of sourcePrs) {
      await emitActivityLog(
        tx,
        {
          action: 'PR_CONVERT',
          entity: 'PurchaseRequest',
          entityId: pr.id,
          detail: `${pr.code} → ${header.code}`,
          refId: pr.code,
        },
        companyId,
        user,
      );
    }

    const prCodeById = new Map(sourcePrs.map((p) => [p.id, p.code]));
    return {
      ...toPurchaseOrder(header),
      vendorName: null,
      lines: insertedLines.map((row) =>
        toPurchaseOrderLine(
          row,
          null,
          row.sourcePrId ? (prCodeById.get(row.sourcePrId) ?? null) : null,
        ),
      ),
    };
  });
}

/** Code of the first document that has moved goods against this PO — a GRN, a
 *  Delivery Challan, or a JW outward DC — or null when nothing has moved yet.
 *
 *  This, not the PO's status, is what freezes the money on a PO (see the lock
 *  in updatePurchaseOrder). Named rather than boolean so the refusal can tell
 *  the user WHICH receipt closed the door. */
async function poGoodsMovementDoc(
  tx: DbTransaction,
  companyId: string,
  poId: string,
): Promise<string | null> {
  const [grn, dc, jwDc] = await Promise.all([
    tx
      .select({ code: goodsReceiptNotes.code })
      .from(goodsReceiptNotes)
      .where(
        and(
          eq(goodsReceiptNotes.companyId, companyId),
          eq(goodsReceiptNotes.purchaseOrderId, poId),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .limit(1),
    tx
      .select({ code: deliveryChallans.code })
      .from(deliveryChallans)
      .where(
        and(
          eq(deliveryChallans.companyId, companyId),
          eq(deliveryChallans.purchaseOrderId, poId),
          isNull(deliveryChallans.deletedAt),
        ),
      )
      .limit(1),
    tx
      .select({ code: jwDcOutward.code })
      .from(jwDcOutward)
      .where(
        and(
          eq(jwDcOutward.companyId, companyId),
          eq(jwDcOutward.purchaseOrderId, poId),
          isNull(jwDcOutward.deletedAt),
        ),
      )
      .limit(1),
  ]);
  return grn[0]?.code ?? dc[0]?.code ?? jwDc[0]?.code ?? null;
}

/** True when `inputLines` would actually CHANGE the PO's lines.
 *
 *  The lock used to fire on `input.lines !== undefined`, i.e. on the mere
 *  PRESENCE of lines in the payload. The edit form always posts the lines back,
 *  untouched ones included, so that made every save from the edit screen fail —
 *  even one that only moved the due date. What it must ask is whether anything
 *  MEANINGFUL differs: a line added, a line dropped, or a line's item, name,
 *  quantity or rate changed.
 *
 *  Item refs are resolved the same way mergeLines resolves them, so a line
 *  stored against a master item and posted back as its item CODE reads as
 *  unchanged instead of looking like an edit.
 *
 *  `includePaperwork` is what separates the two callers:
 *   - the goods-movement LOCK passes false and asks the narrow question — a
 *     line added, dropped, or its item / name / qty / rate changed. Per-line due
 *     date and remarks are paperwork, like the header's due date, and stay
 *     editable after the freeze.
 *   - the REVISION check passes true. Due date and line remarks are printed on
 *     the vendor's copy, so moving them does produce a new revision of the
 *     document even though it does not change what was bought. */
async function poLinesWouldChange(
  tx: DbTransaction,
  companyId: string,
  inputLines: PurchaseOrderLineInput[],
  /** The PO's lines as they stand before this save — loaded once by the caller
   *  (loadStoredPoLines) and shared with the revision check. */
  stored: StoredPoLine[],
  /** False when the caller may not see money: their `rate` is ignored on save,
   *  so it must not count as a change here either. */
  showMoney: boolean,
  includePaperwork: boolean,
): Promise<boolean> {
  if (inputLines.length !== stored.length) return true; // a line added or dropped
  const storedById = new Map(stored.map((s) => [s.id, s]));

  const codesToResolve = inputLines
    .filter((l) => !l.itemId && l.itemCodeText)
    .map((l) => l.itemCodeText!.trim());
  const resolved = await resolveItemCodes(tx, codesToResolve, companyId);

  for (const l of inputLines) {
    if (!l.id) return true; // a brand-new line
    const s = storedById.get(l.id);
    if (!s) return true; // an id that is not one of this PO's live lines
    const refs = resolveLineItemRefs(l, resolved);
    if (refs.itemId !== s.itemId) return true;
    if ((refs.itemCodeText ?? null) !== (s.itemCodeText ?? null)) return true;
    if (l.itemName !== s.itemName) return true;
    if (l.qty !== s.qty) return true;
    // Money as NUMBERS: Postgres hands back '10.00' where the form posts 10, and
    // a string compare would call that an edit on every save.
    if (showMoney && l.rate !== undefined && Number(l.rate) !== Number(s.rate)) return true;
    if (includePaperwork) {
      // Only when the form actually sent the field — mergeLines leaves an
      // omitted field alone, so an omission is not a change.
      if (l.dueDate !== undefined && (l.dueDate ?? null) !== (s.dueDate ?? null)) return true;
      if (l.lineRemarks !== undefined && (l.lineRemarks ?? null) !== (s.lineRemarks ?? null)) {
        return true;
      }
    }
  }
  return false;
}

/** The shape of a PO line as it stands BEFORE a save. */
type StoredPoLine = {
  id: string;
  itemId: string | null;
  itemCodeText: string | null;
  itemName: string;
  qty: number;
  rate: string;
  dueDate: string | null;
  lineRemarks: string | null;
};

/** This PO's live lines, loaded ONCE per update. Both readers below — the
 *  goods-movement lock and the revision check — ask their questions of these
 *  same rows, so one round trip answers both. */
async function loadStoredPoLines(
  tx: DbTransaction,
  companyId: string,
  poId: string,
): Promise<StoredPoLine[]> {
  return tx
    .select({
      id: purchaseOrderLines.id,
      itemId: purchaseOrderLines.itemId,
      itemCodeText: purchaseOrderLines.itemCodeText,
      itemName: purchaseOrderLines.itemName,
      qty: purchaseOrderLines.qty,
      rate: purchaseOrderLines.rate,
      dueDate: purchaseOrderLines.dueDate,
      lineRemarks: purchaseOrderLines.lineRemarks,
    })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.companyId, companyId),
        eq(purchaseOrderLines.purchaseOrderId, poId),
        isNull(purchaseOrderLines.deletedAt),
      ),
    );
}

/** The header fields a REVISION hangs on: everything the vendor reads off the
 *  printed order. Anything not in this list is not the document changing —
 *  `updated_by`, the recomputed totals (which follow the lines and the tax
 *  percentages that ARE listed), the approval remarks and the PR reference. */
const REVISION_HEADER_FIELDS = [
  'vendorId',
  // The free-text vendor counts too: a PO raised against a vendor that has no
  // master row carries the name HERE, so without this a change of supplier on
  // such a PO would slip through without a revision.
  'vendorCodeText',
  'poDate',
  'dueDate',
  'poType',
  'taxType',
  'sgstPct',
  'cgstPct',
  'igstPct',
  'remarks',
] as const;

/** The ones stored as numeric. Compared with Number(): the column comes back as
 *  '10.00' where the form posts 10 — identical figures, and a plain compare
 *  would read them as an edit and bump the revision on a save that changed
 *  nothing. */
const REVISION_NUMERIC_FIELDS: ReadonlySet<string> = new Set(['sgstPct', 'cgstPct', 'igstPct']);

/** Does this save ACTUALLY change the purchase order?
 *
 *  The revision in a PO's number only means something if it moves when the
 *  document moves — the user was explicit that opening a PO and pressing Save
 *  must not bump it. So what is ABOUT TO BE WRITTEN (the `updates` object, after
 *  the money-visibility rules have had their say) is compared against what is
 *  stored, field by field, plus the lines. No extra read: both sides are already
 *  in hand inside the transaction. */
async function poEditWouldChange(
  tx: DbTransaction,
  companyId: string,
  existingHdr: typeof purchaseOrders.$inferSelect,
  updates: Record<string, unknown>,
  inputLines: PurchaseOrderLineInput[] | undefined,
  storedLines: StoredPoLine[],
  showMoney: boolean,
): Promise<boolean> {
  for (const f of REVISION_HEADER_FIELDS) {
    // A field the payload did not carry is not being written at all.
    if (!(f in updates)) continue;
    const next = updates[f];
    const current = existingHdr[f];
    if (REVISION_NUMERIC_FIELDS.has(f)) {
      if (Number(next ?? 0) !== Number(current ?? 0)) return true;
    } else if ((next ?? null) !== (current ?? null)) {
      return true;
    }
  }
  if (inputLines === undefined) return false; // header-only save, header unchanged
  return poLinesWouldChange(tx, companyId, inputLines, storedLines, showMoney, true);
}

/** Rewrite every stored TEXT COPY of a purchase-order number when that number
 *  changes — which, now the revision lives inside the code, happens on every
 *  real edit.
 *
 *  Documents that came out of a PO snapshot its number as plain text so they
 *  still print the order they belong to even if the PO row is later gone. Those
 *  snapshots are the price of putting the revision in the code itself: leave
 *  them behind and a GRN prints IN-MPO-00005 for an order that is now
 *  IN-MPO-00005/R2, and the two stop looking like the same document.
 *
 *  The three columns, and why each one holds a PO number:
 *    goods_receipt_notes.po_code_text   — the PO the goods were received against
 *    delivery_challans.po_code_text     — the PO the material went out under
 *    jw_dc_outward.jwpo_code_text       — the same, on the job-work outward challan
 *
 *  delivery_challans.vendor_code_text is NOT a PO number (A32, migration 0182):
 *  it holds the vendor's code. The OSP DC screen used to write the PO number
 *  into it and this routine used to rewrite it; both stopped, and 0182 put the
 *  vendor's code back on the old rows.
 *
 *  ANYONE ADDING ANOTHER COLUMN THAT SNAPSHOTS A PO NUMBER MUST ADD IT HERE.
 *
 *  Three rules, each deliberate:
 *   - every statement is guarded by company_id AND an EXACT match on the old
 *     code. Equality, never LIKE: a row holding anything else is untouched.
 *   - deleted_at is NOT filtered. A soft-deleted GRN still points at this PO and
 *     should keep pointing at it; left on the old number it would come back
 *     referring to a code that no longer exists anywhere.
 *   - activity_log is NOT rewritten. Its ref_id is history — what the document
 *     was called when that happened — and rewriting history is how an audit
 *     trail stops being one. */
async function renamePoCodeEverywhere(
  tx: DbTransaction,
  companyId: string,
  oldCode: string,
  newCode: string,
): Promise<void> {
  await tx
    .update(goodsReceiptNotes)
    .set({ poCodeText: newCode })
    .where(
      and(eq(goodsReceiptNotes.companyId, companyId), eq(goodsReceiptNotes.poCodeText, oldCode)),
    );
  await tx
    .update(deliveryChallans)
    .set({ poCodeText: newCode })
    .where(
      and(eq(deliveryChallans.companyId, companyId), eq(deliveryChallans.poCodeText, oldCode)),
    );
  await tx
    .update(jwDcOutward)
    .set({ jwpoCodeText: newCode })
    .where(and(eq(jwDcOutward.companyId, companyId), eq(jwDcOutward.jwpoCodeText, oldCode)));
}

/**
 * True when the submitted PO lines ADD or REMOVE a line versus what is stored —
 * a line with no id (new), a line whose id is not on this PO, or a stored line
 * the submission omits. Item / qty / rate changes on an EXISTING line are NOT
 * add/remove and return false: the edit-approval engine stages those for
 * per-change approval (Phase 1b). Used by the divert, which can stage field
 * changes but not yet a change to the set of lines.
 */
function poLinesAddedOrRemoved(
  current: { id: string }[],
  proposed: UpdatePurchaseOrderInput['lines'],
): boolean {
  if (!proposed) return false;
  const currentIds = new Set(current.map((c) => c.id));
  const proposedIds = new Set<string>();
  for (const p of proposed) {
    if (!p.id) return true; // a line with no id is a new line
    if (!currentIds.has(p.id)) return true; // references a line not on this PO
    proposedIds.add(p.id);
  }
  for (const id of currentIds) {
    if (!proposedIds.has(id)) return true; // a stored line was dropped
  }
  return false;
}

export async function updatePurchaseOrder(
  id: string,
  input: UpdatePurchaseOrderInput,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  // Changing a saved PO is the `edit` action — L3 Editor and up. An L2 clerk
  // may raise one but not alter it afterwards. Checked HERE, not in the tx body,
  // so the edit-approval engine's applyEdit can replay an approved edit for an
  // approver who holds `approve` but not `edit`.
  await requireFormAccess(user, 'po_create', 'edit');
  return withUserContext(user, (tx) => updatePurchaseOrderTx(tx, id, input, user));
}

/**
 * The PO edit entry point the HTTP route calls. Edit-approval (ADR-202): when
 * the company's gate is on, an edit to a LIVE PO is STAGED for per-change
 * approval and a {staged:true, request} result is returned; drafts, cancelled
 * POs and a gate-off company fall through to updatePurchaseOrder (today's
 * behaviour). Kept separate from updatePurchaseOrder so internal callers and the
 * engine's applyEdit always get a PurchaseOrderDetail, never a staged result.
 */
export async function updatePurchaseOrderOrStage(
  id: string,
  input: UpdatePurchaseOrderInput,
  user: AuthContext,
): Promise<PurchaseOrderDetail | DocumentEditStagedResult> {
  await requireFormAccess(user, 'po_create', 'edit');
  const companyId = requireCompany(user);

  // Engine imported dynamically to avoid a static import cycle with
  // po-edit-registry (which imports updatePurchaseOrderTx from this file).
  const { isDocEditApprovalOn, requestDocumentEdit } = await import('../document-edits/service');
  const shouldStage = await withUserContext(user, async (tx) => {
    if (!(await isDocEditApprovalOn(tx, companyId))) return false;
    const rows = await tx
      .select({ status: purchaseOrders.status })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.companyId, companyId),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    const status = rows[0]?.status;
    // "Live" mirrors poEditRegistryEntry.isLive: past draft and not cancelled.
    if (status === undefined || status === 'draft' || status === 'cancelled') return false;
    // Phase 1b stages HEADER changes and item/qty/rate changes on EXISTING lines.
    // Adding or removing a line still cannot be staged, so refuse it clearly
    // rather than let it ride along unapproved — a field change on an existing
    // line falls through and is staged for per-change approval.
    if (input.lines !== undefined) {
      const current = await tx
        .select({ id: purchaseOrderLines.id })
        .from(purchaseOrderLines)
        .where(
          and(eq(purchaseOrderLines.purchaseOrderId, id), isNull(purchaseOrderLines.deletedAt)),
        );
      if (poLinesAddedOrRemoved(current, input.lines)) {
        throw new ConflictError(
          "Adding or removing PO lines isn't available while Document Edit Approval is on — you can change an existing line's item, quantity or rate (it will go for approval). To add or remove lines, turn the gate off.",
        );
      }
    }
    return true;
  });
  if (shouldStage) {
    const request = await requestDocumentEdit(
      'PurchaseOrder',
      id,
      input,
      input.expectedUpdatedAt,
      user,
    );
    return { staged: true, request };
  }

  return updatePurchaseOrder(id, input, user);
}

/**
 * The body of a PO edit, inside a caller-supplied transaction. Called by
 * updatePurchaseOrder (which opens the tx) and by the edit-approval engine's
 * applyEdit (which already holds one — nesting withUserContext would deadlock on
 * the PO row locked FOR UPDATE below). Every §20 guard lives here: the
 * money-lock, the revision bump, the line merge, assertUnchangedSinceOpened. The
 * caller performs the `edit` / `approve` access check before calling.
 */
export async function updatePurchaseOrderTx(
  tx: DbTransaction,
  id: string,
  input: UpdatePurchaseOrderInput,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  const companyId = requireCompany(user);
  // Money in, same rule as money out. `priceOff` makes "can do the job but must
  // not see the number" a supported setup, so an editor with prices hidden is a
  // real user — and their form posts back money fields it never showed them.
  // The rate/percent fields carry zod defaults, so a blinded payload does not
  // merely omit them: it arrives holding a default that would overwrite the
  // stored figures. Ignore them here — what is stored stands.
  const showMoney = await canSeeFormPrice(user, 'po_create');
  // S5 — lock the PO: an edit that sends an approved PO back to Draft
  // (Withdraw) and an Approve / Reject on it can no longer interleave.
  const existingHdrRows = await tx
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
  const existingHdr = existingHdrRows[0];
  if (!existingHdr) throw new NotFoundError('PO not found. It may have been moved to Trash.');
  // R5: refuse the save if someone else edited the PO after this form opened it.
  assertUnchangedSinceOpened(existingHdr.updatedAt, input.expectedUpdatedAt);

  // The lines as they stand BEFORE this save. Loaded here, once, because both
  // the goods-movement lock below and the revision check further down compare
  // against them — asking the database twice for the same rows would be waste.
  const storedLines = await loadStoredPoLines(tx, companyId, id);
  // ADR-197 — the full line rows as they stand BEFORE the save, for the
  // History tab's per-line before → after.
  const beforeLineRows = await tx
    .select()
    .from(purchaseOrderLines)
    .where(and(eq(purchaseOrderLines.purchaseOrderId, id), isNull(purchaseOrderLines.deletedAt)));

  // ── Money lock (0100, retriggered 2026-08-31) ───────────────────
  // The figures on a PO stop being the buyer's to change once the goods they
  // describe have actually moved: a GRN booked against it, or a Delivery
  // Challan / JW outward DC raised against it. Re-rating a PO that stock has
  // already been received against rewrites history — that is what this
  // guards. Structural check #5 of the Generic Role Audit Checklist.
  //
  // It used to trigger on `status !== 'draft'` instead. That worked while a
  // PO was born draft and only left it on approval. It stopped working when
  // new POs began opening straight at 'open': every PO was then locked from
  // the moment it was saved, before anyone had looked at it — and the refusal
  // told the user to "reject it back to draft first", which nothing in the
  // system can do (approve → open, reject → cancelled; nothing → draft). A
  // rate typed wrong could only be escaped by cancelling the PO and raising
  // it again. Tying the freeze to goods movement restores the correction
  // window without reopening what it was written to protect.
  //
  // Still not a freeze of the whole record: due date, remarks, the PR
  // reference and the per-line due date / remarks stay open, because chasing
  // a delivery date is not a change to what was bought.
  //
  // A cancelled PO stays locked too — it is a dead document, and its figures
  // should not be edited after the fact.
  const goodsDoc = await poGoodsMovementDoc(tx, companyId, id);
  const lockReason = goodsDoc
    ? `already has goods moved against it (${goodsDoc})`
    : existingHdr.status === 'cancelled'
      ? 'is Cancelled'
      : null;
  if (lockReason !== null) {
    const h0 = input.header;
    const lockedChanges: string[] = [];
    if (
      input.lines !== undefined &&
      (await poLinesWouldChange(tx, companyId, input.lines, storedLines, showMoney, false))
    ) {
      lockedChanges.push('Lines / Rates');
    }
    if (h0.vendorId !== undefined && (h0.vendorId ?? null) !== existingHdr.vendorId) {
      lockedChanges.push('Vendor');
    }
    if (h0.poType !== undefined && h0.poType !== existingHdr.poType) lockedChanges.push('PO Type');
    if (h0.poDate !== undefined && h0.poDate !== existingHdr.poDate) lockedChanges.push('PO Date');
    if (h0.taxType !== undefined && (h0.taxType ?? null) !== existingHdr.taxType) {
      lockedChanges.push('Tax Type');
    }
    for (const [label, next, current] of [
      ['SGST %', h0.sgstPct, existingHdr.sgstPct],
      ['CGST %', h0.cgstPct, existingHdr.cgstPct],
      ['IGST %', h0.igstPct, existingHdr.igstPct],
    ] as const) {
      if (next !== undefined && Number(next) !== Number(current)) lockedChanges.push(label);
    }
    if (lockedChanges.length > 0) {
      throw new ValidationError(
        `Cannot change ${lockedChanges.join(', ')} on PO ${existingHdr.code}: it ${lockReason}. ` +
          `Raise a new PO for the difference. Due Date, Remarks and PR No. can still be edited.`,
      );
    }
  }

  if (input.header.vendorId !== undefined && input.header.vendorId !== null) {
    await assertVendorExists(tx, input.header.vendorId, companyId, existingHdr.vendorId);
  }

  const updates: Record<string, unknown> = { updatedBy: user.id };
  const h = input.header;
  if (h.poDate !== undefined) updates['poDate'] = h.poDate;
  if (h.poType !== undefined) updates['poType'] = h.poType;
  if (h.vendorId !== undefined) updates['vendorId'] = h.vendorId ?? null;
  if (h.vendorCodeText !== undefined) updates['vendorCodeText'] = h.vendorCodeText ?? null;
  // Status is IMMUTABLE on a raw edit: preserve the existing PO status
  // regardless of what the payload sends (mirror of updateJobCard's source
  // immutability). PO status moves ONLY through the dedicated state-machine
  // actions — approvePurchaseOrder / rejectPurchaseOrder / cancel — never a
  // plain update, which would otherwise let an edit flip draft→open (skipping
  // the approver + amount ceiling) or →cancelled (skipping the rejection
  // reason + rejectedBy/rejectedAt stamps). Silently ignore input.status.
  updates['status'] = existingHdr.status;
  if (h.dueDate !== undefined) updates['dueDate'] = h.dueDate ?? null;
  if (h.taxType !== undefined) updates['taxType'] = h.taxType ?? null;
  if (h.sgstPct !== undefined && showMoney) updates['sgstPct'] = pctToString(h.sgstPct);
  if (h.cgstPct !== undefined && showMoney) updates['cgstPct'] = pctToString(h.cgstPct);
  if (h.igstPct !== undefined && showMoney) updates['igstPct'] = pctToString(h.igstPct);
  if (h.prCodeText !== undefined) updates['prCodeText'] = h.prCodeText ?? null;
  if (h.approvalRemarks !== undefined) updates['approvalRemarks'] = h.approvalRemarks ?? null;
  if (h.remarks !== undefined) updates['remarks'] = h.remarks ?? null;

  // ── Revision bump (user, 2026-09-11) ───────────────────
  // A PO carries its revision IN ITS NUMBER — IN-MPO-00005/R1 when it is
  // raised, /R2 after the first real change. The vendor may be holding two
  // printed copies of the same order, and the suffix is how they tell which
  // one is current. Only a save that ACTUALLY alters the document moves it:
  // opening a PO and pressing Save with nothing touched leaves it alone.
  //
  // The SERIES never moves, not even when this save changes the PO type. A PO
  // born IN-MPO-00005 stays IN-MPO-00005 after being retyped to job work;
  // renumbering it into IN-JWPO- would hand it a number another job-work PO
  // may already own. Only the /R goes up — which is equally true of the legacy
  // IN-PO- rows, which keep their old prefix for life.
  const oldCode = existingHdr.code;
  const bumpRevision = await poEditWouldChange(
    tx,
    companyId,
    existingHdr,
    updates,
    input.lines,
    storedLines,
    showMoney,
  );
  const newCode = bumpRevision ? bumpDocRevision(oldCode) : oldCode;
  if (bumpRevision) updates['code'] = newCode;

  // ADR-189 review — an approved PO whose COMMERCIAL terms change (lines,
  // vendor, tax) goes back to draft for re-approval while PO approval is on:
  // otherwise approving 10k and then editing to 10 lakh bypasses the ceiling.
  // The edit form always posts the lines, so a line change is judged on what
  // was bought (items / qty / rate / lines added or dropped), never on due
  // date or remarks. A PO with goods already moved is left alone: its
  // commercial fields are locked above, and re-drafting it would strand
  // receipts on a draft.
  const commercialChange =
    bumpRevision &&
    !goodsDoc &&
    ((input.lines !== undefined &&
      (await poLinesWouldChange(tx, companyId, input.lines, storedLines, showMoney, false))) ||
      (h.vendorId !== undefined && (h.vendorId ?? null) !== (existingHdr.vendorId ?? null)) ||
      (showMoney &&
        ((h.sgstPct !== undefined && pctToString(h.sgstPct) !== existingHdr.sgstPct) ||
          (h.cgstPct !== undefined && pctToString(h.cgstPct) !== existingHdr.cgstPct) ||
          (h.igstPct !== undefined && pctToString(h.igstPct) !== existingHdr.igstPct))));
  if (commercialChange && existingHdr.status === 'open') {
    const switches = await readApprovalSwitches(tx, companyId);
    if (switches.poApproval) {
      updates['status'] = 'draft';
      updates['approvedBy'] = null;
      updates['approvedAt'] = null;
      updates['approvalRemarks'] = `Re-approval needed: edited to ${newCode}`;
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.Withdraw,
          entity: 'PurchaseOrder',
          entityId: id,
          detail: `${oldCode} → ${newCode}: items / qty / rate / vendor / tax changed after approval; back to Draft for re-approval`,
          refId: newCode,
          changes: [{ field: 'status', label: 'PO Status', before: 'Open', after: 'Draft' }],
        },
        companyId,
        user,
      );
    }
  }

  await tx.update(purchaseOrders).set(updates).where(eq(purchaseOrders.id, id));

  // The snapshots move with the code, in the SAME transaction as the code
  // itself — a GRN pointing at a PO number that no longer exists, even for an
  // instant, is exactly what this must not create.
  if (bumpRevision) await renamePoCodeEverywhere(tx, companyId, oldCode, newCode);

  if (input.lines !== undefined) {
    // Same quantity cap as the create paths (ADR-152 phase 2). Runs BEFORE
    // the merge writes anything, so a refusal leaves the PO exactly as it was.
    await assertLinesWithinPrBalances(tx, companyId, existingHdr, input.lines);
    await mergeLines(tx, id, companyId, input.lines, user, showMoney);
  }

  let updatedHdr = (
    await tx.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)).limit(1)
  )[0]!;
  const lineRows = await tx
    .select({
      row: purchaseOrderLines,
      sourcePrCode: purchaseRequests.code,
      // ADR-219 — NC No., joined like the PR code beside it so the save's
      // write-back carries the same provenance the detail read does.
      sourceNcCode: ncRegister.code,
    })
    .from(purchaseOrderLines)
    .leftJoin(
      purchaseRequests,
      and(
        eq(purchaseRequests.id, purchaseOrderLines.sourcePrId),
        isNull(purchaseRequests.deletedAt),
      ),
    )
    .leftJoin(
      ncRegister,
      and(eq(ncRegister.id, purchaseOrderLines.sourceNcId), isNull(ncRegister.deletedAt)),
    )
    .where(and(eq(purchaseOrderLines.purchaseOrderId, id), isNull(purchaseOrderLines.deletedAt)))
    .orderBy(asc(purchaseOrderLines.lineNo));

  // Recompute stored totals from the FINAL state (post header-pct update +
  // line merge), regardless of whether pcts or lines changed. Persist and
  // reflect the same figures on the returned header.
  const totals = computePoTotals(
    lineRows.map((r) => r.row),
    Number(updatedHdr.sgstPct),
    Number(updatedHdr.cgstPct),
    Number(updatedHdr.igstPct),
  );
  await tx
    .update(purchaseOrders)
    .set({
      subtotal: totals.subtotal,
      taxAmount: totals.taxAmount,
      totalAmount: totals.totalAmount,
    })
    .where(eq(purchaseOrders.id, id));
  updatedHdr = {
    ...updatedHdr,
    subtotal: totals.subtotal,
    taxAmount: totals.taxAmount,
    totalAmount: totals.totalAmount,
  };
  await logPoEdit(tx, companyId, user, {
    before: existingHdr,
    after: updatedHdr,
    beforeLines: beforeLineRows,
    afterLines: lineRows.map((r) => r.row),
    showMoney,
  });

  return {
    ...toPurchaseOrder(updatedHdr),
    vendorName: null,
    lines: lineRows.map((r) =>
      toPurchaseOrderLine(r.row, null, r.sourcePrCode, null, null, null, r.sourceNcCode),
    ),
  };
}

// ── ADR-197: the PO's EDIT rows ───────────────────────────────────────────
// Header: one EDIT row whose `changes` list starts with the revision (PO No.
// /R1 → /R2) and then every header field that moved. Lines: one EDIT row per
// line added, removed or changed, with `lineRef: Line N`. Nothing changed →
// no row at all. Money fields (rate, tax %, total) are only compared when the
// editor may see prices — a price-blind save never moves them anyway.

type PoHeaderRow = typeof purchaseOrders.$inferSelect;
type PoLineRow = typeof purchaseOrderLines.$inferSelect;

const PO_TYPE_LABEL: Record<string, string> = {
  standard: 'Standard',
  job_work: 'Job Work',
  outsource: 'Outsource',
  service: 'Service',
};

const PO_HEADER_FIELDS: readonly DiffField[] = [
  { key: 'poDate', label: 'PO Date' },
  {
    key: 'poType',
    label: 'PO Type',
    format: (v) => (v == null ? null : (PO_TYPE_LABEL[String(v)] ?? String(v))),
  },
  { key: 'dueDate', label: 'Due Date' },
  { key: 'taxType', label: 'Tax Type' },
  { key: 'prCodeText', label: 'PR No.' },
  { key: 'remarks', label: 'Remarks' },
];

const PO_MONEY_HEADER_FIELDS: readonly DiffField[] = [
  { key: 'sgstPct', label: 'SGST %' },
  { key: 'cgstPct', label: 'CGST %' },
  { key: 'igstPct', label: 'IGST %' },
  { key: 'totalAmount', label: 'Total Amount' },
];

const PO_LINE_FIELDS: readonly DiffField[] = [
  { key: 'itemCodeText', label: 'Item Code' },
  { key: 'qty', label: 'Order Qty' },
  { key: 'dueDate', label: 'Due Date' },
  { key: 'lineRemarks', label: 'Remarks' },
];

const PO_MONEY_LINE_FIELDS: readonly DiffField[] = [{ key: 'rate', label: 'Rate' }];

async function logPoEdit(
  tx: DbTransaction,
  companyId: string,
  user: AuthContext,
  args: {
    before: PoHeaderRow;
    after: PoHeaderRow;
    beforeLines: PoLineRow[];
    afterLines: PoLineRow[];
    showMoney: boolean;
  },
): Promise<void> {
  const { before, after, showMoney } = args;
  const refId = after.code;
  const headerFields = showMoney
    ? [...PO_HEADER_FIELDS, ...PO_MONEY_HEADER_FIELDS]
    : PO_HEADER_FIELDS;
  const headerChanges: ActivityChange[] = [];
  if (before.code !== after.code) {
    headerChanges.push({ field: 'code', label: 'PO No.', before: before.code, after: after.code });
  }
  if ((before.vendorId ?? null) !== (after.vendorId ?? null)) {
    const ids = [before.vendorId, after.vendorId].filter((v): v is string => !!v);
    const vrows =
      ids.length > 0
        ? await tx
            .select({ id: vendors.id, code: vendors.code })
            .from(vendors)
            .where(inArray(vendors.id, ids))
        : [];
    const codeOf = (vid: string | null): string | null =>
      vid ? (vrows.find((r) => r.id === vid)?.code ?? null) : null;
    headerChanges.push({
      field: 'vendorId',
      label: 'Vendor',
      before: codeOf(before.vendorId) ?? before.vendorCodeText ?? null,
      after: codeOf(after.vendorId) ?? after.vendorCodeText ?? null,
    });
  }
  headerChanges.push(...diffFields(before, after, headerFields));
  if (headerChanges.length > 0) {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'PurchaseOrder',
        entityId: after.id,
        refId,
        changes: headerChanges,
        detail: `Edited ${refId}`,
      },
      companyId,
      user,
    );
  }

  const lineFields = showMoney ? [...PO_LINE_FIELDS, ...PO_MONEY_LINE_FIELDS] : PO_LINE_FIELDS;
  const beforeById = new Map(args.beforeLines.map((l) => [l.id, l]));
  const afterIds = new Set(args.afterLines.map((l) => l.id));
  const lineLabel = (l: PoLineRow): string =>
    `${l.itemCodeText ?? l.itemName ?? 'Item'} × ${Number(l.qty)}`;
  for (const line of args.afterLines) {
    const prev = beforeById.get(line.id);
    const changes: ActivityChange[] = prev
      ? diffFields(prev, line, lineFields)
      : [{ field: 'line', label: 'Line added', before: null, after: lineLabel(line) }];
    if (changes.length === 0) continue;
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'PurchaseOrder',
        entityId: after.id,
        refId,
        lineRef: `Line ${line.lineNo}`,
        qty: line.qty,
        changes,
        detail: prev
          ? `Edited ${refId} Line ${line.lineNo}`
          : `Added Line ${line.lineNo} to ${refId}`,
      },
      companyId,
      user,
    );
  }
  for (const prev of args.beforeLines) {
    if (afterIds.has(prev.id)) continue;
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'PurchaseOrder',
        entityId: after.id,
        refId,
        lineRef: `Line ${prev.lineNo}`,
        changes: [{ field: 'line', label: 'Line removed', before: lineLabel(prev), after: null }],
        detail: `Removed Line ${prev.lineNo} from ${refId}`,
      },
      companyId,
      user,
    );
  }
}

async function mergeLines(
  tx: DbTransaction,
  purchaseOrderId: string,
  companyId: string,
  inputLines: PurchaseOrderLineInput[],
  user: AuthContext,
  /** False when the caller may not see money on this form — their payload's
   *  `rate` is then ignored on an EXISTING line so the stored figure survives.
   *  A NEW line still takes the input (there is no stored value to protect). */
  showMoney: boolean,
): Promise<void> {
  const existing = await tx
    .select({
      id: purchaseOrderLines.id,
      lineNo: purchaseOrderLines.lineNo,
      itemId: purchaseOrderLines.itemId,
      sourcePrId: purchaseOrderLines.sourcePrId,
      sourceJcOpId: purchaseOrderLines.sourceJcOpId,
    })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.purchaseOrderId, purchaseOrderId),
        isNull(purchaseOrderLines.deletedAt),
      ),
    );
  const existingById = new Map(existing.map((e) => [e.id, e]));

  const directIds = inputLines.flatMap((l) => (l.itemId ? [l.itemId] : []));
  await assertItemIdsExist(tx, directIds, companyId);
  const codesToResolve = inputLines
    .filter((l) => !l.itemId && l.itemCodeText)
    .map((l) => l.itemCodeText!.trim());
  const resolved = await resolveItemCodes(tx, codesToResolve, companyId);
  // ADR-195: a customer's party-supplied material must never go on a PO.
  await assertNoPartyMaterialLines(tx, [...directIds, ...resolved.values()], companyId);
  // ADR-217: an edit may also raise a line against an NC — same existence /
  // company / live check as the create path.
  await assertNcIdsExist(
    tx,
    inputLines.flatMap((l) => (l.sourceNcId ? [l.sourceNcId] : [])),
    companyId,
  );

  const seenInputIds = new Set<string>();
  const toInsert: PurchaseOrderLineInput[] = [];
  const toUpdate: Array<{ id: string; data: PurchaseOrderLineInput }> = [];

  for (const l of inputLines) {
    if (l.id && existingById.has(l.id)) {
      seenInputIds.add(l.id);
      toUpdate.push({ id: l.id, data: l });
    } else {
      toInsert.push(l);
    }
  }

  const absentIds = existing.map((e) => e.id).filter((eid) => !seenInputIds.has(eid));
  // ADR-189 — a line that covers an outsourced job-card op cannot simply be
  // dropped on edit: the op would keep pointing at a deleted line and wait for
  // it forever. Rejecting or short-closing the PO releases the op properly.
  const droppedOsp = existing.find((e) => absentIds.includes(e.id) && e.sourceJcOpId);
  if (droppedOsp) {
    throw new ConflictError(
      `Line ${droppedOsp.lineNo} covers an outsourced Job Card operation and cannot be removed here. ` +
        'Reject the PO (draft) or Short Close it to release the operation.',
    );
  }
  if (absentIds.length > 0) {
    await tx
      .update(purchaseOrderLines)
      .set({ ...softDeleteStamp(user), updatedBy: user.id })
      .where(inArray(purchaseOrderLines.id, absentIds));
  }

  for (const u of toUpdate) {
    const refs = resolveLineItemRefs(u.data, resolved);
    const lineUpdate: Record<string, unknown> = { updatedBy: user.id };
    if (u.data.lineNo !== undefined) lineUpdate['lineNo'] = u.data.lineNo;
    if (u.data.itemId !== undefined || u.data.itemCodeText !== undefined) {
      lineUpdate['itemId'] = refs.itemId;
      lineUpdate['itemCodeText'] = refs.itemCodeText;
    }
    if (u.data.itemName !== undefined) lineUpdate['itemName'] = u.data.itemName;
    if (u.data.qty !== undefined) {
      // Decimal Qty is for KGS / MTR items; a NOS / SET item stays whole (0172).
      const itemIdNow =
        'itemId' in lineUpdate
          ? (lineUpdate['itemId'] as string | null)
          : (existingById.get(u.id)?.itemId ?? null);
      await assertLineQtysFitUom(tx, companyId, [{ itemId: itemIdNow, qty: u.data.qty }]);
      lineUpdate['qty'] = u.data.qty;
    }
    if (u.data.rate !== undefined && showMoney) lineUpdate['rate'] = rateToString(u.data);
    // received_qty is mutated by the GRN cascade only (T-036c). The form
    // never re-writes it; ignore even if the caller sends one.
    if (u.data.dueDate !== undefined) lineUpdate['dueDate'] = u.data.dueDate ?? null;
    if (u.data.sourceSoLineId !== undefined)
      lineUpdate['sourceSoLineId'] = u.data.sourceSoLineId ?? null;
    if (u.data.sourceJcOpId !== undefined) lineUpdate['sourceJcOpId'] = u.data.sourceJcOpId ?? null;
    // The line's PR link is editable like any other field on the line. Moving
    // or clearing it is squared up below (ADR-189): the new PR is marked
    // converted, and the old one reopens once no live PO line holds it.
    if (u.data.sourcePrId !== undefined) lineUpdate['sourcePrId'] = u.data.sourcePrId ?? null;
    // ADR-217 — the NC link moves and clears like the PR link beside it. There
    // is no PR-style balance to square up afterwards: an NC is one rejection,
    // not a quantity several orders draw down.
    if (u.data.sourceNcId !== undefined) lineUpdate['sourceNcId'] = u.data.sourceNcId ?? null;
    if (u.data.ramRemark !== undefined) lineUpdate['ramRemark'] = u.data.ramRemark ?? null;
    if (u.data.lineRemarks !== undefined) lineUpdate['lineRemarks'] = u.data.lineRemarks ?? null;

    await tx.update(purchaseOrderLines).set(lineUpdate).where(eq(purchaseOrderLines.id, u.id));
  }

  // ADR-189 — PO edit follows PO create: a line added against a PR inherits the
  // PR's SO line and job-card op (unless named), the op is linked to the new
  // PO line, and the PR is marked converted. Same helpers as create.
  const newPrIds = [...new Set(toInsert.flatMap((l) => (l.sourcePrId ? [l.sourcePrId] : [])))];
  const prLinkRows =
    newPrIds.length === 0
      ? []
      : await tx
          .select({
            id: purchaseRequests.id,
            sourceJcOpId: purchaseRequests.sourceJcOpId,
            sourceSoLineId: purchaseRequests.sourceSoLineId,
            operation: purchaseRequests.operation,
          })
          .from(purchaseRequests)
          .where(
            and(
              inArray(purchaseRequests.id, newPrIds),
              eq(purchaseRequests.companyId, companyId),
              isNull(purchaseRequests.deletedAt),
            ),
          );
  const prLinkById = new Map(prLinkRows.map((r) => [r.id, r]));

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
        purchaseOrderId,
        lineNo: newLineNos[i]!,
        itemId: refs.itemId,
        itemCodeText: refs.itemCodeText,
        itemName: l.itemName,
        qty: l.qty,
        rate: rateToString(l),
        receivedQty: l.receivedQty ?? 0,
        dueDate: l.dueDate ?? null,
        sourceSoLineId:
          l.sourceSoLineId ??
          (l.sourcePrId ? (prLinkById.get(l.sourcePrId)?.sourceSoLineId ?? null) : null),
        sourceJcOpId:
          l.sourceJcOpId ??
          (l.sourcePrId ? (prLinkById.get(l.sourcePrId)?.sourceJcOpId ?? null) : null),
        sourcePrId: l.sourcePrId ?? null,
        // ADR-217 — the non-conformance a line added on an edit answers.
        sourceNcId: l.sourceNcId ?? null,
        ramRemark: l.ramRemark ?? null,
        lineRemarks:
          l.lineRemarks?.trim() ||
          (l.sourcePrId ? (prLinkById.get(l.sourcePrId)?.operation?.trim() ?? null) : null),
        createdBy: user.id,
        updatedBy: user.id,
      };
    });
    // Decimal Qty is for KGS / MTR items; a NOS / SET item stays whole (0172).
    await assertLineQtysFitUom(tx, companyId, values);
    const insertedLines = await tx.insert(purchaseOrderLines).values(values).returning();
    for (const line of insertedLines) {
      if (!line.sourceJcOpId) continue;
      await linkJcOpToPoLine(tx, {
        companyId,
        jcOpId: line.sourceJcOpId,
        purchaseOrderLineId: line.id,
        qty: line.qty,
        userId: user.id,
      });
    }
  }

  // PRs this save NEWLY draws on → converted (first PO stamp kept). Lines that
  // keep their PR are not re-stamped (the form posts every line's PR on every
  // save), and a cancelled PO never re-claims the PRs its cancel released.
  const hdr = await tx
    .select({ status: purchaseOrders.status })
    .from(purchaseOrders)
    .where(eq(purchaseOrders.id, purchaseOrderId))
    .limit(1);
  const poCancelled = hdr[0]?.status === 'cancelled';
  const nowPrIds = new Set<string>(newPrIds);
  for (const u of toUpdate) {
    const before = existingById.get(u.id)?.sourcePrId ?? null;
    if (u.data.sourcePrId && u.data.sourcePrId !== before) nowPrIds.add(u.data.sourcePrId);
  }
  for (const prId of poCancelled ? [] : nowPrIds) {
    await tx
      .update(purchaseRequests)
      .set({ ...firstPoStamp(purchaseOrderId), status: 'po_created', updatedBy: user.id })
      .where(
        and(
          eq(purchaseRequests.id, prId),
          eq(purchaseRequests.companyId, companyId),
          sql`${purchaseRequests.status} <> 'cancelled'`,
        ),
      );
  }

  // PRs this PO no longer draws on (line dropped or re-pointed) → back to
  // Approved / Open when no other live PO line holds them, as a rejected PO's are.
  const lostPrIds = new Set<string>();
  for (const e of existing) {
    if (!e.sourcePrId) continue;
    const upd = toUpdate.find((u) => u.id === e.id);
    // Not sent → unchanged; sent (a null clears it) → compare. (The web form
    // omits an empty PR, so today only an API caller clears one.)
    const stillHere = upd
      ? upd.data.sourcePrId === undefined || upd.data.sourcePrId === e.sourcePrId
      : false;
    if (!stillHere && !nowPrIds.has(e.sourcePrId)) lostPrIds.add(e.sourcePrId);
  }
  for (const prId of lostPrIds) {
    const holder = await tx
      .select({ id: purchaseOrderLines.id })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
      .where(
        and(
          eq(purchaseOrderLines.sourcePrId, prId),
          isNull(purchaseOrderLines.deletedAt),
          isNull(purchaseOrders.deletedAt),
          sql`${purchaseOrders.status} <> 'cancelled'`,
        ),
      )
      .limit(1);
    if (holder[0]) continue;
    await tx
      .update(purchaseRequests)
      .set({
        status: sql`CASE WHEN ${purchaseRequests.approvedAt} IS NOT NULL THEN 'approved' ELSE 'open' END::pr_status`,
        poId: sql`CASE WHEN ${purchaseRequests.poId} = ${purchaseOrderId}::uuid THEN NULL ELSE ${purchaseRequests.poId} END`,
        poCreatedAt: sql`CASE WHEN ${purchaseRequests.poId} = ${purchaseOrderId}::uuid THEN NULL ELSE ${purchaseRequests.poCreatedAt} END`,
        updatedBy: user.id,
      })
      .where(and(eq(purchaseRequests.id, prId), eq(purchaseRequests.status, 'po_created')));
  }
}

export async function softDeletePurchaseOrder(
  id: string,
  user: AuthContext,
  reason?: string | null,
): Promise<{ ok: true }> {
  // Delete is not one of the four tier actions, so "L5 Department Admin and
  // above" is expressed as the pair only L5/L6 hold: L3 has edit without
  // approve, L4 has approve without edit. Previously this was `requireWriteRole`
  // alone, which let any manager delete a PO through the API while the UI only
  // ever offered Delete to admins.
  await requireFormAccess(user, 'po_create', 'edit');
  await requireFormAccess(user, 'po_create', 'approve');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const existing = await tx
      .select({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        vendorCodeText: purchaseOrders.vendorCodeText,
      })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.companyId, companyId),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    const row = existing[0];
    if (!row) {
      throw new NotFoundError('PO not found. It may have been moved to Trash.');
    }
    // G9a: a PO with goods moved against it cannot simply vanish — the
    // challan / receipt would point at nothing. Cancelled challans do not
    // count. Named so the user knows which document holds it.
    const liveDoc = await poLiveGoodsDoc(tx, companyId, id);
    if (liveDoc) {
      throw new ConflictError(
        `Cannot delete PO ${row.code}: goods have moved against it (${liveDoc}). Cancel that document first.`,
      );
    }
    const stamp = softDeleteStamp(user);
    await tx
      .update(purchaseOrderLines)
      .set({ ...stamp, updatedBy: user.id })
      .where(and(eq(purchaseOrderLines.purchaseOrderId, id), isNull(purchaseOrderLines.deletedAt)));
    await tx
      .update(purchaseOrders)
      .set({ ...stamp, updatedBy: user.id })
      .where(eq(purchaseOrders.id, id));
    // G9a: hand the outsourced ops and the PRs back (see releaseJcOpsForCancelledPo).
    await releaseJcOpsForCancelledPo(tx, companyId, { id, code: row.code }, user);
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Delete,
        entity: 'PurchaseOrder',
        entityId: id,
        detail: poDetail(row.code, row.vendorCodeText),
        refId: row.code,
        reason: reason ?? null,
      },
      companyId,
      user,
    );
    return { ok: true };
  });
}

// ─── Cancel / delete: release the outsourced ops (G9a) ─────────────────────
//
// Before this, rejecting a draft PO (or deleting one) left every jc_ops row it
// covered at `po_created` with `outsource_po_line_id` pointing at a dead line:
// the op could never take another PO, Gen DC stayed gated on it, and the PR
// behind it read `po_created` for a purchase that no longer existed. Modelled
// on releaseSourceJcOps in purchase-requests/service.ts.

/** Code of the first document that has moved goods against this PO and is
 *  still alive — a non-cancelled Delivery Challan, a JW outward DC, or a GRN
 *  line — or null when the PO can be cancelled cleanly. Unlike
 *  poGoodsMovementDoc, a CANCELLED challan does not count: it moved nothing. */
async function poLiveGoodsDoc(
  tx: DbTransaction,
  companyId: string,
  poId: string,
): Promise<string | null> {
  const [dc, jwDc, grnLine] = await Promise.all([
    tx
      .select({ code: deliveryChallans.code })
      .from(deliveryChallans)
      .where(
        and(
          eq(deliveryChallans.companyId, companyId),
          eq(deliveryChallans.purchaseOrderId, poId),
          sql`${deliveryChallans.status} <> 'cancelled'`,
          isNull(deliveryChallans.deletedAt),
        ),
      )
      .limit(1),
    tx
      .select({ code: jwDcOutward.code })
      .from(jwDcOutward)
      .where(
        and(
          eq(jwDcOutward.companyId, companyId),
          eq(jwDcOutward.purchaseOrderId, poId),
          isNull(jwDcOutward.deletedAt),
        ),
      )
      .limit(1),
    // GRN lines by PO LINE, not only by header: a receipt raised against the
    // line from another screen still counts.
    tx
      .select({ code: goodsReceiptNotes.code })
      .from(goodsReceiptNoteLines)
      .innerJoin(
        goodsReceiptNotes,
        eq(goodsReceiptNotes.id, goodsReceiptNoteLines.goodsReceiptNoteId),
      )
      .innerJoin(
        purchaseOrderLines,
        eq(purchaseOrderLines.id, goodsReceiptNoteLines.purchaseOrderLineId),
      )
      .where(
        and(
          eq(goodsReceiptNotes.companyId, companyId),
          eq(purchaseOrderLines.purchaseOrderId, poId),
          isNull(goodsReceiptNoteLines.deletedAt),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .limit(1),
  ]);
  return dc[0]?.code ?? jwDc[0]?.code ?? grnLine[0]?.code ?? null;
}

/** Free every outsourced op and PR this PO was holding. Runs inside the
 *  caller's tx, AFTER the PO row has been marked cancelled / deleted.
 *
 *  Per jc_ops row whose `outsource_po_line_id` is one of this PO's lines:
 *   - its jc_op_po_lines rows on this PO are soft-deleted;
 *   - if another live link (a second PO) still covers the op, the legacy
 *     column is re-pointed at that line and the op keeps its status;
 *   - otherwise `outsource_po_line_id` is cleared and the op goes back to
 *     `pr_raised` when its PR is still alive, or all the way to NULL (no PR)
 *     when the PR is cancelled / gone — the same resting state
 *     releaseSourceJcOps leaves, so the JC edit auto-PR can raise a fresh one.
 *  Per PR this PO drew on (line source_pr_id or the op's outsource_pr_id):
 *   - when no OTHER live PO line remains, status goes back from `po_created`
 *     to `approved` (if it had been approved) or `open`, and the first-PO
 *     stamp (po_id / po_created_at) is cleared if it named this PO — with the
 *     lines soft-deleted, a stale po_id would make deriveOrderedQty read the
 *     PR as fully bought forever (the legacy rule there). */
async function releaseJcOpsForCancelledPo(
  tx: DbTransaction,
  companyId: string,
  po: { id: string; code: string },
  user: AuthContext,
): Promise<void> {
  const now = new Date();
  // Every line of this PO, soft-deleted or not: an op may still point at one.
  const lineRows = await tx
    .select({ id: purchaseOrderLines.id, sourcePrId: purchaseOrderLines.sourcePrId })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.purchaseOrderId, po.id),
        eq(purchaseOrderLines.companyId, companyId),
      ),
    );
  const lineIds = lineRows.map((l) => l.id);
  if (lineIds.length === 0) return;

  const ops = await tx
    .select({
      id: jcOps.id,
      jobCardId: jcOps.jobCardId,
      opSeq: jcOps.opSeq,
      operation: jcOps.operation,
      outsourcePrId: jcOps.outsourcePrId,
      outsourceStatus: jcOps.outsourceStatus,
    })
    .from(jcOps)
    .where(
      and(
        eq(jcOps.companyId, companyId),
        inArray(jcOps.outsourcePoLineId, lineIds),
        isNull(jcOps.deletedAt),
      ),
    );

  // The multi-PO links on this PO's lines are dead with it.
  await tx
    .update(jcOpPoLines)
    .set({ deletedAt: now, updatedAt: now, updatedBy: user.id })
    .where(
      and(
        eq(jcOpPoLines.companyId, companyId),
        inArray(jcOpPoLines.purchaseOrderLineId, lineIds),
        isNull(jcOpPoLines.deletedAt),
      ),
    );

  // PRs in play: the lines' source PRs plus the ops' own PR links.
  const prIds = Array.from(
    new Set(
      [...lineRows.map((l) => l.sourcePrId), ...ops.map((o) => o.outsourcePrId)].filter(
        (v): v is string => Boolean(v),
      ),
    ),
  );
  const prRows =
    prIds.length === 0
      ? []
      : await tx
          .select({
            id: purchaseRequests.id,
            code: purchaseRequests.code,
            status: purchaseRequests.status,
            poId: purchaseRequests.poId,
            approvedAt: purchaseRequests.approvedAt,
          })
          .from(purchaseRequests)
          .where(
            and(
              eq(purchaseRequests.companyId, companyId),
              inArray(purchaseRequests.id, prIds),
              isNull(purchaseRequests.deletedAt),
            ),
          );
  const prById = new Map(prRows.map((p) => [p.id, p]));

  const jcCodeById = new Map<string, string>();
  if (ops.length > 0) {
    const jcRows = await tx
      .select({ id: jobCards.id, code: jobCards.code })
      .from(jobCards)
      .where(inArray(jobCards.id, Array.from(new Set(ops.map((o) => o.jobCardId)))));
    for (const r of jcRows) jcCodeById.set(r.id, r.code);
  }

  for (const op of ops) {
    // A second, still-live PO on this op? Keep the op committed to it.
    const other = await tx
      .select({ purchaseOrderLineId: jcOpPoLines.purchaseOrderLineId })
      .from(jcOpPoLines)
      .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.id, jcOpPoLines.purchaseOrderLineId))
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
      .where(
        and(
          eq(jcOpPoLines.jcOpId, op.id),
          isNull(jcOpPoLines.deletedAt),
          isNull(purchaseOrderLines.deletedAt),
          isNull(purchaseOrders.deletedAt),
          sql`${purchaseOrders.status} <> 'cancelled'`,
        ),
      )
      .orderBy(asc(jcOpPoLines.createdAt))
      .limit(1);
    const jcCode = jcCodeById.get(op.jobCardId) ?? op.jobCardId;
    if (other[0]) {
      await tx
        .update(jcOps)
        .set({
          outsourcePoLineId: other[0].purchaseOrderLineId,
          updatedAt: now,
          updatedBy: user.id,
        })
        .where(eq(jcOps.id, op.id));
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.Edit,
          entity: 'JobCard',
          entityId: op.jobCardId,
          opRef: `Op ${opSrNo(op.opSeq)} · ${op.operation}`,
          // display rule — see opSrNo in @innovic/shared
          detail: `${jcCode} Op${opSrNo(op.opSeq)} "${op.operation}" — PO ${po.code} cancelled; op stays on its other purchase order`,
          refId: jcCode,
        },
        companyId,
        user,
      );
      continue;
    }
    const pr = op.outsourcePrId ? prById.get(op.outsourcePrId) : undefined;
    const prAlive = pr !== undefined && pr.status !== 'cancelled';
    await tx
      .update(jcOps)
      .set({
        outsourcePoLineId: null,
        outsourcePrId: prAlive ? op.outsourcePrId : null,
        outsourceStatus: prAlive ? 'pr_raised' : null,
        updatedAt: now,
        updatedBy: user.id,
      })
      .where(eq(jcOps.id, op.id));
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'JobCard',
        entityId: op.jobCardId,
        opRef: `Op ${opSrNo(op.opSeq)} · ${op.operation}`,
        detail:
          `${jcCode} Op${opSrNo(op.opSeq)} "${op.operation}" — released from PO ${po.code} (cancelled): ` +
          (prAlive && pr ? `back to PR raised (${pr.code})` : 'no PR — awaiting a fresh PR'),
        refId: jcCode,
      },
      companyId,
      user,
    );
  }

  // PRs: reopen the ones this was the only purchase order for.
  for (const pr of prRows) {
    if (pr.status !== 'po_created') continue;
    const remaining = await tx
      .select({ id: purchaseOrderLines.id })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
      .where(
        and(
          eq(purchaseOrderLines.sourcePrId, pr.id),
          sql`${purchaseOrderLines.purchaseOrderId} <> ${po.id}::uuid`,
          isNull(purchaseOrderLines.deletedAt),
          isNull(purchaseOrders.deletedAt),
          sql`${purchaseOrders.status} <> 'cancelled'`,
        ),
      )
      .limit(1);
    if (remaining[0]) continue;
    const backTo = pr.approvedAt ? 'approved' : 'open';
    await tx
      .update(purchaseRequests)
      .set({
        status: backTo,
        ...(pr.poId === po.id ? { poId: null, poCreatedAt: null } : {}),
        updatedBy: user.id,
        updatedAt: now,
      })
      .where(eq(purchaseRequests.id, pr.id));
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'PurchaseRequest',
        entityId: pr.id,
        changes: [
          {
            field: 'status',
            label: 'PR Status',
            before: 'PO Created',
            after: backTo === 'approved' ? 'Approved' : 'Open',
          },
        ],
        detail: `${pr.code} back to ${backTo === 'approved' ? 'Approved' : 'Open'} — PO ${po.code} was cancelled`,
        refId: pr.code,
      },
      companyId,
      user,
    );
  }
}

// ─── Create-from-PR ───────────────────────────────────────────────────────

/** Convert a PR into a single-line PO in one transaction.
 *
 *  The PR must not be cancelled and must still have quantity left to order —
 *  it may already have been partly bought, in which case THIS PO covers the
 *  remaining balance, not the original qty (ADR-152 phase 2). A short-closed
 *  balance is refused outright.
 *
 *  Side-effects on the PR row: status='po_created', plus poId / poCreatedAt
 *  when this is its first purchase order. */
export async function createPurchaseOrderFromPr(
  input: CreatePurchaseOrderFromPrInput,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  // Converting a PR raises a NEW PO — the `entry` action, same as create.
  await requireFormAccess(user, 'po_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    // Same lock ORDER as create / batch: PO series first, then the PR rows —
    // two opposite orders on the same PR could deadlock. (Re-taken below where
    // the number is picked; an advisory xact lock is re-entrant.)
    await lockDocSeries(tx, companyId, 'purchase_orders');
    const prRows = await tx
      .select()
      .from(purchaseRequests)
      .where(
        and(
          eq(purchaseRequests.id, input.prId),
          eq(purchaseRequests.companyId, companyId),
          isNull(purchaseRequests.deletedAt),
        ),
      )
      .limit(1)
      // S5 — lock the PR before its balance is read: a second Create PO on
      // the same PR (another tab / user) waits, then sees this PO's qty.
      .for('update');
    const pr = prRows[0];
    if (!pr) throw new NotFoundError('PR not found. It may have been moved to Trash.');
    const switches = await readApprovalSwitches(tx, companyId);
    assertPrConvertible(pr, switches);
    // Quantity, not a boolean (ADR-152 phase 2): a PR is convertible for as
    // long as it has balance left, so a PR for 100 already covered for 10 can
    // be converted again for the other 90.
    const prBalance = (await loadPrBalances(tx, [pr])).get(pr.id)!;
    assertPrCanTakeAnotherPo(pr, prBalance);
    // The line this path raises is the PR's REMAINING balance, not its original
    // qty. Hard-coding pr.qty would make the second PO ask for the full 100 all
    // over again — the exact double-order this phase exists to stop.
    const convertQty = prBalance.balanceQty;

    // Vendor override: validated the same way the main create path validates
    // its header vendor, and its code snapshotted for the PO's own text column.
    const overrideVendorId = input.header.vendorId ?? null;
    let overrideVendorCode: string | null = null;
    if (overrideVendorId) {
      await assertVendorExists(tx, overrideVendorId, companyId);
      const vRows = await tx
        .select({ code: vendors.code })
        .from(vendors)
        .where(eq(vendors.id, overrideVendorId))
        .limit(1);
      overrideVendorCode = vRows[0]?.code ?? null;
    }
    // No override: the new PO takes the PR's vendor — still a NEW link, so an
    // inactive vendor on the PR is refused the same way (A10).
    if (!overrideVendorId && pr.vendorId) {
      await assertVendorExists(tx, pr.vendorId, companyId);
    }

    // Derive the PO type from the SOURCE PR, not the form: an OSP/job-work PR
    // (jw_osp, or linked to a JC op) → job_work; a service PR → service; a plain
    // buy (e.g. a direct_purchase plan's standard PR with no JC op) → standard.
    // Prevents a buy being mistyped job_work — which wrongly exposed the
    // outward-DC flow and hid the Receive/GRN action (IN-PO-00004 / PLN-0006
    // case). 'service' was previously unreachable: it fell out of the two-way
    // test as 'standard', so a service PR became a buying PO.
    //
    // Resolved HERE, above the code, because it also picks the series the new
    // PO is numbered in: a job-work PR converts into IN-JWPO-…, a service PR
    // into IN-SPO-…. It is the same value written to po_type below.
    const fromPrType =
      pr.prType === 'jw_osp' || pr.sourceJcOpId
        ? 'job_work'
        : pr.prType === 'service'
          ? 'service'
          : 'standard';

    // Blank code ⇒ auto-generate the next code in that series (same as the main
    // create path). A code typed by hand is kept, with /R1 stamped on it when it
    // arrives without a revision.
    await lockDocSeries(tx, companyId, 'purchase_orders');
    const suppliedFromPrCode = input.header.code?.trim();
    const code = suppliedFromPrCode
      ? codeWithRevision(suppliedFromPrCode)
      : await nextPoCode(tx, companyId, fromPrType);

    // Code uniqueness on the new PO
    const dup = await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.companyId, companyId),
          eq(purchaseOrders.code, code),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    if (dup.length > 0) {
      throw new ConflictError(`PO No. "${code}" already exists.`);
    }

    // Stored totals from the single PR-derived line (qty × est cost) + header tax.
    const fromPrTotals = computePoTotals(
      [{ qty: convertQty, rate: pr.estCost }],
      Number(input.header.sgstPct ?? 0),
      Number(input.header.cgstPct ?? 0),
      Number(input.header.igstPct ?? 0),
    );
    // Insert PO header (vendor + audit-snapshot of PR code).
    const insertedPos = await tx
      .insert(purchaseOrders)
      .values({
        companyId,
        code,
        poDate: input.header.poDate,
        // Type derived from the source PR above — it also chose the series this
        // PO's code was drawn from, so the two cannot disagree.
        poType: fromPrType,
        // The PR's vendor is the default, not a fixed rule: an OSP-generated PR
        // carries the `(vendor TBD)` sentinel in vendorCodeText with no
        // vendor_id, so without an override the PO inherited a placeholder
        // vendor that could not be corrected on the way through. When the caller
        // picks one, its code is snapshotted and the free text dropped, matching
        // resolveItemRefs' "a real link beats carried text" rule.
        vendorId: overrideVendorId ?? pr.vendorId,
        vendorCodeText: overrideVendorId ? overrideVendorCode : pr.vendorCodeText,
        // ADR-189 — draft while PO approval is on, like every other new PO.
        status: switches.poApproval ? ('draft' as const) : ('open' as const),
        dueDate: input.header.dueDate ?? pr.requiredDate ?? null,
        taxType: input.header.taxType ?? null,
        sgstPct: pctToString(input.header.sgstPct ?? 0),
        cgstPct: pctToString(input.header.cgstPct ?? 0),
        igstPct: pctToString(input.header.igstPct ?? 0),
        subtotal: fromPrTotals.subtotal,
        taxAmount: fromPrTotals.taxAmount,
        totalAmount: fromPrTotals.totalAmount,
        prId: pr.id,
        prCodeText: pr.code,
        remarks:
          input.header.remarks ??
          (pr.operation ? `From PR ${pr.code} — ${pr.operation}` : `From PR ${pr.code}`),
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const header = insertedPos[0]!;

    // Insert single PO line from PR fields.
    const itemNameForLine = pr.itemName ?? pr.itemCodeText ?? 'Item';
    // A PR raised before the item-link fix (or by any caller that sent only the
    // typed code) carries item_code_text with a null item_id. Re-resolve here so
    // the PO line is linked even when its source PR is not — item_id is what the
    // GRN stock credit keys on.
    const prItemId =
      pr.itemId ??
      (pr.itemCodeText
        ? ((await resolveItemCodes(tx, [pr.itemCodeText.trim()], companyId)).get(
            pr.itemCodeText.trim(),
          ) ?? null)
        : null);
    // ADR-195: a customer's party-supplied material must never reach a PO — not
    // even via a PR→PO convert.
    await assertNoPartyMaterialLines(tx, [prItemId], companyId);
    const insertedLines = await tx
      .insert(purchaseOrderLines)
      .values({
        companyId,
        purchaseOrderId: header.id,
        lineNo: 1,
        itemId: prItemId,
        itemCodeText: prItemId ? null : pr.itemCodeText,
        itemName: itemNameForLine,
        qty: convertQty,
        rate: pr.estCost,
        receivedQty: 0,
        dueDate: pr.requiredDate ?? null,
        sourceSoLineId: pr.sourceSoLineId,
        sourceJcOpId: pr.sourceJcOpId,
        // Per-line provenance (0103), alongside the header's pr_id — so every
        // PO line in the system can answer "which PR?" the same way, whether it
        // came from here, the batch convert, or the PO form.
        sourcePrId: pr.id,
        // Same as the batch convert: the PR's operation is the line's process.
        lineRemarks: pr.operation ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();

    // Side-effect: stamp PR with the status flip, and with the PO link only if
    // this is its FIRST purchase order (firstPoStamp) — a later PO must not
    // overwrite the earlier link and lose it.
    await tx
      .update(purchaseRequests)
      .set({
        ...firstPoStamp(header.id),
        status: 'po_created',
        updatedBy: user.id,
      })
      .where(eq(purchaseRequests.id, pr.id));

    // Advance the linked outsource jc_op so the DC→receive cascade can complete
    // it. Without this, an OSP PR converted here leaves the op stuck at
    // 'pr_raised' with a null outsource_po_line_id (mirrors osp-cascade's
    // auto-PO path, which already does this).
    //
    // Writes the jc_op_po_lines link (0118) and stamps the legacy column only
    // when it is still empty. This path used to stamp it UNCONDITIONALLY, so a
    // second PO against the same OSP request re-pointed the op at the new line
    // and the first line's challan and receipt could never cascade back.
    if (pr.sourceJcOpId) {
      await linkJcOpToPoLine(tx, {
        companyId,
        jcOpId: pr.sourceJcOpId,
        purchaseOrderLineId: insertedLines[0]!.id,
        qty: insertedLines[0]!.qty,
        userId: user.id,
      });
    }

    // Audit: emit two rows in the same tx — one for the new PO (CREATE),
    // one for the PR (PR_CONVERT, status flip from this side). Keeps both
    // entities' audit trails complete from their own refId perspective.
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'PurchaseOrder',
        entityId: header.id,
        detail: poDetail(header.code, header.vendorCodeText),
        refId: header.code,
        qty: sumLineQty(insertedLines),
      },
      companyId,
      user,
    );
    await emitActivityLog(
      tx,
      {
        action: 'PR_CONVERT',
        entity: 'PurchaseRequest',
        entityId: pr.id,
        detail: `${pr.code} → ${header.code}`,
        refId: pr.code,
      },
      companyId,
      user,
    );

    return {
      ...toPurchaseOrder(header),
      vendorName: null,
      lines: insertedLines.map((row) => toPurchaseOrderLine(row, null, pr.code)),
    };
  });
}

// ─── Approval flow (ADR-036/ADR-037 follow-up; limit gate ADR-038) ──
//
// Mirror of legacy _approvePO L21716 + _rejectPO L21758. Eligibility:
// (a) caller must be admin OR in approval_config.po_approvers; (b) PO
// must currently be in 'draft' status; (c) for a non-admin approver the
// PO value must not exceed their approval ceiling (ADR-038).
//
// PO value = Σ(qty × rate) over the PO's active lines — no tax, matching
// legacy `tVal` (L21727). Effective ceiling for a non-admin approver =
// the caller's personal users.approval_limit when set (>0), else the
// company approval_config.po_manager_limit, else the legacy default of
// 100000 (_getUserApprovalLimit L21602). Admin = unlimited.

const DEFAULT_PO_APPROVAL_LIMIT = 100_000;

interface ApprovalContext {
  isApprover: boolean;
  isAdmin: boolean;
  /** Effective ceiling for a non-admin approver (₹). Infinity for admins. */
  approvalCeiling: number;
}

export async function loadApprovalContext(
  tx: DbTransaction,
  companyId: string,
  userId: string,
  userRole: string,
): Promise<ApprovalContext> {
  const isAdmin = userRole === 'admin';
  if (isAdmin) return { isApprover: true, isAdmin: true, approvalCeiling: Infinity };

  const cfgRows = await tx
    .select({
      poApprovers: approvalConfig.poApprovers,
      poManagerLimit: approvalConfig.poManagerLimit,
    })
    .from(approvalConfig)
    .where(and(eq(approvalConfig.companyId, companyId), isNull(approvalConfig.deletedAt)))
    .limit(1);
  const approvers = Array.isArray(cfgRows[0]?.poApprovers)
    ? (cfgRows[0]!.poApprovers as string[])
    : [];

  const userRows = await tx
    .select({ approvalLimit: users.approvalLimit })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.companyId, companyId), isNull(users.deletedAt)))
    .limit(1);

  const personalLimit = Number(userRows[0]?.approvalLimit ?? 0);
  const companyLimit = Number(cfgRows[0]?.poManagerLimit ?? 0);
  const approvalCeiling =
    personalLimit > 0 ? personalLimit : companyLimit > 0 ? companyLimit : DEFAULT_PO_APPROVAL_LIMIT;

  return { isApprover: approvers.includes(userId), isAdmin: false, approvalCeiling };
}

/** Σ(qty × rate) over a PO's active lines — no tax (legacy `tVal` L21727). */
export async function sumPoLineValue(tx: DbTransaction, purchaseOrderId: string): Promise<number> {
  const lines = await tx
    .select({ qty: purchaseOrderLines.qty, rate: purchaseOrderLines.rate })
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.purchaseOrderId, purchaseOrderId),
        isNull(purchaseOrderLines.deletedAt),
      ),
    );
  return lines.reduce((sum, l) => sum + Number(l.qty) * Number(l.rate), 0);
}

async function getPurchaseOrderInternal(
  tx: DbTransaction,
  id: string,
  companyId: string,
): Promise<PurchaseOrderDetail> {
  const rows = await tx
    .select({ header: purchaseOrders, vendorName: vendors.name })
    .from(purchaseOrders)
    .leftJoin(vendors, eq(vendors.id, purchaseOrders.vendorId))
    .where(
      and(
        eq(purchaseOrders.id, id),
        eq(purchaseOrders.companyId, companyId),
        isNull(purchaseOrders.deletedAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('PO not found. It may have been moved to Trash.');

  const lineRows = await tx
    .select({
      row: purchaseOrderLines,
      sourcePrCode: purchaseRequests.code,
      // ADR-219 — NC No., joined like the PR code beside it so approve /
      // reject hand back the same provenance the detail read does.
      sourceNcCode: ncRegister.code,
    })
    .from(purchaseOrderLines)
    .leftJoin(
      purchaseRequests,
      and(
        eq(purchaseRequests.id, purchaseOrderLines.sourcePrId),
        isNull(purchaseRequests.deletedAt),
      ),
    )
    .leftJoin(
      ncRegister,
      and(eq(ncRegister.id, purchaseOrderLines.sourceNcId), isNull(ncRegister.deletedAt)),
    )
    .where(
      and(eq(purchaseOrderLines.purchaseOrderId, id), eq(purchaseOrderLines.companyId, companyId)),
    )
    .orderBy(asc(purchaseOrderLines.lineNo));

  return {
    ...toPurchaseOrder(row.header),
    vendorName: row.vendorName,
    lines: lineRows.map((r) =>
      toPurchaseOrderLine(r.row, null, r.sourcePrCode, null, null, null, r.sourceNcCode),
    ),
  };
}

export async function approvePurchaseOrder(
  id: string,
  remarks: string | null,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  requireWriteRole(user);
  // The Access Control matrix must also grant Approve on Purchase Orders —
  // an L3 Editor can raise a PO but cannot sign it off (0100).
  await requireFormAccess(user, 'po_create', 'approve');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const { isApprover, isAdmin, approvalCeiling } = await loadApprovalContext(
      tx,
      companyId,
      user.id,
      user.role,
    );
    if (!isApprover) {
      throw new AuthorizationError(
        'You do not have permission to approve POs. Ask an admin to add you to the approvers list.',
      );
    }

    // Locked (S5): approve vs reject vs a second approve serialize here.
    const existing = await tx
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
    const po = existing[0];
    if (!po) throw new NotFoundError('PO not found. It may have been moved to Trash.');
    if (po.status !== 'draft') {
      throw new ConflictError(
        `Cannot approve PO ${po.code}: it is ${poStatusLabel(po.status)}. Only Draft POs can be approved.`,
      );
    }

    // Self-approval allowed (owner decision 2026-10-01): the raiser MAY sign off
    // their own PO when they hold PO approve rights. All other gates stay
    // (write role, Access-Control Approve, on the po_approvers list, Draft status).
    const isSelf = po.createdBy === user.id;

    // Amount-limit gate (legacy _approvePO L21731). Admins bypass; a SELF-approval
    // also bypasses the limit (any value). Someone else approving still has theirs.
    if (!isAdmin && !isSelf) {
      const poValue = await sumPoLineValue(tx, id);
      if (poValue > approvalCeiling) {
        const fmt = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
        throw new AuthorizationError(
          `PO value ${fmt(poValue)} exceeds your approval limit of ${fmt(approvalCeiling)}. Admin approval required.`,
        );
      }
    }

    const approvedRows = await tx
      .update(purchaseOrders)
      .set({
        status: 'open',
        approvedBy: user.id,
        approvedAt: new Date(),
        approvalRemarks: remarks ?? null,
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.status, 'draft')))
      .returning({ id: purchaseOrders.id });
    assertRowUpdated(approvedRows, `PO ${po.code}`);

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Approve,
        entity: 'PurchaseOrder',
        entityId: id,
        changes: [{ field: 'status', label: 'PO Status', before: 'Draft', after: 'Open' }],
        detail:
          po.code +
          ' approved by ' +
          (user.fullName || user.email) +
          (remarks ? ' — ' + remarks : ''),
        refId: po.code,
      },
      companyId,
      user,
    );

    // ADR-190 addendum — no task auto-close here: a PO-linked task is usually a
    // delivery follow-up ("Follow up on PO …"), not an approval request, and
    // nothing on the task tells the two apart.

    return getPurchaseOrderInternal(tx, id, companyId);
  });
}

export async function rejectPurchaseOrder(
  id: string,
  reason: string,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  requireWriteRole(user);
  // Rejecting is the other half of approving — same permission (0100).
  await requireFormAccess(user, 'po_create', 'approve');
  const companyId = requireCompany(user);

  if (!reason || !reason.trim()) {
    throw new ValidationError('Reason is required to Reject.');
  }

  return withUserContext(user, async (tx) => {
    const { isApprover } = await loadApprovalContext(tx, companyId, user.id, user.role);
    if (!isApprover) {
      throw new AuthorizationError('You do not have permission to reject POs. Ask an admin.');
    }

    // Locked (S5): reject vs approve vs a second reject serialize here.
    const existing = await tx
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
    const po = existing[0];
    if (!po) throw new NotFoundError('PO not found. It may have been moved to Trash.');
    if (po.status !== 'draft') {
      throw new ConflictError(
        `Cannot reject PO ${po.code}: it is ${poStatusLabel(po.status)}. Only Draft POs can be rejected.`,
      );
    }

    const rejectedRows = await tx
      .update(purchaseOrders)
      .set({
        status: 'cancelled',
        rejectedBy: user.id,
        rejectedAt: new Date(),
        rejectionReason: reason.trim(),
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .where(and(eq(purchaseOrders.id, id), eq(purchaseOrders.status, 'draft')))
      .returning({ id: purchaseOrders.id });
    assertRowUpdated(rejectedRows, `PO ${po.code}`);

    // G9a: a rejected PO holds nothing — hand its outsourced ops and PRs back.
    await releaseJcOpsForCancelledPo(tx, companyId, { id: po.id, code: po.code }, user);

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Reject,
        entity: 'PurchaseOrder',
        entityId: id,
        detail: po.code + ' rejected: ' + reason.trim(),
        refId: po.code,
        reason: reason.trim(),
        changes: [{ field: 'status', label: 'PO Status', before: 'Draft', after: 'Cancelled' }],
      },
      companyId,
      user,
    );

    return getPurchaseOrderInternal(tx, id, companyId);
  });
}

/**
 * Close the zero-value replacement order a return to vendor raised, because its
 * deviation has closed (ADR-217). Called from `markNcClosed`, inside the same
 * transaction, and ONLY for an NC that has a `replacement_po_id`.
 *
 * Why this exists at all: the order can never close itself. A PO line's
 * `received_qty` is RECOMPUTED by `recalcPoLineReceivedQty`, and that formula
 * deliberately EXCLUDES replacement receipts from the received term (a GRN with
 * `nc_id` set) — the returned pieces rejoin the supplied qty only as the NC's
 * `cleared_qty` rises, which is accounting on the ORIGIN order's line, not on
 * this one. So a replacement order left alone would sit `open` with its full
 * qty Pending for ever, and every return would add one more permanently open
 * order to the buyer's pending list. That is the same harm ADR-217 refused to
 * cause by auto-raising a purchase request, so it must not be caused here.
 *
 * Deliberately NOT routed through `shortClosePurchaseOrder`: that one is a human
 * sign-off (it demands `po_create` APPROVE and a typed reason, and refuses while
 * material is still at the vendor). This is a system consequence of QC closing
 * the deviation — the person closing it has QC rights, not necessarily purchase
 * approval, and there is no money in a zero-value order to sign off. The reason
 * names the deviation so the short close is auditable, and the three
 * short_close_* columns are written together to satisfy their CHECK.
 *
 * `recalcPoHeaderStatus` returns early on a short-closed PO, so nothing reopens
 * it afterwards.
 */
export async function closeReplacementPoForNc(
  tx: DbTransaction,
  poId: string,
  ncCode: string,
  companyId: string,
  user: AuthContext,
): Promise<void> {
  const rows = await tx
    .update(purchaseOrders)
    .set({
      status: 'closed',
      shortClosedAt: new Date(),
      shortClosedBy: user.id,
      shortCloseReason: `Replacement received and cleared \u2014 deviation ${ncCode} closed (ADR-217).`,
      updatedBy: user.id,
    })
    .where(
      and(
        eq(purchaseOrders.id, poId),
        eq(purchaseOrders.companyId, companyId),
        isNull(purchaseOrders.deletedAt),
        // Never re-stamp one already stopped, and never resurrect a cancelled
        // order: both are terminal and someone decided them on purpose.
        isNull(purchaseOrders.shortClosedAt),
        notInArray(purchaseOrders.status, ['cancelled', 'closed']),
      ),
    )
    .returning({ code: purchaseOrders.code });

  // 0 rows is a legitimate outcome (already closed, short-closed, cancelled or
  // trashed) and must NOT fail the deviation's close. But a close that DID run
  // has to leave a trace: every other lifecycle write on a PO emits one, and
  // ADR-197's History panel reads the activity log, so without this the order
  // reads "Created" and then silently "Closed" with nothing in between.
  const closedPo = rows[0];
  if (closedPo) {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.CloseShort,
        entity: 'PurchaseOrder',
        entityId: poId,
        refId: closedPo.code,
        detail: `${closedPo.code} closed — replacement received and cleared, deviation ${ncCode} closed (ADR-217)`,
      },
      companyId,
      user,
    );
  }
}

/**
 * ADR-189 — stop an ISSUED Purchase Order (ERPNext: Close / Cancel a PO).
 *
 *  - Nothing received and nothing sent to the vendor → 'cancelled': it holds
 *    nothing, so its PRs and outsourced ops are handed back exactly as a
 *    rejected draft's are (releaseJcOpsForCancelledPo).
 *  - Part received → 'closed' short: the stamps (who / when / why) make every
 *    PR it drew on count only what was RECEIVED on the line
 *    (purchase-requests liveOrderedQtySql), so the un-received qty is Pending
 *    on the PR again and can be ordered elsewhere.
 *
 * Refused while material sent on a DC is still at the vendor (it has to come
 * back or be written off first), and for a draft (Reject it instead) or a PO
 * that is already closed / cancelled. The status recompute leaves a stopped PO
 * alone (goods-receipt-notes/cascades.ts recalcPoHeaderStatus).
 */
export async function shortClosePurchaseOrder(
  id: string,
  input: ShortClosePurchaseOrderInput,
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  requireWriteRole(user);
  // Undoing an approved commitment is a sign-off, like Reject (review).
  await requireFormAccess(user, 'po_create', 'approve');
  const companyId = requireCompany(user);
  const reason = input.reason.trim();
  // The route's schema checks this too; the service is the guard for every
  // other caller (imports, scripts), so it checks again.
  if (reason.length < PO_SHORT_CLOSE_REASON_MIN) {
    throw new ValidationError(
      `Give a reason for the short close (at least ${PO_SHORT_CLOSE_REASON_MIN} characters).`,
    );
  }

  return withUserContext(user, async (tx) => {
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
    if (!po) throw new NotFoundError('PO not found. It may have been moved to Trash.');
    if (po.status === 'draft') {
      throw new ValidationError(`PO ${po.code} is a Draft — Reject it instead.`);
    }
    if (po.status === 'closed' || po.status === 'cancelled') {
      throw new ConflictError(`PO ${po.code} is already ${poStatusLabel(po.status)}.`);
    }

    // Per PO line: ordered, received, and material sent OUT — the ONE sent
    // figure, OSP DCs + JW DC Outwards (lib/po-line-sent.ts; a return-to-vendor
    // NC challan is not "sent on the PO" — its pieces are accounted by their
    // NC) — less what came BACK (lib/po-line-sent.ts: ordinary GRNs, plus JW DC
    // Inwards made before 0172, which raised no GRN). Decimal: no ::int, so
    // 0.4 KGS still at the vendor is not rounded away.
    const lines = (await tx.execute(sql`
      SELECT pol.line_no, pol.qty,
        COALESCE(pol.received_qty, 0)::float8 AS received,
        GREATEST(
          ${sql.raw(poLineSentRaw('pol.id'))} - ${sql.raw(poLineBackRaw('pol.id'))},
          0)::float8 AS at_vendor,
        ${sql.raw(poLineSentRaw('pol.id'))}::float8 AS sent
      FROM public.purchase_order_lines pol
      WHERE pol.purchase_order_id = ${id}::uuid AND pol.deleted_at IS NULL
      ORDER BY pol.line_no
    `)) as unknown as Array<{
      line_no: number;
      qty: number;
      received: number;
      at_vendor: number;
      sent: number;
    }>;
    const atVendor = lines.find((l) => Number(l.at_vendor) > 0);
    if (atVendor) {
      throw new ConflictError(
        `PO ${po.code} line ${atVendor.line_no}: ${atVendor.at_vendor} sent on a DC are still at the vendor. Receive them back (or record the loss) before closing the PO.`,
      );
    }
    const ordered = lines.reduce((a, l) => a + Number(l.qty), 0);
    const received = lines.reduce((a, l) => a + Number(l.received), 0);
    const sent = lines.reduce((a, l) => a + Number(l.sent), 0);

    const now = new Date();
    const stopWholly = received === 0 && sent === 0;
    await tx
      .update(purchaseOrders)
      .set({
        status: stopWholly ? 'cancelled' : 'closed',
        shortClosedAt: now,
        shortClosedBy: user.id,
        shortCloseReason: reason,
        updatedBy: user.id,
        updatedAt: now,
      })
      .where(eq(purchaseOrders.id, id));
    if (stopWholly) {
      await releaseJcOpsForCancelledPo(tx, companyId, { id: po.id, code: po.code }, user);
    }

    await emitActivityLog(
      tx,
      {
        // Nothing received → the PO is cancelled outright; part received →
        // short closed. Both carry the reason and the qty that will now never
        // arrive.
        action: stopWholly ? ActivityAction.Cancel : ActivityAction.CloseShort,
        entity: 'PurchaseOrder',
        entityId: id,
        qty: ordered - received,
        reason,
        detail: stopWholly
          ? `${po.code} cancelled — nothing received (ordered ${ordered}); PRs released. Reason: ${reason}`
          : `${po.code} short closed — received ${received} of ${ordered}; ${ordered - received} returned to its PRs as Pending. Reason: ${reason}`,
        refId: po.code,
      },
      companyId,
      user,
    );
    return getPurchaseOrderInternal(tx, id, companyId);
  });
}

// ─── Outsource Jobs batch convert (legacy _ospCreatePO L27131) ─────
//
// Clubs N OSP PRs into a single JW PO header with one line per PR.
// All PRs must be open/approved + belong to same company. Vendor +
// per-line rate overrides come from the form. PR rows are stamped
// po_created with the new PO id. Activity log: one PO CREATE + one
// PR_CONVERT per PR.

export async function createPurchaseOrderFromPrBatch(
  input: {
    prIds: string[];
    vendorId: string;
    header: {
      code: string;
      poDate: string;
      poType?: 'standard' | 'job_work' | 'outsource' | 'service' | undefined;
      dueDate?: string | undefined;
      taxType?: 'sgst_cgst' | 'igst' | undefined;
      sgstPct?: number | undefined;
      cgstPct?: number | undefined;
      igstPct?: number | undefined;
      remarks?: string | undefined;
    };
    rateOverrides?: Record<string, number> | undefined;
  },
  user: AuthContext,
): Promise<PurchaseOrderDetail> {
  // Batch conversion raises one NEW PO — the `entry` action, same as create.
  await requireFormAccess(user, 'po_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    // Load vendor (exists + in caller's company).
    await assertVendorExists(tx, input.vendorId, companyId);
    const vendorRow = (
      await tx
        .select({ code: vendors.code, name: vendors.name })
        .from(vendors)
        .where(eq(vendors.id, input.vendorId))
        .limit(1)
    )[0];
    const vendorCodeText = vendorRow?.code ?? null;

    // This path ALWAYS receives a code from the caller (the shared schema makes
    // it mandatory here, unlike the other two create paths), so there is nothing
    // to auto-generate — only a revision to stamp. /R1 goes on when the caller
    // sent a bare number, so a batch PO is stored like every other PO.
    await lockDocSeries(tx, companyId, 'purchase_orders');
    const code = codeWithRevision(input.header.code);

    // Code uniqueness on the new PO.
    const dup = await tx
      .select({ id: purchaseOrders.id })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.companyId, companyId),
          eq(purchaseOrders.code, code),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    if (dup.length > 0) {
      throw new ConflictError(`PO No. "${code}" already exists.`);
    }

    // Load all PRs — LOCKED (S5), in id order so two batches sharing PRs
    // can never deadlock; the balance read below then sees committed POs only.
    const prRows = await tx
      .select()
      .from(purchaseRequests)
      .where(
        and(
          inArray(purchaseRequests.id, input.prIds),
          eq(purchaseRequests.companyId, companyId),
          isNull(purchaseRequests.deletedAt),
        ),
      )
      .orderBy(asc(purchaseRequests.id))
      .for('update');
    if (prRows.length !== input.prIds.length) {
      throw new NotFoundError(
        'Some selected PRs no longer exist. Refresh the list and select again.',
      );
    }
    const switches = await readApprovalSwitches(tx, companyId);
    for (const pr of prRows) assertPrConvertible(pr, switches);

    // Sort PRs by created_at so line_no ordering is stable.
    const sortedPrs = [...prRows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());

    // Quantity guard, not "has a PO at all" (ADR-152 phase 2). One round trip
    // for the whole batch — a per-PR lookup inside this loop would be the N+1
    // this path exists to avoid. Each line takes the PR's REMAINING balance, so
    // a PR already covered for 10 of 100 contributes a line for 90, not 100.
    const batchBalances = await loadPrBalances(tx, sortedPrs);
    const batchQtyByPr = new Map<string, number>();
    for (const pr of sortedPrs) {
      const balance = batchBalances.get(pr.id)!;
      assertPrCanTakeAnotherPo(pr, balance);
      batchQtyByPr.set(pr.id, balance.balanceQty);
    }

    // Same re-resolve as the single convert: a PR carrying only a typed code
    // gets linked to the Item Master here, so the PO line can credit stock later.
    const batchResolved = await resolveItemCodes(
      tx,
      sortedPrs.filter((p) => !p.itemId && p.itemCodeText).map((p) => p.itemCodeText!.trim()),
      companyId,
    );

    // Rates are resolved BEFORE the header insert, because the header stores the
    // money. This path used to insert the header without subtotal / tax_amount /
    // total_amount at all, so every batch-created PO sat at ₹0.00 in the list and
    // on the record while its printed copy — which recomputes from the lines —
    // showed the real figure. Same computePoTotals the other two create paths use.
    const batchRates = new Map(
      sortedPrs.map((pr) => [pr.id, String(input.rateOverrides?.[pr.id] ?? Number(pr.estCost))]),
    );
    const batchTotals = computePoTotals(
      sortedPrs.map((pr) => ({ qty: batchQtyByPr.get(pr.id)!, rate: batchRates.get(pr.id)! })),
      Number(input.header.sgstPct ?? 0),
      Number(input.header.cgstPct ?? 0),
      Number(input.header.igstPct ?? 0),
    );

    const insertedPos = await tx
      .insert(purchaseOrders)
      .values({
        companyId,
        code,
        poDate: input.header.poDate,
        // Same rule as the single convert: job_work only when EVERY PR in the
        // batch is OSP/job-work (jw_osp or JC-op linked), service only when EVERY
        // PR is a service PR; a mixed batch falls back to standard.
        poType: sortedPrs.every((p) => p.prType === 'jw_osp' || p.sourceJcOpId)
          ? 'job_work'
          : sortedPrs.every((p) => p.prType === 'service')
            ? 'service'
            : 'standard',
        vendorId: input.vendorId,
        vendorCodeText,
        // ADR-189 — draft while PO approval is on.
        status: switches.poApproval ? ('draft' as const) : ('open' as const),
        dueDate: input.header.dueDate ?? null,
        taxType: input.header.taxType ?? null,
        sgstPct: String(input.header.sgstPct ?? 0),
        cgstPct: String(input.header.cgstPct ?? 0),
        igstPct: String(input.header.igstPct ?? 0),
        subtotal: batchTotals.subtotal,
        taxAmount: batchTotals.taxAmount,
        totalAmount: batchTotals.totalAmount,
        // Batch may span multiple PRs joined into prCodeText; only stamp the FK
        // when there is a single source PR — otherwise leave it null.
        prId: sortedPrs.length === 1 ? sortedPrs[0]!.id : null,
        prCodeText: sortedPrs
          .map((p) => p.code)
          .join(', ')
          .slice(0, 200),
        remarks: input.header.remarks ?? `Batch from ${sortedPrs.length} OSP PR(s)`,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const header = insertedPos[0]!;

    // Insert one line per PR, at the rate resolved above.
    const lineRows = sortedPrs.map((pr, i) => {
      const prItemId =
        pr.itemId ?? (pr.itemCodeText ? (batchResolved.get(pr.itemCodeText.trim()) ?? null) : null);
      return {
        companyId,
        purchaseOrderId: header.id,
        lineNo: i + 1,
        itemId: prItemId,
        itemCodeText: prItemId ? null : pr.itemCodeText,
        itemName: pr.itemName ?? pr.itemCodeText ?? 'Item',
        qty: batchQtyByPr.get(pr.id)!,
        rate: batchRates.get(pr.id)!,
        receivedQty: 0,
        dueDate: pr.requiredDate ?? null,
        sourceSoLineId: pr.sourceSoLineId,
        sourceJcOpId: pr.sourceJcOpId,
        // Per-line provenance (0103). The header's pr_id is null on a
        // multi-PR batch, so without this the line's own PR was unknowable.
        sourcePrId: pr.id,
        lineRemarks: pr.operation ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      };
    });
    // ADR-195: a customer's party-supplied material must never reach a PO — not
    // even via the batch PR→PO convert.
    await assertNoPartyMaterialLines(
      tx,
      lineRows.map((l) => l.itemId),
      companyId,
    );
    const insertedLines = await tx.insert(purchaseOrderLines).values(lineRows).returning();

    // Stamp every PR + advance its linked outsource jc_op. lineRows/insertedLines
    // are built in sortedPrs order, so insertedLines[i] is pr[i]'s PO line.
    //
    // As on the single convert: the (op, PO line) link is always recorded (0118)
    // and the legacy first-link column is stamped only while it is still empty,
    // instead of the unconditional re-point this loop used to do.
    for (let i = 0; i < sortedPrs.length; i++) {
      const pr = sortedPrs[i]!;
      await tx
        .update(purchaseRequests)
        .set({
          // First PO only — a PR clubbed into a second batch keeps the link to
          // the batch that actually bought first (firstPoStamp).
          ...firstPoStamp(header.id),
          status: 'po_created',
          vendorId: input.vendorId,
          vendorCodeText,
          updatedBy: user.id,
        })
        .where(eq(purchaseRequests.id, pr.id));

      if (pr.sourceJcOpId) {
        await linkJcOpToPoLine(tx, {
          companyId,
          jcOpId: pr.sourceJcOpId,
          purchaseOrderLineId: insertedLines[i]!.id,
          qty: insertedLines[i]!.qty,
          userId: user.id,
        });
      }
    }

    // Audit: one PO CREATE + one PR_CONVERT per PR.
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'PurchaseOrder',
        entityId: header.id,
        qty: sumLineQty(insertedLines),
        detail: `${header.code} (Job Work PO) — ${sortedPrs.length} lines to ${vendorRow?.name ?? 'Vendor'}`,
        refId: header.code,
      },
      companyId,
      user,
    );
    for (const pr of sortedPrs) {
      await emitActivityLog(
        tx,
        {
          action: 'PR_CONVERT',
          entity: 'PurchaseRequest',
          entityId: pr.id,
          detail: `${pr.code} → ${header.code}`,
          refId: pr.code,
        },
        companyId,
        user,
      );
    }

    const batchPrCodeById = new Map(sortedPrs.map((pr) => [pr.id, pr.code]));
    return {
      ...toPurchaseOrder(header),
      vendorName: vendorRow?.name ?? null,
      lines: insertedLines.map((row) =>
        toPurchaseOrderLine(
          row,
          null,
          row.sourcePrId ? (batchPrCodeById.get(row.sourcePrId) ?? null) : null,
        ),
      ),
    };
  });
}

/**
 * Read-only document traceability for one Purchase Order (T-060 family).
 *
 * Mirrors `getSalesOrderRelated`: a single withUserContext transaction, an
 * existence check that throws NotFoundError before gathering anything, and
 * company-scoped + soft-delete-filtered subqueries only. No writes, no schema.
 *
 * Upstream (source) relationships:
 *   - purchase_orders.vendor_id              -> vendors (the supplier)
 *   - purchase_requests.po_id = :id          -> source Purchase Requests
 *   - purchase_order_lines.source_so_line_id -> DISTINCT sales_orders (via SO lines)
 *   - purchase_order_lines.source_jc_op_id   -> DISTINCT job_cards (via jc_ops, OSP)
 *
 * Downstream (generated) relationships:
 *   - goods_receipt_notes.purchase_order_id = :id -> GRNs
 *   - delivery_challans.purchase_order_id   = :id -> Delivery Challans
 *   - jw_dc_outward.purchase_order_id       = :id -> JW DC Outward
 */
export async function getPurchaseOrderRelated(
  id: string,
  user: AuthContext,
): Promise<DocumentTraceability> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // Confirm the PO exists / is visible before gathering related docs; grab
    // vendor_id for the upstream vendor link.
    const headers = await tx
      .select({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        poDate: purchaseOrders.poDate,
        status: purchaseOrders.status,
        vendorId: purchaseOrders.vendorId,
      })
      .from(purchaseOrders)
      .where(
        and(
          eq(purchaseOrders.id, id),
          eq(purchaseOrders.companyId, companyId),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .limit(1);
    const header = headers[0];
    if (!header) throw new NotFoundError('PO not found. It may have been moved to Trash.');

    // Upstream: vendor (source supplier).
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

    // Upstream: source purchase requests (PR.po_id points back to this PO).
    const prRows = await tx
      .select({
        id: purchaseRequests.id,
        code: purchaseRequests.code,
        status: purchaseRequests.status,
        date: purchaseRequests.prDate,
      })
      .from(purchaseRequests)
      .where(
        and(
          eq(purchaseRequests.poId, id),
          eq(purchaseRequests.companyId, companyId),
          isNull(purchaseRequests.deletedAt),
        ),
      )
      .orderBy(desc(purchaseRequests.prDate));

    // Upstream: distinct sales orders this PO's lines were sourced from.
    const soRows = await tx
      .selectDistinct({
        id: salesOrders.id,
        code: salesOrders.code,
        internalSoNo: salesOrders.internalSoNo,
        status: salesOrders.status,
        date: salesOrders.soDate,
      })
      .from(salesOrders)
      .innerJoin(salesOrderLines, eq(salesOrderLines.salesOrderId, salesOrders.id))
      .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.sourceSoLineId, salesOrderLines.id))
      .where(
        and(
          eq(purchaseOrderLines.purchaseOrderId, id),
          isNull(purchaseOrderLines.deletedAt),
          isNull(salesOrderLines.deletedAt),
          eq(salesOrders.companyId, companyId),
          isNull(salesOrders.deletedAt),
        ),
      )
      .orderBy(desc(salesOrders.soDate));

    // Upstream: distinct job cards (OSP) via jc_ops referenced by this PO's lines.
    const jcRows = await tx
      .selectDistinct({
        id: jobCards.id,
        code: jobCards.code,
        date: jobCards.jcDate,
      })
      .from(jobCards)
      .innerJoin(jcOps, eq(jcOps.jobCardId, jobCards.id))
      .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.sourceJcOpId, jcOps.id))
      .where(
        and(
          eq(purchaseOrderLines.purchaseOrderId, id),
          isNull(purchaseOrderLines.deletedAt),
          isNull(jcOps.deletedAt),
          eq(jobCards.companyId, companyId),
          isNull(jobCards.deletedAt),
        ),
      )
      .orderBy(desc(jobCards.jcDate));

    // Downstream: GRNs raised against this PO. goods_receipt_notes has no
    // status column -> reference by code/date.
    const grnRows = await tx
      .select({
        id: goodsReceiptNotes.id,
        code: goodsReceiptNotes.code,
        date: goodsReceiptNotes.grnDate,
      })
      .from(goodsReceiptNotes)
      .where(
        and(
          eq(goodsReceiptNotes.purchaseOrderId, id),
          eq(goodsReceiptNotes.companyId, companyId),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .orderBy(desc(goodsReceiptNotes.grnDate));

    // Downstream: delivery challans issued against this PO.
    const dcRows = await tx
      .select({
        id: deliveryChallans.id,
        code: deliveryChallans.code,
        status: deliveryChallans.status,
        date: deliveryChallans.dcDate,
      })
      .from(deliveryChallans)
      .where(
        and(
          eq(deliveryChallans.purchaseOrderId, id),
          eq(deliveryChallans.companyId, companyId),
          isNull(deliveryChallans.deletedAt),
        ),
      )
      .orderBy(desc(deliveryChallans.dcDate));

    // Downstream: JW DC Outward against this PO. jw_dc_outward has no status
    // column -> reference by code/date.
    const jwDcRows = await tx
      .select({
        id: jwDcOutward.id,
        code: jwDcOutward.code,
        date: jwDcOutward.dcDate,
      })
      .from(jwDcOutward)
      .where(
        and(
          eq(jwDcOutward.purchaseOrderId, id),
          eq(jwDcOutward.companyId, companyId),
          isNull(jwDcOutward.deletedAt),
        ),
      )
      .orderBy(desc(jwDcOutward.dcDate));

    // Upstream sections (what this PO was built FROM).
    const vendorSection = section(
      'vendor',
      'Vendor',
      '\u{1F3ED}',
      'vendor',
      vendor
        ? [
            {
              id: vendor.id,
              code: vendor.code,
              status: null,
              date: null,
              linkId: null,
              label: vendor.name,
            },
          ]
        : [],
    );
    const prSection = section(
      'purchase-request',
      'Source Purchase Request',
      '\u{1F4DD}',
      'purchase-request',
      prRows.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        date: toIsoDate(r.date),
        linkId: null,
        label: null,
      })),
    );
    const soSection = section(
      'sales-order',
      'Source Sales Orders',
      '\u{1F4C4}',
      'sales-order',
      soRows.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        date: toIsoDate(r.date),
        linkId: null,
        label: r.internalSoNo,
      })),
    );
    const jcSection = section(
      'job-card',
      'Source Job Cards (OSP)',
      '\u{1F4CB}',
      'job-card',
      jcRows.map((r) => ({
        id: r.id,
        code: r.code,
        status: null,
        date: toIsoDate(r.date),
        linkId: null,
        label: null,
      })),
    );

    // Downstream sections (generated from this PO).
    const grnSection = section(
      'grn',
      'Goods Receipt Notes',
      '\u{1F4E5}',
      'grn',
      grnRows.map((r) => ({
        id: r.id,
        code: r.code,
        status: null,
        date: toIsoDate(r.date),
        linkId: null,
        label: null,
      })),
    );
    const dcSection = section(
      'delivery-challans',
      'Delivery Challans',
      '\u{1F69A}',
      'delivery-challan',
      dcRows.map((r) => ({
        id: r.id,
        code: r.code,
        status: r.status,
        date: toIsoDate(r.date),
        linkId: null,
        label: null,
      })),
    );
    const jwDcSection = section(
      'jw-dc',
      'JW DC Outward',
      '\u{1F4E6}',
      'jw-dc',
      jwDcRows.map((r) => ({
        id: r.id,
        code: r.code,
        status: null,
        date: toIsoDate(r.date),
        linkId: null,
        label: null,
      })),
    );

    const upstream = [vendorSection, prSection, soSection, jcSection];
    const downstream = [grnSection, dcSection, jwDcSection];
    return {
      self: { module: 'purchase-orders', code: header.code },
      upstream,
      downstream,
      related: [],
      timeline: buildTimeline(
        {
          ts: toIsoDate(header.poDate),
          label: 'Purchase Order created',
          code: header.code,
          routeKind: 'purchase-order',
          linkId: id,
        },
        [...upstream, ...downstream],
      ),
    };
  });
}
