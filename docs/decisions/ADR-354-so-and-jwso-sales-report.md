---
id: ADR-354
topic: 'Reports'
subject: 'SO and JWSO Sales Report'
rev: R0
status: Latest
decided: 25-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/sales-report/figures.ts:5; packages/shared/src/schemas/sales-report.ts:184; packages/shared/src/schemas/sales-report.ts:153'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-354: SO Sales Report and JWSO Sales Report (owner 2026-12-25)

**Date:** 2026-12-25
**Status:** Accepted

### Context

The owner wants to see which order lines are planned to finish this week, next week, this month or next
month, with their value, how much is closed into stock and how late they are. No report listed order lines
by planned end date.

### Decision

1. Two Reports pages, `SO Sales Report` and `JWSO Sales Report`, on one screen component and one read
   (`GET /sales-report?kind=`). Each has its own menu entry and its own row in Access Control.
2. Level: one order line. Left out: draft orders, cancelled, deleted, short closed and fully delivered lines. A JWSO line
   whose status is Closed stays: closed means production finished, not delivered.
3. Current Week / Month = everything planned to finish up to this Saturday / month end, older lines
   included. Next Week / Month = its own dates, which the user can change. A week runs Sunday to Saturday.
   `No Planned Date` = open lines nobody has dated.
4. Planned End Date = the latest among the line's live plans. Plan Qty = the qty of the line's own live
   plans; PRO Closed Qty = credited qty of its live Production Orders. Pending Qty = Plan Qty − PRO Closed
   Qty. Total Price = Order Qty × Unit Price. Overdue Days run from the Planned End Date
   (owner, same day; first built from the Customer Delivery Date).
   An equipment line counts sets: the least covered PLANNED part decides (SO-441: 114). This is not
   Planning's sets figure, which stays 0 until every BOM part has a plan, customer raw material included;
   that would show Pending 0 on pieces still to be made. Bought parts get no Production Order, so they do
   not count in PRO Closed Qty, and closed parts never make an equipment line Fully Closed. An assembly
   line counts its own plans only (ADR-221).
5. The page opens on `Open + No PRO`, earliest Planned End Date first. A Planned End Date after the
   Customer Delivery Date is red (bold in print).
6. With / Without Price hides the two price columns on screen, print and Excel. The price follows the
   See ₹ right of the order page (so_create / jw_create); without it the server sends no price.

### Consequences

- No migration. The report sheet gains a right-aligned money column (`right`).
- Delivered qty is dispatched_qty (SO) / returned_qty (JWSO). Goods sent without a Dispatch or JW Return
  entry stay on the report.
- Plans and JWSO tables are not live tables: the page reads again on every open; a change made elsewhere
  while it is open shows on Refresh or focus.
- A bought item on an SO line gets no Production Order, so it stays Pending until dispatched. No live SO
  line is a bought item today (checked 2026-12-25).
