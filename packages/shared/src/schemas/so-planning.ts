// SO Planning workflow wire shapes (PL-4b parity port).
// Per docs/PARITY/so-planning.md.

import { z } from 'zod';
import { BOM_LINE_TYPES } from '../enums/bom-line-type';
import { soCustomerPartFiguresSchema } from './so-customer-part';
import { ROUTE_CARD_APPROVAL_STATUSES } from '../enums/route-card-approval';
import {
  RESERVATION_DETAIL_SOURCES,
  RESERVATION_SOURCES,
  RESERVATION_STATUSES,
} from '../enums/reservation';
import {
  planDerivedStatusSchema,
  planOpsSourceSchema,
  planStatusSchema,
  planTypeSchema,
} from './plan';
import { PARTY_GRN_STATUSES } from '../lib/customer-rm-status';
import { itemProcurementTypeSchema } from './item';
import { PR_STATUSES } from '../enums/pr-status';
import { sfRawParamSchema } from './list-query';

// ─── Left pane: SO list ──────────────────────────────────────────────────

export const planningSoListItemSchema = z.object({
  soId: z.string().uuid(),
  soCode: z.string(),
  /** ADR-207 — the SO's Internal SO No. (live); null for a JWSO or an old SO. */
  soInternalNo: z.string().nullable().optional(),
  /** ADR-261 Created On — the order's own created_at (ISO). */
  createdAt: z.string().nullable().optional(),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  /** 'so' = sales_orders row, 'jw' = job_work_orders row. Drives which
   *  table the detail endpoint reads and which line link a new plan uses. */
  source: z.enum(['so', 'jw']),
  customerName: z.string().nullable(),
  soType: z.string(),
  dueDate: z.string().nullable(),
  totalLines: z.number().int().nonnegative(),
  totalQty: z.number().int().nonnegative(),
  // Includes a Buy line's PR qty — decimal on KGS / MTR since 0172.
  totalPlannedQty: z.number().nonnegative(),
  /** 0–100. Math: round(totalPlannedQty / totalQty × 100). */
  planningPct: z.number().int().min(0).max(100),
  /** 'fully_planned' (>= 100%), 'partial' (0 < pct < 100), 'unplanned' (0%). */
  planningStatus: z.enum(['fully_planned', 'partial', 'unplanned']),
  /** Aggregated item code + part name across this SO/JW's lines — for the
   *  Planning page's client-side item search. Not shown directly. */
  itemsText: z.string().default(''),
});
export type PlanningSoListItem = z.infer<typeof planningSoListItemSchema>;

/** Planning list query (ADR-201). The screen sends the source, its search,
 *  Sort & Filter and a 25-row page; with no params every SO + JWSO comes back
 *  (the Create Plan form's order picker). */
