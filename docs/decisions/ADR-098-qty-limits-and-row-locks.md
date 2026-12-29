---
id: ADR-098
topic: 'Saving safely'
subject: 'Qty limits and row locks'
rev: R0
status: Partly replaced
decided: 04-08-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-107, ADR-180
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/plans/service.ts:780-957; apps/api/src/modules/customer-dispatches/service.ts:685-688,1216-1219,1289-1306; apps/api/src/modules/jw-dc/service.ts:1053,1109; apps/api/src/modules/op-entry/service.ts:1092'
---

> **Partly replaced.** Some of the text below is old. The limits and locks remain, but a BOM part has its own plan limit (ADR-107) and dispatch is now measured on booked plus free stock instead of produced qty (ADR-180).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-098: Phase-A guard rails — over-plan/over-ship caps, on-hand floors, concurrency locks

**Date:** 2026-08-04
**Status:** Accepted

### Context

Verification audit confirmed several qty-conservation holes were still live:
over-planning and over-dispatch had no server cap; customer-dispatch and the
jw-dc outward path could drive on-hand negative; concurrent op logs / dispatches
could both pass a read-then-write check and over-commit. These are the quick,
no-migration "Phase A" guard rails.

### Decision

Pure-code guards (no schema change):

- **Over-plan cap** (`plans/service.ts`): new `assertPlanQtyWithinRemaining`,
  called in `createPlan` + `updatePlan`. Reads authoritative `order_qty` from
  the SO/JW line and sums non-cancelled sibling plans; rejects planQty beyond
  remaining. Also confirms the line exists in-company.
- **Over-ship cap** (`customer-dispatches/service.ts`): `availableQty` capped at
  `min(ready, orderQty) - dispatched` so over-production can't ship past order.
- **Dispatch on-hand floor** (`customer-dispatches/service.ts moveDispatchStock`):
  reject when `qty > on_hand` (was silently going negative).
- **JW-DC outward on-hand floor** (`jw-dc/service.ts`): lock the items row +
  reject when `sentQty > on_hand` (was clamping the snapshot while the trigger
  drove the real balance negative).
- **Concurrency locks**: `SELECT ... FOR UPDATE` on the jc_ops row in
  `submitOpLog` + `submitQcLog` (over-production race); `FOR UPDATE` on the SO
  lines in `createDispatch` before the availability read (double-dispatch race).

### Deferred (not in Phase A)

- The store_transactions insert RLS-role fix (#6 second half) needs a DB
  migration and the audit found the policy may not be enforced at runtime
  (pooled connection role). Moved to Phase D with the other migrations.

### Consequences

- Positive: closes over-plan, over-ship, negative-stock (dispatch + jw_out), and
  the two read-then-write races — all without a migration.
- Verified: `pnpm --filter api typecheck` + `lint` clean. Not run against the
  test suite (hits prod DB, per standing constraint).
- Note: over-plan cap now rejects direct API attempts to plan/dispatch beyond
  order qty — a behavior change for any caller that relied on the old freedom.
