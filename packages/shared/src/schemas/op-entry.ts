// Op Entry shared schemas (T-025).
//
// Mirrors the legacy "Op Entry" + "Machine Op Entry" screens (legacy lines
// 5400-5734) on top of the Phase 3 storage layer (job_cards, jc_ops, op_log,
// running_ops + the v_jc_op_status / v_jc_status views).
//
// Three distinct shapes:
//   - read: jc_ops enriched with computed_status from v_jc_op_status, op_log
//     rows for history, running_ops for the live operations board.
//   - write: submit completion (POST /op-entry/op-log), start op (POST
//     /op-entry/start), stop op (POST /op-entry/running-ops/:id/stop).
//   - query: filter params for the lists.

import { z } from 'zod';
import { extraQcReportsInputSchema } from './qc-entry-report';
import { sfRawParamSchema } from './list-query';
import { OP_LOG_CHANGE_STATUSES } from '../enums/op-log-change-status';
import { OP_LOG_TYPES } from '../enums/op-log-type';
import { OP_TYPES } from '../enums/op-type';
import { OUTSOURCE_STATUSES } from '../enums/outsource-status';
import { RUNNING_OP_STATUSES } from '../enums/running-op-status';
import { SHIFTS } from '../enums/shift';
import { machineSplitSchema } from './machine-split';
import { QC_HOLD_REASON_ISSUE, qcHoldInputFields, qcHoldReasonGiven } from './qc-hold';

export const opTypeSchema = z.enum(OP_TYPES);
export const opLogTypeSchema = z.enum(OP_LOG_TYPES);
export const outsourceStatusSchema = z.enum(OUTSOURCE_STATUSES);
export const runningOpStatusSchema = z.enum(RUNNING_OP_STATUSES);
export const shiftSchema = z.enum(SHIFTS);

// Computed status from v_jc_op_status. Mirrors calcEngine's enrichedOps.status
// (legacy line 1682-1697). Twelve values: 6 normal + 6 outsource sub-states.
export const COMPUTED_JC_OP_STATUSES = [
  'waiting',
  'available',
  'in_progress',
  'running',
  'qc_pending',
  'complete',
  'pr_raised',
  'po_created',
  'at_vendor',
  'received',
  'ready_for_pr',
  'outsource',
] as const;
export type ComputedJcOpStatus = (typeof COMPUTED_JC_OP_STATUSES)[number];
export const computedJcOpStatusSchema = z.enum(COMPUTED_JC_OP_STATUSES);

// ─── Read shapes ───────────────────────────────────────────────────────────

/** The §6 status/location rows of the QC–NC document, per op. */
export const ncOpBreakupSchema = z.object({
  ncRaisedQty: z.number().int().nonnegative(),
  underReworkQty: z.number().int().nonnegative(),
  underRepairQty: z.number().int().nonnegative(),
  sentToVendorQty: z.number().int().nonnegative(),
  receivedQcPendingQty: z.number().int().nonnegative(),
  scrapQty: z.number().int().nonnegative(),
  ncClosedQty: z.number().int().nonnegative(),
  ncOpenQty: z.number().int().nonnegative(),
  openNcCount: z.number().int().nonnegative(),
  /** Return-to-vendor chosen, challan not yet raised (NC status `disposed`).
   *  Until ADR-167 this state had no bucket, so the pieces vanished from the
   *  op card's strip between "Dispose" and "Create DC". Defaulted so an API
   *  built before migration 0129 still parses. */
  rtvAwaitingChallanQty: z.number().int().nonnegative().default(0),
});
export type NcOpBreakup = z.infer<typeof ncOpBreakupSchema>;