export const planningSoListQuerySchema = z.object({
  src: z.enum(['so', 'jw']).optional(),
  /** SO / JWSO No., customer, type, due date, plan status, item code / name. */
  search: z.string().trim().max(100).optional(),
  sf: sfRawParamSchema,
  limit: z.coerce.number().int().min(1).max(1000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});
export type PlanningSoListQuery = z.infer<typeof planningSoListQuerySchema>;

export const planningSoListResponseSchema = z.object({
  generatedAt: z.string(),
  /** Orders matching src + search + Sort & Filter (items holds one page). */
  total: z.number().int().nonnegative(),
  items: z.array(planningSoListItemSchema),
});
export type PlanningSoListResponse = z.infer<typeof planningSoListResponseSchema>;

// ─── Right pane: per-SO detail ───────────────────────────────────────────

export const planningPlanSummarySchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  planType: planTypeSchema,
  planStatus: planStatusSchema,
  /** ADR-170. 'route_card' plans have no ops editor and no Execute — a
   *  Production Order builds their JC. Defaults to 'plan' for older API builds. */
  opsSource: planOpsSourceSchema.default('plan'),
  /** ADR-170. Derived progress for route-card plans, null for old plans. */
  derivedStatus: planDerivedStatusSchema.nullable().default(null),
  productionOrderId: z.string().uuid().nullable().default(null),
  productionOrderCode: z.string().nullable().default(null),
  /** The plan item's live Route Card (null = none yet → "Pending") and its
   *  ADR-253 approval state. */
  routeCardCode: z.string().nullable().default(null),
  routeCardApprovalStatus: z.enum(ROUTE_CARD_APPROVAL_STATUSES).nullable().default(null),
  /** EVERY live Production Order of this plan (oldest first) with its Job Card
   *  — a JC in Trash comes back as null. productionOrderCode above stays the newest. */
  productionOrders: z
    .array(
      z.object({
        id: z.string().uuid(),
        code: z.string(),
        status: z.string(),
        jobCardId: z.string().uuid().nullable(),
        jcCode: z.string().nullable(),
      }),
    )
    .default([]),
  plannedStartDate: z.string().nullable().default(null),
  plannedEndDate: z.string().nullable().default(null),
  rawMaterialGradeText: z.string().nullable().default(null),
  rawMaterialSizeText: z.string().nullable().default(null),
  remarks: z.string().nullable().default(null),
  planQty: z.number().int().positive(),
  /** ADR-216 — WHICH item this plan is for. A plan on a BOM parent's SO line is
   *  usually for a CHILD part (ADR-030 grain: one plan per SO line × BOM child),
   *  so the line's own item is the wrong answer and the chip used to show
   *  nothing at all. Live value from `items`, snapshot from the plan's own
   *  columns; read as `itemCode ?? itemCodeText`, the house pattern the Plans
   *  list already uses.
   *
   *  Deliberately NO revision field: `CODE/REV` carries the CUSTOMER's drawing
   *  revision off the parent SO line, which says nothing about a child part.
   *  A child shows its bare code. */
  itemId: z.string().uuid().nullable().default(null),
  itemCode: z.string().nullable().default(null),
  itemCodeText: z.string().nullable().default(null),
  itemName: z.string().nullable().default(null),
  itemNameText: z.string().nullable().default(null),
  /** Set only when this plan is for a BOM CHILD. It is THE discriminator: an
   *  ordinary SO-line plan leaves every BOM column null, so a non-null value
   *  here means "this plan is for a part, not for the line's own item". */
  bomChildCode: z.string().nullable().default(null),
  opsCount: z.number().int().nonnegative(),
  hasOutsourceOp: z.boolean(),
  /** Plan-type-specific labels for the per-card status footer. */
  jcId: z.string().uuid().nullable(),
  jcCode: z.string().nullable(),
  dpPrId: z.string().uuid().nullable(),
  dpPrCode: z.string().nullable(),
  foPrId: z.string().uuid().nullable(),
  foPrCode: z.string().nullable(),
  foMatPrId: z.string().uuid().nullable(),
  foMatPrCode: z.string().nullable(),
  foVendorCodeText: z.string().nullable(),
  /** OSP purchase requests auto-raised for this plan's outsource ops (manufacture
   *  plans). Each links back to the jc_op; clickable to the PR detail page. */
  ospPrs: z.array(z.object({ id: z.string().uuid(), code: z.string() })),
});
export type PlanningPlanSummary = z.infer<typeof planningPlanSummarySchema>;

