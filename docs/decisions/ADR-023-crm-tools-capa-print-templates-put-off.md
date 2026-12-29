---
id: ADR-023
topic: 'Planning'
subject: 'CRM, tools, CAPA, print templates put off'
rev: R0
status: Replaced
decided: 06-05-2026
replaces:
partly_replaces:
replaced_by: ADR-028
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/schema.ts:8048; apps/api/src/db/schema.ts:4572; apps/api/src/db/schema.ts:8419'
---

> **Replaced.** The text below is old. Do not follow it. Tool issue, store issue, customer material, CAPA and print templates were all built. CRM leads and reminders were not.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-023: Phase 8 peripheral modules T-047 / T-048 / T-049 / T-050 deferred — all source collections doc_missing (extends ADR-022)

**Date:** 2026-05-06
**Status:** Accepted

### Context

ADR-022 (same day) deferred T-046 design tracker after confirming all 8 source collections were doc_missing. ADR-022 §4 flagged that the remaining Phase 8 backlog items (T-047, T-048, T-049, T-050) were also doc_missing on inspection of the same Run 1 export and that "the same defer-or-pivot question applies to each."

Real-data inspection confirms:

- **T-047 (CRM):** `leads`, `communications`, `crmReminders` — all 3 doc_missing
- **T-048 (shop-floor / party):** `toolIssues`, `storeIssues`, `partyMaterials`, `partyGrn` — all 4 doc_missing. 3 of these (`storeIssues`, `partyMaterials`, `partyGrn`) were already explicitly carved out by ADR-017 §1 alongside the dispatch / OSP / JW DC collections; only `toolIssues` is a new carve-out under this ADR.
- **T-049:** `capaRecords` — doc_missing. ADR-017 already mentioned the legacy `_createCAPAFromNC` cascade is absent from the data even though referenced in legacy code.
- **T-050 (print):** `printTemplates`, `printTemplateRevisions` — both doc_missing.

User agreed 2026-05-06 to apply the ADR-016 / ADR-017 / ADR-022 precedent uniformly: doc_missing modules wait for real workflow UX requirements before schema design starts.

### Decision

1. **Defer T-047, T-048, T-049, T-050 in one batch.** No migration, no schema, no api/web modules for any. All 4 rows in Phase 8 backlog flip to `[-] Deferred per ADR-023`.
2. **Apply ADR-022's "designed fresh against UX" rule** to each module when it eventually becomes a real workflow need. Legacy HTML survives in `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` as design inspiration; legacy export JSONs (all empty per Run 1) survive in `migration/export/`.
3. **Phase 8 outcome under the uniform doc_missing-defer rule:** `activity_log` (T-051 + T-051a) is the only Phase 8 module that ships. Everything else either already shipped under a different phase (`dashboardConfig` partially folded into T-041c / T-043 dashboard tiles), remains blocked on external infra (`alertConfig` → T-041d needs BullMQ + Redis + Resend), or stays deferred (this ADR + ADR-022).
4. **MIGRATION-LOG entries** added for the 7 newly-carved-out collections in this ADR. The 3 already in ADR-017 (`storeIssues`, `partyMaterials`, `partyGrn`) don't need second entries — their existing carve-out stands and is reaffirmed here under the broader policy.

### Alternatives Considered

For each task individually, the same options ADR-022 considered apply: build from legacy code in a vacuum (rejected — no usage data), build a partial schema (rejected — would ALTER once UX arrives), or build the full module with full UI (rejected — designs in a vacuum). The case-by-case rationale collapses to the same precedent.

One option specific to this ADR (not in ADR-022):

- **Build print templates (T-050) anyway** because legacy HTML has actual JS code for templating. Rejected: the legacy print template editor is the WYSIWYG layer; the persisted `printTemplates` + `printTemplateRevisions` collections are doc_missing, meaning no users ever defined custom templates. The default-template renderer pattern shipped in T-045 (Excel export from saved-reports) covers the print-export need for Phase 9 without resurrecting the editor.

### Consequences

- **Positive:** Phase 8 backlog collapses cleanly. Attention pivots to Phase 9 final cutover work, which IS executable today (monitoring setup, runbook expansion, backup verify, etc.). Establishes a uniform project policy via the ADR-016 / -017 / -022 / -023 chain — future doc_missing surprises now have a clear default response.
- **Negative:** When CRM / CAPA / tool tracking / print templates eventually become real needs, schema design starts from scratch — no migration scaffolding exists as a starting point.
- **Risks:** None substantive. Reversible: any ADR can be superseded if real UX requirements arrive and warrant a different approach.

---
