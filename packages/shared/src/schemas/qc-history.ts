// QC History read shapes (QC Wave 2).
//
// Mirrors legacy renderQCHistory (HTML L23531): pending QC ops + completed QC
// log entries + tracking stats. Read-only over op_log (log_type='qc') +
// v_jc_op_status. No migration.

import { z } from 'zod';
import { qcEntryReportSchema } from './qc-entry-report';
import type { IncomingQcCompletedRow, IncomingQcPendingRow } from './incoming-qc';
import { sfRawParamSchema } from './list-query';
import { type QcHold, qcHoldsField } from './qc-hold';

export const qcHistoryPendingRowSchema = z.object({
  jcOpId: z.string().uuid(),
  jobCardId: z.string().uuid(),
  jcCode: z.string(),
  /** ADR-261 lead JC Date — job_cards.jc_date as 'YYYY-MM-DD'. */
  jcDate: z.string().nullable(),
  opSeq: z.number().int(),
  soCode: z.string().nullable(),
  /** ADR-207: that SO's Internal SO No. (live off sales_orders); null when none. */
  soInternalNo: z.string().nullable().default(null),
  itemCode: z.string().nullable(),
  /** The customer's drawing revision for this op's part, read off the SO line
   *  the job card was raised against (job_cards.source_so_line_id →
   *  sales_order_lines.revision). Null whenever the card has no SO behind it —
   *  a JW-sourced or standalone card, or an SO line since deleted — and null
   *  must render as the bare item code, never as a dangling slash. It is never
   *  items.revision, a different column about the item master: showing that to
   *  an inspector would be a plausible-looking lie about which drawing to
   *  check against. */
  itemRevision: z.string().nullable().default(null),
  /** The part being made. A job-card number says WHICH JOB, not which part, so
   *  every screen that prints a JC number names the item beside it. Joined from
   *  the card's item (job_cards.item_id -> items), which is NOT NULL. */
  itemName: z.string().nullable().default(null),
  /** True when this QC op is the job card's LAST live op — the terminal QC
   *  gate that credits finished stock (ADR-069). The QC Call Register's stage
   *  strip files these under "Final Inspection" and every other process QC
   *  under "In-Process" (ADR-169). Defaulted so older API builds still parse. */
  isLastOp: z.boolean().default(false),
  operation: z.string(),
  orderQty: z.number().int(),
  completed: z.number().int().nonnegative(),
  qcAccepted: z.number().int().nonnegative(),
  qcRejected: z.number().int().nonnegative(),
  qcPending: z.number().int().nonnegative(),
  /** Open QC Holds (ADR-340); their qty is part of qcPending. */
  qcHolds: qcHoldsField,
  pendSince: z.string().nullable(),
  overdue: z.boolean(),
  // Legacy renderQCDashboard L4135/L4140: client PO line tag + QC call date.
  clientPoLineNo: z.string().nullable(),
  qcCallDate: z.string().nullable(),
  /** The inspector this call is assigned to on QC Command (qc_assignments,
   *  0040) — the same name and field QC Command's queue shows. Null =
   *  unassigned. ADR-190. */
  assignedTo: z.string().nullable().default(null),
  /** ADR-261 lead Created On — the QC op's own record created_at (jc_ops). */
  createdAt: z.string().nullable().default(null),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
});
export type QcHistoryPendingRow = z.infer<typeof qcHistoryPendingRowSchema>;