export const jcOpEnrichedSchema = z.object({
  // From jc_ops
  id: z.string().uuid(),
  jobCardId: z.string().uuid(),
  /** This op has the card's highest live op_seq — the "last stage" a Last Stage
   *  Only report (report_types.last_stage_only) is compulsory on. A hint only;
   *  the server re-decides inside the QC transaction. */
  isLastOp: z.boolean(),
  jobCardCode: z.string(), // joined from job_cards.code
  /** ADR-261 JC Date — job_cards.jc_date as 'YYYY-MM-DD'. */
  jcDate: z.string().nullable().default(null),
  /** WHAT is being made. A job-card number says WHICH JOB; it does not say
   *  which part, and every screen built on this shape printed the number alone
   *  and left the reader to look the part up elsewhere. Joined from the card's
   *  item (job_cards.item_id → items), which is NOT NULL, so a null here means
   *  the query did not ask for it rather than that the card has no item. */
  itemCode: z.string().nullable().default(null),
  /** The customer's drawing revision behind this card, read live off the SO line
   *  it was raised against (job_cards.source_so_line_id →
   *  sales_order_lines.revision) and rendered beside the code as `CODE/REV`.
   *  Never items.revision, which describes the item master and would misname the
   *  drawing an operator is about to cut. Null on a JW-sourced or standalone
   *  card — common on these screens — and those rows show the bare code. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to — the same fact the Sales Order line carries, shown beside the item
   *  code on every downstream document (user rule, 2026-09-23). Null when the
   *  row has no SO line behind it (a job-work line, a hand-raised card).
   *  Read-only: the Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  itemName: z.string().nullable().default(null),
  soCode: z.string().nullable().optional(), // source SO/JW order code (T27)
  /** ADR-207 — the source SO's Internal SO No. (null on a JW-sourced card). */
  soInternalNo: z.string().nullable().optional(),
  /** ADR-261 Created On — the job-card op's own jc_ops.created_at (ISO). */
  createdAt: z.string().nullable().optional(),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  opSeq: z.number().int().positive(),
  /** The PLANNED machine: jc_ops.machine_id, where the REMAINING qty is routed.
   *  Carried as an id (not only a code) so the Start popup can default its
   *  Actual Machine picker to it. Null on OSP / QC ops and on a text-only op
   *  whose code never matched the master. */
  machineId: z.string().uuid().nullable().default(null),
  /** machines.machine_group_id of the planned machine, so the Group → Machine
   *  picker opens on the right group. Display/narrowing only — nothing stores
   *  it on the op. */
  machineGroupId: z.string().uuid().nullable().default(null),
  machineCode: z.string().nullable(), // joined from machines.code; null for OSP / QC
  machineCodeText: z.string().nullable(),
  /** Who actually MADE the completed qty, per machine (ADR-126). The two machine
   *  fields above are the op's CURRENT machine — where the REMAINING qty runs —
   *  so on a re-routed op they name a machine that may have produced nothing.
   *  See machineSplitSchema. */
  machines: machineSplitSchema,
  operation: z.string(),
  opType: opTypeSchema,
  cycleTimeMin: z.string(), // numeric stored as string
  program: z.string().nullable(),
  toolNo: z.string().nullable(),
  qcRequired: z.boolean(),
  /** Running total ever RAISED against this op by an NC rework disposition.
   *  Audit trail only — it never decrements. Show `reworkPendingQty` instead. */
  reworkQty: z.number().int().nonnegative(),
  outsourceStatus: outsourceStatusSchema.nullable(),
  // From v_jc_op_status (computed)
  completedQty: z.number().int().nonnegative(),
  qcAcceptedQty: z.number().int().nonnegative(),
  qcRejectedQty: z.number().int().nonnegative(),
  inputAvail: z.number().int().nonnegative(),
  available: z.number().int().nonnegative(),
  /** Outsource pieces physically at the vendor (sent − received); 0 otherwise. */
  atVendorQty: z.number().int().nonnegative(),
  /** Outsource pieces that may go to the vendor RIGHT NOW; 0 otherwise.
   *
   *  `pendingQty` on an outsource op is the whole un-done balance and counts
   *  pieces already sitting at the vendor. This does not: it is
   *  `input_avail − done in-house − already sent`, read from v_osp_wip so the
   *  card, the OSP register and the outward-challan guard all use ONE formula.
   *  JC-9 op 3: upstream cleared 11, 10 already sent → 1. */
  readyToSendQty: z.number().int().nonnegative(),
  /** Outsource pieces returned but incoming-QC still pending (received − accepted − rejected); 0 otherwise. */
  inQcQty: z.number().int().nonnegative(),
  qcPending: z.number().int().nonnegative(),
  /** THE number every screen labels "Pending" (0087). QC op → qc_pending (a
   *  reject resolves a piece just as an accept does); every other op →
   *  available. Computed in v_jc_op_status so the JC card, the Op Entry table
   *  and the QC dashboards can never disagree about the same op again. */
  pendingQty: z.number().int().nonnegative(),
  /** Pieces this op still OWES rework on (0088) — summed live from the NC
   *  register, so it falls to 0 when the NC is closed. This is the ♻ marker. */
  reworkPendingQty: z.number().int().nonnegative(),
  /** Pieces THIS op rejected that are currently out for rework (0090) — the
   *  mirror of reworkPendingQty, seen from the op that found the fault. */
  reworkRaisedQty: z.number().int().nonnegative(),
  /** Which op seq(s) those pieces went back to, e.g. "1" or "1, 3". Null when
   *  reworkRaisedQty is 0. */
  reworkRaisedToOps: z.string().nullable(),
  computedStatus: computedJcOpStatusSchema,
  /** The running_ops row currently RUNNING this op, or null when no machine is
   *  holding it right now.
   *
   *  `computedStatus` cannot answer this. It answers a QUANTITY question -- is
   *  there work left here -- and once an op has been logged against even once
   *  it reads `in_progress` for the rest of its life. Screens that used it to
   *  mean "busy" therefore got it wrong from the first booked piece onward:
   *  IN-JC-26-00017 Op 1 dropped out of CNC-1's pending list with 70 of 100 pcs
   *  still owed (187 pcs hidden across that one machine), and the Job Card
   *  offered a Log button on an operation nobody had started.
   *
   *  Two questions, two fields. This one is the session question. */
  activeRunningOpId: z.string().uuid().nullable().default(null),
  /** The ACTUAL machine the open session above is running on (running_ops
   *  .machine_id → machines.code). Differs from machineCode when the operator
   *  started the op on a machine other than the planned one; null when no
   *  session is open or the session is OSP. Log / Stop popups show this one,
   *  because that is the machine the pieces will be stamped with. */
  activeRunningMachineCode: z.string().nullable().default(null),
  /** The printed Job Card's traveller columns (PRD-F-004). All read off this
   *  op's op_log rows; null when nothing has been logged yet.
   *  entryDoneBy — the SYSTEM users who made the entries (users.full_name of
   *  op_log.created_by, distinct), which is who is accountable for the record;
   *  operatorNames — the shop-floor operators named on those entries;
   *  firstLogDate / lastLogDate — Start and Finish as the traveller prints them. */
  entryDoneBy: z.string().nullable().default(null),
  operatorNames: z.string().nullable().default(null),
  firstLogDate: z.string().nullable().default(null),
  lastLogDate: z.string().nullable().default(null),
  /** The NC quantity breakup for this op (docs/QC-NC-HANDLING-DESIGN.md §7,
   *  from v_nc_op_breakup). Every figure is "pieces currently in that state",
   *  so together they partition the op's NC qty. All 0 when the op has never
   *  had an NC. */
  ncBreakup: ncOpBreakupSchema.default({
    ncRaisedQty: 0,
    underReworkQty: 0,
    underRepairQty: 0,
    sentToVendorQty: 0,
    receivedQcPendingQty: 0,
    scrapQty: 0,
    ncClosedQty: 0,
    ncOpenQty: 0,
    openNcCount: 0,
  }),
});
export type JcOpEnriched = z.infer<typeof jcOpEnrichedSchema>;

