import { z } from 'zod';
import { activityReasonSchema } from '../enums/activity';

// Cancel Plans: cancel many Plans of one SO / JWSO in one save (ADR-373).

/** The most Plans one save may cancel. */
export const PLAN_CANCEL_BATCH_MAX = 200;

/** GET /cancel-plans/:orderId (SO or JWSO id): one row per live Plan of the order. */
export const planCancelCheckSchema = z.object({
  planId: z.string().uuid(),
  planCode: z.string(),
  planQty: z.number().int().positive(),
  /** Why the Plan cannot be cancelled now. null = it can be. */
  blockedReason: z.string().nullable(),
});
export type PlanCancelCheck = z.infer<typeof planCancelCheckSchema>;

export const planCancelChecksResponseSchema = z.object({
  plans: z.array(planCancelCheckSchema),
});
export type PlanCancelChecksResponse = z.infer<typeof planCancelChecksResponseSchema>;

/** POST /cancel-plans/:orderId. All ticked Plans are cancelled, or none. */
export const cancelPlansInputSchema = z.object({
  reason: activityReasonSchema,
  plans: z
    .array(
      z.object({
        id: z.string().uuid(),
        /** The Plan Qty the user saw. A different qty now = the save is refused. */
        planQty: z.number().int().positive(),
      }),
    )
    .min(1)
    .max(PLAN_CANCEL_BATCH_MAX)
    .refine((v) => new Set(v.map((p) => p.id)).size === v.length, {
      message: 'The same Plan is ticked twice. Refresh the page.',
    }),
});
export type CancelPlansInput = z.infer<typeof cancelPlansInputSchema>;

export interface CancelPlansResult {
  cancelled: Array<{ id: string; code: string }>;
}

/** One refused Plan, in the `details` array of the 409 answer. */
export interface CancelPlansRefusal {
  planId: string;
  planCode: string | null;
  reason: string;
}
