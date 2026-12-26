// Job Card read shapes (T-032).
//
// Read-only at this phase — JC writes still go through op-entry per Phase 3.
// This module surfaces JCs in a list view with:
//   - the derived per-JC status from `v_jc_status` (mirrors legacy
//     calcEngine().jcStatus, line 1718-1728)
//   - the source SO/JW line link from T-029d (`source_so_line_id` /
//     `source_jw_line_id` FKs added in 0008_phase4_jc_alters.sql)
//   - filters legacy users expect: status, machine (any op on this JC uses
//     this machine), operator (any op_log on this JC was logged by this
//     operator), date range, free-text search.
//
// JC detail (`GET /job-cards/:id`) returns the same row shape as the list
// item — no nested ops here. Op detail + writes live under `/op-entry/...`,
// which the JC list page links into directly.

import { z } from 'zod';
import { jcOpPoLinkViewSchema } from './jc-op-po-line';
import { sfRawParamSchema } from './list-query';
import { queryBoolean } from '../lib/query-boolean';
import { JC_COMPUTED_STATUSES } from '../enums/jc-computed-status';
import { JC_PRIORITIES } from '../enums/jc-priority';
import { machineSplitSchema } from './machine-split';
import { expectedUpdatedAtSchema } from '../lib/edit-conflict';

export const jcComputedStatusSchema = z.enum(JC_COMPUTED_STATUSES);
export const jcPrioritySchema = z.enum(JC_PRIORITIES);

// ─── Read shape ───────────────────────────────────────────────────────────

/** Source SO line link, populated when `source_so_line_id` is non-null on
 *  the JC. Customer name is denormalised from the SO header. */
export const jobCardSourceSoLinkSchema = z.object({
  type: z.literal('so'),
  salesOrderId: z.string().uuid(),
  salesOrderLineId: z.string().uuid(),
  code: z.string(),
  /** ADR-207 — the SO's Internal SO No., read live from sales_orders. */
  internalSoNo: z.string().nullable().optional(),
  lineNo: z.number().int().positive(),
  partName: z.string().nullable(),
});
export type JobCardSourceSoLink = z.infer<typeof jobCardSourceSoLinkSchema>;

export const jobCardSourceJwLinkSchema = z.object({
  type: z.literal('jw'),
  jobWorkOrderId: z.string().uuid(),
  jobWorkOrderLineId: z.string().uuid(),
  code: z.string(),
  lineNo: z.number().int().positive(),
  partName: z.string().nullable(),
});
export type JobCardSourceJwLink = z.infer<typeof jobCardSourceJwLinkSchema>;

export const jobCardSourceLinkSchema = z.discriminatedUnion('type', [
  jobCardSourceSoLinkSchema,
  jobCardSourceJwLinkSchema,
]);
export type JobCardSourceLink = z.infer<typeof jobCardSourceLinkSchema>;

