---
id: ADR-072
topic: 'Outsourcing (OSP)'
subject: 'At Vendor qty on the Job Card'
rev: R0
status: Partly replaced
decided: 23-07-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-117, ADR-166, ADR-276
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/migrations/0196_qc_op_available.sql:261; apps/web/src/modules/job-cards/components/jc-ops-table.tsx:180; apps/web/src/modules/job-cards/components/jc-ops-qty-cells.tsx:108-114'
---

> **Partly replaced.** Some of the text below is old. The column stays, but pieces returned to the vendor for rework are now counted too.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-072: Show "At Vendor" qty on the Job Card op table

**Date:** 2026-07-23
**Status:** Accepted

### Context

After ADR-071 the outsource op showed Order/Completed/Pending only, so an outsource op's Pending
(34 for IN-JC-26-00023) hid that 10 were physically at the vendor in process and 24 not yet sent.
User wanted the at-vendor portion visible on the JC.

### Decision

Add `at_vendor_qty` (= outsource_sent_qty − received, floored at 0; 0 for non-outsource) to
`v_jc_op_status` (migration 0069) — mirrors v_osp_wip. Surface it through op-entry `listJcOps`
(`atVendorQty`) + the shared `jcOpEnrichedSchema`, and add an "At Vendor" column to the JC Status op
table (outsource ops show the number, others "—"). So an outsource row reads
Order 34 · Completed 0 · Pending 34 · At Vendor 10 (Pending = At-Vendor + Not-Sent).

### Consequences

- Positive: the in-process-at-vendor qty is visible per op on the JC. Verified: IN-JC-26-00023 → 10;
  process ops → 0.
- Note: 0069 appends the column at the END of the view — CREATE OR REPLACE VIEW rejects
  mid-list/reordered columns (first attempt failed with checkViewColumns). The view must be applied
  to prod BEFORE the API deploys (the API selects the new column). Verified by workspace typecheck +
  web/api lint.