export const planningLineSchema = z.object({
  soLineId: z.string().uuid(),
  /** Item + Drawing Rev (ABC/1) — see item-revision.ts. */
  itemRevisionId: z.string().uuid().nullable().default(null),
  drawingRev: z.string().nullable().default(null),
  lineNo: z.number().int().positive(),
  clientPoLineNo: z.string().nullable(),
  /** ADR-261 Created On — the SO / JWSO line's own created_at (ISO). */
  createdAt: z.string().nullable().optional(),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  itemId: z.string().uuid().nullable(),
  itemCode: z.string().nullable(),
  /** The customer's drawing revision for this line, read off
   *  `sales_order_lines.revision` — the text the sales user typed against the
   *  customer's drawing, never `items.revision` (a different column about the
   *  item master, which would be a plausible-looking lie here).
   *
   *  Null is a correct answer, not a gap: this same shape carries the lines of a
   *  Job Work Order too, and a JW line has no customer SO line behind it and so
   *  no revision. Null renders as the bare item code — no trailing slash, no
   *  placeholder. */
  itemRevision: z.string().nullable().default(null),
  itemName: z.string().nullable(),
  orderQty: z.number().int().nonnegative(),
  dueDate: z.string().nullable(),
  /** ADR-171. 'buy' lines are purchased, not planned: the Action cell offers
   *  "+ PR" instead of "+ Plan"; `prs` lists the purchase requests raised
   *  against this line and `prQty` (their live qty, cancelled excluded) counts
   *  towards `totalPlanned` / `remaining`. Defaults keep older API builds valid. */
  itemProcurementType: itemProcurementTypeSchema.default('make'),
  // PR qty is decimal on KGS / MTR since 0172 (max 3 places).
  prQty: z.number().nonnegative().default(0),
  prs: z
    .array(
      z.object({
        id: z.string().uuid(),
        code: z.string(),
        qty: z.number().nonnegative(),
        status: z.enum(PR_STATUSES),
        /** PO raised from this PR, when any (code only — for the chip). */
        poCode: z.string().nullable().default(null),
      }),
    )
    .default([]),
  plans: z.array(planningPlanSummarySchema),
  /** What the line's plans cover — `soLinePlanCoverage` (lib/so-line-plan-
   *  coverage.ts, ADR-221), the same rule `soLinePlannedRaw` applies in SQL.
   *  EQUIPMENT line: complete SETS of its parts, the weakest part deciding
   *  (P1 10 + P2 4 at 1 per set → 4). Every other line, ASSEMBLY included: its
   *  own plans only — an assembly line's part plans do not cover it; its Final
   *  Assembly plan does. A Buy line's PRs count (ADR-171). Before ADR-221 part
   *  plans were summed in, so IN-SO-00793 read "Order 10, Plan Qty 20". */
  totalPlanned: z.number().nonnegative(),
  /**
   * Qty covered by Job Cards created directly against this SO line WITHOUT a
   * plan (sourceSoLineId set, not referenced by any plan.jcId). These are real
   * production not visible to the plans table, so they're counted as covered to
   * stop the "yet to plan" mismatch vs. SO Status Review.
   */
  directJcQty: z.number().int().nonnegative(),
  /** Codes of those plan-less Job Cards, for the "In Production (no plan)" indicator. */
  directJcCodes: z.array(z.string()),
  /** ADR-216 — what each part of this line's BOM needs for this order and what
   *  is planned against it. This is the per-part truth that the single
   *  `totalPlanned` figure above cannot tell: a part with nothing planned is
   *  visible here even while the line's own numbers say otherwise.
   *
   *  Read against the line's CURRENT `source_bom_master_id`, not the BOM its
   *  oldest plan was raised on, so a line whose BOM was swapped lists the parts
   *  it uses today. Empty for an ordinary line and for a short-closed one, whose
   *  parts will never be made (ADR-196). `requiredQty` is ADR-107's own formula,
   *  so this panel and the server's create-time cap state the same requirement. */
  bomChildren: z
    .array(
      z.object({
        childItemCode: z.string(),
        childItemName: z.string().nullable().default(null),
        /** `bom_master_lines.qty_per_set` — parts in one assembled unit. */
        qtyPerSet: z.number().nonnegative(),
        /** ceil(qtyPerSet × orderQty) — ADR-107. */
        requiredQty: z.number().nonnegative(),
        /** Sum of non-cancelled plan_qty for this child on this line. */
        plannedQty: z.number().nonnegative(),
        /** ADR-307: 'party_supplied' = the customer sends it — never planned. */
        bomType: z.enum(BOM_LINE_TYPES).default('manufacture'),
      }),
    )
    .default([]),
  /** max(0, orderQty - totalPlanned - directJcQty); 0 on a short-closed line. */
  remaining: z.number().nonnegative(),
  /** AVAILABLE stock for this line's item = physical − total active reserved
   *  (ADR-180). Kept under its old name because its MEANING is unchanged — it
   *  has always answered "how much may I still use" — only the arithmetic
   *  behind it moved, now that a reservation no longer removes stock from the
   *  shelf. 0 for a free-text line. Also published as `availableQty` below. */
  stockQty: z.number().nonnegative(),
  /** Qty currently RESERVED (booked) to THIS SO line. */
  reservedQty: z.number().int().nonnegative(),
  /** What is actually on the shelf for this item, reserved or not (ADR-180).
   *  NOT an integer: `item_stock_balances.on_hand_qty` is numeric(14,3), so an
   *  item sold by weight or length really does hold 12.500. Declaring it `int`
   *  here was a lie the wire never checked. */
  physicalQty: z.number().nonnegative(),
  /** Reserved to EVERY SO line, not just this one — the committed total.
   *  Fractional for the same reason as `physicalQty`. */
  totalReservedQty: z.number().nonnegative(),
  /** Already shipped against this SO line (sales_order_lines.dispatched_qty). */
  dispatchedQty: z.number().int().nonnegative(),
  /** physical − totalReserved. Same number as `stockQty`, named plainly.
   *  Fractional for the same reason as `physicalQty`. */
  availableQty: z.number().nonnegative(),
  /** What still has to be made or bought:
   *  max(0, orderQty − dispatchedQty − reservedQty). Stock reserved to this
   *  line already covers part of the order, so it is not planned again. */
  balanceToPlan: z.number().int().nonnegative(),
  /** Short-closed (ADR-196): the rest of this line will never be made, so it
   *  reads fully planned and stops asking to be planned. */
  shortClosed: z.boolean().default(false),
  /** 'fully_planned' / 'partial' / 'unplanned' — covers plans AND direct JCs.
   *  Filled from `planningLineStatus()` in `lib/planning-line-status.ts`, which
   *  is the ONE rule the screen reads too. A line covered only by DRAFT plans
   *  reports 'partial', not 'fully_planned'. */
  lineStatus: z.enum(['fully_planned', 'partial', 'unplanned']),
  /** Equipment SO with a linked BOM master → show §8 Equipment BOM Planning button. */
  hasEquipmentBom: z.boolean(),
  /** SO line item is assembly + sales_order_lines.sourceBomMasterId is set → show §9 BOM Planning. */
  hasAssemblyBom: z.boolean(),
  /** Bound to whichever BOM (Equipment OR assembly) is active for this line. */
  bomMasterId: z.string().uuid().nullable(),
  bomNo: z.string().nullable(),
  bomPartsCount: z.number().int().nonnegative(),
  /** ADR-279 — lib/customer-rm-status.ts partyGrnStatus; 'none' on an SO line. */
  partyGrnStatus: z.enum(PARTY_GRN_STATUSES),
  /** ADR-369 — why the server would refuse a new Plan on this line whatever its
   *  qty (Obsolete Rev, live Multi-Level Plan, customer-supplied item, no Item
   *  Master item, order not open, Route Card of a Buy item). Null = it may be
   *  planned. The words are the ones POST /plans refuses with. To Plan 0, a Buy
   *  line and an equipment line are NOT reported here: `remaining`,
   *  `itemProcurementType` and `hasEquipmentBom` already say so. */
  planBlockedReason: z.string().nullable().default(null),
  /** ADR-369 — approval state of the live Route Card for exactly this line's
   *  Item + Drawing Rev (the card a PRO needs). Null = no such card ("RC Pending").
   *  Informs only: a line is planned without one. */
  routeCardApprovalStatus: z.enum(ROUTE_CARD_APPROVAL_STATUSES).nullable().default(null),
});
export type PlanningLine = z.infer<typeof planningLineSchema>;

