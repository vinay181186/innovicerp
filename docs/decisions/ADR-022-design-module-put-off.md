---
id: ADR-022
topic: 'Planning'
subject: 'Design module put off'
rev: R0
status: Replaced
decided: 06-05-2026
replaces:
partly_replaces:
replaced_by: ADR-028
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/schema.ts:6315; apps/web/src/components/shared/nav-sections.ts:215'
---

> **Replaced.** The text below is old. Do not follow it. The Design module was built: projects, issues, work log and tracker are in the menu.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-022: Phase 8 design tracker (T-046) deferred — all 8 source collections doc_missing

**Date:** 2026-05-06
**Status:** Accepted

### Context

T-046 was framed in the Phase 8 backlog as "Design tracker (consolidate 7 collections → 4 tables)." Real-data inspection of the Run 1 export contradicts that:

- **All 8 design collections are `doc_missing`** (zero rows ever written by the legacy app):
  - `designProjects`, `designTasks`, `designIssues`, `designWorkLog`, `designDCRs`, `designDCNs` (System v2 — project-task-issue tree with change-control, legacy HTML L7531–L7651, projects numbered `DP-NNNN`)
  - `designTracker`, `designTimeLog` (System v1 — flat per-SO tracker used by `_canStartProductionForSO` gate, legacy HTML L7485–L7486, designs numbered `DSN-NNNN`)
- The TASKS.md framing of "7 collections" undercounted by 1 — the export actually has 8 design collections across two parallel systems, neither of which legacy users ever populated.

So the migration scope of T-046 is: **zero rows to migrate, two competing legacy specs, no UX requirements driving which to pick.** Same shape as ADR-016 §"Alternatives Considered → A" (the rejected `qc_inspections` design-in-a-vacuum plan) and ADR-017 §1 (dispatchLog + JW DC + 5 other doc_missing carve-outs).

### Decision

1. **Defer T-046 entirely.** No migration, no schema, no api/web module. T-046 row in Phase 8 backlog flipped to `[-] Deferred per ADR-022`. Phase 8 backlog comment notes the doc_missing rationale.
2. **Apply the ADR-016 / ADR-017 precedent uniformly:** doc_missing collections are not resurrected from legacy code in a vacuum. When design tracking becomes a real workflow need, the schema gets designed fresh against the UX requirements at that time — pick System v1, v2, or a hybrid based on what actual designers need, not what legacy happens to have coded.
3. **MIGRATION-LOG entry** records all 8 design collections as `NOT MIGRATED (per ADR-022)` with rationale, mirroring the qcAssignments / qcDocUploads / dispatchLog entries from ADR-016 / ADR-017.
4. **Forward-looking note (not part of this decision but flagged for the user):** T-047 (CRM: `leads`, `communications`, `crmReminders`), T-048 (`toolIssues`, `storeIssues`, `partyMaterials`, `partyGrn`), T-049 (`capaRecords`), T-050 (`printTemplates`, `printTemplateRevisions`) — confirmed doc_missing on inspection of the same Run 1 export. The same defer-or-pivot question applies to each. Decisions on those tasks should be resolved separately, but the precedent set here makes deferral the path of least resistance unless UX requirements have arrived.

### Alternatives Considered

- **A — Build legacy v2 only (`designProjects` + 5 children → 4 tables), skip v1.** Rejected: still designing in a vacuum since v2 was never used either; the moment a real designer wants to use it, requirements may differ. Same pitfall ADR-016 §"Alternatives Considered → A" rejected for `qc_inspections`.
- **B — Build both v1 and v2.** Rejected: largest scope, lowest payoff. v1 is essentially obsolete in legacy and would only carry a mini-feature (per-SO design gate) that doesn't justify a separate migration path.
- **C — Build the schema now but skip the web module.** Rejected: still ships dead tables with unknown long-term shape; a future workflow-driven design would have to ALTER those tables anyway.

### Consequences

- **Positive:** Avoids sinking a session into 4-table design + tests + UI for a module with zero real-world usage. Phase 8 backlog shrinks meaningfully if the same logic propagates. Establishes a clear test (doc_missing → defer until UX) for the remaining Phase 8 tasks.
- **Negative:** Phase 8's title in CLAUDE.md ("Peripheral modules") becomes mostly aspirational rather than executable — `activity_log` (T-051 + T-051a) may end up the only Phase 8 module that ships under this rule.
- **Risks:** The legacy spec source survives in `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` and `migration/export/design*.json`. If a future design module is built from scratch, the legacy code is available as design inspiration — not as a binding spec.

---
