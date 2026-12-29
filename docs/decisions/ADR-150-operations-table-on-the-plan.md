---
id: ADR-150
topic: 'Planning'
subject: 'Operations table on the Plan'
rev: R0
status: Partly replaced
decided: 07-09-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-170, ADR-186
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/so-planning/components/edit-plan-modal.tsx:940-960,1004,1177; apps/api/src/modules/plans/service.ts:1523'
---

> **Partly replaced.** Some of the text below is old. A new Plan has no operations table, because operations come from the Route Card; the table is left only for old Plans, and Cycle Time is in minutes, not hours.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-150: The plan routing row leads with the Machine Group, and an OSP step stops pretending it has a cycle time

**Date:** 2026-09-07
**Status:** Accepted

### Context

The Edit Plan modal's Operations Routing table asked its questions in an order nobody works in. It opened onto a Machine box listing every machine in the works with nothing to narrow it — tolerable at 5 machines, useless as the master grows. An outsourced step scattered its answers: the OSP badge on the left, the vendor tucked into the far-right Outsource column beside a ₹/pc rate, and a blank dash where the cycle time went. A QC step showed the same blank dash under Machine.

Migration 0116 had just delivered the Machine Group master (VMC, CNC, Lathe), which is the word the shop floor actually uses for a family of machines, so the narrowing device now existed.

### Decision

One column order for all three kinds of step:

    #  |  GROUP  |  MACHINE / VENDOR  |  OPERATION  |  CYCLE (H)  |  OSP  |  x

The leftmost data cell always answers "what kind of step is this" — a machine group, the OSP badge, or the QC badge. The cell beside it always answers "who does it" — a machine, or a vendor. That is why the vendor moved out of the Outsource column: it was the same question asked in a different place.

`CYCLE (H)` reads **NA** on an outsourced step, and `MACHINE / VENDOR` reads NA on a QC step. A dash reads as a value nobody filled in; NA says the field does not apply.

The group narrows the Machine picker but is never compulsory — blank still offers every machine.

The ₹/pc rate is removed from the OSP column. Rates are agreed on the purchase side, not while planning a route.

### Alternatives Considered

- **Store the group on `plan_ops`** — rejected for now. It is a migration and a contract change to hold a value that is fully derivable from the machine. Recorded as a known consequence instead (below).
- **Make the group compulsory before the machine unlocks** — rejected. It would force an answer on a planner who already knows the machine code they want.
- **Filter the machines endpoint by group server-side** — rejected. `/machines` has no such filter and adding one is an API + shared-contract change for a list that is 200 rows at its cap; the browser narrows the rows the hook already returned.
- **Drop the rate column as well as the box** — rejected. The column is harmless, `buildPayload` still carries whatever the plan was loaded with, and removing it would blank stored values for the sake of tidiness.

### Consequences

- Positive: the row is entered in the order a planner thinks — kind of step, who does it, what it is, how long.
- Positive: the OSP vendor is now read back through its actual foreign key. It was matched on code text over a fetched page of 50 against a production master of **758 vendors**, so the saved vendor resolved perhaps one time in fifteen; the box showed the right words while the control underneath held null.
- **Negative, and worth knowing:** the group is display-only. `plan_ops` has no `machine_group_id`, so it is recovered from the machine master each time the modal opens. Re-group a machine in Machine Master and old plans will show its new group. Storing it properly is a migration and its own decision.
- Negative: a machine outside the fetched page leaves the Group box blank. Deliberate — the op keeps its machine, because a group we cannot display must never cost the user the machine that IS on the op. The same reasoning stops a group change clearing a machine it cannot prove is a mismatch.
- Removing the rate box was checked against live data first: `outsource_cost` is 0 on **every** `plan_ops` row in both databases (68 production, 2 test), so nothing on screen was carrying information.
- Not addressed: the Full Outsource and Direct Purchase vendor pickers in the same modal have the same code-text weakness. They store a code snapshot rather than an id, so the fix is a different shape.
- Depends on migration 0116, applied to the test database. Shipped to the **test** stack only; production has neither the master nor these screens.
