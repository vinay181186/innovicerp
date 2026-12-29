---
id: ADR-005
topic: 'Database'
subject: 'Row security on every table'
rev: R0
status: Partly replaced
decided: 29-04-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-136, ADR-232
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/schema.ts:209; apps/api/src/lib/access.ts:73'
---

> **Partly replaced.** Some of the text below is old. Row security no longer protects API calls, because the API connection bypasses it; the Access Control check in the API is the real guard.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-005: RLS for multi-tenancy and authorization

**Date:** 2026-04-29
**Status:** Accepted

### Decision

Every table has RLS enabled. Every table has at minimum a `company_isolation` policy. JWT claims (`company_id`, `role`) propagated to Postgres session via `current_company_id()` and `current_user_role()` SQL helpers.

### Consequences

- Positive: even a buggy API cannot leak data across companies. Database is authoritative.
- Negative: requires every dev to understand RLS; query plans need EXPLAIN review when policies change.

---
