// JWSO Line / Qty Status by day (ADR-333, owner 2026-12-05).
//
// Reports › JWSO Line / Qty Status shows, per IST day, two tables built from the
// SAME JWSO line rows: Line-wise (every figure = count of JWSO lines) and
// Qty-wise (every figure = pieces), plus a % Summary of the latest day and a day
// page with one row per JWSO line. Today is worked out live; a past day is read
// from the saved copy (jwso_line_status_snapshots, migration 0274), written by
// the ADR-325 snapshot timer under the same lock. Days with no copy are left out.
//
// §26.3 one reader → one summariser: `summariseJwsoLines` is the ONLY place the
// table figures are made, so Line-wise, Qty-wise, % Summary, day-page totals and
// the Excel can never disagree. Documents counted / left out: see
// apps/api/src/modules/jwso-line-status/figures.ts.

import { z } from 'zod';

/** Page right: one View row under Reports in Access Control (Hide page takes it away). */
export const JWSO_LINE_STATUS_FORM = 'jwsolinestatus_view' as const;

/** Longest From→To range one request may ask for (same as ADR-325). */
export const JWSO_LINE_STATUS_MAX_DAYS = 92;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');

export const JWSO_RM_STATUSES = ['done', 'part_done', 'not_done', 'none'] as const;
export type JwsoRmStatus = (typeof JWSO_RM_STATUSES)[number];

/** Route Card state of a PLANNED line (exact Item + Rev, the Create PRO rule). none = line not planned. */
export const JWSO_RC_STATES = ['ready', 'not_approved', 'pending', 'none'] as const;
export type JwsoRcState = (typeof JWSO_RC_STATES)[number];

export const JWSO_LINE_SOURCES = ['live', 'saved', 'rebuilt'] as const;
export type JwsoLineSource = (typeof JWSO_LINE_SOURCES)[number];

/** One JWSO line on one day — the only input of every figure. */
export const jwsoLineRowSchema = z.object({
  jwId: z.string().uuid(),
  jwCode: z.string(),
  /** JWSO header created_at (ISO) — Created On of the ADR-261 lead block. */
  jwCreatedAt: z.string(),
  /** Who created the JWSO (full name, else email) — Created By of the lead block. */
  jwCreatedByName: z.string().nullable(),
  customerName: z.string().nullable(),
  jwLineId: z.string().uuid(),
  lineNo: z.number().int().nullable(),
  /** The customer's PO line no. (POL, ADR-261) — never our lineNo. */
  clientPoLineNo: z.string().nullable(),
  itemCode: z.string().nullable(),
  drawingRev: z.string().nullable(),
  partName: z.string().nullable(),
  orderQty: z.number().nonnegative(),
  /** Live plans on the line: their numbers ("PL-1, PL-2") and summed qty. */
  planNos: z.string().nullable(),
  planCount: z.number().int().nonnegative(),
  planQty: z.number().nonnegative(),
  /** Customer RM received on Party GRN, capped at order qty. */
  rmReceivedQty: z.number().nonnegative(),
  rmStatus: z.enum(JWSO_RM_STATUSES),
  rcState: z.enum(JWSO_RC_STATES),
  proNos: z.string().nullable(),
  jcNos: z.string().nullable(),
  /** Live JCs (cancelled / deleted / rework children left out). */
  jcCount: z.number().int().nonnegative(),
  jcQty: z.number().nonnegative(),
  /** Any live JC of the line has started work (enrichOps / opHasStartedWork). */
  jcStarted: z.boolean(),
  /** Σ rollupJC.doneQty, capped per JC at JC qty and per line at order qty. */
  completedQty: z.number().nonnegative(),
  /** Dispatched back to the customer (job_work_order_lines.returned_qty). */
  returnedQty: z.number().nonnegative(),
});
export type JwsoLineRow = z.infer<typeof jwsoLineRowSchema>;

// ---------- stage of one line (day page; the five add up to Total Lines) ----------

export const JWSO_LINE_STAGES = [
  'not_planned',
  'planned_no_jc',
  'jc_not_started',
  'jc_running',
  'fully_completed',
] as const;
export type JwsoLineStage = (typeof JWSO_LINE_STAGES)[number];

export const JWSO_LINE_STAGE_LABELS: Record<JwsoLineStage, string> = {
  not_planned: 'Not Planned',
  planned_no_jc: 'Planned – no JC',
  jc_not_started: 'JC Not Started',
  jc_running: 'JC Running',
  fully_completed: 'Fully Completed',
};

