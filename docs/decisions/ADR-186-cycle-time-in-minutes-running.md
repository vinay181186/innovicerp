---
id: ADR-186
topic: 'Machines and operation entry'
subject: 'Cycle time in minutes; Running'
rev: R1
status: Latest
decided: 26-09-2026
replaces:
partly_replaces: ADR-029, ADR-150
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/job-cards/lib/jc-op-labels.ts:18-22; apps/web/src/modules/route-cards/components/rc-form-ops.tsx:91; apps/api/src/modules/jc-ops/service.ts:129; apps/web/src/ui/core/StatusBadge.tsx:103, 280'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-186: Cycle time is minutes per piece; "Running" means a machine is on it now

**Date:** 2026-09-26
**Status:** Accepted (TEST stack)

### Context

`cycle_time_min` on route card ops, plan ops and job card ops was labelled "Cycle Time (h)" on the
Route Card and Plan screens, but "(min)" on the Job Card, the QC Process Master and every
calculation (machine loading, job queue, production dashboard, SO costing) divided it by 60. ADR-029
#2 and ISSUE-011 called it hours; ADR-089 called it minutes. Separately, the op status
`in_progress` (some qty done, no open machine session) and `running` (open session) both read as
"under way" in the same colour.

### Decision

1. `cycle_time_min` is **minutes per piece** everywhere. Every entry and display label reads
   "Cycle Time (min)". The only hours shown are derived (JC Ops list cycle, "Pending Hrs").
   No stored value or formula changed. Supersedes ADR-029 #2 and ISSUE-011's hours note.
2. Op status words: `running` = "Running" (green) only while a machine session is open;
   `in_progress` = "Partly Completed" (amber). Job Card / SO / task "In Progress" is unchanged.
3. Plan, Production Order, Job Card and Op badges use one colour per state: open / pending grey or
   blue, under way amber, finished green, stopped red or grey.

### Consequence

Values typed into the Route Card / Plan "hrs" box before this, and rows migrated from legacy, are
hours read as minutes (loading and cost 60× too low for those rows). Audit PROD with a read-only
query before any ×60 correction; no data was changed.