export const qcHistoryLogRowSchema = z.object({
  logId: z.string().uuid(),
  /** The card the log belongs to, so a completed row can open the JC status
   *  page directly (ADR-169). Nullable + defaulted so older API builds parse. */
  jobCardId: z.string().uuid().nullable().default(null),
  jcCode: z.string(),
  /** ADR-261 lead JC Date — job_cards.jc_date as 'YYYY-MM-DD'. */
  jcDate: z.string().nullable(),
  opSeq: z.number().int(),
  /** True when this QC op is the job card's LAST live op — the terminal QC
   *  gate that credits finished stock (ADR-069). The QC Call Register's stage
   *  strip files these under "Final Inspection" and every other process QC
   *  under "In-Process" (ADR-169). Defaulted so older API builds still parse. */
  isLastOp: z.boolean().default(false),
  soCode: z.string().nullable(),
  /** ADR-207: that SO's Internal SO No. (live off sales_orders); null when none. */
  soInternalNo: z.string().nullable().default(null),
  itemCode: z.string().nullable(),
  /** The customer's drawing revision for the inspected part, read off the SO
   *  line the job card was raised against (job_cards.source_so_line_id →
   *  sales_order_lines.revision). Null on a JW-sourced or standalone card, and
   *  null renders as the bare item code. Never items.revision — that column
   *  describes the item master and would put the wrong drawing revision in
   *  front of whoever reads the QC log back. */
  itemRevision: z.string().nullable().default(null),
  /** The customer's PO line number (`POL`) for the SO line this row traces back
   *  to, shown beside the item code on every downstream document (user rule,
   *  2026-09-23). Null when no SO line sits behind the row. Read-only — the
   *  Sales Order is the only place it is typed. */
  clientPoLineNo: z.string().nullable().default(null),
  /** The part being made. A job-card number says WHICH JOB, not which part, so
   *  every screen that prints a JC number names the item beside it. Joined from
   *  the card's item (job_cards.item_id -> items), which is NOT NULL. */
  itemName: z.string().nullable().default(null),
  operation: z.string(),
  accepted: z.number().int().nonnegative(),
  /** ADR-346 — negative on an 'NCX-<nc code>' put-back row (NC cancelled). */
  rejected: z.number().int(),
  logDate: z.string(),
  /** ISO timestamp the QC log was recorded (for time-ordering the completed feed). */
  loggedAt: z.string(),
  shift: z.string().nullable(),
  inspector: z.string().nullable(),
  remarks: z.string().nullable(),
  // Legacy renderQCDashboard L4215/L4198: completion log no (mono) + the op's
  // QC call date so the card can show Called → Attended — Response: N days.
  logNo: z.string(),
  qcCallDate: z.string().nullable(),
  // QC report attachment (migration 0043) — Storage path + file name when the
  // inspector attached a report (legacy L4216 📎 download link).
  qcReportPath: z.string().nullable(),
  qcReportName: z.string().nullable(),
  /** ADR-371: every current report of the entry, the first one on top. Read this;
   *  qcReportPath / qcReportName stay for browser tabs opened before the change. */
  reports: z.array(qcEntryReportSchema).default([]),
  /** ADR-261 lead Created On — the QC log row's own created_at (op_log). */
  createdAt: z.string().nullable().default(null),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
});
export type QcHistoryLogRow = z.infer<typeof qcHistoryLogRowSchema>;

export const qcHistoryStatsSchema = z.object({
  pendingOps: z.number().int().nonnegative(),
  overdue: z.number().int().nonnegative(),
  totalEntries: z.number().int().nonnegative(),
  today: z.number().int().nonnegative(),
});
export type QcHistoryStats = z.infer<typeof qcHistoryStatsSchema>;

export const qcHistoryResponseSchema = z.object({
  stats: qcHistoryStatsSchema,
  pending: z.array(qcHistoryPendingRowSchema),
  logs: z.array(qcHistoryLogRowSchema),
});
export type QcHistoryResponse = z.infer<typeof qcHistoryResponseSchema>;

// ── Paged lists (ADR-201) ──────────────────────────────────────────────────
// QC History shows 25 rows per page on each table; search, the date range and
// Sort & Filter run on the SERVER over every row, and the totals come back with
// the page. GET /qc-history (the whole feed above) stays for older callers.

const qcSearchParam = z.string().trim().max(100).optional();
const ymdParam = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional();
const limitParam = z.coerce.number().int().positive().max(200).default(50);
const offsetParam = z.coerce.number().int().nonnegative().default(0);

/** GET /qc-history/pending — QC Pending ops, one page. */
export const listQcPendingQuerySchema = z.object({
  /** JC, SO, POL, item code / revision / name, operation. */
  search: qcSearchParam,
  sf: sfRawParamSchema,
  limit: limitParam,
  offset: offsetParam,
});
export type ListQcPendingQuery = z.infer<typeof listQcPendingQuerySchema>;

/** GET /qc-history/logs — completed QC entries, one page (no 500-row cap). */
export const listQcLogsQuerySchema = z.object({
  search: qcSearchParam,
  /** QC date range (log_date), inclusive. */
  dateFrom: ymdParam,
  dateTo: ymdParam,
  sf: sfRawParamSchema,
  limit: limitParam,
  offset: offsetParam,
});
export type ListQcLogsQuery = z.infer<typeof listQcLogsQuerySchema>;

export interface QcPendingListResponse {
  items: QcHistoryPendingRow[];
  total: number;
}
export interface QcLogsListResponse {
  items: QcHistoryLogRow[];
  total: number;
}

// ── QC Call Register (ADR-201) ─────────────────────────────────────────────
// One register of incoming (GRN line) calls and process (job-card op) calls,
// paged 25 at a time on the server. Pending: incoming calls first (oldest GRN
// first), then process calls (latest QC call first). Completed: both kinds
// interleaved, newest inspection first.

