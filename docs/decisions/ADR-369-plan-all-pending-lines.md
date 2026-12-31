---
id: ADR-369
topic: 'Planning'
subject: 'Plan all pending lines of an order in one save'
rev: R0
status: Latest
decided: 31-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: 'Live since 31-12-2026 03:21 PM, version 7dd52ead'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-369: Plan all pending lines of one order in one save (owner 2026-12-31)

**Date:** 2026-12-31

### Context

Every order line was planned alone. SO-571 has 78 lines with one Due Date, so 78 boxes to fill.
The server could already save many Plans together (BOM Planning), but a refusal named only the first bad line, and the screen did not know which lines would be refused.

### Decision

- The Planning page of one order has a **Plan All Pending** button for users with the Entry right. It opens one box with every line that still has qty to plan.
- One order at a time (owner).
- Planned Start, Planned End, Customer Dispatch Date and Remarks are typed once. The Customer Dispatch Date fills every line and can be changed on a line (owner).
- Each line is filled with its full To Plan qty. Stock is shown and not taken off (owner).
- Planned End Date starts blank: a date filled in by the system would show the lines as overdue in the Sales Report.
- A line the server would refuse is shown with its reason and is not planned. The others are saved.
- One Plan per line, all saved or none. A refusal names every refused line.
- A missing or unapproved Route Card is shown and does not stop the Plan.

### Consequences

- No migration, no new qty or status rule. The same checks as a single Plan run for each line.
- The single Plan box is unchanged: it still takes free stock off its suggested qty.
- Cancelling many Plans, making PROs for many Plans and moving the date on many Plans are still one by one.
