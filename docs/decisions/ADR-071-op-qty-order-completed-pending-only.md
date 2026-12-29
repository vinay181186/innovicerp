---
id: ADR-071
topic: 'Job Card'
subject: 'Op qty: Order, Completed, Pending only'
rev: R0
status: Replaced
decided: 23-07-2026
replaces:
partly_replaces:
replaced_by: ADR-212, ADR-276
partly_replaced_by: ADR-090, ADR-111
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/job-cards/components/jc-ops-table.tsx:150-188; apps/web/src/modules/job-cards/components/jc-ops-qty-cells.tsx:43-60; apps/web/src/modules/jc-ops/components/jc-ops-columns.tsx:248-283; apps/web/src/modules/op-entry/components/jc-ops-table.tsx:127-133'
---

> **Replaced.** The text below is old. Do not follow it. The three-column table is gone; the Job Card shows the full qty flow, and Pending is counted from what reached the operation, not from Order Qty.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-071: Canonical Job Card op-quantity columns — Order Qty / Completed Qty / Pending Qty

**Date:** 2026-07-23
**Status:** Accepted

### Context

The JC Status op table showed five overlapping quantity-ish columns (Order, In[put], Done, Avail,
Progress %). "Avail" was mislabelled (it meant remaining balance, not machine-availability) and
"Input" (qty handed from the previous op) read as jargon and looked redundant on single-op JCs
(Order 34 / Input 34). User: "we just need order qty, completed qty and pending qty; everything
else is confusing."

### Decision

Canonicalise every op-quantity display to three columns: **Order Qty · Completed Qty · Pending Qty**,
where Completed = the op's done qty (QC → accepted; process/outsource → completed_qty, which for
outsource is accepted-back per 0068) and **Pending = Order − Completed**. Applied to the JC Status
op table (`jc-status-content.tsx` — dropped In + Progress, colSpan 13→11, removed the now-unused
`barColor`), the JC-Ops board (`jc-ops/routes/list.tsx` — dropped In; kept the per-op remaining
value for Pending to avoid a QC-accepted data gap in that query; kept Pend Hrs), and the op-entry
compact table (`jc-ops-table.tsx`). Display-only — no API/view/gate changes.

### Consequences

- Positive: op tables read Order → Completed → Pending, consistent with the JC summary cards and the
  OSP At-Vendor register. IN-JC-26-00023 → 34 / 0 / 34; IN-JC-26-00020 → 60 / 30 / 30.
- Negative: none functional. Regression-checked: op-entry gates, the Create-PR modal default
  (`row.available`) and costing all read API fields, not the removed columns; typecheck + lint green.
- Follow-up option: the JC-Ops board's Pending for QC ops is input-based (no qcAccepted in that
  query) — add qc_accepted_qty there if full order-based canon is wanted on the board too.
