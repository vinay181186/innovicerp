// Party Material Issue shared schemas (ADR-079 — job-work cycle completion).
//
// Issues client-supplied ("party") material to a Job Card for in-house
// machining. Debits the separate party stock (party_materials.stock_qty↓,
// issued_qty↑) — never touches own-stock store_transactions. Numbering:
// IN-PMI-#####.

import { z } from 'zod';
import { sfRawParamSchema } from './list-query';

export const partyMaterialIssueSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  code: z.string(),
  issueDate: z.string(),
  jobWorkOrderId: z.string().uuid().nullable(),
  jwCodeText: z.string().nullable(),
  /** ADR-307: set (and jobWorkOrderId/jobCardId null) when customer-supplied
   *  BOM parts were issued to an Equipment SO's assembly. */
  salesOrderId: z.string().uuid().nullable().default(null),
  soCode: z.string().nullable().default(null),
  jobCardId: z.string().uuid().nullable(),
  jcCodeText: z.string().nullable(),
  /** THE PART THE JOB CARD MAKES — our produced component, joined from
   *  `job_cards.item_id -> items`.
   *
   *  READ THIS BEFORE USING IT. There are TWO different items on every row of
   *  this register and they must never be swapped:
   *    · `partyMaterialCodeText` / `partyMaterialName` (below) = the CLIENT'S
   *      SUPPLIED MATERIAL — the raw stock the customer sent us, which this
   *      issue debits off party stock.
   *    · `jcItemCode` / `jcItemRevision` / `jcItemName` (here) = OUR PRODUCED
   *      ITEM — the part machined out of that material.
   *  The `jc` prefix is deliberate and carries the distinction in the name
   *  itself, so neither set can be mistaken for the other at a call site.
   *
   *  `party_material_issues.job_card_id` is NULLABLE, so everything behind
   *  these three is a LEFT JOIN and all three are null on an issue raised
   *  without a job card. Null renders NOTHING, not a dash. */
  jcItemCode: z.string().nullable().default(null),
  /** The CUSTOMER'S drawing revision for that produced part, read live off the
   *  SO line the job card was raised against (`job_cards.source_so_line_id ->
   *  sales_order_lines.revision`) and shown with the code as `CODE/REV`. Never
   *  `items.revision`, which is a different column about the item master. */
  jcItemRevision: z.string().nullable().default(null),
  jcItemName: z.string().nullable().default(null),
  partyMaterialId: z.string().uuid(),
  /** THE CLIENT'S SUPPLIED MATERIAL — see the note on `jcItemCode` above. This
   *  is what the issue debits off party stock, NOT what the job card makes. */
  partyMaterialCodeText: z.string().nullable(),
  partyMaterialName: z.string().nullable(),
  /** Customer RM shown to users (owner 2026-11-17): the live `<order item>-RM`
   *  item code/name via the register row (party_materials.item_id → items).
   *  The PM-#### register code above is never shown; screens fall back to it
   *  only when no RM item exists (legacy rows). */
  rmItemCode: z.string().nullable().default(null),
  rmItemName: z.string().nullable().default(null),
  qty: z.number().int().positive(),
  /** ADR-203: the JWSO line this issue draws on (= the Job Card's source line). */
  jwLineId: z.string().uuid().nullable().default(null),
  /** ADR-203: unused pieces put back from the Job Card to the customer-material
   *  register (partial reversal). Still on the JC = qty − returnedToStoreQty − used. */
  returnedToStoreQty: z.number().int().nonnegative().default(0),
  remarks: z.string().nullable(),
  /** ADR-332 (D2-2) — what the material is for, and who took it from the store.
   *  Filled when the issue is made on the Store Issue screen (Customer RM mode);
   *  null on issues from Party GRN › Issue and on rows before 0273. */
  purpose: z.string().nullable().default(null),
  issuedToUserId: z.string().uuid().nullable().default(null),
  issuedToText: z.string().nullable().default(null),
  /** Display name: the Production person's name, else the typed text. */
  issuedToName: z.string().nullable().default(null),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  updatedBy: z.string().uuid(),
  deletedAt: z.string().nullable(),
  /** ADR-235 — set when the issue was cancelled (visible as Cancelled;
   *  deletedAt is stamped too, so every live reader keeps skipping it). */
  cancelReason: z.string().nullable().default(null),
  cancelledAt: z.string().nullable().default(null),
});
export type PartyMaterialIssue = z.infer<typeof partyMaterialIssueSchema>;

export const partyMaterialIssueListItemSchema = partyMaterialIssueSchema.extend({
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  /** Live remaining party stock for the material after this issue. */
  materialStockQty: z.number().int().nonnegative().nullable(),
});
export type PartyMaterialIssueListItem = z.infer<typeof partyMaterialIssueListItemSchema>;