/** Planned = a live plan OR a live JC on the line (a BOM / hand-raised JC has no plan). */
export function isPlanned(r: JwsoLineRow): boolean {
  return r.planCount > 0 || r.jcCount > 0;
}

/** Plan qty of the line; a JC-only line (no plan) counts its JC qty. */
export function planQtyOf(r: JwsoLineRow): number {
  return r.planCount > 0 ? r.planQty : r.jcQty;
}

/** Customer RM received, capped at order; a line that needs no customer RM ('none') has nothing pending. */
export function rmReceivedOf(r: JwsoLineRow): number {
  return r.rmStatus === 'none' ? r.orderQty : Math.min(r.rmReceivedQty, r.orderQty);
}

/** Fully Completed = has JCs and completed qty ≥ JC qty (all JC qty done). */
export function lineStage(r: JwsoLineRow): JwsoLineStage {
  if (!isPlanned(r)) return 'not_planned';
  if (r.jcCount === 0) return 'planned_no_jc';
  if (r.jcQty > 0 && r.completedQty >= r.jcQty) return 'fully_completed';
  return r.jcStarted ? 'jc_running' : 'jc_not_started';
}

// ---------- per-line quantities (ONE rule, used by the summariser AND the day page) ----------

export interface JwsoLineQty {
  notPlannedQty: number;
  /** Planned lines only: plan − JC qty, never below 0. */
  jcNotReleasedQty: number;
  /** Order − completed (completed capped at order). */
  balanceQty: number;
}

export function lineQty(r: JwsoLineRow): JwsoLineQty {
  return {
    notPlannedQty: Math.max(0, r.orderQty - planQtyOf(r)),
    jcNotReleasedQty: isPlanned(r) ? Math.max(0, planQtyOf(r) - r.jcQty) : 0,
    balanceQty: r.orderQty - Math.min(r.completedQty, r.orderQty),
  };
}

// ---------- Route Card still to make: New or Duplicate (ADR-356) ----------

/** A planned line with no Route Card for its Item + Rev. */
export function isRcPending(r: JwsoLineRow): boolean {
  return isPlanned(r) && r.rcState !== 'ready' && r.rcState !== 'not_approved';
}

/** Item Code + Rev: ABC/1 and ABC/0 differ, and a blank Rev is never Rev 0.
 *  A line with no item code stands alone. */
export function itemRevKey(r: JwsoLineRow): string {
  const code = r.itemCode?.trim().toUpperCase();
  return code ? JSON.stringify([code, r.drawingRev?.trim().toUpperCase() ?? '']) : r.jwLineId;
}

export interface RcPendingLine {
  /** null = New (one Route Card to make); else the line this one repeats. */
  firstLine: JwsoLineRow | null;
}

/** Every RC Pending line by jwLineId, oldest JWSO first. The first line of an
 *  Item + Rev is New, the later ones are its Duplicates. When another line of
 *  that Item + Rev already has the card (an old plan that names no Route Card
 *  still reads pending), no card is to be made: all its lines are Duplicates. */
export function rcPendingLines(rows: readonly JwsoLineRow[]): Map<string, RcPendingLine> {
  const pending = rows
    .filter(isRcPending)
    .sort(
      (a, b) =>
        Date.parse(a.jwCreatedAt) - Date.parse(b.jwCreatedAt) ||
        a.jwCode.localeCompare(b.jwCode) ||
        (a.lineNo ?? 0) - (b.lineNo ?? 0),
    );
  const first = new Map<string, JwsoLineRow>();
  for (const r of rows) {
    if (isPlanned(r) && !isRcPending(r) && !first.has(itemRevKey(r))) first.set(itemRevKey(r), r);
  }
  const out = new Map<string, RcPendingLine>();
  for (const r of pending) {
    const key = itemRevKey(r);
    const firstLine = first.get(key) ?? null;
    if (!firstLine) first.set(key, r);
    out.set(r.jwLineId, { firstLine });
  }
  return out;
}

// ---------- the two tables ----------