export const QC_REGISTER_STAGES = ['incoming', 'inprocess', 'final'] as const;
export type QcRegisterStage = (typeof QC_REGISTER_STAGES)[number];
/** ADR-286: the register's Stage filter. The screen shows two stages, Incoming
 *  and In-Process; 'process' = EVERY job-card QC call (inprocess + final). The
 *  old two values stay for the Home checks and old links. */
export const QC_REGISTER_STAGE_FILTERS = [...QC_REGISTER_STAGES, 'process'] as const;
export type QcRegisterStageFilter = (typeof QC_REGISTER_STAGE_FILTERS)[number];

// ADR-251 — the GRN Type of an incoming call, named as NAMING.md names a GRN's
// paper ("GRN Type": Direct Purchase / Against JW PO / DC / Against NC), plus the
// Party GRN (customer material against a JWSO line). Derived on read from
// nc_id → delivery_challan_id → otherwise Direct Purchase
// (register-incoming.ts GRN_TYPE_SQL), never stored. The Incoming QC screen is
// the register narrowed to `purchase` + `party_grn`.
export const QC_GRN_TYPES = ['purchase', 'party_grn', 'job_work_return', 'nc_return'] as const;
export type QcGrnType = (typeof QC_GRN_TYPES)[number];
export const QC_GRN_TYPE_LABELS: Record<QcGrnType, string> = {
  purchase: 'Direct Purchase',
  party_grn: 'Party GRN',
  job_work_return: 'Against JW PO / DC',
  nc_return: 'Against NC',
};
/** The GRN Types the Incoming QC screen lists (ADR-251, owner 2026-10-23). */
export const INCOMING_QC_GRN_TYPES: readonly QcGrnType[] = ['purchase', 'party_grn'];

/** `?grnType=purchase,party_grn` — a comma list; blank / omitted = no narrowing. */
const grnTypeListParam = z
  .union([z.string(), z.array(z.string())])
  .optional()
  .transform((v) => {
    if (v === undefined) return undefined;
    const parts = (Array.isArray(v) ? v : v.split(','))
      .map((x) => x.trim())
      .filter((x) => x !== '');
    return parts.length > 0 ? parts : undefined;
  })
  .pipe(z.array(z.enum(QC_GRN_TYPES)).min(1).optional());

export const qcRegisterQuerySchema = z.object({
  view: z.enum(['pending', 'completed']).default('pending'),
  /** Omitted = every stage. */
  stage: z.enum(QC_REGISTER_STAGE_FILTERS).optional(),
  search: qcSearchParam,
  /** 'true' = only the pending process calls QC Command assigned to the caller. */
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  /** One pending process call (the Inspect popup / ?op= deep link). */
  jcOpId: z.string().uuid().optional(),
  /** One pending incoming call (the Inspect popup / ?line= deep link). */
  grnLineId: z.string().uuid().optional(),
  /** ADR-251: only incoming calls of these GRN Types (job-card calls drop out). */
  grnType: grnTypeListParam,
  /** ADR-286: only job-card QC calls of this operation (incoming calls drop out).
   *  A name from summary.operations, sent as listed; the server compares it the way
   *  it groups the list (dir = DIR), so it is not trimmed here. */
  operation: z.string().min(1).max(500).optional(),
  /** Sort & Filter (ADR-200) over the register's columns — QC_REGISTER_SF_FIELDS. */
  sf: sfRawParamSchema,
  limit: limitParam,
  offset: offsetParam,
});
export type QcRegisterQuery = z.input<typeof qcRegisterQuerySchema>;

/** ADR-203: a Party GRN line (customer material received against a JWSO
 *  line) in the QC Call Register. Pending = waiting for Incoming QC (qc_at
 *  null, nothing accepted/rejected); completed = QC booked. Whole pieces only
 *  (owner D1: 1 customer RM piece per finished part). Inspect books it through
 *  POST /party-grn/:partyGrnId/qc (qc_incoming · entry). */
