// Where a Customer or Vendor is used (owner plan 2026-12-03, "party edit
// follows to documents"). One count per document type, so the edit page can
// say what a change reaches and Delete can refuse a party that is in use.
//
// Counted: documents not in Trash (deleted_at IS NULL) linked by client_id /
// vendor_id. `cancelled` is the part of `count` whose status is cancelled.
// Level: one per document (header), not per line. No cap.
//
// What a NAME change does (migration 0271): SO / JWSO customer name, JW DC
// vendor name and Design Project client name follow the master. Tax Invoice,
// JW Invoice, Dispatch and JW Return keep the copy made when issued.

import { z } from 'zod';

export const partyUsageRowSchema = z.object({
  /** Document label as the menu names it, e.g. "Sales Order". */
  doc: z.string(),
  count: z.number().int().nonnegative(),
  cancelled: z.number().int().nonnegative(),
  /** true = this document keeps the name it was issued with (legal copy). */
  keepsIssuedCopy: z.boolean(),
});
export type PartyUsageRow = z.infer<typeof partyUsageRowSchema>;

export const partyUsageSchema = z.object({
  /** Only types with count > 0, in menu order. */
  rows: z.array(partyUsageRowSchema),
  total: z.number().int().nonnegative(),
});
export type PartyUsage = z.infer<typeof partyUsageSchema>;