// ─── Planning list: one row per POL (ADR-268) ────────────────────────────

/** The plan facts the Planning list reads: status rule, plan code search, RC / PRO /
 *  JC. Named fields only, so the list never loads what it does not show (ADR-268). */
export const planningLineListPlanSchema = planningPlanSummarySchema.pick({
  id: true,
  code: true,
  planStatus: true,
  planQty: true,
  bomChildCode: true,
  routeCardCode: true,
  routeCardApprovalStatus: true,
  productionOrders: true,
  productionOrderId: true,
  productionOrderCode: true,
  jcId: true,
  jcCode: true,
});
export type PlanningLineListPlan = z.infer<typeof planningLineListPlanSchema>;

/**
 * One row of GET /so-planning/lines: one live SO / JWSO line (not cancelled, on
 * an open order) with its order's header facts. Every line fact is the SAME
 * field the order's detail sends (`planningLineSchema`), so the list and the
 * order can never disagree; the screen derives Plan Status and % from
 * `planningLineStatus()`. RC / PRO / JC are not columns here (owner, ADR-268); the
 * server searches them through `planning-doc-codes`.
 */
export const planningLineListItemSchema = planningLineSchema
  .pick({
    soLineId: true,
    itemRevisionId: true,
    drawingRev: true,
    lineNo: true,
    clientPoLineNo: true,
    createdAt: true,
    createdByName: true,
    itemId: true,
    itemCode: true,
    itemRevision: true,
    itemName: true,
    orderQty: true,
    dueDate: true,
    itemProcurementType: true,
    prQty: true,
    prs: true,
    totalPlanned: true,
    directJcQty: true,
    directJcCodes: true,
    remaining: true,
    shortClosed: true,
    lineStatus: true,
    partyGrnStatus: true,
  })
  .extend({
    plans: z.array(planningLineListPlanSchema),
    soId: z.string().uuid(),
    soCode: z.string(),
    /** ADR-207 — null for a JWSO or an old SO. */
    soInternalNo: z.string().nullable(),
    source: z.enum(['so', 'jw']),
    customerName: z.string().nullable(),
    soType: z.string(),
  });
