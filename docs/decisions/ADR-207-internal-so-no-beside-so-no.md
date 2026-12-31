---
id: ADR-207
topic: 'Document numbers and names'
subject: 'Internal SO No. beside SO No.'
rev: R0
status: Replaced
decided: 03-10-2026
replaces:
partly_replaces:
replaced_by: ADR-306
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/lib/internal-so-no.ts:1-60; apps/api/src/modules/sales-orders/service.ts:1734-1738, 2120-2122; apps/api/src/db/migrations/0254_so_one_number.sql:32'
---

> **Replaced.** The text below is old. Do not follow it. An order now has one number: a typed number becomes the SO No. (SO-433), and a blank box gives the next IN-SO number.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-207: Internal SO No. beside a system-only SO No.

**Date:** 2026-10-03
**Status:** Accepted (TEST stack)

Sales Orders get `internal_so_no` (migration 0197), the office's own number (e.g. SO-2401), typed by the user beside the system SO No. The SO No. (`code`, IN-SO-#####) is now system-only: no write input carries it and the server always numbers the order. The Internal SO No. is required on create; SOs made before 0197 stay NULL and are not forced to get one when edited. Format: "SO-" plus letters, digits, `/ - .`, at most 30 characters, trimmed, prefix upper-cased (shared `internalSoNoError`). Unique per company among live SOs, ignoring case (partial unique index; server pre-check and index clash both give the same 409). Editable with SO edit rights through the normal update path (stale check, History row, edit approval). Restore from Trash is refused if the number has since been taken. Shown everywhere as "IN-SO-00786 · SO-2401" (`soNoWithInternal`), always read live from sales_orders — never copied. JWSO is untouched.