export const jwsoLineWiseSchema = z.object({
  jwso: z.number().int().nonnegative(),
  lines: z.number().int().nonnegative(),
  planned: z.number().int().nonnegative(),
  notPlanned: z.number().int().nonnegative(),
  pgrnDone: z.number().int().nonnegative(),
  pgrnPartDone: z.number().int().nonnegative(),
  pgrnNotDone: z.number().int().nonnegative(),
  rcReady: z.number().int().nonnegative(),
  rcPending: z.number().int().nonnegative(),
  /** RC Pending = New Pending + Duplicate; Unique Needed = Unique Ready + New Pending (ADR-356). */
  newPending: z.number().int().nonnegative(),
  duplicate: z.number().int().nonnegative(),
  uniqueNeeded: z.number().int().nonnegative(),
  uniqueReady: z.number().int().nonnegative(),
  rcNotApproved: z.number().int().nonnegative(),
  jcReleased: z.number().int().nonnegative(),
  jcNotReleased: z.number().int().nonnegative(),
  jcNotStarted: z.number().int().nonnegative(),
  jcRunning: z.number().int().nonnegative(),
  fullyCompleted: z.number().int().nonnegative(),
  linesDispatched: z.number().int().nonnegative(),
});
export type JwsoLineWise = z.infer<typeof jwsoLineWiseSchema>;

export const jwsoQtyWiseSchema = z.object({
  jwso: z.number().int().nonnegative(),
  orderQty: z.number().nonnegative(),
  planQty: z.number().nonnegative(),
  notPlannedQty: z.number().nonnegative(),
  rmReceivedQty: z.number().nonnegative(),
  rmPendingQty: z.number().nonnegative(),
  rcReadyQty: z.number().nonnegative(),
  rcPendingQty: z.number().nonnegative(),
  rcNotApprovedQty: z.number().nonnegative(),
  jcQty: z.number().nonnegative(),
  jcNotReleasedQty: z.number().nonnegative(),
  inProcessQty: z.number().nonnegative(),
  completedQty: z.number().nonnegative(),
  /** 0–100, one decimal; completed ÷ order. */
  pctCompleted: z.number().nonnegative(),
  balanceQty: z.number().nonnegative(),
  dispatchQty: z.number().nonnegative(),
});
export type JwsoQtyWise = z.infer<typeof jwsoQtyWiseSchema>;

/** Qty rounded to 3 dp (UOM kg etc.), so sums never show float noise. */
const q3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * THE summariser (§26.3). Line rules:
 * - Planned = isPlanned (plan or JC). Not Planned Qty = max(0, order − planQtyOf) per line.
 * - Party GRN: rmStatus done / part_done / not_done; 'none' (no customer RM needed)
 *   counts as Done with nothing pending. RM Pending Qty = order − rmReceivedOf.
 * - RC: on planned lines only. Ready = ready + not_approved (a live card exists);
 *   Not Approved ⊂ Ready; Pending = planned − Ready. Qty side uses plan qty.
 * - New Pending / Duplicate = rcPendingLines; Unique Needed = different Item + Rev planned.
 * - JC Released = jcCount > 0; Not Released = Planned − Released.
 *   JC Not Started / Running / Fully Completed = lineStage (they add up to JC Released).
 * - JC Not Released Qty = max(0, plan − JC qty) per planned line.
 * - In Process Qty = max(0, JC qty − completed) per line with JCs.
 * - Balance Qty = order − completed. Lines Dispatched = returnedQty > 0.
 */
