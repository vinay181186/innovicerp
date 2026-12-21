// Production Order (IN-PRO-#####) wire shapes. Migration 0133, ADR-169.
//
// A Production Order is the ONE document that turns a plan into a Job Card:
//
//   Plan (qty / dates / raw material)  +  Route Card (the item's operations)
//   +  Target Date   ──Create JC──▶   Job Card   … existing JC flow …
//   ──Close (blocked until the JC is complete)──▶  stock credited ONCE with
//   the Job Card's actually finished qty (48 of a 50 plan credits 48).
//
// One Production Order per plan (`plan_id` unique among live rows). A single
// SO line of 100 may carry several plans, hence several Production Orders.
//
// Progress is never stored here: `jcComputedStatus` / `jcFinishedQty` are read
// off `v_jc_status` / `v_jc_op_status` for the linked Job Card on every read.

import { z } from 'zod';
import {
  JC_FINISH_STATUSES,
  PRODUCTION_ORDER_STATUSES,
  type ProductionOrderStatus,
} from '../enums/production-order-status';
import { JC_COMPUTED_STATUSES, type JcComputedStatus } from '../enums/jc-computed-status';
import { sfRawParamSchema } from './list-query';

export const productionOrderStatusSchema: z.ZodType<ProductionOrderStatus> =
  z.enum(PRODUCTION_ORDER_STATUSES);
const jcComputedStatusSchema: z.ZodType<JcComputedStatus> = z.enum(JC_COMPUTED_STATUSES);

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const productionOrderSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  code: z.string(),
  /** ADR-235 — the cancel's reason and time (null while live). */
  cancelReason: z.string().nullable().default(null),
  cancelledAt: z.string().nullable().default(null),
  status: productionOrderStatusSchema,

  planId: z.string().uuid(),
  planCodeText: z.string(),
  /** Snapshot of the plan's SO / JWSO code + line at creation (plans.so_code_text / line_no). */
  soCodeText: z.string().nullable(),
  /** ADR-207 — the SO's Internal SO No., read live (null for a JWSO / old SO). */
  soInternalNo: z.string().nullable().optional(),
  lineNo: z.number().int().positive().nullable(),

  itemId: z.string().uuid(),
  /** Item + Drawing Rev this document is for (ABC/1), stored on the document
   *  (Phase B). Taken from the SO/JWSO line (or BOM child line) at creation;
   *  moved by a line Rev change only while the work is open. */
  itemRevisionId: z.string().uuid().nullable().default(null),
  drawingRev: z.string().nullable().default(null),
  /** The live Item Master code and name; read these first, the Text copies are the
   *  saved fallback (CLAUDE.md 18). */
  itemCode: z.string().nullable().default(null),
  itemName: z.string().nullable().default(null),
  itemCodeText: z.string(),
  itemNameText: z.string().nullable(),
  /** ADR-178: the SO / JWSO line's drawing revision, read live through the
   *  plan's line (never snapshotted — the customer may reissue the drawing).
   *  Rendered as CODE/REV. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to — the same fact the Sales Order line carries, shown beside the item
   *  code on every downstream document (user rule, 2026-09-23). Null when the
   *  row has no SO line behind it (a job-work line, a hand-raised card).
   *  Read-only: the Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),

  routeCardId: z.string().uuid(),
  routeCardCodeText: z.string(),
  /** route_cards.current_revision at the moment the JC was built from it. */
  routeCardRevision: z.number().int().nonnegative(),

  jobCardId: z.string().uuid(),
  jcCodeText: z.string(),

  /** Pieces THIS order is for (NAMING.md `Order Qty` / `orderQty`). Since
   *  ADR-182 a plan may be covered by several orders; the server caps
   *  SUM(orderQty) of an plan's live, non-short-closed orders at
   *  `plans.plan_qty`. Equals `job_cards.order_qty` of the card it built. */
  orderQty: z.number().int().positive(),
  targetDate: isoDate,

  /** ADR-182: the shop floor confirmed the material is on hand before the
   *  order was raised. Create refuses a false value; older rows read true. */
  rawMaterialAvailable: z.boolean().default(true),
  /** ADR-182: the size actually available / cut, typed on Create. Free text —
   *  the plan's Raw Material Size is the master-picked intent, this is what
   *  the store really had. Copied onto the Job Card so the traveller prints it. */
  actualSize: z.string().nullable().default(null),

  /** ADR-182 short close — who stopped the order, when, and why. Null unless
   *  `status === 'short_closed'`; the DB CHECK makes all three mandatory then. */
  shortClosedAt: z.string().nullable().default(null),
  shortClosedBy: z.string().uuid().nullable().default(null),
  shortCloseReason: z.string().nullable().default(null),

  closedAt: z.string().nullable(),
  closedBy: z.string().uuid().nullable(),
  /** `Stock Received` (ADR-233; was "Credited") — RUNNING total this order
   *  has put into stock (sum of the close ledger, ADR-179). 0 or null while
   *  nothing has been closed; grows with each partial close; equals orderQty
   *  when fully closed. Below orderQty on an order ended short — the gap is
   *  `shortClosedQty`. */
  creditedQty: z.number().int().nonnegative().nullable(),
  /** `Lost Qty` — pieces scrapped. Finish Short records order − credited;
   *  Short Close records the NC scrap only (capped at order − credited). Null
   *  until the order is ended short. Lost is PART of `shortClosedQty`, never
   *  added to it: credited + shortClosedQty = order on a stopped order. */
  lostQty: z.number().int().nonnegative().nullable().default(null),
  remarks: z.string().nullable(),

  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  updatedBy: z.string().uuid(),
  deletedAt: z.string().nullable(),
});
export type ProductionOrder = z.infer<typeof productionOrderSchema>;

