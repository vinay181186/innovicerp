// Route Card shared schemas (RC-2). Ports the structure of the legacy
// renderRouteCards (legacy/InnovicERP_v82_12_3.html L10078) +
// saveRouteCardForItem (L6918) to typed Zod.
//
// Header + ops + revision triple. Each revision archives the previous
// ops as JSON so the diff history survives even after the line rows
// are replaced on update.
//
// Op types:
//   process   — machine step (legacy: machineId set, no opType)
//   qc        — inspection step (legacy: opType='QC', machineId='QC')
//   outsource — OSP step (legacy: opType='OSP', isOSP=true, plus
//               ospVendorCode / ospVendor / ospLeadDays)
//
// Cycle time is stored in MINUTES PER PIECE in cycle_time_min, and every
// UI label reads "Cycle Time (min)". (Legacy stored hours; ADR-029 #2 is
// superseded — the value is minutes per piece everywhere.)

import { z } from 'zod';
import { ROUTE_CARD_APPROVAL_STATUSES } from '../enums/route-card-approval';
import { activityReasonSchema } from '../enums/activity';
import { sfRawParamSchema } from './list-query';
import { expectedUpdatedAtSchema } from '../lib/edit-conflict';
import { OP_TYPES } from '../enums/op-type';
import { PLAN_TYPES } from '../enums/plan-type';
import { drawingRevInputSchema } from './item-revision';

// Note: opTypeSchema is exported from op-entry.ts; we use a local
// alias to avoid the duplicate-export collision when both files are
// re-exported from the shared package barrel.
const rcOpTypeSchema = z.enum(OP_TYPES);

// ─── Read shapes ───────────────────────────────────────────────────────────

/** The plan types a route card may carry. `assembly` is a Planning-only value
 *  (it needs a BOM behind an order line), so the card offers the three that
 *  describe how an item is made in general. */
export const ROUTE_CARD_PLAN_TYPES = ['manufacture', 'full_outsource', 'direct_purchase'] as const;
export const routeCardPlanTypeSchema = z.enum(ROUTE_CARD_PLAN_TYPES);
export type RouteCardPlanType = z.infer<typeof routeCardPlanTypeSchema>;
const planTypeSchema = z.enum(PLAN_TYPES);

export const routeCardSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  code: z.string(),
  itemId: z.string().uuid(),
  /** Item + Drawing Rev this card is for (ABC/1). Null = old card made before
   *  the register, or a Buy item — must be set by hand before a new PRO uses it. */
  itemRevisionId: z.string().uuid().nullable().default(null),
  drawingRev: z.string().nullable().default(null),
  drawingFilePath: z.string().nullable().default(null),
  drawingNo: z.string().nullable().default(null),
  // Revision 0 is the number a card is BORN with; the first edit makes it
  // Rev 1. nonnegative, not positive — `.positive()` here would reject every
  // freshly created card. Cards created before this change still start at 1
  // and were deliberately left alone, so both are valid.
  currentRevision: z.number().int().nonnegative(),
  // The stock this item is normally cut from. A route card is one-per-item and
  // says HOW the part is made; grade + size say WHAT it is made from, so they
  // belong on the same sheet. FK plus a text snapshot, like every other carrier
  // of raw material — the snapshot is what the detail page and the printout
  // show, so renaming a master row never rewrites an old route card.
  rawMaterialGradeId: z.string().uuid().nullable(),
  rawMaterialGradeText: z.string().nullable(),
  rawMaterialSizeId: z.string().uuid().nullable(),
  rawMaterialSizeText: z.string().nullable(),
  // ADR-193 phase 3a: the raw-material ITEM (from Item Master) and how much of
  // it one piece takes — Required = rmQtyPerPiece × JC qty. Null = not planned.
  rawMaterialItemId: z.string().uuid().nullable().default(null),
  rawMaterialItemCode: z.string().nullable().default(null),
  rmQtyPerPiece: z.number().nullable().default(null),
  notes: z.string().nullable(),
  /** How this item is normally made — Manufacture / Full Outsource / Direct
   *  Purchase, the same choice SO Planning asks per plan. Defaults to
   *  manufacture; `assembly` is a planning-only value never stored here. */
  planType: planTypeSchema.default('manufacture'),
  /** ADR-253 / ADR-277 — Draft / Pending Approval / Approved / Rejected. Only `approved` may be
   *  used to raise a Production Order or an ML-plan order. */
  approvalStatus: z.enum(ROUTE_CARD_APPROVAL_STATUSES).default('pending'),
  approvedBy: z.string().uuid().nullable().default(null),
  approvedByName: z.string().nullable().default(null),
  approvedAt: z.string().nullable().default(null),
  rejectedBy: z.string().uuid().nullable().default(null),
  rejectedByName: z.string().nullable().default(null),
  rejectedAt: z.string().nullable().default(null),
  rejectionReason: z.string().nullable().default(null),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  /** Who entered the card (full name, else the email's local part). Null when
   *  the user row is gone. */
  createdByName: z.string().nullable().default(null),
  updatedAt: z.string(),
  updatedBy: z.string().uuid(),
  deletedAt: z.string().nullable(),
});
export type RouteCard = z.infer<typeof routeCardSchema>;

