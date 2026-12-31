---
id: ADR-003
topic: 'Code and testing'
subject: 'TanStack Query for screen data'
rev: R0
status: Latest
decided: 29-04-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/main.tsx:16'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-003: TanStack Query over manual fetch / SWR / RTK Query

**Date:** 2026-04-29
**Status:** Accepted

### Decision

Use TanStack Query v5. Replaces ~2,000 lines of hand-rolled cache/sync logic from the legacy Firestore HTML system.

### Consequences

- Positive: declarative, optimistic updates, retries, dedup, stale-while-revalidate built in.
- Negative: another concept to learn for devs new to it.

---
