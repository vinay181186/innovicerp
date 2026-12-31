---
id: ADR-373
topic: 'Planning'
subject: 'Cancel many Plans of an order in one save'
rev: R0
status: Latest
decided: 31-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: 'Live since 31-12-2026 07:43 PM, version 60d28f46'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-373: Cancel many Plans of one order in one save (owner 2026-12-31)

**Date:** 2026-12-31

### Context

Plan All Pending (ADR-369) can make 77 Plans in one save. Taking them back meant 77 cancels, one by one. On the live records every Plan cancel so far was asked and approved by the same person.
A PRO could also still be made from a Plan while its cancel waited for approval, against the rule of ADR-235.

### Decision

- The Planning page of one order has a **Cancel Plans** button for users with both Edit and Approve on Planning (owner). Others cancel one Plan at a time and wait for approval, as before.
- One order at a time, not on the Plans list (owner).
- The box lists every live Plan of the order. Nothing is ticked at first; one tick marks all (owner). A Plan that cannot be cancelled is shown with its reason.
- One reason for all. Each Plan still gets its own cancel request and its own Activity Log entry.
- All or none (owner): if one ticked Plan is refused, nothing is cancelled and every refused Plan is named.
- A Plan whose qty changed while the box was open is refused, and the box shows the new qty.
- One save takes at most 200 Plans.
- Home shows one message for the whole group, not one for each Plan (owner).
- A Plan on a line closed short can be cancelled; its qty does not go back to To Plan.
- Stock booked for the order lines stays booked.
- No PRO can be made from a Plan while its cancel waits for approval.

### Consequences

- No migration. The cancel of one Plan and the cancel of many run the same code and the same checks.
- Making PROs for many Plans and moving the date on many Plans are still one by one.