export const routeCardOpSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  routeCardId: z.string().uuid(),
  opSeq: z.number().int().positive(),
  machineId: z.string().uuid().nullable(),
  machineCodeText: z.string().nullable(),
  operation: z.string(),
  opType: rcOpTypeSchema,
  cycleTimeMin: z.string(), // numeric stored as string; MINUTES per piece
  program: z.string().nullable(),
  toolNo: z.string().nullable(),
  toolDetails: z.string().nullable(),
  remarks: z.string().nullable(),
  qcRequired: z.boolean(),
  ospVendorId: z.string().uuid().nullable(),
  ospVendorCodeText: z.string().nullable(),
  ospLeadDays: z.number().int().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  updatedBy: z.string().uuid(),
  deletedAt: z.string().nullable(),
  // Joined display values (populated by service via machines + vendors).
  machineCode: z.string().nullable().default(null),
  machineName: z.string().nullable().default(null),
  /** The Machine GROUP this op's machine belongs to — the word the shop floor
   *  reads ('VMC', 'CNC'), resolved machines → machine_groups (migration 0116).
   *  Null on an op with no machine, on a machine filed under no group, and on
   *  OSP/QC steps, which have no machine to group. Display only: the route card
   *  stores the machine, and the group is whatever that machine belongs to now. */
  machineGroupCode: z.string().nullable().default(null),
  ospVendorCode: z.string().nullable().default(null),
  ospVendorName: z.string().nullable().default(null),
});
export type RouteCardOp = z.infer<typeof routeCardOpSchema>;

export const routeCardRevisionSchema = z.object({
  id: z.string().uuid(),
  companyId: z.string().uuid(),
  routeCardId: z.string().uuid(),
  // 0 for the creation row — see routeCardSchema.currentRevision.
  revisionNo: z.number().int().nonnegative(),
  notes: z.string().nullable(),
  // Snapshot of ops AS THEY WERE at this revision. Stored as jsonb
  // so the diff trail survives even after op rows are replaced.
  // Structurally equivalent to RouteCardOpSnapshot[] (subset of
  // fields the diff needs).
  opsSnapshot: z.array(
    z.object({
      opSeq: z.number().int().positive(),
      machineId: z.string().uuid().nullable().optional(),
      machineCode: z.string().nullable().optional(),
      operation: z.string(),
      opType: rcOpTypeSchema,
      cycleTimeMin: z.string(),
      program: z.string().nullable().optional(),
      toolNo: z.string().nullable().optional(),
      toolDetails: z.string().nullable().optional(),
      // Optional like qcRequired below, and for the same reason: snapshots
      // written before migration 0195 carry no remarks key, and an old
      // history row must keep loading rather than fail validation.
      remarks: z.string().nullable().optional(),
      ospVendorCode: z.string().nullable().optional(),
      ospLeadDays: z.number().int().nullable().optional(),
      // Whether this step needed QC. Optional on purpose: revision rows
      // written before this field was added do not carry it, and an old
      // history row must keep loading rather than fail validation. Absent
      // means "not recorded", which is why the screen shows nothing at all
      // for those rows instead of guessing "no".
      qcRequired: z.boolean().optional(),
    }),
  ),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  /** Who made this revision, resolved for display. The id was always stored;
   *  without the name beside it the history could say WHEN a routing changed
   *  but never WHO changed it. Null when the user row is gone. */
  createdByName: z.string().nullable().default(null),
});
export type RouteCardRevision = z.infer<typeof routeCardRevisionSchema>;