export const opLogSchema = z.object({
  id: z.string().uuid(),
  jcOpId: z.string().uuid(),
  logNo: z.string(),
  logType: opLogTypeSchema,
  logDate: z.string(), // ISO date
  shift: shiftSchema,
  qty: z.number().int().nonnegative(),
  rejectQty: z.number().int().nonnegative(),
  operatorId: z.string().uuid().nullable(),
  operatorName: z.string().nullable(),
  /** The QC user who signed this inspection off (0115). Null on production
   *  entries and on every row written before that migration — those name an
   *  inspector in `operatorName` and link to nobody, and are not backfilled
   *  because there is no honest way to work out which login was meant. */
  qcUserId: z.string().uuid().nullable().default(null),
  /** The machine this entry's qty was produced on (0095). Stamped at log time,
   *  so it survives a later machine change on the operation. Null on QC entries
   *  and on pre-0095 rows whose op never carried a resolved machine. */
  machineId: z.string().uuid().nullable(),
  /** Live machines-master code (LEFT JOIN on machineId); prefer over the
   *  machineCodeText snapshot, which can drift from the master. */
  machineCode: z.string().nullable(),
  machineCodeText: z.string().nullable(),
  /** The PLANNED machine of the op this row belongs to (jc_ops.machine_id,
   *  live code), so a board that names the machine ACTUALLY used can name the
   *  plan beside it (ADR-164). Same name as the actual when nothing changed. */
  plannedMachineCode: z.string().nullable().default(null),
  startTime: z.string().nullable(), // HH:MM:SS
  remarks: z.string().nullable(),
  /** When this entry's date/time was last corrected (0097). Null = as recorded.
   *  Only the timestamp is ever editable — qty is immutable, so an edited row's
   *  numbers still match what the operator originally submitted. */
  timingEditedAt: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  /** The NC(s) this entry raised (ADR-183). Present on the write response so
   *  the screen can name the number and link straight to it — raising an NC
   *  was silent on every path before — and on reads so the op's Recent Logs
   *  strip can show the number and status beside the reject that caused it.
   *
   *  A LIST, not one: a partial disposition splits an NC and the sibling
   *  copies qc_log_id, so one entry can own several. Empty when the entry
   *  carried no rejects. */
  ncs: z
    .array(
      z.object({
        id: z.string().uuid(),
        code: z.string(),
        status: z.string(),
      }),
    )
    .default([]),
});
export type OpLog = z.infer<typeof opLogSchema>;