export const jobCardListItemSchema = z.object({
  /** ADR-289 — make item with no Drawing Rev (warning only, nothing blocked). */
  drawingRevMissing: z.boolean().default(false),
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  code: z.string(),
  /** ADR-235 — the cancel's reason and time (null while live). */
  cancelReason: z.string().nullable().default(null),
  cancelledAt: z.string().nullable().default(null),
  jcDate: z.string(), // ISO date
  itemId: z.string().uuid(),
  /** Item + Drawing Rev this document is for (ABC/1), stored on the document
   *  (Phase B). Taken from the SO/JWSO line (or BOM child line) at creation;
   *  moved by a line Rev change only while the work is open. */
  itemRevisionId: z.string().uuid().nullable().default(null),
  drawingRev: z.string().nullable().default(null),
  /** The drawing's number, for the Job Card detail + print: the SO / JWSO line, else
   *  the card's Item + Drawing Rev record, else the Item Master. Null when none has one. */
  drawingNo: z.string().nullable().default(null),
  itemCode: z.string(),
  /** The customer's drawing revision, read from the SO line this card was
   *  raised against (job_cards.source_so_line_id → sales_order_lines.revision).
   *
   *  Null whenever there is genuinely no revision to show: a JW-sourced card, a
   *  card raised standalone, or an SO line since deleted (the FK is ON DELETE
   *  SET NULL). Null must render as the bare item code — never as a slash with
   *  nothing after it, and never as `items.revision`, which is a different
   *  column about the item itself and would be a plausible-looking lie.
   *
   *  Display only, and deliberately NOT snapshotted onto the card: if the
   *  customer reissues the drawing at Rev C, every job card against that line
   *  should say Rev C, because they are all making that drawing. */
  itemRevision: z.string().nullable().default(null),
  itemName: z.string(),
  orderQty: z.number().int().positive(),
  priority: jcPrioritySchema,
  dueDate: z.string().nullable(),
  /** The plan's Customer Dispatch Date (plans.customer_dispatch_date, via the
   *  plan this card was executed from). Null for a card with no plan. */
  customerDispatchDate: z.string().nullable().default(null),
  /** Rework / repair CHILD cards raised off this card (job_cards
   *  .parent_job_card_id = this id), so the parent's header can name them. */
  childJobCards: z
    .array(
      z.object({
        id: z.string().uuid(),
        code: z.string(),
        recoveryKind: z.enum(['rework', 'repair']).nullable(),
      }),
    )
    .default([]),
  drawingFilePath: z.string().nullable(),
  /** Item Master product image (items.image_path), for the thumbnail next to code · name. */
  itemImagePath: z.string().nullable().default(null),
  remarks: z.string().nullable(),
  closedAt: z.string().nullable(),
  // ── Rework / repair child (docs/QC-NC-HANDLING-DESIGN.md §4) ────────────
  /** Set when this card was raised by an NC disposition to recover rejected
   *  pieces. The parent is the job card the pieces came from; `originOpSeq`
   *  is the op they were rejected at and the op cleared pieces re-enter. */
  recoveryKind: z.enum(['rework', 'repair']).nullable().default(null),
  parentJobCardId: z.string().uuid().nullable().default(null),
  parentJobCardCode: z.string().nullable().default(null),
  originOpSeq: z.number().int().nullable().default(null),
  parentNcId: z.string().uuid().nullable().default(null),
  parentNcCode: z.string().nullable().default(null),
  /** ADR-170. Set when a Production Order built this card. Such a card is
   *  credited to stock ONLY when that Production Order is closed — never by
   *  its last-op QC accept or an OSP GRN. */
  productionOrderId: z.string().uuid().nullable().default(null),
  productionOrderCode: z.string().nullable().default(null),
  /** Source context of the rejected work, derived on read from the parent NC so
   *  a rework/repair child clearly shows WHICH operation and machine produced
   *  the rejected pieces (docs QC-NC §4; Tier A). `parentOpName` is the parent
   *  operation's name, `parentMachineCode` the actual machine that made them
   *  (nc.machineCodeText), `parentRejectedQty` how many were rejected. Null on a
   *  non-recovery card or when the source NC lacks the fact. Display only. */
  parentOpName: z.string().nullable().default(null),
  parentMachineCode: z.string().nullable().default(null),
  parentRejectedQty: z.number().int().nullable().default(null),
  // Derived from v_jc_status
  computedStatus: jcComputedStatusSchema,
  totalOps: z.number().int().nonnegative(),
  doneOps: z.number().int().nonnegative(),
  qcPendingOps: z.number().int().nonnegative(),
  // Source link (or null for source-less JCs — allowed per ADR-012 #4
  // CHECK num_nonnulls(...) <= 1)
  sourceLink: jobCardSourceLinkSchema.nullable(),
  // Legacy list columns (renderJobCards L5747-5773):
  //   - clientPoLineNo: from the source SO line (`sol.client_po_line_no`);
  //     null for JW-sourced or source-less JCs (JW lines have no CPO ref).
  //   - lastOpCompletedQty: completed qty of the highest-op_seq op, mirrors
  //     legacy `lastOp.completed` → drives the Completed/Pending columns.
  //   - runningCount: count of this JC's ops with an active running session.
  clientPoLineNo: z.string().nullable(),
  lastOpCompletedQty: z.number().int().nonnegative(),
  runningCount: z.number().int().nonnegative(),
  /** Customer name surfaced for the list view: the LIVE clients.name via the
   *  SO/JW source's `client_id` (plan v3 Step 4); falls back to the source's
   *  saved `customer_name` only when it has no client_id. Null when no source
   *  link or no customer info at all. */
  customerName: z.string().nullable(),
  /** The item's active route card (code + current revision), resolved by item_id
   *  — the routing this item is built from. Null if the item has no route card.
   *  Note: jc_ops are a snapshot taken at plan-execute; this is the item's
   *  current route card, shown as a reference on the Job Card. */
  routeCardCode: z.string().nullable(),
  routeCardRevision: z.number().int().nullable(),
  /** ADR-282 — the Route Card Rev THIS Job Card is built on (job_cards.route_card_revision).
   *  routeCardRevision above is the card's Rev today. Null = an old hand-made Job Card
   *  that never recorded it; it is shown blank, never guessed. */
  routeCardBuiltRevision: z.number().int().nullable(),
  /** ADR-282 — this Job Card's routing change could not be sent to the Route Card
   *  (card Draft / Pending / Returned, or a change already waiting). */
  routeCardNotSent: z.boolean(),
  /** ADR-282 — the live routing check. Filled by the Job Card detail read only. */
  routeCardSync: z
    .object({
      /** On the card's current Rev, or held back, and the routing is not the card's. */
      differs: z.boolean(),
      /** Send to Route Card is available now. */
      canSend: z.boolean(),
      /** Why it cannot be sent yet; null when it can, or when nothing is held back. */
      blockedReason: z.string().nullable(),
      /** ADR-364 — someone closed the line on this Job Card. Reset when its operations
       *  change again. The routing still differs and can still be sent. */
      closed: z.boolean(),
    })
    .nullable()
    .optional(),
  /** Raw material this JC is cut from, carried down from the plan that
   *  created it (or typed on a hand-made JC). Text snapshots, so a JC still
   *  prints the grade/size it was raised with after the master row changes.
   *  Null when no raw material was recorded. */
  rawMaterialGradeText: z.string().nullable(),
  rawMaterialSizeText: z.string().nullable(),
  // ADR-193 phase 3a: the raw-material ITEM (from Item Master) and how much of
  // it one piece takes — Required = rmQtyPerPiece × JC qty. Null = not planned.
  rawMaterialItemId: z.string().uuid().nullable().default(null),
  rawMaterialItemCode: z.string().nullable().default(null),
  rmQtyPerPiece: z.number().nullable().default(null),
  // R1 (ADR-194) + ADR-203: customer-material roll-up for a JW-sourced JC. Null
  // on a regular (own-material) JC. `needed` = this JC's qty (owner D1: one RM
  // piece per finished part). received / issued / returned / balance are the
  // JWSO LINE's totals (accepted at QC / issued net of returns to store / good
  // pieces returned to the customer / register balance). The four *Qty fields
  // are THIS Job Card's own figures.
  customerMaterial: z
    .object({
      needed: z.number().nonnegative().nullable(),
      received: z.number().nonnegative(),
      issued: z.number().nonnegative(),
      returned: z.number().nonnegative(),
      balance: z.number(),
      issuedToJcQty: z.number().nonnegative().default(0),
      returnedToStoreQty: z.number().nonnegative().default(0),
      usedQty: z.number().nonnegative().default(0),
      onJcQty: z.number().nonnegative().default(0),
      // NOTE (ADR-208): a per-Job-Card "customer material at vendor" figure was
      // built and then withdrawn before shipping. `v_jc_op_status.at_vendor_qty`
      // is the wrong source for it — it adds NC return-to-vendor pieces (already
      // processed, not raw customer material), it is per-op so a later
      // outsourced op would make this panel read 0 while the op chip beside it
      // read non-zero (one name, two facts — CLAUDE.md §18), and pieces back
      // from the vendor but still in Incoming QC fall out of both figures. The
      // fact needs defining first: does "customer material at vendor" mean raw
      // material only, or customer-owned work in progress too?
    })
    .nullable()
    .default(null),
  createdAt: z.string(),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  updatedBy: z.string().uuid(),
});
export type JobCardListItem = z.infer<typeof jobCardListItemSchema>;