export interface PartyGrnQcRow {
  partyGrnLineId: string;
  partyGrnId: string;
  /** PGRN-##### */
  partyGrnNo: string;
  grnDate: string;
  /** Customer (the JWSO's client). */
  customerName: string | null;
  jwCode: string | null;
  jwLineNo: number | null;
  /** The finished part the material is for (CODE + customer drawing Rev). */
  partCode: string | null;
  partRevision: string | null;
  /** POL — the JWSO line's customer PO line number (ADR-236); null on lines
   *  saved before migration 0210. */
  clientPoLineNo: string | null;
  /** The customer RM received (`<item>-RM`) and its register row (PM-####). */
  rmItemCode: string | null;
  rmItemName: string | null;
  partyMaterialCode: string | null;
  receivedQty: number;
  /** QC Pending Qty = received − accepted − rejected (0233 partial QC), on
   *  Pending AND Completed rows. Completed row with pendingQty > 0 = Partial. */
  pendingQty: number;
  /** Open QC Holds (ADR-340); their qty is part of pendingQty. */
  qcHolds: QcHold[];
  acceptedQty: number;
  rejectedQty: number;
  rejectReason: string | null;
  /** QC Remarks typed at Incoming QC (party_grn_lines.qc_remarks, 0232). */
  qcRemarks: string | null;
  qcDate: string | null;
  qcByName: string | null;
  waitDays: number;
  /** ADR-261 lead Created On — the Party GRN line's created_at (else its GRN's). */
  createdAt?: string | null;
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: string | null;
}

/** One machine that logged output on the source step (NAMING.md "Actual Machine"). */
export interface QcMachineOutput {
  /** machines.code, e.g. CNC-1. */
  code: string;
  /** Pieces this machine completed on the step (v_op_machine_output.completed_qty). */
  qty: number;
}

/** The step a job-card QC call inspects the output of: the nearest EARLIER
 *  job-card op that is not itself a QC step (op_type <> 'qc'). Null when there
 *  is none (e.g. MIR / MCR as the first steps) and on GRN / Party GRN calls. */
export interface QcSourceStep {
  jcOpId: string;
  opSeq: number;
  operation: string | null;
  /** The step is outsourced (OSP) — no machine of ours; both cells read "Outsourced". */
  outsourced: boolean;
  /** NAMING.md "Planned Machine": jc_ops.machine_id → machines.code, else
   *  machine_code_text; null when none is set or the step is outsourced. */
  plannedMachine: string | null;
  /** NAMING.md "Actual Machine": every machine that logged output on the step,
   *  most pieces first. Empty = nothing logged yet / outsourced. */
  actualMachines: QcMachineOutput[];
}

/** Facts the register adds to every call, whatever its kind. */
export interface QcRegisterFacts {
  /** NAMING.md "Client PO No.": the SO's client_po_no, else the JWSO's
   *  (job_work_orders.client_po_no). Null on a purchase GRN call / when blank. */
  clientPoNo: string | null;
  /** ADR-261 lead Doc Date — the date of the Doc No.'s own document, 'YYYY-MM-DD':
   *  GRN calls goods_receipt_notes.grn_date, Party GRN calls party_grns.grn_date,
   *  job-card calls job_cards.jc_date. */
  docDate: string | null;
  /** Job-card calls only; null for GRN / Party GRN calls. */
  sourceStep: QcSourceStep | null;
}

/** The four quantities beside QC Pending on a pending QC call: the register's
 *  pending rows and QC Center's queue both carry them (owner 2026-12-24). */
export interface QcPendingQtys {
  /** NAMING.md "SO Qty": order_qty of the SO / JWSO line behind the call. On a job
   *  card for a BOM part it is the ordered item's qty. Null = no order line. */
  soQty: number | null;
  /** NAMING.md "JC Qty": job_cards.order_qty of the call's own card (a GRN call: the
   *  card its PO was raised from). Null = no job card (Party GRN, direct purchase). */
  jcQty: number | null;
  /** Accepted so far at THIS operation / on this GRN line. */
  qcAcceptedQty: number;
  /** Pieces deviated NOW at this operation / on this GRN line (owner 2026-12-24): one
   *  an NC has made good (rework passed, Use As Is) is in Accepted instead, a scrapped
   *  one stays. Not the row's own qcRejected, which is every piece ever deviated. */
  qcRejectedQty: number;
}

export type QcRegisterPendingItem = QcRegisterFacts &
  QcPendingQtys &
  (
    | { kind: 'op'; row: QcHistoryPendingRow }
    | { kind: 'inc'; row: IncomingQcPendingRow; grnType: Exclude<QcGrnType, 'party_grn'> }
    | { kind: 'pgrn'; row: PartyGrnQcRow }
  );
export type QcRegisterCompletedItem = QcRegisterFacts &
  (
    | { kind: 'op'; row: QcHistoryLogRow }
    | { kind: 'inc'; row: IncomingQcCompletedRow; grnType: Exclude<QcGrnType, 'party_grn'> }
    | { kind: 'pgrn'; row: PartyGrnQcRow }
  );

