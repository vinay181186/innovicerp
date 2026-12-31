---
id: ADR-342
topic: 'Production Order'
subject: 'What can be closed now'
rev: R4
status: Latest
decided: 21-12-2026
replaces:
partly_replaces: ADR-182
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/enums/production-order-status.ts:56; apps/api/src/modules/dashboard/checks/production.ts:227'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-342: A Production Order shows what can be closed now (owner 2026-12-21)

**Date:** 2026-12-21
**Status:** Accepted (owner approved the plan).

### Context

Users could not tell from the Production Orders list which orders had finished pieces to close. The
qty column was headed `Completed`, which is a Job Card status word, and the detail page's `Pending`
read as "still to be made" although it also counts finished pieces that nobody has closed.

### Decision

- **Names:** `Completed` / `JC Finished` → `JC Finished Qty`; `Pending` → `Pending to Close`, on the
  PRO list, detail, edit, Close screen, export, print and report.
- **`JC Finish Status`** (new, list + filter) compares qty only: 0 = Not Finished, below PRO Qty =
  Partly Finished, PRO Qty or more = Fully Finished. JC Status is unchanged.
- **`Available to Close`** (new on the list) = JC Finished Qty − Stock Received; 0 once the order is
  Closed, Short Closed or Cancelled.
- **One rule:** both live in `@innovic/shared` `production-order-status.ts`; the SQL twins for sort,
  filter and the Home check are in `production-orders/close-progress.ts`.
- **Home › Production check `prod_pro_close`** "Production Orders ready to close": running orders with
  Available to Close above 0. The number opens that exact order, not the Close screen by plan, because
  one plan can have several orders. A check may now name its own Qty / Status headings.
  Not added to the Production menu badge (`prod_due_week` counts the same orders).

### Consequences

- The system can say when a qty is ready to close, not when to Short Close: only the user knows whether
  the balance will still be made.
- Display only: no migration, and Close / Finish Short / Short Close are unchanged. Rollback = revert.

---