/** ADR-233 — what one close-history row records. `close` = pieces put into
 *  stock; `finish_short` = the close that ended the order under target
 *  (ADR-179 Finish Short); `reversal` = undoes a close; `short_close` = the
 *  order was stopped (ADR-182 Short Close). */
export const PRODUCTION_ORDER_CLOSE_KINDS = [
  'close',
  'finish_short',
  'reversal',
  'short_close',
] as const;
export const productionOrderCloseKindSchema = z.enum(PRODUCTION_ORDER_CLOSE_KINDS);
export type ProductionOrderCloseKind = z.infer<typeof productionOrderCloseKindSchema>;

/** One row of the close history. Most rows are the append-only ledger
 *  (`production_order_closes`, ADR-179): each partial close is one row; a
 *  reversal is another row (isReversal) that points at the close it undoes.
 *
 *  ADR-233: two events leave no ledger row (the ledger refuses qty 0), so the
 *  server adds them from the order's own header fields — never stored twice:
 *  a Short Close (`short_closed_at/by/reason`) and a Finish Short that put
 *  nothing into stock (`closed_at/by`, `lost_qty`). Those rows carry
 *  `reversible: false` and the order's id as their id. */
export const productionOrderCloseSchema = z.object({
  id: z.string().uuid(),
  productionOrderId: z.string().uuid(),
  kind: productionOrderCloseKindSchema,
  /** Pieces put into stock by this row (a reversal's qty is the amount
   *  undone). 0 only on a header-built row. */
  qty: z.number().int().nonnegative(),
  /** `Short Closed Qty` this row ended the order with (finish_short /
   *  short_close rows); null on close and reversal rows. */
  shortClosedQty: z.number().int().nonnegative().nullable().default(null),
  /** False on a header-built row — it has no stock entry to undo. The web
   *  also hides Reverse on reversal rows and on rows already reversed. */
  reversible: z.boolean().default(true),
  isReversal: z.boolean(),
  reversesCloseId: z.string().uuid().nullable(),
  /** Set only on the close-short row that finishes the PO under target. */
  lostQty: z.number().int().nonnegative().nullable(),
  remarks: z.string().nullable(),
  closedAt: z.string(),
  closedBy: z.string().uuid(),
  closedByName: z.string().nullable(),
});
export type ProductionOrderClose = z.infer<typeof productionOrderCloseSchema>;