/** What a Job Card save wrote back to the item's Route Card (ADR-051 write
 *  half), so the screen can SAY so instead of changing the routing silently
 *  (2026-09-28 form audit). null on the save result = Route Card untouched. */
export const jcRouteCardWriteBackSchema = z.object({
  routeCardId: z.string().uuid(),
  routeCardCode: z.string(),
  /** The card's Route Card Rev after this save. */
  routeCardRevision: z.number().int(),
  /** true = this save created the item's first Route Card. */
  created: z.boolean(),
  /** ADR-249: the routing differed from the existing card and Document Edit
   *  Approval is on — the change was sent for approval, the card is unchanged. */
  sentForApproval: z.boolean().optional(),
  /** ADR-249: the routing differed but could NOT be sent for approval (e.g. the
   *  card already has a change waiting) — plain reason; the card is unchanged. */
  notSentReason: z.string().optional(),
});
export type JcRouteCardWriteBack = z.infer<typeof jcRouteCardWriteBackSchema>;
/** POST / PATCH /job-cards response: the saved card + the write-back note. */
export type JobCardSaveResult = JobCardListItem & {
  routeCardWriteBack: JcRouteCardWriteBack | null;
};

// ─── Query filters ────────────────────────────────────────────────────────

/** The Job Cards list's OSP filter (ADR-351). `immediate`: the operation the
 *  card is on now — its first operation not complete — is OSP. `available`: OSP
 *  is defined on any operation of the card. Off = the param is absent. */
export const JC_OSP_FILTERS = ['immediate', 'available'] as const;
export type JcOspFilter = (typeof JC_OSP_FILTERS)[number];

