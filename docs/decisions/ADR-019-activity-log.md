---
id: ADR-019
topic: 'Tasks and Day Log'
subject: 'Activity Log'
rev: R0
status: Partly replaced
decided: 05-05-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-197, ADR-345
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/activity-log/routes.ts:14; apps/api/src/db/schema.ts:4178'
---

> **Partly replaced.** Some of the text below is old. Lines now also carry the document, the before and after values and the reason, and each person sees only the users chosen for him.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-019: Phase 8 — Activity log table + read-only viewer (T-051)

**Date:** 2026-05-05
**Status:** Accepted

### Context

Legacy `db.activityLog` (HTML L2126-2132 + L11270-11306) is an append-only audit trail capped at 2000 entries — `{id, ts, user, action, entity, detail, refId}`. 14 rows in Run 1 export. Renderer is a sortable, filterable table with action + user dropdowns + search. Migration is in Phase 9 backlog (final-cutover delta) but the table + viewer can land earlier as a Phase 8 starter — it has no FK dependencies on the still-pending modules.

### Decision

Single new table `activity_log` (T-051). Read-only viewer + filter UI for v1. Schema:

```sql
id uuid PK
company_id uuid NOT NULL → companies
ts timestamptz NOT NULL DEFAULT now()
user_id uuid → users(id) ON DELETE SET NULL  -- nullable
user_name text NOT NULL                      -- snapshot
action text NOT NULL                         -- text, not enum
entity text NOT NULL
detail text NOT NULL DEFAULT ''
ref_id text
created_at + created_by (audit)
-- NO updated_at + NO deleted_at — append-only
```

Indexes: `(company_id, ts)`, `(company_id, action)`, `(company_id, user_id)`. RLS: standard `company_read` for SELECT + `manager_insert` for INSERT only — no UPDATE / DELETE policies (append-only is enforced at the policy level, not just by convention).

API: `GET /activity-log?search=...&action=...&userId=...&fromDate=...&toDate=...&limit=...&offset=...` returns entries + total + distinct actions[] + distinct users[] (drives the filter dropdowns without separate endpoints). No POST / PUT / DELETE routes — append-only at the route boundary.

Web: `/activity-log` list page mirrors legacy renderer — Date / Time / colour-coded Action / Entity / Detail / Ref / User columns; search + action + user + date-range filters URL-persisted; "snapshot" badge on rows where `user_id` is null (legacy "Japan" / "System" entries).

### Alternatives Considered

- **`action` as Postgres enum** — rejected: legacy emits dozens of ad-hoc strings (CREATE / EDIT / DELETE / OP START / OP COMPLETE / DISPATCH / IMPORT / RESTORE / PERM DELETE / TEST / ...). Enum would force an `ALTER TYPE` every time a new emitter ships. Text + index is fine for the cardinality we expect (~30 distinct values).
- **Hard FK on `user_id` (NOT NULL)** — rejected: legacy "System" / "Japan" entries don't map to seeded Supabase users. Nullable + `user_name` snapshot is the standard pattern in the rest of the migration (matches NC `disposition_by_text`, op_log `operator_name`, etc.).
- **UPDATE / DELETE policies on the table** — rejected: append-only audit means no SQL-level mutation. Future "Clear log" admin action (legacy) is not migrated; if needed later, ship as a service function that uses a service-role connection bypassing RLS.
- **Wire up `logActivity` emitters from existing service modules in this commit** — rejected: that's a lot of plumbing across every module (items / SO / PO / GRN / NC / JC / op-entry / etc.). Out of scope for v1; deferred to Phase 8/9 follow-on. The table + viewer + `appendActivityLog` helper are the foundation; emitters land incrementally.
- **User id resolution in the transform layer** — rejected: legacy user names don't reliably map to Supabase Auth uids (legacy uses 8-char short ids + email). Resolving at transform time would couple the offline transform to live Supabase state. Simpler: leave `user_id` null at migration time + populate `user_name` snapshot. Live data going forward gets `user_id` from the active session.

### Consequences

- **Positive:** the audit trail surfaces in the UI immediately for the 14 historical rows. Future emitters drop activity entries via `appendActivityLog(input, user)` in their service path. The viewer's filter dropdowns are auto-populated from the data so adding a new action label requires zero UI changes.
- **Negative:** no in-flight write logging until emitters are wired up — the trail will look "frozen at migration date" in the early phase 8 weeks. Mitigation: ship the first emitter (e.g. on `softDeleteItem`) within a follow-on task.
- **Risks:** (a) the distinct-actions / distinct-users queries on the list endpoint scan the table — at 100k+ rows this becomes slow; mitigation is a follow-on materialised-view refresh. (b) `user_name` snapshot drifts from `users.full_name` if a user is renamed — by design (audit trail captures the name at event time).

### Implementation checklist

- [x] Drizzle table `activity_log` + migration `0015_phase8_activity_log.sql` (drizzle-gen, applied via apply-sql per Phase 5 journal-orphan workaround)
- [x] Shared zod schemas (ActivityLogEntry, ListActivityLogQuery, ListActivityLogResponse)
- [x] Migration transform `migration/transforms/activity-log.ts` (8 unit tests; deterministic uuidv5 from legacy id; null user_id + user_name snapshot)
- [x] Load mapper + ALL_TABLES entry; validate `migration/load/validate.ts` extended to include activity_log in TABLES_WITHOUT_DELETED_AT
- [x] `migration/validate-phase8.ts` script + `pnpm validate:phase8` — PASS (14/14 rows match, 0 orphan FKs across user_id + created_by)
- [x] API module `apps/api/src/modules/activity-log/` (service.listActivityLog with search/action/userId/date-range filters + distinct dropdown sources; service.appendActivityLog helper for future emitters; single GET route; 12 tests covering shape + filters + pagination + auth + append round-trip)
- [x] Web module `apps/web/src/modules/activity-log/` (list page with URL-persisted filters + paginated table mirroring legacy renderer; "snapshot" badge for null user_id rows)
- [x] Home nav adds `History` icon Activity log card; router registers the new route
- [x] api 291/291 green (was 279, +12); workspace typecheck + lint + format clean; web build clean

