// ADR-230 v2 — the one message shape on every hop: Redis channel and SSE `data:`.
//
//   { "changes": [ { "table": "jc_ops", "id": "…uuid…" | null }, … ] }
//
// Validated where it is READ (a Redis message from another replica, which may
// be running an older build), so a bad message is dropped, never forwarded.

import { isLiveTable, type LiveChange } from '@innovic/shared';
import { z } from 'zod';

export const liveChangeSchema = z.object({
  table: z.string().refine(isLiveTable, 'not a live table'),
  id: z.string().min(1).nullable(),
});

export const liveMessageSchema = z.object({
  changes: z.array(liveChangeSchema),
});

/** The changes in a raw bus message, or null when it is not one. */
export function parseLiveMessage(raw: string): LiveChange[] | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = liveMessageSchema.safeParse(json);
  if (!parsed.success) return null;
  // The refine above proved each `table` is a LiveTable; zod cannot carry a
  // type-guard refinement into the inferred type, so the narrowing is restated.
  return parsed.data.changes.map((c) => ({ table: c.table as LiveChange['table'], id: c.id }));
}