/** Correct WHEN an entry happened — never WHAT it recorded (ADR-127).
 *  The only mutation op_log accepts; enforced column-by-column by the DB
 *  trigger op_log_timing_only_update, not just by this schema. */
export const updateOpLogTimingInputSchema = z.object({
  id: z.string().uuid(),
  logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** HH:MM. Omit to leave the recorded time alone; null to clear it. */
  logTime: z
    .string()
    .regex(/^\d{1,2}:\d{2}(:\d{2})?$/)
    .nullable()
    .optional(),
  /** Why the correction is needed. Shown to the approver (ADR-130). */
  reason: z.string().max(500).optional(),
});
export type UpdateOpLogTimingInput = z.infer<typeof updateOpLogTimingInputSchema>;

// ─── Timing-change approval (ADR-130, table op_log_time_change_requests) ────
//
// The operator's edit does NOT apply on save. It becomes a request; the entry
// and every number derived from it keep their original values until a manager
// approves. Approving performs the ADR-127 update; rejecting performs nothing.

export const opLogChangeStatusSchema = z.enum(OP_LOG_CHANGE_STATUSES);

export const opLogTimeChangeRequestSchema = z.object({
  id: z.string().uuid(),
  opLogId: z.string().uuid(),
  jcOpId: z.string().uuid(),
  /** Context for the approver, joined from the entry and its operation — none
   *  of it is stored on the request row. */
  jobCardCode: z.string(),
  /** ADR-261 JC Date — job_cards.jc_date as 'YYYY-MM-DD'. */
  jcDate: z.string().nullable().default(null),
  opSeq: z.number().int().positive(),
  operation: z.string(),
  logType: opLogTypeSchema,
  /** WHAT is being made. A job-card number says WHICH JOB, not which part, so
   *  every screen that prints a JC number names the item beside it. Joined from
   *  the card's item (job_cards.item_id -> items), which is NOT NULL. */
  itemCode: z.string().nullable().default(null),
  /** The customer's drawing revision behind that card, read live off the SO line
   *  it was raised against (job_cards.source_so_line_id ->
   *  sales_order_lines.revision) and rendered beside the code as `CODE/REV`.
   *  Never items.revision, which describes the item master and would misname the
   *  drawing being worked to. Null on a JW-sourced or standalone card, which
   *  then shows the bare code. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to — the same fact the Sales Order line carries, shown beside the item
   *  code on every downstream document (user rule, 2026-09-23). Null when the
   *  row has no SO line behind it (a job-work line, a hand-raised card).
   *  Read-only: the Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  itemName: z.string().nullable().default(null),
  /** ADR-261 lead columns — the order behind the card (SO code, else the JWSO
   *  code) and the SO's Internal SO No. */
  soCode: z.string().nullable().optional(),
  soInternalNo: z.string().nullable().optional(),
  machineCode: z.string().nullable(),
  /** The entry's qty, shown so the approver can see it is NOT part of the ask. */
  qty: z.number().int().nonnegative(),
  rejectQty: z.number().int().nonnegative(),
  /** ADR-265 — the Job Card the op belongs to (the Approvals row links to it). */
  jobCardId: z.string().uuid().optional(),
  prevLogDate: z.string(),
  prevStartTime: z.string().nullable(),
  requestedLogDate: z.string(),
  requestedStartTime: z.string().nullable(),
  reason: z.string().nullable(),
  status: opLogChangeStatusSchema,
  requestedBy: z.string().uuid(),
  requestedByName: z.string().nullable(),
  requestedAt: z.string(),
  decidedBy: z.string().uuid().nullable(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string().nullable(),
  decisionReason: z.string().nullable(),
  /** True when the entry has been retimed since this request was raised, so the
   *  "was" value on screen no longer matches the row. Approving is still safe
   *  (it writes the requested value) but the approver should see it. */
  isStale: z.boolean(),
});
export type OpLogTimeChangeRequest = z.infer<typeof opLogTimeChangeRequestSchema>;

export const listOpLogTimeChangeRequestsQuerySchema = z.object({
  status: opLogChangeStatusSchema.optional(),
  /** All requests against one entry — drives the ⏳ marker in the log history. */
  jcOpId: z.string().uuid().optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
});
export type ListOpLogTimeChangeRequestsQuery = z.infer<
  typeof listOpLogTimeChangeRequestsQuerySchema
>;

/** Settings → Approvals → Op Entry (ADR-201): 25-row server pages with
 *  search and Sort & Filter. A separate endpoint, so the badge count and the
 *  log-history ⏳ marker keep reading the plain array above. */
export const listOpLogTimeChangePageQuerySchema = z.object({
  status: opLogChangeStatusSchema.optional(),
  search: z.string().trim().min(1).max(100).optional(),
  sf: sfRawParamSchema,
  limit: z.coerce.number().int().positive().max(200).default(25),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type ListOpLogTimeChangePageQuery = z.infer<typeof listOpLogTimeChangePageQuerySchema>;

export interface ListOpLogTimeChangePageResponse {
  items: OpLogTimeChangeRequest[];
  total: number;
  limit: number;
  offset: number;
}

export const decideOpLogTimeChangeInputSchema = z
  .object({
    id: z.string().uuid(),
    decision: z.enum(['approve', 'reject']),
    /** Required on a reject — without one the requester just asks again. */
    decisionReason: z.string().max(500).optional(),
  })
  .refine((i) => i.decision === 'approve' || Boolean(i.decisionReason?.trim()), {
    message: 'A reason is required when rejecting a change',
    path: ['decisionReason'],
  });
export type DecideOpLogTimeChangeInput = z.infer<typeof decideOpLogTimeChangeInputSchema>;

/** What `PATCH /op-entry/op-log/:id/timing` returns. `applied: false` means the
 *  entry is unchanged and `request` holds what is now waiting for a manager. */
export const updateOpLogTimingResultSchema = z.object({
  applied: z.boolean(),
  opLog: opLogSchema,
  request: opLogTimeChangeRequestSchema.nullable(),
});
export type UpdateOpLogTimingResult = z.infer<typeof updateOpLogTimingResultSchema>;

// ─── Machine-wise output (0095, view v_op_machine_output) ──────────────────
//
// THE answer to "qty wise machine used": one row per (operation × machine).
// Reads only log_type='complete' rows with qty > 0, so 'start' markers and QC
// inspections never inflate it.

export const opMachineOutputSchema = z.object({
  jcOpId: z.string().uuid(),
  jobCardId: z.string().uuid(),
  opSeq: z.number().int().positive(),
  machineId: z.string().uuid().nullable(),
  machineCode: z.string(),
  machineName: z.string().nullable(),
  completedQty: z.number().int().nonnegative(),
  rejectQty: z.number().int().nonnegative(),
  entryCount: z.number().int().nonnegative(),
  firstLogDate: z.string(),
  lastLogDate: z.string(),
  /** Filled only on the per-machine read (`machineId`, Machine › Production
   *  history, owner 2026-11-30): the Job Card and operation each row belongs to. */
  jcCode: z.string().optional(),
  jcItemCode: z.string().nullable().optional(),
  jcItemName: z.string().nullable().optional(),
  jcOrderQty: z.number().int().nonnegative().optional(),
  operation: z.string().optional(),
});
export type OpMachineOutput = z.infer<typeof opMachineOutputSchema>;

export const listOpMachineOutputQuerySchema = z
  .object({
    jcOpId: z.string().uuid().optional(),
    /** Every op of a whole Job Card — drives the JC-level machine breakdown. */
    jobCardId: z.string().uuid().optional(),
    /** Every op a machine made pieces on (Machine › Production history). Live
     *  Job Cards only — deleted and cancelled ones are left out (§26.1). */
    machineId: z.string().uuid().optional(),
  })
  .refine((q) => Boolean(q.jcOpId || q.jobCardId || q.machineId), {
    message: 'Provide jcOpId, jobCardId or machineId',
    path: ['jcOpId'],
  });
export type ListOpMachineOutputQuery = z.infer<typeof listOpMachineOutputQuerySchema>;

export const runningOpSchema = z.object({
  id: z.string().uuid(),
  jcOpId: z.string().uuid(),
  /** The card the code belongs to, so the Live Operations board can link its JC
   *  column straight at /job-cards/$id. Carrying only the CODE meant the board
   *  named a job card it could not open. */
  jobCardId: z.string().uuid(),
  jobCardCode: z.string(), // joined
  /** ADR-261 JC Date — job_cards.jc_date as 'YYYY-MM-DD'. Optional: the
   *  start/stop write replies do not carry it. */
  jcDate: z.string().nullable().optional(),
  /** What is being made, joined from the job card's item. A running-ops board
   *  that names only a JC code makes the reader look the part up elsewhere. */
  itemCode: z.string().nullable().default(null),
  /** The customer's drawing revision behind this card, read live off the SO line
   *  it was raised against (job_cards.source_so_line_id →
   *  sales_order_lines.revision) and shown as `CODE/REV`. Never items.revision,
   *  which describes the item master and would misname the drawing being cut.
   *  Null is ordinary: a JW-sourced or standalone card has no SO line, and those
   *  rows show the bare code. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to — the same fact the Sales Order line carries, shown beside the item
   *  code on every downstream document (user rule, 2026-09-23). Null when the
   *  row has no SO line behind it (a job-work line, a hand-raised card).
   *  Read-only: the Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  itemName: z.string().nullable().default(null),
  /** ADR-261 lead columns — the order behind the card (SO code, else the JWSO
   *  code), the SO's Internal SO No., and the job-card op's created_at (ISO). */
  soCode: z.string().nullable().optional(),
  soInternalNo: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
  opSeq: z.number().int().positive(), // joined
  operation: z.string(), // joined
  machineId: z.string().uuid().nullable(),
  machineCode: z.string().nullable(), // joined
  /** The PLANNED machine of the op this row belongs to (jc_ops.machine_id,
   *  live code), so a board that names the machine ACTUALLY used can name the
   *  plan beside it (ADR-164). Same name as the actual when nothing changed. */
  plannedMachineCode: z.string().nullable().default(null),
  isOsp: z.boolean(),
  operatorId: z.string().uuid().nullable(),
  operatorName: z.string().nullable(),
  startDate: z.string(),
  startTime: z.string(),
  shift: shiftSchema,
  status: runningOpStatusSchema,
  endedAt: z.string().nullable(),
  /** The most this operation can still be logged for, RIGHT NOW — the same
   *  `v_jc_op_status.available` the write path enforces. The Stop box shows it
   *  ("you can log up to N") so the operator is told the limit BEFORE typing
   *  instead of being refused after: the form must not invite a number it will
   *  then reject. Advisory only — the server re-checks under a row lock, and
   *  the client-material gate can lower it further. */
  availableQty: z.number().int().nonnegative(),
});
export type RunningOp = z.infer<typeof runningOpSchema>;

// ─── Write inputs ──────────────────────────────────────────────────────────

export const submitOpLogInputSchema = z
  .object({
    jcOpId: z.string().uuid(),
    // A whole batch can fail: the machine ran, QC looked at the pieces, and
    // none passed. That entry is `qty: 0, rejectQty: n` — refusing it would
    // leave the floor with nowhere to record a scrapped batch. 'start' still
    // uses startOp. The refine below keeps an entirely empty row out.
    qty: z.number().int().nonnegative(),
    rejectQty: z.number().int().nonnegative().default(0),
    logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Time of this entry (HH:MM). Optional — omitted rows keep the historical
     *  null. Stored in op_log.start_time, which despite its name is simply "the
     *  clock time of this log row": it was only ever populated by the 'start'
     *  marker, so completion rows carried no time at all and the JC completion
     *  feed (job-cards/service.ts:739, which already reads it for every log type)
     *  could only ever show a time against a start. */
    logTime: z
      .string()
      .regex(/^\d{1,2}:\d{2}(:\d{2})?$/)
      .optional(),
    shift: shiftSchema,
    operatorId: z.string().uuid().optional(),
    operatorName: z.string().min(1).max(120).optional(),
    remarks: z.string().max(500).optional(),
  })
  .refine((v) => v.qty + (v.rejectQty ?? 0) > 0, {
    message: 'Enter a quantity — good, deviated, or both',
    path: ['qty'],
  });
export type SubmitOpLogInput = z.infer<typeof submitOpLogInputSchema>;

/** Body of POST /op-entry/running-ops/:id/stop.
 *
 *  Stopping a session is a PRODUCTION ENTRY that also releases the machine, so
 *  this asks exactly what Log asks and the answer is written as a NORMAL
 *  completion row -- same log_type, same machine stamp, same downstream
 *  cascades. A piece made is a piece made, whichever button booked it. The only
 *  difference between Log and Stop is what happens to the machine afterwards:
 *  Log keeps it held, Stop frees it for the next available job.
 *
 *  NOTHING IS INHERITED FROM THE SESSION AND NOTHING IS DEFAULTED. Date, time,
 *  shift and operator were previously read off the running_ops row, on the
 *  grounds that re-asking invites mistyping. It also quietly asserts things
 *  that are often untrue: a session started on the night shift by one operator
 *  can be stopped the next morning by another, and the entry would carry the
 *  wrong date, the wrong shift and the wrong name -- silently, with nobody able
 *  to tell from the record. The operator states the facts of THIS entry.
 *
 *  `qty` is nonnegative rather than positive, and required rather than
 *  optional: an operator who made nothing must still say zero out loud instead
 *  of walking away silently -- 8 of the 13 sessions stopped before this asked
 *  anything recorded no production at all. Nothing is written to op_log when
 *  both qty and rejectQty are 0 (there is no production to record), but the
 *  session still stops and the activity log still notes it. */
export const stopOpInputSchema = z
  .object({
    /** Good pieces made in this session. 0 = stop only, no op_log row.
     *  Capped server-side by v_jc_op_status.available under a row lock. */
    qty: z.number().int().nonnegative(),
    /** Pieces scrapped in this session. */
    rejectQty: z.number().int().nonnegative().default(0),
    logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    logTime: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/),
    shift: shiftSchema,
    operatorId: z.string().uuid().optional(),
    operatorName: z.string().min(1).max(120).optional(),
    remarks: z.string().max(500).optional(),
  })
  .refine((i) => Boolean(i.operatorId) || Boolean(i.operatorName?.trim()), {
    message: 'operatorId or operatorName is required to stop an op',
  });
export type StopOpInput = z.infer<typeof stopOpInputSchema>;

export const startOpInputSchema = z
  .object({
    jcOpId: z.string().uuid(),
    /** The ACTUAL machine this session runs on. Defaults (in the popup) to the
     *  op's planned machine; the operator may pick another through Group →
     *  Machine. Written to running_ops.machine_id and stamped onto every
     *  op_log row the session produces (0095) — never onto jc_ops.machine_id,
     *  which stays the plan. Required on a process op (a session with no
     *  machine has no busy lock); must be omitted on QC / OSP ops. */
    machineId: z.string().uuid().optional(),
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    startTime: z.string().regex(/^\d{1,2}:\d{2}(:\d{2})?$/),
    shift: shiftSchema,
    operatorId: z.string().uuid().optional(),
    operatorName: z.string().min(1).max(120).optional(),
    remarks: z.string().max(500).optional(),
  })
  .refine((i) => Boolean(i.operatorId) || Boolean(i.operatorName?.trim()), {
    message: 'operatorId or operatorName is required to start an op (legacy line 5497)',
  });
export type StartOpInput = z.infer<typeof startOpInputSchema>;

// QC inspection submit (T-040d per ADR-025). Mirrors legacy submitQcLog
// handler at HTML L3893-3957. Differs from submitOpLogInputSchema:
//  - qty can be 0 (all-rejected case is valid)
//  - rejectQty can be 0 (all-accepted)
//  - at least one of qty / rejectQty must be > 0 (refine)
//  - target op must be qc-bearing (validated server-side via op_type / qc_required)
export const submitQcLogInputSchema = z
  .object({
    jcOpId: z.string().uuid(),
    qty: z.number().int().nonnegative(),
    rejectQty: z.number().int().nonnegative(),
    logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Time of this inspection (HH:MM). Optional; see submitOpLogInputSchema. */
    logTime: z
      .string()
      .regex(/^\d{1,2}:\d{2}(:\d{2})?$/)
      .optional(),
    shift: shiftSchema,
    operatorId: z.string().uuid().optional(),
    operatorName: z.string().min(1).max(120).optional(),
    /** The QC USER who signed this inspection off, picked from the Access
     *  Control QC list (ADR-147). Separate from `operatorId`, which points at
     *  the OPERATORS master — machinists — and so could never hold a login.
     *  Without this the QC Call Register could only record the inspector's
     *  name, linking the entry to nobody.
     *
     *  Optional: an inspection recorded for someone who is not a system
     *  account still saves its name, exactly as before. `operatorName` keeps
     *  the snapshot regardless. */
    qcUserId: z.string().uuid().optional(),
    remarks: z.string().max(500).optional(),
    // TPI (Third Party Inspection) metadata — set when this QC log is a TPI
    // inspection (legacy renderTPI / _tpiSubmit). Persisted on op_log (0037).
    isTpi: z.boolean().optional(),
    tpiInspector: z.string().max(120).optional(),
    tpiOrganization: z.string().max(160).optional(),
    tpiCertNo: z.string().max(80).optional(),
    // QC report attachment (migration 0043) — Supabase Storage path (qc-docs
    // bucket) + original file name for a report attached to this QC/TPI entry.
    // Mirrors legacy _qcdAttachReport / _tpiAttachReport (HTML L4180 / L21492).
    qcReportPath: z.string().nullable().optional(),
    qcReportName: z.string().nullable().optional(),
    /** ADR-371: every report after the first one (qcReportPath). Saved in the same
     *  transaction as the entry. Left out by a browser tab opened before the change. */
    extraReports: extraQcReportsInputSchema.optional(),
    // ADR-340 — hold pieces in the same save. Hold only = POST /qc-holds.
    ...qcHoldInputFields,
  })
  .refine(qcHoldReasonGiven, QC_HOLD_REASON_ISSUE)
  .refine((i) => i.qty + i.rejectQty > 0, {
    message: 'Enter accepted qty and/or deviated qty (legacy line 3895)',
  })
  .refine((i) => !i.extraReports?.length || Boolean(i.qcReportPath?.trim()), {
    message: 'Send the first report as qcReportPath',
    path: ['extraReports'],
  })
  .refine(
    (i) => {
      const paths = [i.qcReportPath, ...(i.extraReports ?? []).map((r) => r.storagePath)];
      return !i.extraReports?.length || new Set(paths).size === paths.length;
    },
    { message: 'The same report is attached twice. Remove one of them.', path: ['extraReports'] },
  );
export type SubmitQcLogInput = z.infer<typeof submitQcLogInputSchema>;

// OSP auto-PR generation (ADR-039). Mirror of legacy _autoGenerateOspPR
// (HTML L13302): when a JC op whose name matches a configured OSP process is
// "started", auto-create a JW_OSP purchase request (+ optional draft PO when
// the process has a vendor with autoPo on). Input is just the target op; all
// other fields are derived server-side from the op, its JC, and the matched
// osp_processes row.
export const generateOspPrInputSchema = z.object({
  jcOpId: z.string().uuid(),
});
export type GenerateOspPrInput = z.infer<typeof generateOspPrInputSchema>;

export const generateOspPrResultSchema = z.object({
  prId: z.string().uuid(),
  prCode: z.string(),
  poId: z.string().uuid().nullable(),
  poCode: z.string().nullable(),
  vendorName: z.string().nullable(),
  autoPoCreated: z.boolean(),
  message: z.string(),
});
export type GenerateOspPrResult = z.infer<typeof generateOspPrResultSchema>;

// ─── Query filters ─────────────────────────────────────────────────────────

export const listJcOpsQuerySchema = z
  .object({
    jobCardId: z.string().uuid().optional(),
    jobCardCode: z.string().min(1).max(64).optional(),
    machineId: z.string().uuid().optional(),
  })
  .refine((q) => Boolean(q.jobCardId || q.jobCardCode || q.machineId), {
    message: 'Provide jobCardId, jobCardCode, or machineId',
  });
export type ListJcOpsQuery = z.infer<typeof listJcOpsQuerySchema>;

export const listOpLogQuerySchema = z
  .object({
    jcOpId: z.string().uuid().optional(),
    /** All op_log rows across a whole JC's ops (status timeline + print log). */
    jobCardId: z.string().uuid().optional(),
    limit: z.coerce.number().int().positive().max(500).default(100),
  })
  .refine((q) => Boolean(q.jcOpId || q.jobCardId), {
    message: 'Provide jcOpId or jobCardId',
    path: ['jcOpId'],
  });
export type ListOpLogQuery = z.infer<typeof listOpLogQuerySchema>;

export const listRunningOpsQuerySchema = z.object({
  status: runningOpStatusSchema.optional(),
});
export type ListRunningOpsQuery = z.infer<typeof listRunningOpsQuerySchema>;

/** Live Operations board, paged (ADR-201): `running` = the live sessions,
 *  `recent` = every finished / cancelled one, newest first. */
export const listRunningOpsPageQuerySchema = z.object({
  view: z.enum(['running', 'recent']),
  /** Sort & Filter (ADR-200): JSON sort + column filters, see list-query.ts. */
  sf: sfRawParamSchema,
  limit: z.coerce.number().int().positive().max(200).default(25),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type ListRunningOpsPageQuery = z.infer<typeof listRunningOpsPageQuerySchema>;
