// TPI (Third Party Inspection) read shapes (QC Wave 3).
//
// Mirrors legacy renderTPI (HTML L21381). TPI ops = QC ops whose operation
// name contains "TPI". Read-only here; the submit reuses op-entry submitQcLog
// with isTpi + tpi metadata (persisted on op_log, migration 0037).

import { z } from 'zod';
import { qcEntryReportSchema } from './qc-entry-report';

export const tpiPendingRowSchema = z.object({
  jcOpId: z.string().uuid(),
  jcCode: z.string(),
  opSeq: z.number().int(),
  soCode: z.string().nullable(),
  /** ADR-207: that SO's Internal SO No. (live off sales_orders); null when none. */
  soInternalNo: z.string().nullable().default(null),
  itemCode: z.string().nullable(),
  /** The customer's drawing revision for the part awaiting third-party
   *  inspection, read off the SO line the job card was raised against
   *  (job_cards.source_so_line_id → sales_order_lines.revision). Null when the
   *  card has no SO behind it (JW-sourced or standalone, or an SO line since
   *  deleted), and null must show as the bare item code. It is deliberately
   *  NOT items.revision, which describes the item master — a TPI inspector
   *  given the wrong drawing revision is the exact failure this field exists
   *  to prevent. */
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
  orderQty: z.number().int(),
  qcPending: z.number().int().nonnegative(),
  callDate: z.string().nullable(),
  waitDays: z.number().int().nonnegative(),
  /** The op is the card's last live op (Last Stage Only reports, 0235). */
  isLastOp: z.boolean(),
});
export type TpiPendingRow = z.infer<typeof tpiPendingRowSchema>;

export const tpiCompletedRowSchema = z.object({
  logId: z.string().uuid(),
  jcCode: z.string(),
  /** ADR-261 lead JC Date — job_cards.jc_date as 'YYYY-MM-DD'. */
  jcDate: z.string().nullable(),
  opSeq: z.number().int(),
  soCode: z.string().nullable(),
  /** ADR-207: that SO's Internal SO No. (live off sales_orders); null when none. */
  soInternalNo: z.string().nullable().default(null),
  itemCode: z.string().nullable(),
  /** The customer's drawing revision the inspection was carried out against,
   *  read off the SO line behind the job card (job_cards.source_so_line_id →
   *  sales_order_lines.revision). Null for JW-sourced and standalone cards,
   *  which render the bare item code. Never items.revision. */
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
  rejected: z.number().int().nonnegative(),
  callDate: z.string().nullable(),
  attendedDate: z.string(),
  respDays: z.number().int().nullable(),
  inspector: z.string().nullable(),
  organization: z.string().nullable(),
  certNo: z.string().nullable(),
  /** The QC Remarks typed on the TPI entry (op_log.remarks). */
  remarks: z.string().nullable().default(null),
  // QC report attachment (migration 0043) — Storage path + file name for the
  // TPI report (legacy _tpiAttachReport, HTML L21492).
  qcReportPath: z.string().nullable(),
  qcReportName: z.string().nullable(),
  /** ADR-371: every current report of the entry, the first one on top. Read this;
   *  qcReportPath / qcReportName stay for browser tabs opened before the change. */
  reports: z.array(qcEntryReportSchema).default([]),
  /** ADR-261 lead Created On — the TPI log row's own created_at (op_log). */
  createdAt: z.string().nullable().default(null),
  /** Created By (ADR-261 rev): name of the user who entered the SAME record as createdAt (full name, else e-mail before @); null when unknown. */
  createdByName: z.string().nullable(),
});
export type TpiCompletedRow = z.infer<typeof tpiCompletedRowSchema>;

export const tpiResponseSchema = z.object({
  pending: z.array(tpiPendingRowSchema),
  completed: z.array(tpiCompletedRowSchema),
});
export type TpiResponse = z.infer<typeof tpiResponseSchema>;

// ── Paged lists (ADR-201) ──────────────────────────────────────────────────
// The TPI screen shows 25 pending calls and 25 completed records per page;
// search runs on the SERVER over every row. GET /tpi (the whole feed above,
// completed capped at 200) stays for older callers.

export const listTpiQuerySchema = z.object({
  /** One order's rows only: the bare SO / JWSO No. picked in the order dropdown (ADR-267). */
  orderCode: z.string().trim().max(40).optional(),
  /** JC, SO, POL, item code / revision / name, operation (+ inspector,
   *  organisation, certificate on the completed list). */
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().positive().max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type ListTpiQuery = z.infer<typeof listTpiQuerySchema>;

export interface TpiPendingListResponse {
  items: TpiPendingRow[];
  total: number;
}
export interface TpiCompletedListResponse {
  items: TpiCompletedRow[];
  total: number;
}