### Follow-on (2026-05-05): in-tx `emitActivityLog` + first emitter wired (items)

The original T-051 closure left `appendActivityLog` as a self-contained helper that opens its own `withUserContext` transaction. That works for one-off / out-of-band emission but is wrong for service-layer auditing: the audit row needs to be **atomic with the mutation** it audits — if the outer mutation rolls back, the audit row must roll back too, otherwise we get phantom audit entries for transactions that never happened.

Split into two:

- `appendActivityLog(input, user)` — standalone; owns its own tx. Use when there is no caller-side tx already running (e.g. ad-hoc admin tooling, future scheduled emitters).
- `emitActivityLog(tx, input, companyId, user)` — low-level; writes inside a caller-provided transaction. **The standard for service modules** that mutate-and-emit inside their existing `withUserContext` block.

Conventions for emitter callers:

- `action`: `CREATE` / `EDIT` / `DELETE` for CRUD. Domain verbs (`DISPATCH`, `OP_START`, `QC_ACCEPT`, ...) for non-CRUD.
- `entity`: PascalCase domain noun (`Item`, `SalesOrder`, `JobCard`, `PurchaseOrder`, ...).
- `detail`: short human string. For master data: `<code> — <name>`. For transactions: `<code> — <verb> <qty> ... ` etc.
- `refId`: business key (item `code`, SO `code`, JC `code`, ...) — NOT the uuid `id`. Matches legacy `_logActivity` usage. UI links use this for filter / drill-down.

First emitter wired: **items** (`createItem` / `updateItem` / `softDeleteItem`). Test coverage adds one assertion that all three actions land with correct entity / userId / userName / refId / detail.

Test isolation: pagination test for activity_log was previously assuming a stable table; the items emitter writing audit rows during parallel test runs broke offset stability. Fix: pin both pages to `toDate = new Date()` snapshot taken at test start (the service already supports `toDate`). Same pattern will apply to any future module that asserts pagination shape on a shared write target.

Remaining modules to wire (in roughly the order of the legacy emitter density): sales-orders → job-work-orders → job-cards → purchase-requests → purchase-orders → goods-receipt-notes → nc-register → delivery-challans. Each is a small commit per CLAUDE.md §7.

### Follow-on #2 (2026-05-05): cascade audit emissions in op-entry/sales-cascade.ts

CRUD emitter sweep landed in 8 commits (T-051a #1 → #8). With CRUD covered, the remaining gap was **auto-cascade events** that fire from `op-entry/sales-cascade.ts` when the last op of a JC closes — these flip SO line + SO header (or JW line + JW header) status via direct SQL, bypassing `service.update*`, so they didn't surface in the audit feed.

**Granularity decision: per-entity rows** (matches the precedent set by `createPurchaseOrderFromPr` which emits PO CREATE + PR PR_CONVERT in one tx).

5 new actions emitted from the cascade:

- `JC_COMPLETE` (entity='JobCard', refId=jc.code) — fires once when the JC reaches `complete` status AND the inner cascade actually closed a line
- `SO_LINE_CLOSED` (entity='SalesOrder', refId=so.code) — detail mentions the JC code: `<so.code> — Line auto-closed (JC <jc.code>)`
- `SO_CLOSED` (entity='SalesOrder', refId=so.code) — fires when the header auto-closes after the last line
- `JW_LINE_CLOSED` (entity='JobWorkOrder', refId=jw.code) — same shape as SO line
- `JW_CLOSED` (entity='JobWorkOrder', refId=jw.code) — same shape as SO header

**Idempotency guard:** JC_COMPLETE is emitted only when `cascadeSo` / `cascadeJw` returned a non-skipped result (i.e. it actually closed a line, not just observed it was already terminal). Re-running `tryCascadeJcComplete` against an already-closed line is a no-op AND emits no audit row. Test asserts this with a direct cascade re-run after the initial `submitOpLog` that drove the close.

**Signature change:** `cascadeSo` and `cascadeJw` now take `jcCode` as their second arg so the emit can include it in the line-close detail. The arg is loaded once in `tryCascadeJcComplete` from the same JC SELECT that already pulled the source link.

**Audit row order on a single complete-cascade flow** (newest first by ts/id desc): OP_COMPLETE → JC_COMPLETE → SO_LINE_CLOSED → SO_CLOSED. Reading top to bottom narrates the chain: operator completed final op → JC complete → line closed → header closed.

3 new tests in `sales-cascade.test.ts` (24 → 27 op-entry tests): SO single-line audit shape, JW path audit shape, idempotent re-run does NOT duplicate JC_COMPLETE. teardownAll wipes activity_log by `refId LIKE 'T033-%'`.

**Final activity-log entity vocabulary:** Item, SalesOrder, JobWorkOrder, JobCard, Op, PurchaseRequest, PurchaseOrder, GoodsReceiptNote, NonConformance.

**Final action vocabulary:** CREATE / EDIT / DELETE (all CRUD modules) + OP_START / OP_STOP / OP_COMPLETE (op-entry) + PR_CONVERT (PO from PR shortcut) + NC_DISPOSE / NC_CLOSE_REWORK (NC dispositions) + JC_COMPLETE / SO_LINE_CLOSED / SO_CLOSED / JW_LINE_CLOSED / JW_CLOSED (cascade).

---
