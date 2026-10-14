// ADR-230 v3 — the numbers the change poll runs on.

/**
 * LIVE_LOOKBACK_MS (15 s, defined in @innovic/shared because the browser sizes
 * its "already forwarded" memory from it) — how far behind the caller's cursor
 * each poll looks again.
 *
 * `updated_at` / `created_at` are stamped with now(), which is the START time
 * of the writing transaction, not its commit time. A save that began at
 * 10:00:00.0, took 2 s, and committed at 10:00:02.0 carries 10:00:00.0. A poll
 * at 10:00:01.0 cannot see it yet (not committed) and hands back cursor
 * 10:00:01.0; without a look-back the next poll asks for "> 10:00:01.0" and
 * that save is skipped for ever. Looking back 15 s covers any transaction
 * shorter than that. Each row also carries its `changedAt`, so the browser
 * forwards it once even though up to three consecutive polls report it.
 *
 * NOT covered: a write transaction that runs LONGER than the look-back (a big
 * import, a lock wait) is never reported by the poll. On the JC, SO, PO, GRN
 * and PR list/detail screens and the Approvals page it shows at their 60 s
 * safety refresh (web LIVE_FALLBACK_POLL_MS); on every other screen only when
 * that screen is next re-read (another change, a resync, navigation).
 */
export { LIVE_LOOKBACK_MS } from '@innovic/shared';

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