// ADR-227 — NO `code`: the server assigns IN-PMI-#####, under its series lock.
// It used to be optional free text the create trusted verbatim.
export const createPartyMaterialIssueInputSchema = z.object({
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  jobWorkOrderId: z.string().uuid(),
  /** ADR-103: REQUIRED. The issue carries no JWSO-line column, so the job card
   *  is the only thing that says WHICH part the material went to — and the
   *  first-op material gate reads exactly this. While it was optional, a blank
   *  job card made the issue invisible to the gate: material was issued, yet
   *  the operator stayed blocked with no explanation. */
  jobCardId: z.string().uuid(),
  /** ADR-203: optional — the material is the Job Card's JWSO line's customer
   *  RM. When sent it must equal that; it is never a free choice. */
  partyMaterialId: z.string().uuid().optional(),
  qty: z.number().int().positive(),
  remarks: z.string().trim().max(500).optional(),
  /** ADR-332 (D2-2) — optional here (Party GRN › Issue does not ask); the Store
   *  Issue screen's Customer RM mode always sends Purpose + Issued To. */
  purpose: z
    .string()
    .trim()
    .min(3, 'Enter the Purpose (at least 3 characters)')
    .max(255)
    .optional(),
  issuedToUserId: z.string().uuid().optional(),
  issuedToText: z.string().trim().max(255).optional(),
});
export type CreatePartyMaterialIssueInput = z.infer<typeof createPartyMaterialIssueInputSchema>;

/** ADR-307: Assembly Tracker › "Issue Customer Part →". Issues a customer-
 *  supplied BOM part (party_supplied BOM child, `<code>-RM`) from the
 *  customer store to the Equipment SO's assembly. Server caps qty at this
 *  SO's in-store qty AND at need − (issued − fitted already counted), under
 *  the SO row lock then the register row lock. POST /assemblies/:soId/customer-part-issues */
export const createAssemblyCustomerPartIssueInputSchema = z.object({
  issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rmItemId: z.string().uuid(),
  qty: z.number().int().positive(),
  remarks: z.string().trim().max(500).optional(),
});
export type CreateAssemblyCustomerPartIssueInput = z.infer<
  typeof createAssemblyCustomerPartIssueInputSchema
>;

/** ADR-203: put unused customer material back from a Job Card into the
 *  customer-material register. Capped at what is still physically on the JC
 *  (issued − already returned − used by the first operation, good + rejected). */
export const returnPartyMaterialIssueToStoreInputSchema = z.object({
  qty: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500),
});
export type ReturnPartyMaterialIssueToStoreInput = z.infer<
  typeof returnPartyMaterialIssueToStoreInputSchema
>;

export const cancelPartyMaterialIssueInputSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});
export type CancelPartyMaterialIssueInput = z.infer<typeof cancelPartyMaterialIssueInputSchema>;

export const listPartyMaterialIssuesResponseSchema = z.object({
  items: z.array(partyMaterialIssueListItemSchema),
  total: z.number().int().nonnegative(),
});
export type ListPartyMaterialIssuesResponse = z.infer<typeof listPartyMaterialIssuesResponseSchema>;

/** List filters for the Party Material Issue register.
 *
 *  These lists had NO query schema at all: the endpoint took no parameters,
 *  returned a hard-capped page and the screen filtered the rows it had been
 *  given in the browser. That works only while a company stays under the cap —
 *  past it, rows the server never sent are invisible to the list AND to its
 *  search, and the search box quietly lies. Moving the match to the server is
 *  what makes the cap safe.
 *
 *  `search` is a single case-insensitive substring, matched across every column
 *  the register displays (see the service). `limit`/`offset` replace the old
 *  fixed cap so the page size is the caller's decision, not a constant buried
 *  in a query. */
export const listPartyMaterialIssuesQuerySchema = z.object({
  search: z.string().min(1).max(100).optional(),
  /** Sort & Filter (ADR-200): JSON sort + column filters, see list-query.ts. */
  sf: sfRawParamSchema,
  /** ADR-235 — 'true' adds Cancelled issues (the register screen only). */
  includeCancelled: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().positive().max(500).default(200),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type ListPartyMaterialIssuesQuery = z.infer<typeof listPartyMaterialIssuesQuerySchema>;

/** ADR-203 / ADR-332 — GET /party-material-issues/issuable?jobCardId=…
 *  What may still be issued to one Job Card: the JWSO line's accepted-but-not-
 *  yet-issued balance, capped by what the JC still needs (order qty − net
 *  issued). The RM fields let the Store Issue screen's Customer RM mode show
 *  the one line it can issue without a second request. All RM fields are null
 *  when blockedReason is set before the line's RM is known. */
export interface PartyMaterialIssuable {
  jwLineId: string | null;
  jobWorkOrderId: string | null;
  jwCode: string | null;
  jwLineNo: number | null;
  partyMaterialId: string | null;
  /** The customer RM as users see it: `<order item>-RM` (never PM-####). */
  rmItemCode: string | null;
  rmItemName: string | null;
  uom: string | null;
  /** Customer-store balance of that RM (party_materials.stock_qty). */
  partyStockQty: number;
  /** JC Order Qty = pieces of RM needed (1 RM piece per part, ADR-203). */
  orderQty: number;
  /** SUM(qty − returned_to_store_qty) of the JC's live issues. */
  netIssuedQty: number;
  lineBalance: number;
  jcRemaining: number;
  issuable: number;
  /** Set when the save would refuse outright (rework JC, closed line, no RM). */
  blockedReason: string | null;
}