export type PlanningLineListItem = z.infer<typeof planningLineListItemSchema>;

/** Same params as the order list: source, search, Sort & Filter, a 25-row page.
 *  grnPlanPending=1 (ADR-279) keeps only the lines of the home check "Party GRN
 *  received, plan pending": material received and To Plan above 0. */
export const planningLineListQuerySchema = planningSoListQuerySchema.extend({
  grnPlanPending: z.enum(['1']).optional(),
});
export type PlanningLineListQuery = z.infer<typeof planningLineListQuerySchema>;

export const planningLineListResponseSchema = z.object({
  generatedAt: z.string(),
  /** Lines matching src + search + Sort & Filter (items holds one page). */
  total: z.number().int().nonnegative(),
  items: z.array(planningLineListItemSchema),
});
export type PlanningLineListResponse = z.infer<typeof planningLineListResponseSchema>;

/**
 * Sort & Filter field names of the Planning list — the server's map and the
 * screen's column `sortFilterField` both use these, so a heading can never ask
 * for a field the server does not know.
 */
export const PLANNING_LINE_LIST_SF_FIELD = {
  soCode: 'soCode',
  soInternalNo: 'soInternalNo',
  pol: 'pol',
  itemCode: 'itemCode',
  itemName: 'itemName',
  createdOn: 'createdOn',
  lineNo: 'lineNo',
  customerName: 'customerName',
  soType: 'soType',
  dueDate: 'dueDate',
  orderQty: 'orderQty',
  planQty: 'planQty',
  toPlan: 'toPlan',
  planningPct: 'planningPct',
  planState: 'planState',
  partyGrnStatus: 'partyGrnStatus',
  createdBy: 'createdBy',
} as const;

export const planningDetailResponseSchema = z.object({
  soId: z.string().uuid(),
  soCode: z.string(),
  /** ADR-207 — the SO's Internal SO No. (live); null for a JWSO or an old SO. */
  soInternalNo: z.string().nullable().optional(),
  /** 'so' | 'jw' — tells the UI whether a new plan links via soLineId or jwLineId. */
  source: z.enum(['so', 'jw']),
  customerName: z.string().nullable(),
  soType: z.string(),
  dueDate: z.string().nullable(),
  clientPoNo: z.string().nullable(),
  lines: z.array(planningLineSchema),
});
export type PlanningDetailResponse = z.infer<typeof planningDetailResponseSchema>;

// ─── BOM-planning aggregator (§8 + §9) ───────────────────────────────────

export const planningBomChildSchema = z.object({
  childItemId: z.string().uuid(),
  childItemCode: z.string(),
  childItemName: z.string(),
  qtyPerSet: z.number().nonnegative(),
  /** orderQty × qtyPerSet — total need across the SO. */
  totalNeed: z.number().nonnegative(),
  /** Current on-hand stock for the child item. */
  stockQty: z.number().nonnegative(),
  /** max(0, totalNeed - stockQty). */
  shortfall: z.number().nonnegative(),
  /** Plan-type implied by the BOM line type (purchase → direct_purchase; else manufacture).
   *  ADR-307: 'party_supplied' = the customer sends it — never plannable;
   *  `shortfall` is then figures.shortQty (company stock ignored). */
  bomType: z.enum(BOM_LINE_TYPES),
  customerPart: soCustomerPartFiguresSchema.nullable().default(null),
  /** ADR-375 — free stock: Physical − Reserved (to any order). For information only,
   *  never taken off `toPlanQty`. A customer part: same as `stockQty`. */
  availableQty: z.number(),
  /** ADR-375 — Σ plan_qty of this part's live, not cancelled plans on this line. */
  plannedQty: z.number().nonnegative(),
  /** ADR-375 — what may still be planned: max(0, ceil(totalNeed) − plannedQty), the
   *  server's own cap (ADR-107). Whole pieces. 0 for a customer-supplied part. */
  toPlanQty: z.number().int().nonnegative(),
  /** Newest live plan for this (so_line × child) cell. A part may have several; it can
   *  still be planned while `toPlanQty` is above 0. */
  existingPlan: planningPlanSummarySchema.nullable(),
});
export type PlanningBomChild = z.infer<typeof planningBomChildSchema>;

