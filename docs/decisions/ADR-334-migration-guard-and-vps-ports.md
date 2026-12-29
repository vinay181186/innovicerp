---
id: ADR-334
topic: 'Database'
subject: 'Migration guard and VPS ports'
rev: R1
status: Latest
decided: 08-12-2026
replaces:
partly_replaces: ADR-001, ADR-010
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/db-target.ts:35; apps/api/src/db/db-target.ts:139'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-334: Migration guard knows the VPS databases (SSH-tunnel ports)

**Date:** 2026-12-08
**Status:** Accepted (owner approved the step-6 design of the VPS move, 08-12-2026)

### Context

The ERP moves from Supabase cloud to one Hostinger VPS. `db-target.ts` (used by `apply-sql`,
`check-drift`, `data-quality`) recognised TEST and PROD only by the Supabase project ref in
`DATABASE_URL`. The VPS databases have no ref and are bound to 127.0.0.1 on the server.

### Decision

The VPS databases are reached only through an SSH tunnel on this machine, one fixed local port
per target: `localhost:15432` = TEST, `localhost:15433` = PROD (`VPS_TUNNEL_PORTS`). The guard
accepts those as TEST / PROD, and refuses them for LOCAL. Cloud refs keep working until the
cloud projects are cancelled. The release script opens the PROD tunnel itself.

### Alternatives Considered

- Use `DB_TARGET=LOCAL` through the tunnel — rejected: it would record PROD migrations as LOCAL
  and drop the wrong-database guard.
- Ask the database who it is (query a marker) — rejected for now: larger change; the tunnel
  ports are set only by the release script.

### Consequences

- Positive: same `apply-sql.ts` and `schema_migrations` record on the VPS; guard stays on.
- Risk: a hand-made tunnel on the wrong port would be trusted — only the release script and
  `release/vps-tunnel.sh` open these ports.
