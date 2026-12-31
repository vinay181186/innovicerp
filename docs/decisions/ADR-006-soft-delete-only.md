---
id: ADR-006
topic: 'Cancel and delete'
subject: 'Soft delete only'
rev: R0
status: Latest
decided: 29-04-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/audit-trail.ts:6; apps/api/src/modules/trash/routes.ts:19; apps/api/src/modules/bom-master/service.ts:1142'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-006: Soft delete via `deleted_at`, no hard deletes from app

**Date:** 2026-04-29
**Status:** Accepted

### Decision

Every table has `deleted_at timestamptz`. App never executes `DELETE`. To "delete" → set `deleted_at = now()`. Standard queries filter `where deleted_at is null`. Hard deletes only via documented admin scripts after a backup is taken.

---