export const planningBomResponseSchema = z.object({
  soLineId: z.string().uuid(),
  soCode: z.string(),
  /** ADR-207 — the SO's Internal SO No. (live), null when it has none. */
  soInternalNo: z.string().nullable().optional(),
  bomMasterId: z.string().uuid(),
  bomNo: z.string(),
  bomRev: z.number().int().nonnegative(),
  parentItemCode: z.string().nullable(),
  /** The customer's drawing revision on the parent SO line, so the modal's
   *  title and chips read CODE/REV like the screen behind them. */
  parentItemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for that parent SO line. The BOM
   *  CHILDREN keep neither — a child is not itself an order line. */
  parentClientPoLineNo: z.string().nullable().default(null),
  parentItemName: z.string().nullable(),
  orderQty: z.number().int().positive(),
  /** ADR-375 — the SO line's Due Date; the Customer Dispatch Date starts from it. */
  dueDate: z.string().nullable(),
  /** §9 'Final Assembly Job Card' applies only to assembly items, not Equipment SOs. */
  supportsAssemblyPlan: z.boolean(),
  /** When true, there's already an assembly plan for this SO line. */
  hasAssemblyPlan: z.boolean(),
  children: z.array(planningBomChildSchema),
});
export type PlanningBomResponse = z.infer<typeof planningBomResponseSchema>;

// ─── Stock reservation (Stage 1) ─────────────────────────────────────────

export const reserveStockInputSchema = z.object({
  /** SO line id (or JW line id for a JW plan) to book the stock against. */
  soLineId: z.string().uuid(),
  itemId: z.string().uuid(),
  qty: z.number().int().positive(),
  soCodeText: z.string(),
  lineNo: z.number().int().positive(),
  /** Where the booking came from. The API forces 'manual' on the public
   *  route — only the Production Order close may write 'auto_production'. */
  source: z.enum(RESERVATION_SOURCES).optional(),
  remarks: z.string().max(500).optional(),
});
export type ReserveStockInput = z.infer<typeof reserveStockInputSchema>;

export const releaseReservationInputSchema = z.object({
  /** The SO line whose booking is being given back. */
  soLineId: z.string().uuid(),
  /** How many pieces to release. Omitted = release everything still held on
   *  this line. Never more than the line's remaining reserved qty. */
  qty: z.number().int().positive().optional(),
  /** Why. Required: giving stock back is a decision someone must own. */
  reason: z.string().trim().min(1, 'A reason is required to release stock').max(500),
});
export type ReleaseReservationInput = z.infer<typeof releaseReservationInputSchema>;

export const soStockReservationSchema = z.object({
  id: z.string().uuid(),
  soLineId: z.string().uuid(),
  itemId: z.string().uuid(),
  itemCode: z.string().nullable(),
  /** Pieces originally booked. */
  qty: z.number().int().nonnegative(),
  /** Of those, how many have shipped. */
  consumedQty: z.number().int().nonnegative(),
  /** Of those, how many were given back. */
  releasedQty: z.number().int().nonnegative(),
  /** qty − consumed − released: what this row still holds. */
  remainingQty: z.number().int().nonnegative(),
  source: z.enum(RESERVATION_SOURCES),
  status: z.enum(RESERVATION_STATUSES),
});
export type SoStockReservation = z.infer<typeof soStockReservationSchema>;

/** Result of a reserve/release action: the affected reservations + qty moved,
 *  plus the three stock numbers AFTER the action so the screen can show the
 *  new position without a second round trip. */
