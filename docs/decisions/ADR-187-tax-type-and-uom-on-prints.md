---
id: ADR-187
topic: 'Invoice and money'
subject: 'Tax type and UOM on prints'
rev: R1
status: Partly replaced
decided: 26-09-2026
replaces:
partly_replaces: ADR-015, ADR-157
replaced_by:
partly_replaced_by: ADR-243, ADR-246, ADR-248
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/purchase-orders/service.ts:542-560; apps/api/src/modules/jw-invoices/service.ts:184-198; apps/web/src/modules/invoices/lib/print.ts:16; apps/web/src/modules/purchase-orders/lib/print-po.ts:43; apps/web/src/modules/jw-invoices/lib/print-jw-invoice.ts:114'
---

> **Partly replaced.** Some of the text below is old. The PO Tax Type is no longer picked by hand, the JW Invoice has no fixed SGST + CGST default, and a blank unit is no longer printed as NOS on invoices and JW DC.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-187: PO Tax Type "None" is NULL; JW Invoice carries a tax type; prints show the real UOM

**Date:** 2026-09-26
**Status:** Accepted (TEST stack)

### Decision

1. A PO's Tax Type is SGST + CGST, IGST or None. None is stored as NULL, never 'none' or ''. The
   form offers one "None" option; on edit it sends `null`, which clears the value. Migration 0147
   folds old 'none' / '' rows into NULL.
2. `jw_invoices.tax_type` (NULL | 'sgst_cgst' | 'igst', migration 0148) is picked on the New JW
   Invoice form (default SGST + CGST). The print splits the stored GST into SGST n/2 + CGST n/2 or
   IGST n. NULL rows (raised before 0148) keep the single "GST @ n%" row. Totals are unchanged.
3. PO, Tax Invoice, JW Invoice and JW DC prints show each line's real UOM (SO line / JWSO line /
   item master), "NOS" only when blank. The Tax Invoice print shows the customer's Client PO No.

---
