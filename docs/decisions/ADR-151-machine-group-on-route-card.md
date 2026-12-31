---
id: ADR-151
topic: 'Route Card'
subject: 'Machine Group on Route Card'
rev: R0
status: Partly replaced
decided: 07-09-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/route-cards/service.ts:638,717; apps/web/src/modules/route-cards/components/route-card-ops-table.tsx:30-32,78-79'
---

> **Partly replaced.** Some of the text below is old. The group is no longer small text inside the machine cell; it has its own Group column, with a QC or OSP badge for those operations. Live code, no decision written.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-151: A route card operation names the machine group it runs on

**Date:** 2026-09-07
**Status:** Accepted

### Context

The Route Card detail screen's Operation Sequence table names the individual machine and nothing else, so reading a card means recognising codes. `CTM-01` and `VTIL-1` say nothing about what kind of step they are unless you already know the shop.

### Decision

`machineGroupCode` joins onto each operation and renders as a third, smallest line inside the existing machine chip. Smallest and muted on purpose — the machine code stays the thing the eye lands on; the group is context, not the identity of the step.

Server side it is a second `leftJoin` on the ops query that already left-joins machines, selected straight off `machine_groups.code`, which IS the group master's one user-facing value.

### Alternatives Considered

- **Replace the machine name with the group** — rejected. Both are wanted; the name is what confirms you have the right machine.
- **Resolve the group in the browser from the machines list** — rejected. The detail query already joins machines for this exact cell; a second join is cheaper and cannot go stale against a partially-fetched list.
- **Add it to the ops read inside `replaceRouteCardOps`** — rejected. That path feeds the revision-history snapshot and the auto-written "what changed" note. Widening it would change what is stored in history and make old and new revision rows compare unequal, for no gain.

### Consequences

- Positive: a route card reads as a sequence of operations rather than a list of machine codes.
- `leftJoin` twice over, never inner: an op with no machine, and a machine filed under no group, must both still come back. They land as null, which is what `routeCardOpSchema` declares, and null draws nothing at all — no dash, no empty line, no change in row height.
- Shown on in-house operations only. The group hangs off the machine, so an OSP step (which carries a vendor) and a QC step (which carries neither) have none.
- Negative: display only. The route card stores the machine; the group is whatever that machine belongs to now, so re-grouping a machine changes what old cards read. That is right here — a route card names a machine, not a family.
- Added to the route card DETAIL projection only, the single place in the API that builds a `RouteCardOp`.