export function summariseJwsoLines(rows: readonly JwsoLineRow[]): {
  lineWise: JwsoLineWise;
  qtyWise: JwsoQtyWise;
} {
  const L: JwsoLineWise = {
    jwso: new Set(rows.map((r) => r.jwId)).size,
    lines: rows.length,
    planned: 0,
    notPlanned: 0,
    pgrnDone: 0,
    pgrnPartDone: 0,
    pgrnNotDone: 0,
    rcReady: 0,
    rcPending: 0,
    newPending: 0,
    duplicate: 0,
    uniqueNeeded: 0,
    uniqueReady: 0,
    rcNotApproved: 0,
    jcReleased: 0,
    jcNotReleased: 0,
    jcNotStarted: 0,
    jcRunning: 0,
    fullyCompleted: 0,
    linesDispatched: 0,
  };
  const Q: JwsoQtyWise = {
    jwso: L.jwso,
    orderQty: 0,
    planQty: 0,
    notPlannedQty: 0,
    rmReceivedQty: 0,
    rmPendingQty: 0,
    rcReadyQty: 0,
    rcPendingQty: 0,
    rcNotApprovedQty: 0,
    jcQty: 0,
    jcNotReleasedQty: 0,
    inProcessQty: 0,
    completedQty: 0,
    pctCompleted: 0,
    balanceQty: 0,
    dispatchQty: 0,
  };
  for (const r of rows) {
    const planned = isPlanned(r);
    const received = rmReceivedOf(r);
    const pq = planQtyOf(r);
    const completed = Math.min(r.completedQty, r.orderQty);
    Q.orderQty += r.orderQty;
    Q.planQty += pq;
    const lq = lineQty(r);
    Q.notPlannedQty += lq.notPlannedQty;
    Q.rmReceivedQty += received;
    Q.rmPendingQty += r.orderQty - received;
    Q.completedQty += completed;
    Q.balanceQty += lq.balanceQty;
    Q.dispatchQty += r.returnedQty;
    if (r.returnedQty > 0) L.linesDispatched++;
    if (r.rmStatus === 'done' || r.rmStatus === 'none') L.pgrnDone++;
    else if (r.rmStatus === 'part_done') L.pgrnPartDone++;
    else L.pgrnNotDone++;
    if (!planned) {
      L.notPlanned++;
      continue;
    }
    L.planned++;
    if (r.rcState === 'ready' || r.rcState === 'not_approved') {
      L.rcReady++;
      Q.rcReadyQty += pq;
      if (r.rcState === 'not_approved') {
        L.rcNotApproved++;
        Q.rcNotApprovedQty += pq;
      }
    } else {
      L.rcPending++;
      Q.rcPendingQty += pq;
    }
    Q.jcNotReleasedQty += lq.jcNotReleasedQty;
    if (r.jcCount === 0) {
      L.jcNotReleased++;
      continue;
    }
    L.jcReleased++;
    Q.jcQty += r.jcQty;
    Q.inProcessQty += Math.max(0, r.jcQty - Math.min(r.completedQty, r.jcQty));
    const st = lineStage(r);
    if (st === 'fully_completed') L.fullyCompleted++;
    else if (st === 'jc_running') L.jcRunning++;
    else L.jcNotStarted++;
  }
  for (const k of Object.keys(Q) as (keyof JwsoQtyWise)[]) if (k !== 'jwso') Q[k] = q3(Q[k]);
  Q.pctCompleted = Q.orderQty > 0 ? Math.round((Q.completedQty * 1000) / Q.orderQty) / 10 : 0;
  for (const { firstLine } of rcPendingLines(rows).values()) {
    if (firstLine) L.duplicate++;
    else L.newPending++;
  }
  const planned = rows.filter(isPlanned);
  L.uniqueNeeded = new Set(planned.map(itemRevKey)).size;
  L.uniqueReady = new Set(planned.filter((r) => !isRcPending(r)).map(itemRevKey)).size;
  return { lineWise: L, qtyWise: Q };
}

// ---------- API contract ----------

// GET /jwso-line-status/days?from&to  (to ≤ today IST, to − from < MAX_DAYS)
export const jwsoLineStatusDaysQuerySchema = z
  .object({ from: isoDate, to: isoDate })
  .refine((q) => q.from <= q.to, { message: 'From must be on or before To' });
export type JwsoLineStatusDaysQuery = z.infer<typeof jwsoLineStatusDaysQuerySchema>;

export const jwsoLineStatusDaySchema = z.object({
  date: isoDate,
  lineWise: jwsoLineWiseSchema,
  qtyWise: jwsoQtyWiseSchema,
});
export type JwsoLineStatusDay = z.infer<typeof jwsoLineStatusDaySchema>;

/** Newest day first (ADR-318); days with no saved copy are left out (ADR-330). */
export const jwsoLineStatusDaysResponseSchema = z.object({
  today: isoDate,
  days: z.array(jwsoLineStatusDaySchema),
});
export type JwsoLineStatusDaysResponse = z.infer<typeof jwsoLineStatusDaysResponseSchema>;

// GET /jwso-line-status/day/:date
export const jwsoLineStatusDayParamsSchema = z.object({ date: isoDate });

export const jwsoLineStatusDayDetailSchema = z.object({
  date: isoDate,
  today: isoDate,
  /** False when no copy exists for that day (rows empty). */
  hasCopy: z.boolean(),
  /** Newest JWSO first, then line no. (ADR-318). */
  rows: z.array(jwsoLineRowSchema),
});
export type JwsoLineStatusDayDetail = z.infer<typeof jwsoLineStatusDayDetailSchema>;