export const reservationActionResultSchema = z.object({
  reservations: z.array(soStockReservationSchema),
  qtyMoved: z.number().int().nonnegative(),
  physicalQty: z.number().int().nonnegative(),
  reservedQty: z.number().int().nonnegative(),
  availableQty: z.number().int().nonnegative(),
});
export type ReservationActionResult = z.infer<typeof reservationActionResultSchema>;

/** The three numbers for one item — the ONE shape every screen reads. */
export const stockAvailabilitySchema = z.object({
  itemId: z.string().uuid(),
  itemCode: z.string().nullable(),
  physicalQty: z.number().int(),
  reservedQty: z.number().int().nonnegative(),
  availableQty: z.number().int(),
});
export type StockAvailability = z.infer<typeof stockAvailabilitySchema>;

/** One row of the "where is my stock reserved?" drill-down (ADR-180 §H). */
export const reservationDetailSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
  itemCode: z.string().nullable(),
  /** Null for an assembly reservation (held for the whole SO, not a line). */
  soLineId: z.string().uuid().nullable(),
  soCodeText: z.string(),
  /** ADR-207 — the Internal SO No. of that SO, read live (null when none). */
  soInternalNo: z.string().nullable().optional(),
  lineNo: z.number().int().nullable(),
  customerName: z.string().nullable(),
  itemRevision: z.string().nullable(),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to, shown beside the item code on every downstream document (user rule,
   *  2026-09-23). Null when no SO line sits behind the row. Read-only — the
   *  Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  // Assembly reservations may hold decimals (a cable in MTR).
  qty: z.number().nonnegative(),
  consumedQty: z.number().nonnegative(),
  releasedQty: z.number().nonnegative(),
  remainingQty: z.number().nonnegative(),
  source: z.enum(RESERVATION_DETAIL_SOURCES),
  status: z.enum(RESERVATION_STATUSES),
  productionOrderId: z.string().uuid().nullable(),
  productionOrderCode: z.string().nullable(),
  jobCardId: z.string().uuid().nullable(),
  jobCardCode: z.string().nullable(),
  salesOrderId: z.string().uuid().nullable(),
  reservedAt: z.string(),
  reservedByName: z.string().nullable(),
  remarks: z.string().nullable(),
});
export type ReservationDetail = z.infer<typeof reservationDetailSchema>;

export const listReservationsQuerySchema = z.object({
  itemId: z.string().uuid().optional(),
  soLineId: z.string().uuid().optional(),
  salesOrderId: z.string().uuid().optional(),
  /** Drawing Rev bucket: a register id, or 'none' = the blank (no-Rev) bucket. */
  itemRevisionId: z.union([z.string().uuid(), z.literal('none')]).optional(),
  /** Omitted = only the rows still holding stock (active + partially_consumed).
   *  Parsed from the literal string: `z.coerce.boolean()` would turn the
   *  string "false" into TRUE, so an explicit `?includeClosed=false` asked for
   *  the exact opposite of what it said. */
  includeClosed: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
});
export type ListReservationsQuery = z.infer<typeof listReservationsQuerySchema>;

export const listReservationsResponseSchema = z.object({
  rows: z.array(reservationDetailSchema),
  totalReserved: z.number().nonnegative(),
});
export type ListReservationsResponse = z.infer<typeof listReservationsResponseSchema>;

// ─── Buy lines: raise a purchase request straight from the SO line (ADR-171) ──

/** `POST /so-planning/lines/:soLineId/raise-pr` — for a line whose item is
 *  `procurementType='buy'`. Raises ONE standard purchase request (IN-PR-#####)
 *  for `qty` of the line's item with `source_so_line_id` = the line, so Purchase
 *  sees where the demand came from and the Planning line counts it as planned.
 *  Sales-order lines only: a job-work (JWSO) line is the client's material and
 *  is never bought in. */
export const raisePlanningPrInputSchema = z.object({
  qty: z.number().int().positive(),
  requiredDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
});
export type RaisePlanningPrInput = z.infer<typeof raisePlanningPrInputSchema>;

export const raisePlanningPrResponseSchema = z.object({
  prId: z.string().uuid(),
  prCode: z.string(),
});
export type RaisePlanningPrResponse = z.infer<typeof raisePlanningPrResponseSchema>;
