// SO Line / Qty Status by day (ADR-358, owner 2026-12-25) — the JWSO Line / Qty
// Status report (ADR-333 / ADR-356) for Sales Order lines, without the Customer
// RM block (an SO has no Party GRN).
//
// One rule set: an SO line is read as a JWSO line (`soAsLineRow`) that needs no
// customer RM, so Stage, quantities, New / Duplicate and every figure come from
// jwso-line-status.ts. Nothing is counted here. Documents counted / left out:
// apps/api/src/modules/so-line-status/figures.ts.

import { z } from 'zod';
import {
  JWSO_RC_STATES,
  type JwsoLineRow,
  jwsoLineStatusDayParamsSchema,
  jwsoLineStatusDaysQuerySchema,
  jwsoLineWiseSchema,
  jwsoQtyWiseSchema,
  summariseJwsoLines,
} from './jwso-line-status';
import {
  JWSO_LINE_WISE_HEADS,
  JWSO_QTY_WISE_HEADS,
  type JwsoLineHead,
} from './jwso-line-status-heads';

/** Page right: one View row under Reports in Access Control. */
export const SO_LINE_STATUS_FORM = 'solinestatus_view' as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const count = z.number().int().nonnegative();

/** One SO line on one day — the only input of every figure. */
export const soLineRowSchema = z.object({
  soId: z.string().uuid(),
  soCode: z.string(),
  /** SO header created_at (ISO). */
  soCreatedAt: z.string(),
  soCreatedByName: z.string().nullable(),
  customerName: z.string().nullable(),
  soLineId: z.string().uuid(),
  lineNo: z.number().int().nullable(),
  /** The customer's PO line no. (POL) — never our lineNo. */
  clientPoLineNo: z.string().nullable(),
  itemCode: z.string().nullable(),
  drawingRev: z.string().nullable(),
  partName: z.string().nullable(),
  orderQty: z.number().nonnegative(),
  planNos: z.string().nullable(),
  planCount: count,
  /** An equipment line counts sets (ADR-221), here and in jcQty / completedQty. */
  planQty: z.number().nonnegative(),
  rcState: z.enum(JWSO_RC_STATES),
  proNos: z.string().nullable(),
  jcNos: z.string().nullable(),
  jcCount: count,
  jcQty: z.number().nonnegative(),
  jcStarted: z.boolean(),
  /** Capped per JC at JC qty and per line at order qty. */
  completedQty: z.number().nonnegative(),
  /** sales_order_lines.dispatched_qty. */
  dispatchedQty: z.number().nonnegative(),
});
export type SoLineRow = z.infer<typeof soLineRowSchema>;

/** The SO line as the common rules read it. */
export function soAsLineRow(r: SoLineRow): JwsoLineRow {
  const { soId, soCode, soCreatedAt, soCreatedByName, soLineId, dispatchedQty, ...same } = r;
  return {
    ...same,
    jwId: soId,
    jwCode: soCode,
    jwCreatedAt: soCreatedAt,
    jwCreatedByName: soCreatedByName,
    jwLineId: soLineId,
    returnedQty: dispatchedQty,
    rmReceivedQty: 0,
    rmStatus: 'none',
  };
}

// ---------- the two tables: the JWSO ones without Customer RM ----------

export const soLineWiseSchema = jwsoLineWiseSchema
  .omit({ jwso: true, pgrnDone: true, pgrnPartDone: true, pgrnNotDone: true })
  .extend({ so: count });
export type SoLineWise = z.infer<typeof soLineWiseSchema>;

export const soQtyWiseSchema = jwsoQtyWiseSchema
  .omit({ jwso: true, rmReceivedQty: true, rmPendingQty: true })
  .extend({ so: count });
export type SoQtyWise = z.infer<typeof soQtyWiseSchema>;

/** Same heads, same order; "JWSO" reads "SO" and the Customer RM block is gone. */
function soHeads<K extends string>(heads: readonly JwsoLineHead<string>[]): JwsoLineHead<K>[] {
  return heads
    .filter((h) => h.block !== 'Customer RM')
    .map((h) => (h.key === 'jwso' ? { ...h, key: 'so', label: 'SO' } : h)) as JwsoLineHead<K>[];
}
export const SO_LINE_WISE_HEADS = soHeads<keyof SoLineWise>(JWSO_LINE_WISE_HEADS);
export const SO_QTY_WISE_HEADS = soHeads<keyof SoQtyWise>(JWSO_QTY_WISE_HEADS);

/** Every figure of the SO report, from the one summariser. */
export function summariseSoLines(rows: readonly SoLineRow[]): {
  lineWise: SoLineWise;
  qtyWise: SoQtyWise;
} {
  const { lineWise, qtyWise } = summariseJwsoLines(rows.map(soAsLineRow));
  // parse() drops the Customer RM keys.
  return {
    lineWise: soLineWiseSchema.parse({ ...lineWise, so: lineWise.jwso }),
    qtyWise: soQtyWiseSchema.parse({ ...qtyWise, so: qtyWise.jwso }),
  };
}

// ---------- API contract ----------

// GET /so-line-status/days?from&to — the range rules of ADR-333.
export const soLineStatusDaysQuerySchema = jwsoLineStatusDaysQuerySchema;
export type SoLineStatusDaysQuery = z.infer<typeof soLineStatusDaysQuerySchema>;

export const soLineStatusDaySchema = z.object({
  date: isoDate,
  lineWise: soLineWiseSchema,
  qtyWise: soQtyWiseSchema,
});
export type SoLineStatusDay = z.infer<typeof soLineStatusDaySchema>;

/** Newest day first; days with no saved copy are left out. */
export const soLineStatusDaysResponseSchema = z.object({
  today: isoDate,
  days: z.array(soLineStatusDaySchema),
});
export type SoLineStatusDaysResponse = z.infer<typeof soLineStatusDaysResponseSchema>;

// GET /so-line-status/day/:date
export const soLineStatusDayParamsSchema = jwsoLineStatusDayParamsSchema;

export const soLineStatusDayDetailSchema = z.object({
  date: isoDate,
  today: isoDate,
  /** False when no copy exists for that day (rows empty). */
  hasCopy: z.boolean(),
  /** Newest SO first, then line no. */
  rows: z.array(soLineRowSchema),
});
export type SoLineStatusDayDetail = z.infer<typeof soLineStatusDayDetailSchema>;
