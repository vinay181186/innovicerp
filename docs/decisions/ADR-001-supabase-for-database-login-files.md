---
id: ADR-001
topic: 'Hosting and backup'
subject: 'Supabase for database, login, files'
rev: R0
status: Partly replaced
decided: 29-04-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-334, ADR-367
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/supabase-admin.ts:8; apps/api/src/plugins/auth.ts:41; apps/api/src/db/db-target.ts:24'
---

> **Partly replaced.** Some of the text below is old. Supabase is still used, but it now runs on our own server, not on the paid Supabase cloud plan.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-001: Use Supabase over self-hosted or AWS

**Date:** 2026-04-29
**Status:** Accepted

### Context

Existing system uses Firebase Firestore with a JSON-blob anti-pattern (every collection stored as a single serialized document, rewritten on every save). Need a relational database supporting concurrency, transactions, reporting at the target scale of 15–100 users with ~50 GB ultimate data volume.

### Decision

Supabase Pro (Mumbai region, `ap-south-1`) for Postgres + Auth + Storage + Realtime. Separate Fastify API on Railway or Hetzner (ADR-008 pending).

### Alternatives Considered

- **AWS RDS + Cognito + S3** — rejected: ~$60/mo vs $26/mo Supabase at our scale, plus 5–10 hr/mo of ops overhead (VPC, IAM, RDS config, backups).
- **Self-hosted Postgres on Hetzner** — rejected: operational burden too high.
- **Stay on Firebase with per-record fix** — rejected: doesn't solve authorization, reporting, or relational integrity. User explicitly rejected as a temp solution.

### Consequences

- Positive: lowest TCO, fastest setup, includes auth/storage/realtime, standard Postgres = portable.
- Negative: PgBouncer kills long queries; Edge Functions have cold starts (we don't use them).
- Risks: Supabase pricing/pivot — mitigated by `pg_dump` portability (1-day migration to AWS RDS if ever needed).

---