/** ADR-200 Sort & Filter fields of the QC Call Register. The web column's
 *  `sortFilterField` and the server's column map (qc-history/register-sf.ts)
 *  both use exactly these names. Columns not listed (Days Waiting, Response
 *  Days, Stage, Result, Report) have no ▾ — their value is worked out per kind
 *  of call and cannot be sorted the same way across job-card, GRN and Party GRN. */
export const QC_REGISTER_PENDING_SF_FIELDS = [
  /** ADR-261 lead SO No. (the SO / JWSO code) and Created On. */
  'soCode',
  'createdOn',
  'createdBy',
  'docNo',
  /** ADR-261 lead Doc Date (GRN / Party GRN grn_date, JC jc_date). */
  'docDate',
  'itemCode',
  'itemName',
  'soQty',
  'jcQty',
  'accepted',
  'rejected',
  'qcPending',
  /** No column since ADR-286; kept so a tab still sorted on it does not fail. */
  'calledDate',
  'pol',
  'soVendor',
  'soInternalNo',
  'clientPoNo',
  'operation',
  'receivedQty',
  'assignedTo',
  'plannedMachine',
  'actualMachine',
  /** QC_REGISTER_STAGE_VALUES. */
  'stage',
  /** Whole days the call has waited (India date), never below 0; 0 = Today. */
  'waitDays',
] as const;
export const QC_REGISTER_COMPLETED_SF_FIELDS = [
  /** ADR-261 lead SO No. (the SO / JWSO code) and Created On. */
  'soCode',
  'createdOn',
  'createdBy',
  'docNo',
  /** ADR-261 lead Doc Date (GRN / Party GRN grn_date, JC jc_date). */
  'docDate',
  'itemCode',
  'itemName',
  'accepted',
  'rejected',
  'attended',
  'inspectedBy',
  'pol',
  'soVendor',
  'soInternalNo',
  'clientPoNo',
  'operation',
  /** No column since ADR-286; kept so a tab still sorted on it does not fail. */
  'calledDate',
  'logNo',
  'remarks',
  /** Party GRN Deviation Reason (blank on every other kind of row). */
  'deviationReason',
  'plannedMachine',
  'actualMachine',
  /** QC_REGISTER_STAGE_VALUES. */
  'stage',
  /** QC_REGISTER_RESULT_VALUES. */
  'qcResult',
  /** Days from the call to the QC entry, never below 0; 0 = Same day. */
  'responseDays',
] as const;

/** The Stage column's words (ADR-286), returned by the server's `stage` field:
 *  a job-card call is In-Process, a GRN or Party GRN call is Incoming. */
export const QC_REGISTER_STAGE_VALUES = ['Incoming', 'In-Process'] as const;
export type QcRegisterStageValue = (typeof QC_REGISTER_STAGE_VALUES)[number];

/** The QC Result column's words, returned by the server's `qcResult` field.
 *  'NC cancelled' = the put-back row of a cancelled NC (ADR-346; its cell also
 *  names the NC). 'Part QC' = a Party GRN line with pieces still pending. */
export const QC_REGISTER_RESULT_VALUES = [
  'Accepted',
  'Partly Accepted',
  'Deviated',
  'Part QC',
  'NC cancelled',
] as const;
export type QcRegisterResultValue = (typeof QC_REGISTER_RESULT_VALUES)[number];

export interface QcRegisterStageSummary {
  /** Open calls in this stage. */
  pendingCount: number;
  /** Σ pending pieces over this stage's open calls. */
  pcsPending: number;
  /** Completed entries in this stage. */
  doneCount: number;
}

/** ADR-286: one choice of the register's Operation filter: an active QC Process
 *  master name, or any other name a job-card QC call carries. Counts cover the
 *  whole register; a master name with no calls has zero counts. */
export interface QcRegisterOperationStat {
  /** The master's spelling when it has one, else the spelling on the calls. */
  name: string;
  pendingCount: number;
  doneCount: number;
}

/** Whole-register figures (not narrowed by search / stage / Mine). */
export interface QcRegisterSummary {
  stages: Record<QcRegisterStage, QcRegisterStageSummary>;
  /** ADR-251: the Incoming stage split by GRN Type — the four add up to it. */
  grnTypes: Record<QcGrnType, QcRegisterStageSummary>;
  /** ADR-286: the job-card QC calls by operation name, sorted by name. */
  operations: QcRegisterOperationStat[];
  pendingCount: number;
  completeCount: number;
  pcsPending: number;
}

export interface QcRegisterResponse<T = QcRegisterPendingItem | QcRegisterCompletedItem> {
  items: T[];
  /** Rows matching view + stage + search + Mine (all pages). */
  total: number;
  summary: QcRegisterSummary;
}
