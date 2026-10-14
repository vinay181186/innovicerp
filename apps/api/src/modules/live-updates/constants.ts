// ADR-230 v2 — the numbers the server-push stream runs on, in one place.

/** A comment line sent on every open stream this often. Railway's edge proxy
 *  (and most corporate proxies) cut an HTTP response that has been silent for
 *  ~60 s; the browser's own watchdog gives up after 60 s of silence too, so the
 *  ping must come well inside both. */
export const LIVE_PING_INTERVAL_MS = 25_000;

/** Open streams one login may hold at once. A user with the ERP open in a few
 *  tabs on two PCs needs maybe 6; anything past this is a reconnect loop or a
 *  script, and each stream costs a socket and a listener. */
export const LIVE_MAX_STREAMS_PER_USER = 10;

/** A stream whose unsent bytes pass this is a client that stopped reading
 *  (laptop asleep behind a proxy that keeps the socket). It is cut instead of
 *  buffering forever; the browser reconnects and re-reads every screen. */
export const LIVE_MAX_BUFFERED_BYTES = 1_000_000;

/** Changes per SSE message. One save touches a handful of tables; a bulk
 *  import may name more, and is split rather than sent as one huge line. */
export const LIVE_MAX_CHANGES_PER_MESSAGE = 200;

/** Redis pub/sub channel for one company: `live:<companyId>`. */
export const LIVE_REDIS_CHANNEL_PREFIX = 'live:';
