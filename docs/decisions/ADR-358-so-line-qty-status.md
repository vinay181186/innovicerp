---
id: ADR-358
topic: 'Reports'
subject: 'SO Line / Qty Status'
rev: R0
status: Latest
decided: 25-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/so-line-status.ts:107; apps/api/src/modules/so-jwso-status/snapshot-job.ts:97; apps/api/src/modules/so-line-status/routes.ts:8'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-358: Reports › SO Line / Qty Status (owner 2026-12-25)

**Date:** 2026-12-25
**Status:** Accepted

### Context

The owner wants the JWSO Line / Qty Status report (ADR-333, ADR-356) for Sales Orders, as a separate report.

### Decision

1. One new Reports page, `SO Line / Qty Status`, with the same days page and one-day page. The JWSO report does
   not change. Own menu entry and own row in Access Control.
2. One rule set. An SO line is read as a JWSO line that needs no customer RM (`soAsLineRow`), so Stage,
   quantities, New / Duplicate, % Summary and every figure come from the JWSO rules. Both reports share one screen.
3. No Customer RM block: an SO has no Party GRN.
4. Level: one SO line. Left out: draft, cancelled and deleted SOs, cancelled and deleted lines. Closed SOs stay.
   Dispatch Qty = the line's dispatched qty.
5. An equipment line counts sets (ADR-221): Plan Qty as on the SO Sales Report; JC Qty and Completed Qty by the
   least covered made part of the BOM, planned or not. A made part with no Job Card gives 0 sets, so one finished
   part never makes the line Fully Completed. Once the machine has a Job Card of its own, only that one counts.
   A short-closed line owes what was completed or dispatched.
6. Saved copy per day in `so_line_status_snapshots` (0284), written by the ADR-325 timer in its own savepoint. Past
   days start on release day: no rebuild of older days (owner, option A).

### Consequences

- New / Duplicate counts SO lines only. An Item + Rev pending on an SO and on a JWSO is New on both reports, so
  the two must not be added together.
- An equipment line counts as one Route Card line even when several of its parts have no Route Card, and a part is not
  matched with the same item on an ordinary SO line.
- A bought SO line is not handled: with a plan it reads RC Pending and never reaches a Job Card stage; with only its
  own purchase request it reads Not Planned. No live SO line is a bought item today (checked 2026-12-25).
