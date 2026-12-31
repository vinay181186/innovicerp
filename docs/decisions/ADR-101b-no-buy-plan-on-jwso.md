---
id: ADR-101b
topic: 'Planning'
subject: 'No Buy plan on JWSO'
rev: R2
status: Latest
decided: 04-08-2026
replaces:
partly_replaces: ADR-055
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/plans/service.ts:1164-1168,1512-1516'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-101: Direct Purchase disabled for JWSO plans (UI + server)

**Date:** 2026-08-04
**Status:** Accepted

### Context

Direct Purchase = buy the finished item outright; meaningless for job-work,
where the client owns the job and supplies material. The plan-edit modal still
offered it for JWSO plans and there was no server guard.

### Decision

- Web `edit-plan-modal.tsx`: hide the Direct Purchase tab when `plan.jwLineId`
  is set (`isJw`).
- API `plans/service.ts`: `createPlan` + `updatePlan` reject
  `planType='direct_purchase'` when a `jwLineId` is present.

### Consequences

- JWSO plans can only be Manufacture / Full Outsource (+ Assembly). SO plans
  keep all types. Verified: api+web typecheck + lint clean.
