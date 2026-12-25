// The address of the two Line / Qty Status reports (JWSO ADR-333, SO ADR-358):
// the days page and the day page.

import { JWSO_LINE_STAGES } from '@innovic/shared';
import { z } from 'zod';
import { type LineRange, TABLE_CHOICES } from './days';
import { RC_CHOICES } from './rc-choice';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .optional()
  .catch(undefined);

/** From / To / Table / % Summary, so Back from a day returns to the same view. */
export const lineDaysSearchSchema = z.object({
  from: isoDate,
  to: isoDate,
  table: z.enum(TABLE_CHOICES).optional().catch(undefined),
  summary: z.boolean().optional().catch(undefined),
});
export type LineDaysSearch = z.infer<typeof lineDaysSearchSchema>;

/** The address of a range; a default is left out. */
export function rangeSearch(next: LineRange): LineDaysSearch {
  return {
    from: next.from,
    to: next.to,
    table: next.table === 'line' ? undefined : next.table,
    summary: next.summary ? true : undefined,
  };
}

/** `from` / `to` / `table` / `summary` are the days page's view, kept for Back. */
export const lineDaySearchSchema = z.object({
  from: z.string().optional().catch(undefined),
  to: z.string().optional().catch(undefined),
  table: z.enum(TABLE_CHOICES).optional().catch(undefined),
  summary: z.boolean().optional().catch(undefined),
  stage: z
    .enum(['all', ...JWSO_LINE_STAGES] as const)
    .optional()
    .catch(undefined),
  rc: z.enum(RC_CHOICES).optional().catch(undefined),
  search: z.string().optional().catch(undefined),
});
export type LineDaySearch = z.infer<typeof lineDaySearchSchema>;

/** The days page's part of a day's address. */
export function backSearch(s: LineDaySearch): LineDaysSearch {
  return { from: s.from, to: s.to, table: s.table, summary: s.summary };
}
