---
id: ADR-075
topic: 'Quality'
subject: 'QC Dashboard and QC History off the menu'
rev: R2
status: Partly replaced
decided: 23-07-2026
replaces:
partly_replaces: ADR-031
replaced_by:
partly_replaced_by: ADR-169
checked: '29-12-2026, live version 28f13d72: apps/web/src/components/shared/nav-sections.ts:245-256; apps/web/src/modules/qc-call-register/components/qc-call-register-header.tsx:190; no qc-dashboard route in apps/web/src'
---

> **Partly replaced.** Some of the text below is old. QC Dashboard is now removed completely (its address no longer opens), and the link to QC History has a new name and place.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-075: Consolidate redundant QC pages — drop QC Dashboard + QC History from nav

**Date:** 2026-07-23
**Status:** Accepted

### Context

A QC page audit found 12 QC pages, all nav-linked, with three redundancy groups reading the same
data: (A) QC History is a read-only subset of QC Call Register (same /qc-history endpoint; its
pending rows link into the Call Register, the only page with the accept/reject write form);
(B) QC Dashboard's three panels are each reproduced by a QC Command Center tab (Command is a strict
superset with FPY/Rework/assign); (C) Incoming QC's queue duplicates the Call Register (its Inspect
already links out).

### Decision

Phase 1 — remove QC Dashboard and QC History from the sidebar (Quality section). Routes stay
registered (no 404; bookmarks/deep-links keep working). Preserve capability: add a
"📊 History & Export" link on the QC Call Register header → /qc-history (keeps History's date
filters + Excel export one click away); QC Dashboard's content is fully covered by QC Command
Center, so the home-alerts QC deep-link (home-alerts.tsx DEPT_NAV) is repointed
/qc-dashboard → /qc-command. Incoming QC left as-is for now (unique pipeline metrics; action
already links to the Call Register). Sidebar reordered: entry/action pages first
(Call Register, Command Center, Incoming QC, TPI), then SO QC Status, QC Documents, NC, CAPA.

### Consequences

- Positive: two redundant top-level QC pages removed from nav with zero capability loss; no route
  deletion, so fully reversible and no broken deep-links. Web typecheck + lint green.
- Follow-up (not done): optionally demote Incoming QC to a metrics-only view, fold History's
  export directly into the Call Register, and eventually retire the two unlinked routes.