/** Live Job Card progress, joined on every read (never stored on the PO). */
const jcProgressShape = {
  /** `v_jc_status.computed_status` of the linked JC; null only if the JC row is gone. */
  jcComputedStatus: jcComputedStatusSchema.nullable(),
  /** Output of the JC's LAST live op — qc_accepted_qty for a QC / qc_required op,
   *  completed_qty otherwise (= JobCardListItem.lastOpCompletedQty). This is the
   *  qty that Close will credit. */
  jcFinishedQty: z.number().int().nonnegative(),
  jcClosedAt: z.string().nullable(),
};

export const productionOrderListItemSchema = productionOrderSchema.extend({
  ...jcProgressShape,
  /** Customer / client name read live via the plan's SO or JWSO line. */
  partyName: z.string().nullable(),
  /** Raw material (Grade / Size) read live off the plan this order was made
   *  from — the plan's *Text snapshots, never stored again here. Null when the
   *  plan recorded no raw material. */
  rawMaterialGradeText: z.string().nullable().default(null),
  rawMaterialSizeText: z.string().nullable().default(null),
  createdByName: z.string().nullable(),
  closedByName: z.string().nullable(),
  shortClosedByName: z.string().nullable().default(null),
  /** `Short Closed Qty` (ADR-233) = productionOrderShortClosedQty(row). */
  shortClosedQty: z.number().int().nonnegative().default(0),
  /** `JC Finish Status` (ADR-342) = productionOrderJcFinishStatus(row). */
  jcFinishStatus: z.enum(JC_FINISH_STATUSES),
  /** `Available to Close` (ADR-342) = productionOrderAvailableToClose(row): what
   *  can be closed right now. The close qty field defaults to and is capped at
   *  this. */
  availableToClose: z.number().int().nonnegative(),
});
export type ProductionOrderListItem = z.infer<typeof productionOrderListItemSchema>;

export const productionOrderDetailSchema = productionOrderListItemSchema.extend({
  /** True when a (partial) Close is allowed right now: status not closed AND
   *  availableToClose > 0. ADR-179. */
  canClose: z.boolean(),
  /** Plain-English reason Close is blocked (null when canClose). */
  closeBlockedReason: z.string().nullable(),
  /** `Pending to Close`: pieces still to be closed = max(0, orderQty − creditedQty) while the order is open; 0 once it is closed, short closed or cancelled (ADR-179/184/342). */
  remainingQty: z.number().int().nonnegative(),
  /** The close history, newest first — every close, Finish Short, reversal
   *  and Short Close (ADR-233 adds the header-built rows, see above). */
  closes: z.array(productionOrderCloseSchema),

  // ── The plan's own facts, joined in for the detail page (2026-10-05) ──
  // All read-only here: the plan is where they are authored. They complete the
  // three-rung quantity ladder (SO Qty → Plan Qty → PRO Qty) and the date line
  // (Plan Start → Plan End → PRO Target → Customer Dispatch Date) the owner
  // asked for, so the page stops making a reader open the plan to answer
  // "how much of the order is this, and is it on time".
  /** `SO Qty` — the SO / JWSO line's ordered qty, through the plan's line. */
  soQty: z.number().int().nonnegative().nullable().default(null),
  /** `Plan Qty` — what the plan covers (plans.plan_qty). `orderQty` on this
   *  row is the PRO's own qty and is labelled `PRO Qty` beside these two. */
  planQty: z.number().int().nonnegative().nullable().default(null),
  /** `Plan Start Date` / `Plan End Date` — the window the plan is scheduled in. */
  plannedStartDate: isoDate.nullable().default(null),
  plannedEndDate: isoDate.nullable().default(null),
  /** `Customer Dispatch Date` — the SO / JWSO LINE's due date, which is what
   *  that label means on a Production Order screen (docs/NAMING.md, owner
   *  decision 2026-09-30). NOT plans.customer_dispatch_date, which the Plan
   *  screens show under the same words — see the note in NAMING.md. */
  lineDueDate: isoDate.nullable().default(null),
  /** `RM Item` — the stock item the store issues, and `RM Qty / piece`. The
   *  grade and size are already on this row; without the item a reader cannot
   *  tell WHAT to issue, only what it is made of. */
  rawMaterialItemCode: z.string().nullable().default(null),
  rmQtyPerPiece: z.number().nullable().default(null),
  // `JC Status` is NOT declared here: it is `jcComputedStatus`, inherited from
  // the list item above and typed by its enum. One fact, one name.
});
export type ProductionOrderDetail = z.infer<typeof productionOrderDetailSchema>;

