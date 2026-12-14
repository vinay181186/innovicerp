// ADR-172 / ADR-230 v2 — the response header that marks an Idempotency-Key
// replay. Set by plugins/idempotency.ts; read by plugins/live-writes.ts, which
// must not announce a replay as a new write. Kept in its own file because the
// idempotency plugin pulls in the database client.

export const IDEMPOTENT_REPLAYED_HEADER = 'idempotent-replayed';
