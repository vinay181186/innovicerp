---
id: ADR-243
topic: 'Invoice and money'
subject: 'GST split and round-off on orders'
rev: R2
status: Partly replaced
decided: 21-10-2026
replaces:
partly_replaces: ADR-187, ADR-239
replaced_by:
partly_replaced_by: ADR-248
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/order-totals.ts:125; packages/shared/src/lib/gst-totals.ts:38; apps/api/src/modules/sales-orders/service.ts:2171'
---

> **Partly replaced.** Some of the text below is old. Round-off now also applies to the Tax Invoice and JW Invoice, and the split is fixed once an invoice exists (owner 03-12-2026, live code, no decision written).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-243: SO / JWSO GST split (SGST + CGST or IGST) and round-off

**Date:** 2026-10-21
**Status:** Accepted (owner approved 2026-10-17; decisions 2026-10-21)

### Context

The Sales Order and the Job Work Sales Order showed one "GST x%" line. The
customer's State was never looked at, nothing was rounded to the rupee, the
JWSO had no server total at all (only the browser summed it, cancelled lines
included), and the JW Invoice print split CGST / SGST the opposite way to the
Tax Invoice.

### Decision

1. ONE money roll-up, `computeGstTotals` (packages/shared/src/lib/gst-totals.ts),
   in whole paise: GST = Subtotal × GST% rounded to paise; CGST = GST/2
   rounded (the odd paisa), SGST = the rest — the GST Sales Register and JW
   Invoice print split; IGST = all of it; Round-off = Grand
   Total to the nearest rupee, 0.50 up, shown as its own line.
2. The tax type comes from the existing Place-of-Supply rule
   (`taxTypeForSupply`): customer State Code, else its GSTIN prefix, vs the
   company's GSTIN; SEZ / Overseas → IGST. Nothing hard-codes Gujarat.
3. Migration 0212 adds `tax_type` + `place_of_supply` to `sales_orders` and
   `job_work_orders`. The SERVER sets them on every save
   (apps/api/src/lib/order-totals.ts `decideOrderTax`); the browser never
   sends them. Unknown State only WARNS on an order (owner decision 3), it
   never refuses. No backfill: an order not saved since 0212 works its split
   out live on read.
4. SO and JWSO detail return `totals` (soTotalsSchema) from `orderTotals`;
   forms, detail pages and prints show the same figures.
5. Round-off on the Tax Invoice / JW Invoice: NOT in this change (owner
   decision 1 — later; it changes the stored amount due).

### Consequences

- An old order shows the new split as soon as it is opened; it is saved on
  the next edit.
- Editing a customer's State later does not change a saved order until that
  order is saved again (owner decision 2). A change of tax type / Place of
  Supply on save is written to the order's History.
- Open: the Tax Invoice print/detail (invoices/lib/gst-split.ts) still gives
  the odd paisa to SGST and rounds in floats — align it in the invoice
  round-off step. A legacy order (tax_type NULL) costs 2 extra reads per
  detail load until it is saved.
