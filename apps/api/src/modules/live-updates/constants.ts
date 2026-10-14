// ADR-230 v3 — the numbers the change poll runs on.

/**
 * How far behind the caller's cursor each poll looks again.
 *
 * `updated_at` / `created_at` are stamped with now(), which is the START time
 * of the writing transaction, not its commit time. A save that began at
 * 10:00:00.0, took 2 s, and committed at 10:00:02.0 carries 10:00:00.0. A poll
 * at 10:00:01.0 cannot see it yet (not committed) and hands back cursor
 * 10:00:01.0; without a look-back the next poll asks for "> 10:00:01.0" and
 * that save is skipped for ever. Looking back 15 s covers any transaction
 * shorter than that. The price is that a change is reported on up to three
 * consecutive polls — harmless, because a change only makes screens re-read.
 */
export const LIVE_LOOKBACK_MS = 15_000;

/**
 * A cursor older than this is not trusted to be answered row by row: the tab
 * was asleep (laptop lid, hidden tab) and refreshing everything is cheaper and
 * surer than listing ten minutes of shop-floor writes.
 */
export const LIVE_MAX_GAP_MS = 10 * 60_000;

/**
 * More rows than this in one answer (a bulk import, a big PO save) is answered
 * with a resync instead: the client refreshes every live screen once, which is
 * what it would end up doing with that many rows anyway.
 */
export const LIVE_MAX_ROWS = 500;
