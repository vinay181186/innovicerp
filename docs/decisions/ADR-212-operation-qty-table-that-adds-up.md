---
id: ADR-212
topic: 'Job Card'
subject: 'Operation qty table that adds up'
rev: R3
status: Partly replaced
decided: 03-10-2026
replaces: ADR-071
partly_replaces: ADR-073, ADR-114
replaced_by:
partly_replaced_by: ADR-276
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/job-cards/components/jc-ops-table.tsx:150-190; apps/web/src/modules/job-cards/components/jc-ops-qty-cells.tsx:105-126; apps/api/src/modules/flow-views/service.ts:11, 118'
---

> **Partly replaced.** Some of the text below is old. Sent no longer mixes first lots and returns: Sent, Received, Returned to Vendor, Re-received and At Vendor are separate columns.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-212: Op Qty Flow — reconciled row per op (Deviated / Reworked / Rejected), Passed On removed

**Date:** 2026-10-03
**Status:** Accepted (owner approved mock-up JC-Detail-Mockup-v2, actual data of PROD IN-JC-26-00001)

### Context

On IN-JC-26-00001 Op 40 the table read "Sent 30 · Accepted 30 · Rejected 5": the 5 pieces deviated at incoming
QC were re-sent to the vendor (NC-00001, IN-DC-00002/R1) and came back good, but the re-sent lot was not in
"Sent", the rework was invisible, and "Rejected" looked final while it was only the inspection result.

### Decision

- Columns: Op · Operation · Input │ Done · Accepted │ Deviated (NC) · Reworked · Rejected │ Pending │ Sent ·
  Received · At Vendor │ Check · Op Status, with vertical separators and a group band ("At this operation",
  "With vendor (outsource)"). Passed On removed (Accepted is what moves on).
- Deviated = failed inspection → NC (production + QC + incoming-QC rejects); Reworked = Σ NC cleared_qty;
  Rejected = FINAL NC decision (v_jc_op_status op_loss rule). Sent = DC + return-to-vendor re-sent; Received
  = all GRN receipts incl. re-received lots.
- Server computes Check: Input = Accepted + Rejected + Deviated still open (minus pieces back at the vendor
  on an open return-to-vendor NC) + At vendor + In QC + Pending; `unaccountedQty` 0 = ✓. Screen only shows it.
- DataTable gains an optional `headGroups` band (opt-in; other tables unchanged).
