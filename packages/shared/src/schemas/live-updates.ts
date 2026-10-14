// ADR-230 v3 — the change-poll contract: "anything changed since my cursor?"
//
// The browser sends back exactly the cursor the server gave it last time; it
// never makes one up from its own clock (a PC whose clock is 2 minutes slow
// would otherwise skip 2 minutes of changes).

import { z } from 'zod';
import { LIVE_TABLES } from '../lib/live-tables';

/** An ISO timestamp is ~30 characters; anything far longer is not a cursor. */
const LIVE_CURSOR_MAX_LENGTH = 64;

/** How far behind the caller's cursor each poll looks again (why: see the API's
 *  live-updates/constants.ts). Shared because the browser sizes its "already
 *  forwarded" memory from it — the same row comes back on every poll inside
 *  this window. */
export const LIVE_LOOKBACK_MS = 15_000;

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

/**
 * One row of a v3 poll answer: the changed record plus WHEN the database
 * stamped it (ISO, the DB's own text — microseconds + offset).
 *
 * `changedAt` lets the browser forward a row once: the look-back hands the same
 * row back on ~3 consecutive polls, and only a NEWER stamp is a new change.
 *
 * `table` is a plain string on the wire, not the enum: an API that has learnt a
 * new table must not make every older open tab reject the whole answer. The
 * browser keeps only names `isLiveTable` knows.
 */
export const livePolledChangeSchema = z.object({
  table: z.string(),
  id: z.string().nullable(),
  changedAt: z.string().min(1),
});
export type LivePolledChange = z.infer<typeof livePolledChangeSchema>;

export const liveChangesResponseSchema = z.object({
  changes: z.array(livePolledChangeSchema),
  /** The database clock when the server looked. Send it back as `since`. */
  cursor: z.string().min(1),
  /** true = the server cannot say exactly what changed (no / stale cursor, or
   *  too many rows): refresh every live screen. `changes` is then empty. */
  resync: z.boolean(),
});
export type LiveChangesResponse = z.infer<typeof liveChangesResponseSchema>;
