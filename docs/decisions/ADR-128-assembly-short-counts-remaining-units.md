---
id: ADR-128
topic: 'BOM'
subject: 'Assembly Short counts remaining units'
rev: R0
status: Partly replaced
decided: 16-08-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-193
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/assembly/service.ts:16-19,383-386'
---

> **Partly replaced.** Some of the text below is old. Short still counts only the units left to build, but it is now compared with parts issued to the SO, not with store stock, and the typed override no longer reduces it.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-128: Assembly Tracker "Short" measures the remaining balance, not the full order

**Date:** 2026-08-16
**Status:** Accepted

### Context

On the Assembly Tracker detail page the **Short** column read
`shortfall = max(0, totalNeed − finalReady)` where `totalNeed = qtyPerSet ×
orderQty` (the whole order) and stock is live. Assembling a unit debits its
components from stock (ADR-115), so as units were built the Short value _climbed_
by the amount already consumed and never fell — a component with exactly enough
stock for the last remaining unit could still show a large "shortage". Users read
this as "the Short column isn't updating / is wrong".

### Decision

Compute `shortfall` against the units STILL to build:
`remainingNeed = qtyPerSet × (unitsRequired − assembledQty)`;
`shortfall = max(0, remainingNeed − min(max(stock, override), remainingNeed))`.
Only the `shortfall` field changed; `totalNeed`, `autoReadyQty`, `finalReadyQty`,
`enoughForUnits`, component `status`, and the `canAssemble`/rollup all keep their
full-order semantics (they answer "can the whole order be built"). The assembled-
units read was moved above the component loop so `assembledQty` is in scope.

### Alternatives Considered

- Redefine `totalNeed` itself to the remaining balance — rejected: it also feeds
  the Need column, `enoughForUnits`, `status`, and `canAssemble`, which are
  legitimately full-order measures. Changing it would shift all of them.
- Add a second "Short (remaining)" column beside the existing one — rejected:
  two shortage columns is more confusing than one that means what users expect.

### Consequences

- Positive: Short now aligns with the "In Assembly" column (`qtyPerSet ×
remainingUnits`) and drops to 0 once stock covers what's left. Scope is one
  field, isolated to `assembly/service.ts`; the only consumer is the assembly
  detail Short column.
- Negative / Risk: the Short number no longer answers "is the entire order
  covered" — that question is still answered by the component `status` badge and
  the CAN ASSEMBLE / BALANCE rollup tiles, so nothing is lost, just relocated.
- No schema change. Existing service tests assert `totalNeed`/`autoReadyQty`/
  `finalReadyQty`/`enoughForUnits`/`status` (untouched) and do not assert
  `shortfall`, so they stay green.
