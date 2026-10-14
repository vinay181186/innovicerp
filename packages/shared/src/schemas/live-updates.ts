// ADR-230 v3 — the change-poll contract: "anything changed since my cursor?"
//
// The browser sends back exactly the cursor the server gave it last time; it
// never makes one up from its own clock (a PC whose clock is 2 minutes slow
// would otherwise skip 2 minutes of changes).

import { z } from 'zod';
import { LIVE_TABLES } from '../lib/live-tables';

/** An ISO timestamp is ~30 characters; anything far longer is not a cursor. */
const LIVE_CURSOR_MAX_LENGTH = 64;

/** GET /live/changes query. `since` is optional: no cursor (first poll) is a
 *  resync. An unparseable one is ALSO answered with a resync rather than a
 *  400 — a tab holding a damaged cursor must recover, not fail every 5 s. */
export const liveChangesQuerySchema = z.object({
  since: z.string().max(LIVE_CURSOR_MAX_LENGTH).optional(),
});
export type LiveChangesQuery = z.infer<typeof liveChangesQuerySchema>;

export const liveChangeSchema = z.object({
  table: z.enum(LIVE_TABLES),
  id: z.string().nullable(),
});

export const liveChangesResponseSchema = z.object({
  changes: z.array(liveChangeSchema),
  /** The database clock when the server looked. Send it back as `since`. */
  cursor: z.string(),
  /** true = the server cannot say exactly what changed (no / stale cursor, or
   *  too many rows): refresh every live screen. `changes` is then empty. */
  resync: z.boolean(),
});
export type LiveChangesResponse = z.infer<typeof liveChangesResponseSchema>;