export const listJobCardsQuerySchema = z.object({
  /** Free-text match against jc.code, items.code, items.name,
   *  source SO/JW code, and source customerName. */
  search: z.string().min(1).max(100).optional(),
  status: jcComputedStatusSchema.optional(),
  /** "Overdue" in the JC Status dropdown (ADR-201) — not a stored status: the
   *  due date (the one the list shows) is before today (IST) and the card is
   *  not complete / closed. */
  overdue: queryBoolean().optional(),
  /** OSP filter (ADR-351); live cards only, like Overdue. */
  osp: z.enum(JC_OSP_FILTERS).optional(),
  /** Match any jc_op on this JC that uses this machine. */
  machineId: z.string().uuid().optional(),
  /** Match any op_log on this JC's ops that was logged by this operator. */
  operatorId: z.string().uuid().optional(),
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  toDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  /** ADR-235 — 'true' adds Cancelled ones (the list screen only; a cancel
   *  stamps deleted_at too, so every other reader keeps live rows alone). */
  includeCancelled: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /** Sort & Filter (ADR-200): JSON sort + column filters, see list-query.ts. */
  sf: sfRawParamSchema,
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type ListJobCardsQuery = z.infer<typeof listJobCardsQuerySchema>;

export interface ListJobCardsResponse {
  items: JobCardListItem[];
  total: number;
  limit: number;
  offset: number;
}

/** GET /job-cards/status-counts (ADR-201): the JC Status dropdown counts over
 *  EVERY card matching the list's other filters (search, machine, operator,
 *  dates, Sort & Filter without its status field) — never the loaded page. */
export const jcStatusCountsQuerySchema = listJobCardsQuerySchema.omit({
  status: true,
  overdue: true,
  limit: true,
  offset: true,
});
export type JcStatusCountsQuery = z.infer<typeof jcStatusCountsQuerySchema>;

export interface JcStatusCountsResponse {
  all: number;
  byStatus: Record<z.infer<typeof jcComputedStatusSchema>, number>;
  overdue: number;
}

/** GET /job-cards/osp-counts (ADR-351): the OSP dropdown counts over EVERY live
 *  card matching all the list's other filters. */
export const jcOspCountsQuerySchema = listJobCardsQuerySchema.omit({
  osp: true,
  limit: true,
  offset: true,
});
export type JcOspCountsQuery = z.infer<typeof jcOspCountsQuerySchema>;

export type JcOspCountsResponse = Record<JcOspFilter, number>;

// ─── Write shapes (parity: addJC L6020 / editJC L6076 / jcModalBody L5943) ──
//
// Mirror of the legacy JC create/edit modal. Machine + outsource vendor are
// chosen by CODE in the modal (datalist) and resolved to IDs server-side, with
// the code kept as a text fallback (jc_ops.machine_code_text /
// outsource_vendor_text). QC documents register into the unified file_registry
// (ADR-047) linked to the new JC. Drawing is uploaded to Storage first; only its
// path travels in the payload. See ADR-051.

/** One operation routing row. opType drives which fields apply:
 *  - process : machineCode + operation required (in-house machining step)
 *  - outsource: outsourceVendorCode required; machine optional
 *  - qc      : QC inspection step; operation = QC process name; no machine
 *  (Legacy auto-classified some process ops to 'OSP' from the operation name;
 *   in this system OSP is handled at op-entry start via the osp_processes
 *   cascade, not at JC create, and jc_ops.op_type has no 'osp' value.) */
export const JC_OP_INPUT_TYPES = ['process', 'qc', 'outsource'] as const;
export const jcOpInputTypeSchema = z.enum(JC_OP_INPUT_TYPES);
export type JcOpInputType = z.infer<typeof jcOpInputTypeSchema>;

export const jcOpInputSchema = z.object({
  /** Present when editing an existing op — preserved so op_log stays linked. */
  id: z.string().uuid().optional(),
  /** machines.code; resolved to machine_id server-side (text kept as fallback). */
  machineCode: z.string().max(64).nullable().optional(),
  operation: z.string().min(1, 'Operation name is required').max(255),
  opType: jcOpInputTypeSchema.default('process'),
  cycleTimeMin: z.coerce.number().nonnegative().default(0),
  program: z.string().max(255).nullable().optional(),
  toolNo: z.string().max(120).nullable().optional(),
  toolDetails: z.string().max(2000).nullable().optional(),
  qcRequired: z.boolean().default(false),
  /** vendors.code; resolved to outsource_vendor_id server-side. */
  outsourceVendorCode: z.string().max(64).nullable().optional(),
  outsourceCost: z.coerce.number().nonnegative().default(0),
});
export type JcOpInput = z.infer<typeof jcOpInputSchema>;

/** A QC document to register into file_registry against the JC (category
 *  'qc-docs'). The file is uploaded to Storage by the client first. */
export const jcDocInputSchema = z.object({
  docType: z.string().min(1).max(120),
  fileName: z.string().min(1).max(255),
  storagePath: z.string().min(1).max(512),
  fileSize: z.number().int().nonnegative().nullable().optional(),
});
export type JcDocInput = z.infer<typeof jcDocInputSchema>;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

// ADR-226 — the plain OBJECT, named, so the update schema can `.extend()` it
// with the version token. `.refine()` returns a ZodEffects, which has no
// `.extend`, and that is the ONLY reason create and update shared one schema.
const jobCardWriteObject = z.object({
  jcDate: isoDate,
  /** At most one source link (mirrors the CHECK num_nonnulls(...) <= 1). */
  sourceSoLineId: z.string().uuid().nullable().optional(),
  sourceJwLineId: z.string().uuid().nullable().optional(),
  /** items.code — resolved to item_id server-side (must exist in Item Master). */
  itemCode: z.string().min(1, 'Item Code is required').max(64),
  orderQty: z.coerce.number().int().positive('Order Qty must be greater than 0'),
  priority: jcPrioritySchema.default('normal'),
  dueDate: isoDate.nullable().optional(),
  drawingFilePath: z.string().max(512).nullable().optional(),
  remarks: z.string().max(2000).nullable().optional(),
  /** Raw material (both optional, both independent) — the master FK plus a
   *  text snapshot. Copied from the plan on plan-execute; pickable by hand on
   *  a manually raised JC. */
  rawMaterialGradeId: z.string().uuid().nullable().optional(),
  rawMaterialGradeText: z.string().trim().max(120).nullable().optional(),
  rawMaterialSizeId: z.string().uuid().nullable().optional(),
  rawMaterialSizeText: z.string().trim().max(160).nullable().optional(),
  rawMaterialItemId: z.string().uuid().nullable().optional(),
  rmQtyPerPiece: z.number().min(0.0001).max(100000).multipleOf(0.0001).nullable().optional(),
  ops: z.array(jcOpInputSchema).default([]),
  qcDocs: z.array(jcDocInputSchema).default([]),
});

/** The one-source-link rule (mirrors the CHECK num_nonnulls(...) <= 1). Spelled
 *  out at both call sites rather than hoisted into a shared predicate: zod
 *  infers the refine argument from each schema, and a hand-written parameter
 *  type has to re-state every optional field as `| undefined` under this repo's
 *  exactOptionalPropertyTypes. Two three-line calls beat that. */
const ONE_SOURCE_LINK_MESSAGE = 'A Job Card can link to at most one SO or JW line';

export const jobCardWriteInputSchema = jobCardWriteObject.refine(
  (d) => !(d.sourceSoLineId && d.sourceJwLineId),
  { message: ONE_SOURCE_LINK_MESSAGE, path: ['sourceJwLineId'] },
);
export type JobCardWriteInput = z.infer<typeof jobCardWriteInputSchema>;

// Create and edit submit the same FIELDS (JC No. is auto-generated on create
// and immutable on edit, so it never travels in the payload). They differ in
// exactly one thing: an edit carries the version it loaded.
export const jobCardCreateInputSchema = jobCardWriteInputSchema;
export type JobCardCreateInput = JobCardWriteInput;

// ADR-226 — `ops` STAYS a required whole array here, deliberately. An
// operation's step number IS its position in this list (updateJobCardTx parks
// kept ops at op_seq + 100000 and renumbers from the index), so a partial ops
// array cannot express a reorder. And `ops` has `.default([])`, which makes an
// ABSENT ops key indistinguishable from "delete every operation" — so making it
// optional here would turn "I only changed the due date" into a wiped routing.
// The header fields merge per field; the ops do not, and a conflict on them is
// REFUSED with the notice instead (see docs/DECISIONS.md ADR-226).
export const jobCardUpdateInputSchema = jobCardWriteObject
  .extend({
    /** §20.4 — the version this form loaded; a save over someone else's newer
     *  edit is refused 409 `edit_conflict` (ADR-226). */
    expectedUpdatedAt: expectedUpdatedAtSchema,
  })
  .refine((d) => !(d.sourceSoLineId && d.sourceJwLineId), {
    message: ONE_SOURCE_LINK_MESSAGE,
    path: ['sourceJwLineId'],
  });
export type JobCardUpdateInput = z.infer<typeof jobCardUpdateInputSchema>;

// ─── Cascade source options (parity: CASCADE.allOpenOrders + orderBalance) ──
// Open SO + JW lines a new JC can be raised against, each with its JC-allocated
// balance. Drives the modal's "SO / WO / JW No." search + auto-fill + balance
// banner (legacy _jcCascadeFromOrder L1874).
export const jobCardSourceOptionSchema = z.object({
  type: z.enum(['so', 'jw']),
  orderId: z.string().uuid(),
  lineId: z.string().uuid(),
  code: z.string(),
  /** ADR-207 — Internal SO No. of an SO option (null on a JW option). */
  internalSoNo: z.string().nullable().optional(),
  lineNo: z.number().int(),
  partName: z.string().nullable(),
  itemCode: z.string().nullable(),
  /** The line's Drawing Rev; written with the code as CODE/REV. */
  itemRevision: z.string().nullable().default(null),
  /** The line's master item id; null on a legacy text-only line (item_code_text
   *  only). The JC form locks the item only when this is set — the same rule
   *  the server's assertItemIsJwLineItem applies. */
  itemId: z.string().uuid().nullable(),
  customerName: z.string().nullable(),
  orderQty: z.number().int(),
  dueDate: z.string().nullable(),
  clientPoLineNo: z.string().nullable(),
  /** Σ order_qty of active JCs already on this line. */
  inJc: z.number().int().nonnegative(),
  /** max(0, orderQty − inJc). */
  remaining: z.number().int(),
});
export type JobCardSourceOption = z.infer<typeof jobCardSourceOptionSchema>;

// ─── Edit model (repopulates the create/edit modal with the full op detail) ──
// Op routing rows carry every editable field (the op-entry enriched read omits
// program/tool/cost) plus `hasStarted` so the form can lock started ops.
export const jobCardOpEditSchema = z.object({
  id: z.string().uuid(),
  opSeq: z.number().int(),
  machineCode: z.string().nullable(),
  /** The Machine GROUP this op's machine belongs to — the word the shop floor
   *  reads ('VMC', 'CNC'), resolved machines → machine_groups. Null on an op
   *  with no machine, a machine filed under no group, and OSP/QC steps. DISPLAY
   *  ONLY: the job card stores the machine (jc_ops has no group column), and the
   *  group is whatever that machine belongs to now — the same rule Route Card
   *  and SO Planning follow. The edit form's per-op Machine Group picker only
   *  narrows the machine list; nothing new is saved. */
  machineGroupCode: z.string().nullable().default(null),
  operation: z.string(),
  opType: jcOpInputTypeSchema,
  cycleTimeMin: z.number().nonnegative(),
  program: z.string().nullable(),
  toolNo: z.string().nullable(),
  toolDetails: z.string().nullable(),
  qcRequired: z.boolean(),
  outsourceVendorCode: z.string().nullable(),
  // Nullable so it can be MASKED: money is hidden below L3 in Production (this
  // form's dept), nulled server-side via canSeeFormPrice. A real cost is always
  // ≥ 0 and defaults to 0, so null unambiguously means "not allowed to see it".
  outsourceCost: z.number().nonnegative().nullable(),
  hasStarted: z.boolean(),
  /** Qty cleared for this op that has not yet been consumed downstream
   *  (op-entry / QC / an earlier OSP) — from public.v_jc_op_status. Drives the
   *  "Outsource balance" action for a STARTED in-house process op. 0 when the
   *  op has no status-view row. */
  available: z.number().int().nonnegative(),
  /** Read-only per-op live progress (public.v_jc_op_status), mirroring the JC
   *  Status page columns so the edit form can show each op's progress. Not
   *  written on save. */
  inputAvail: z.number().int().nonnegative(),
  completedQty: z.number().int().nonnegative(),
  qcAcceptedQty: z.number().int().nonnegative(),
  computedStatus: z.string(),
});
export type JobCardOpEdit = z.infer<typeof jobCardOpEditSchema>;

export const jobCardDocSchema = z.object({
  id: z.string().uuid(),
  docType: z.string(),
  fileName: z.string(),
  storagePath: z.string(),
  fileSize: z.number().int().nullable(),
});
export type JobCardDoc = z.infer<typeof jobCardDocSchema>;

export const jobCardEditModelSchema = z.object({
  /** ADR-289 — make item with no Drawing Rev (warning only, nothing blocked). */
  drawingRevMissing: z.boolean().default(false),
  id: z.string().uuid(),
  code: z.string(),
  /** §20.4 / ADR-226 — the version this form loaded, sent straight back as
   *  `expectedUpdatedAt` so a save over someone else's newer edit is refused
   *  (409 `edit_conflict`) instead of silently overwriting it. The edit screen
   *  reads THIS shape, so without the field here its guard cannot fire at all. */
  updatedAt: z.string(),
  jcDate: z.string(),
  sourceSoLineId: z.string().uuid().nullable(),
  sourceJwLineId: z.string().uuid().nullable(),
  itemCode: z.string(),
  orderQty: z.number().int(),
  priority: jcPrioritySchema,
  dueDate: z.string().nullable(),
  drawingFilePath: z.string().nullable(),
  /** THE ORDER'S drawing, resolved live from the line this card was raised
   *  from — the file the customer's drawing was uploaded as during SO (or
   *  JWSO) creation. NOT copied onto the card: a card must show the drawing
   *  the order is actually against, and copying it would freeze a stale file
   *  the day someone uploads a corrected one on the line.
   *
   *  Exactly one of these is ever set, decided by which source line the card
   *  carries. `itemDrawingFilePath` is the item master's own drawing, the last
   *  fallback for a card with no line drawing at all (a JWSO line that predates
   *  migration 0120, or a hand-raised card). `drawingFilePath` above stays what
   *  it always was: a file somebody attached to THIS card.
   *
   *  The shop floor reads them in order — SO line, JW line, this card's own,
   *  item master — and says on screen which one it is showing. */
  soLineDrawingFilePath: z.string().nullable().default(null),
  /** The JC's own Item + Drawing Rev drawing (register). For a closed JC: the
   *  file current when it closed. Shown before the SO / JW line file. */
  revisionDrawingFilePath: z.string().nullable().default(null),
  revisionLabel: z.string().nullable().default(null),
  jwLineDrawingFilePath: z.string().nullable().default(null),
  itemDrawingFilePath: z.string().nullable().default(null),
  /** Item Master product image (items.image_path), for the status-page header badge. */
  itemImagePath: z.string().nullable().default(null),
  /** The revision printed on that drawing, for the label beside the preview. */
  soLineRevision: z.string().nullable().default(null),
  jwLineRevision: z.string().nullable().default(null),
  remarks: z.string().nullable(),
  rawMaterialGradeId: z.string().uuid().nullable(),
  rawMaterialGradeText: z.string().nullable(),
  rawMaterialSizeId: z.string().uuid().nullable(),
  rawMaterialSizeText: z.string().nullable(),
  // ADR-193 phase 3a: the raw-material ITEM (from Item Master) and how much of
  // it one piece takes — Required = rmQtyPerPiece × JC qty. Null = not planned.
  rawMaterialItemId: z.string().uuid().nullable().default(null),
  rawMaterialItemCode: z.string().nullable().default(null),
  rmQtyPerPiece: z.number().nullable().default(null),
  ops: z.array(jobCardOpEditSchema),
  qcDocs: z.array(jobCardDocSchema),
  /** ISSUE-170 parity: the JC's currently-linked SO/JW source line resolved as
   *  a full option EVEN when the order is closed (so `source-options`, which
   *  lists only OPEN lines, would otherwise omit it). Legacy editJC unshifts
   *  this into the datalist (L5947-50). Null when the JC has no source link. */
  linkedSourceOption: jobCardSourceOptionSchema.nullable(),
});
export type JobCardEditModel = z.infer<typeof jobCardEditModelSchema>;

// ─── JC Status extras (parity: viewJCStatus L11020) ─────────────────────────
// Server-computed additions the read-oriented Status page needs but that the
// list/detail row (JobCardListItem) and the op-entry enriched op shape do not
// carry: QC documents attached to the JC, per-op machine name + tool details,
// and the merged completion feed (op_log ∪ NC ∪ NC-disposition ∪ OSP activity)
// with a REAL server total (ISSUE-174 — no client-side 300-cap count).

/** A QC document attached to the JC (file_registry, category 'qc-docs' — the
 *  same source the JC create/edit modal writes via registerQcDocs and the edit
 *  model reads). Mirrors legacy `jc.qcDocs` rendered at L11250-57. `docName`
 *  has no column in our schema (legacy free-text) → always null. */
export const jobCardStatusQcDocSchema = z.object({
  id: z.string().uuid(),
  docType: z.string(),
  docName: z.string().nullable(),
  fileName: z.string(),
  storagePath: z.string(),
  fileSize: z.number().int().nullable(),
  uploadDate: z.string().nullable(),
});
export type JobCardStatusQcDoc = z.infer<typeof jobCardStatusQcDocSchema>;

/** Per-op enrichment for the Status page: resolved machine NAME (legacy L11230
 *  flow stepper) + tool_details (legacy L11049 Prog/Tool cell). Keyed by op id
 *  so the client merges into the op-entry enriched rows, which omit both. */
export const jobCardStatusOpExtraSchema = z.object({
  jcOpId: z.string().uuid(),
  machineName: z.string().nullable(),
  toolDetails: z.string().nullable(),
  /** Who actually MADE this op's completed qty, per machine (ADR-126).
   *  `machineName` above is the op's CURRENT machine — where the REMAINING qty
   *  runs — so on a re-routed op it names a machine that may have produced
   *  nothing. See machineSplitSchema. */
  machines: machineSplitSchema,
  /** ADR-291 — the op is on hold (no qty may move) until released. */
  holdReason: z.string().nullable().default(null),
  heldAt: z.string().nullable().default(null),
  holdEcrCode: z.string().nullable().default(null),
  holdEcrId: z.string().uuid().nullable().default(null),
});
export type JobCardStatusOpExtra = z.infer<typeof jobCardStatusOpExtraSchema>;

/** One entry in the merged Completion Log feed (legacy _allEvents L11091-11134).
 *  Structured (not pre-formatted) so the client maps kind → icon/colour/title;
 *  the server owns the MERGE, ORDER (`sortKey`, latest-first) and TOTAL. */
export const JC_COMPLETION_EVENT_KINDS = ['op', 'nc', 'nc-disposition', 'osp'] as const;
export const jcCompletionEventKindSchema = z.enum(JC_COMPLETION_EVENT_KINDS);
export type JcCompletionEventKind = z.infer<typeof jcCompletionEventKindSchema>;

export const jobCardCompletionEventSchema = z.object({
  id: z.string(),
  kind: jcCompletionEventKindSchema,
  date: z.string(),
  time: z.string().nullable(),
  sortKey: z.string(),
  // op events (kind='op')
  logType: z.enum(['start', 'complete', 'qc']).nullable(),
  opSeq: z.number().int().nullable(),
  operation: z.string().nullable(),
  /** The machine that ACTUALLY made this entry (op_log.machine_id, 0095). */
  machineCode: z.string().nullable(),
  /** The PLANNED machine of the op this row belongs to (jc_ops.machine_id,
   *  live code), so a board that names the machine ACTUALLY used can name the
   *  plan beside it (ADR-164). Same name as the actual when nothing changed. */
  plannedMachineCode: z.string().nullable().default(null),
  operatorName: z.string().nullable(),
  shift: z.string().nullable(),
  qty: z.number().int().nullable(),
  rejectQty: z.number().int().nullable(),
  remarks: z.string().nullable(),
  // nc events (kind='nc' | 'nc-disposition')
  ncNo: z.string().nullable(),
  reasonCategory: z.string().nullable(),
  reason: z.string().nullable(),
  disposition: z.string().nullable(),
  dispositionBy: z.string().nullable(),
  reworkOpSeq: z.number().int().nullable(),
  rejectedQty: z.number().int().nullable(),
  operatorText: z.string().nullable(),
  // osp events (kind='osp')
  ospCategory: z.string().nullable(),
  detail: z.string().nullable(),
});
export type JobCardCompletionEvent = z.infer<typeof jobCardCompletionEventSchema>;

/** ADR-103 — client material still available to work on this Job Card:
 *  issued to it MINUS what its first operation has already TAKEN UP. Taken up
 *  means made in-house (its `complete` op_log rows) OR sent out to the OSP
 *  vendor (`jc_ops.outsource_sent_qty`) — an outsourced op can never carry a
 *  `complete` row, so counting only production left pieces that are physically
 *  at a vendor reported as still available to work.
 *  `null` on Job Cards the rule does not apply to (SO-sourced, or JWSO Job
 *  Cards created before the cutover), so the UI can hide the tile entirely
 *  rather than show a misleading zero. */
export const jobCardRmAvailableSchema = z.object({
  issuedQty: z.number().int().nonnegative(),
  consumedQty: z.number().int().nonnegative(),
  availableQty: z.number().int().nonnegative(),
  jwCode: z.string().nullable(),
});
export type JobCardRmAvailable = z.infer<typeof jobCardRmAvailableSchema>;

export const jobCardStatusExtrasSchema = z.object({
  qcDocs: z.array(jobCardStatusQcDocSchema),
  opExtras: z.array(jobCardStatusOpExtraSchema),
  /** ADR-103: JWSO client-material availability, or null when not applicable. */
  rmAvailable: jobCardRmAvailableSchema.nullable(),
  completionLog: z.object({
    /** Latest-first; op_log capped server-side, NC/OSP fully included. */
    events: z.array(jobCardCompletionEventSchema),
    /** Exact server count of ALL merged events (legacy `_allEvents.length`). */
    total: z.number().int().nonnegative(),
    /** true when op_log was capped → render "showing latest N of total". */
    truncated: z.boolean(),
  }),
  /** The purchase order lines covering each OUTSOURCED op (migration 0118,
   *  ADR-152 phase 4). An op may now sit on several, so this is the list the
   *  screen shows instead of the single `outsource_po_line_id`.
   *
   *  Optional with a `[]` default so an older API — or any caller that has not
   *  been rebuilt — still parses. Ops with no outsourcing simply do not appear. */
  opPoLinks: z
    .array(
      z.object({
        jcOpId: z.string().uuid(),
        links: z.array(jcOpPoLinkViewSchema),
      }),
    )
    .default([]),
});
export type JobCardStatusExtras = z.infer<typeof jobCardStatusExtrasSchema>;
