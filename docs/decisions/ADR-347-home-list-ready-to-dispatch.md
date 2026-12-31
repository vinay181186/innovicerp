---
id: ADR-347
topic: 'Dispatch'
subject: 'Home list: ready to dispatch'
rev: R0
status: Latest
decided: 23-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/dashboard/checks/ready-dispatch.ts:43; apps/api/src/modules/dashboard/checks/sales.ts:130'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-347: Home shows Sales what is in stock and still to dispatch (owner 2026-12-23)

**Date:** 2026-12-23
**Status:** Accepted (owner chose the title and approved the plan).

### Context

Sales could see what is late, but not what can go out today. On live, finished JWSO and SO pieces sat in
stock with nothing on Home to say so.

### Decision

- New first list in Home › Sales & CRM: **Ready in stock – pending dispatch** (`sales_ready_dispatch`), one
  row per SO / JWSO line, with **Ready Qty**. The number opens New Dispatch (SO) or New JW Return (JWSO)
  for someone with that right, else the order.
- Ready Qty = the line's own booking, then the item's free stock, up to the qty still owed. A JWSO line is
  also held to produced − returned, the JW Return rule (`jw-returns/produced-sql.ts`, now one shared piece).
- Pieces wanted by several lines go to the earliest Due Date first, so a piece is never listed twice. An
  assembly JWSO line draws its components from the same pool, each from its BOM line's Drawing Rev.
- Every order status but Draft / Cancelled counts: a Closed order is produced, not shipped. Cancelled,
  short-closed and deleted lines are left out.
- Not added to the menu number: the delivery lists already count these lines while the order is open.

### Alternatives Considered

- Also listing pieces made but not in stock (Production Order not closed): rejected. A dispatch would be
  refused; "Production Orders ready to close" (ADR-342) already shows them to Production.

### Consequences

- New Dispatch shows the same free pieces on each line that wants them; this list gives them to one line.
- The delivery lists read open orders only, so a late line on a Closed order shows here but in no menu
  number. Open point for the owner: let "Overdue deliveries" include Closed orders.
- Goods sent without a dispatch / JW Return entry keep showing here until the entry is made.