export const routeCardDetailSchema = routeCardSchema.extend({
  /** Who last wrote the card — the same write that set updatedAt. */
  updatedByName: z.string().nullable().default(null),
  ops: z.array(routeCardOpSchema),
  revisions: z.array(routeCardRevisionSchema).default([]),
  itemCode: z.string().nullable().default(null),
  itemName: z.string().nullable().default(null),
});
export type RouteCardDetail = z.infer<typeof routeCardDetailSchema>;

export const routeCardListItemSchema = routeCardSchema.extend({
  opCount: z.number().int().nonnegative(),
  itemCode: z.string().nullable(),
  itemName: z.string().nullable(),
});
export type RouteCardListItem = z.infer<typeof routeCardListItemSchema>;

// ─── List query ────────────────────────────────────────────────────────────

export const listRouteCardsQuerySchema = z.object({
  search: z.string().min(1).max(100).optional(),
  itemId: z.string().uuid().optional(),
  // Sort & Filter (ADR-200) — the screen's column sort / filters, run on the server.
  sf: sfRawParamSchema,
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type ListRouteCardsQuery = z.infer<typeof listRouteCardsQuerySchema>;

export interface ListRouteCardsResponse {
  items: RouteCardListItem[];
  total: number;
  limit: number;
  offset: number;
}

// ─── Write inputs ──────────────────────────────────────────────────────────

// Per-op input. machineId+operation required; opType drives the rest:
//   process  — machineId required, vendor fields ignored
//   qc       — machineId nullable (legacy stores 'QC' sentinel; we
//              accept null + the UI sets machineCodeText='QC'), but
//              service-layer keeps that as a display nicety
//   outsource — operation required + at least one of
//              (ospVendorId, ospVendorCodeText) must be present
//
// cycleTimeMin is the cycle time in MINUTES per piece, parsed to a
// non-negative float. opSeq is implicit (index + 1 at insert time)
// so the form doesn't have to track it.
export const createRouteCardOpInputSchema = z
  .object({
    machineId: z.string().uuid().nullable().optional(),
    machineCodeText: z.string().max(64).nullable().optional(),
    operation: z.string().min(1, 'Operation name required').max(255),
    opType: rcOpTypeSchema.default('process'),
    cycleTimeMin: z.number().nonnegative().default(0),
    program: z.string().max(255).nullable().optional(),
    toolNo: z.string().max(64).nullable().optional(),
    toolDetails: z.string().max(1000).nullable().optional(),
    remarks: z.string().max(1000).nullable().optional(),
    qcRequired: z.boolean().default(false),
    ospVendorId: z.string().uuid().nullable().optional(),
    ospVendorCodeText: z.string().max(64).nullable().optional(),
    ospLeadDays: z.number().int().nonnegative().nullable().optional(),
  })
  .refine(
    (v) => {
      if (v.opType !== 'process') return true;
      return Boolean(v.machineId) || Boolean(v.machineCodeText && v.machineCodeText.trim());
    },
    { message: 'Process steps require a machine', path: ['machineId'] },
  )
  .refine(
    (v) => {
      if (v.opType !== 'outsource') return true;
      return Boolean(v.ospVendorId) || Boolean(v.ospVendorCodeText && v.ospVendorCodeText.trim());
    },
    { message: 'Outsource steps require a vendor', path: ['ospVendorId'] },
  );
export type CreateRouteCardOpInput = z.infer<typeof createRouteCardOpInputSchema>;

export const createRouteCardInputSchema = z.object({
  // code is optional on create — server auto-generates IN-RC-NNNNN
  // if omitted (matches legacy _nextRcNo behaviour, L6933).
  code: z.string().min(1).max(64).optional(),
  itemId: z.string().uuid(),
  /** Drawing Rev — compulsory for MAKE items (server checks
   *  items.procurement_type). With itemId it finds or creates ABC/<rev>. */
  drawingRev: drawingRevInputSchema.nullable().optional(),
  /** Drawing file (qc-docs, folder `item-revision-drawings`). Optional. If
   *  ABC/<rev> already has a different file the save is refused — use Replace
   *  drawing with a reason. */
  drawingFilePath: z.string().max(512).nullable().optional(),
  drawingNo: z.string().trim().max(64).nullable().optional(),
  // Raw material for this item — both optional; see routeCardSchema.
  rawMaterialGradeId: z.string().uuid().nullable().optional(),
  rawMaterialGradeText: z.string().trim().max(120).nullable().optional(),
  rawMaterialSizeId: z.string().uuid().nullable().optional(),
  rawMaterialSizeText: z.string().trim().max(160).nullable().optional(),
  rawMaterialItemId: z.string().uuid().nullable().optional(),
  rmQtyPerPiece: z.number().min(0.0001).max(100000).multipleOf(0.0001).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  planType: routeCardPlanTypeSchema.optional(),
  ops: z.array(createRouteCardOpInputSchema).min(1, 'Add at least one operation'),
  /** ADR-277 — false = Save (stays with the creator); true or left out = sent
   *  for approval (a browser tab open across the release keeps today's rule). */
  submitForApproval: z.boolean().optional(),
});
export type CreateRouteCardInput = z.infer<typeof createRouteCardInputSchema>;

// Update: same shape as create but code is REQUIRED + revisionNote is
// optional (server auto-generates a diff note if blank). Service
// bumps current_revision + writes the pre-update ops snapshot to
// route_card_revisions.
export const updateRouteCardInputSchema = z.object({
  code: z.string().min(1).max(64),
  itemId: z.string().uuid(),
  /** Drawing Rev — may be SET once on an old card that has none;
   *  a card that already has a Rev cannot move to another Rev (server refuses). With itemId it finds or creates ABC/<rev>. */
  drawingRev: drawingRevInputSchema.nullable().optional(),
  /** Drawing file (qc-docs, folder `item-revision-drawings`). Optional. If
   *  ABC/<rev> already has a different file the save is refused — use Replace
   *  drawing with a reason. */
  drawingFilePath: z.string().max(512).nullable().optional(),
  drawingNo: z.string().trim().max(64).nullable().optional(),
  // Raw material for this item — both optional; see routeCardSchema.
  rawMaterialGradeId: z.string().uuid().nullable().optional(),
  rawMaterialGradeText: z.string().trim().max(120).nullable().optional(),
  rawMaterialSizeId: z.string().uuid().nullable().optional(),
  rawMaterialSizeText: z.string().trim().max(160).nullable().optional(),
  rawMaterialItemId: z.string().uuid().nullable().optional(),
  rmQtyPerPiece: z.number().min(0.0001).max(100000).multipleOf(0.0001).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  planType: routeCardPlanTypeSchema.optional(),
  ops: z.array(createRouteCardOpInputSchema).min(1, 'Add at least one operation'),
  revisionNote: z.string().max(2000).nullable().optional(),
  /** ADR-277 — false = Save (stays with the creator); true or left out = sent
   *  for approval (a browser tab open across the release keeps today's rule). */
  submitForApproval: z.boolean().optional(),
  /** ADR-329 — the approver's Save & Approve on a card waiting for approval:
   *  the edit and the approval in ONE transaction. Refused on any other card. */
  approveAfterSave: z.boolean().optional(),
  expectedUpdatedAt: expectedUpdatedAtSchema,
});
export type UpdateRouteCardInput = z.infer<typeof updateRouteCardInputSchema>;

// ─── ADR-253: approve / reject a NEW route card ───────────────────────────
// POST /route-cards/:id/approve and /reject — pending → approved / rejected.
// Approve tick on Route Card Master (routecard_create · approve); the creator
// may approve their own card (same as PO / PR).
export const approveRouteCardInputSchema = z.object({
  remarks: z.string().trim().max(500).optional(),
  /** The card's updatedAt as the approver saw it (§20.4) — a card edited
   *  since is refused, so nobody approves a routing they never saw. */
  expectedUpdatedAt: expectedUpdatedAtSchema,
});
export type ApproveRouteCardInput = z.infer<typeof approveRouteCardInputSchema>;

export const rejectRouteCardInputSchema = z.object({
  reason: activityReasonSchema,
  expectedUpdatedAt: expectedUpdatedAtSchema,
});
export type RejectRouteCardInput = z.infer<typeof rejectRouteCardInputSchema>;

// ADR-277 — POST /route-cards/:id/submit: draft or rejected → pending.
export const submitRouteCardInputSchema = z.object({
  expectedUpdatedAt: expectedUpdatedAtSchema,
});
export type SubmitRouteCardInput = z.infer<typeof submitRouteCardInputSchema>;
