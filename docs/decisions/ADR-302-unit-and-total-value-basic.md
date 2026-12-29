---
id: ADR-302
topic: 'Invoice and money'
subject: 'Unit and Total Value (Basic)'
rev: R0
status: Latest
decided: 16-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: main/packages/shared/src/lib/line-value.ts:19; main/packages/shared/src/lib/line-value.ts:23; apps/web/src/modules/purchase-orders/lib/print-po.ts:285; apps/web/src/modules/sales-orders/lib/print-order.ts:189'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-302: Unit Value (Basic) and Total Value (Basic) on the SO, JWSO and PO

**Date:** 2026-11-16
**Status:** Accepted (owner "go", 2026-11-16)

### Context

The SO detail line table showed only Rate (₹90,000 for Qty 2); the line's Qty × Rate
appeared only on the edit form and the print, under "Amount". The owner asked for
"Unit Value Basic" and "Total Value Basic", with no duplication, on the SO, JWSO and PO
and their prints. The same Qty × Rate sum was worked out in seven places (two servers,
three forms, the two detail pages' "Value" chips, two prints).

### Decision

- Labels: `Unit Value (Basic)` (the stored rate) and `Total Value (Basic)` (Qty × rate,
  before GST), from `UNIT_VALUE_BASIC_LABEL` / `TOTAL_VALUE_BASIC_LABEL` in
  `packages/shared/src/lib/line-value.ts`.
- One rule: `lineBasicValue(qty, rate)` (paisa) for a line, `linesBasicTotal(lines)` for
  the Subtotal (cancelled lines out; summed then rounded once, exactly as before, so no
  stored PO total moves). Used by `orderTotals` (SO / JWSO), `computePoTotals` (PO), the
  three forms, the detail pages and the prints.
- SO detail: `rate` column renamed (id kept, so saved layouts apply), new `line_value`
  column; a cancelled line reads "—". SO and JWSO "Value" chips now show the server's
  `totals.subtotal` under `Total Value (Basic)`.
- Prints: `SheetPrintModel.moneyHeads` names the two money headings; SO / JWSO
  (`print-order.ts`) and PO (`print-po.ts`) pass the new words; the Tax Invoice and JW
  Invoice pass nothing and keep Rate / Amount.
- Excel import (owner, same day): the SO lines and JW lines templates head the column
  `Unit Value (Basic)`; the parser reads that heading and still reads `Rate`, so sheets
  made before the rename keep working. The list Excel exports have no rate column.
- Not changed: field names in code and the database.

### Alternatives Considered

- Rename the shared print heading for every `po` sheet — rejected: the Tax Invoice and
  JW Invoice are tax documents the owner did not ask to change.
- Rename the Excel `Rate` column outright — rejected: breaks files users already
  upload; both headings are read instead.

### Consequences

- Positive: one place for the line value and its two names; the SO detail shows the
  line's value.
- Negative: the longer headings take two lines on the narrow print columns.