// ─── List query ──────────────────────────────────────────────────────────

export const listProductionOrdersQuerySchema = z.object({
  search: z.string().trim().min(1).max(100).optional(),
  /** Header status filter. `pending` = open (the master's Pending button). */
  status: productionOrderStatusSchema.optional(),
  planId: z.string().uuid().optional(),
  jobCardId: z.string().uuid().optional(),
  /** ADR-235 — 'true' adds Cancelled ones (the list screen only; a cancel
   *  stamps deleted_at too, so every other reader keeps live rows alone). */
  includeCancelled: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /** Sort & Filter (ADR-200) — the screen's column sort + filters. */
  sf: sfRawParamSchema,
  limit: z.coerce.number().int().min(1).max(500).optional().default(100),
  offset: z.coerce.number().int().min(0).optional().default(0),
});
export type ListProductionOrdersQuery = z.infer<typeof listProductionOrdersQuerySchema>;

export const listProductionOrdersResponseSchema = z.object({
  items: z.array(productionOrderListItemSchema),
  total: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
  offset: z.number().int().nonnegative(),
});
export type ListProductionOrdersResponse = z.infer<typeof listProductionOrdersResponseSchema>;

// ─── Write inputs ────────────────────────────────────────────────────────

export const createProductionOrderInputSchema = z.object({
  /** Must be a `plans.ops_source = 'route_card'` plan in status `planned`.
   *  ADR-182: several orders may cover one plan, up to its Plan Qty. */
  planId: z.string().uuid(),
  /** Must be the active route card of the plan's item. */
  routeCardId: z.string().uuid(),
  targetDate: isoDate,
  /** Pieces this order is for. Server caps SUM(orderQty) of the plan's live,
   *  non-short-closed orders at `plans.plan_qty` under the plan's row lock. */
  orderQty: z.number().int().positive(),
  /** ADR-182: must be true — Create is refused without it. */
  rawMaterialAvailable: z.boolean(),
  /** ADR-182: the size actually available / cut. Optional. */
  actualSize: z.string().trim().max(120).nullable().optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
});
export type CreateProductionOrderInput = z.infer<typeof createProductionOrderInputSchema>;

export const closeProductionOrderInputSchema = z.object({
  /** Pieces to close (credit to stock) now. Omitted = close everything currently
   *  available (jcFinishedQty − creditedQty). The server re-derives the ceiling
   *  under a row lock and rejects a qty above it. ADR-179. */
  qty: z.number().int().positive().optional(),
  /** Close short: finish the PO now even though credited < order. Allowed only
   *  when the JC is complete / settled-with-losses. Records order − credited as
   *  lost, credits the currently-available qty, and marks the PO closed.
   *  Optional (no default) so the inferred input type stays `finish?: boolean`;
   *  the service treats a missing value as false. */
  finish: z.boolean().optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
});
export type CloseProductionOrderInput = z.infer<typeof closeProductionOrderInputSchema>;

/** ADR-182 — stop a Production Order at ANY stage. Records who / when / why,
 *  blocks every further action on the order and its Job Card, and returns the
 *  un-produced balance to the plan's pending qty. Not the same as ADR-179's
 *  "close short", which finishes a COMPLETE job card and writes off the losses. */
export const shortCloseProductionOrderInputSchema = z.object({
  /** Mandatory — the DB CHECK refuses a short close without it. */
  reason: z.string().trim().min(1, 'Say why the order is being short closed').max(500),
});
export type ShortCloseProductionOrderInput = z.infer<typeof shortCloseProductionOrderInputSchema>;

/** Undo one close-ledger row: writes a compensating stock-out + reversal row and
 *  lowers credited_qty. Refused if the pieces have already been dispatched. */
export const reverseProductionOrderCloseInputSchema = z.object({
  closeId: z.string().uuid(),
  remarks: z.string().trim().max(500).nullable().optional(),
});
export type ReverseProductionOrderCloseInput = z.infer<
  typeof reverseProductionOrderCloseInputSchema
>;

/** `GET /production-orders/next-code` */
export interface NextProductionOrderCodeResponse {
  code: string;
}
