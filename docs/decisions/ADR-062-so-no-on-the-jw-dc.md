---
id: ADR-062
topic: 'Delivery Challan and GRN'
subject: 'SO No. on the JW DC'
rev: R0
status: Latest
decided: 20-07-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/jw-dc/service.ts:284,527; apps/web/src/modules/jw-dc/components/outward-columns.tsx:56; apps/web/src/modules/jw-dc/routes/detail.tsx:278'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-062: Show the Sales Order on the JW Outward DC (OSP returnable gate pass)

**Date:** 2026-07-20
**Status:** Accepted

### Context

The JW Outward DC (OSP returnable gate pass) had no SO column/field at all — the user
expected to see which Sales Order the outsourced parts belong to. The SO is not stored on
jw_dc_outward; it is reachable through the JWPO: jw_dc_outward.purchase_order_id →
purchase_orders → purchase_order_lines.source_so_line_id → sales_order_lines →
sales_orders. The OSP cascade (osp-cascade.ts) stamps the JWPO line's source_so_line_id
from the JC's sourceSoLineId, so the link is reliable — and null when the JC originated
from a JWSO rather than an SO (no SO to show).

### Decision

Add a resolved `soCode` to the JW Outward register list and detail. Both reads resolve it
via a LATERAL/aggregate over the JWPO's lines (string_agg DISTINCT so.code — a JWPO can in
principle span more than one SO). Add `soCode` to jwDcOutwardListItemSchema (detail extends
it), add an "SO" column to the outward register (between JWPO and Vendor) and an "SO" field
to the detail grid, each rendering `soCode ?? '—'`.

### Alternatives Considered

- **Resolve via the JC-op path (source_jc_op_id → jc → sourceSoLineId)** — unnecessary: the
  OSP cascade already copies the JC's SO line straight onto the PO line, so the direct
  source_so_line_id path is both simpler and what the data carries.
- **Denormalize an so_code onto jw_dc_outward at create** — rejected: read-side resolution
  needs no migration/backfill and can't go stale.

### Consequences

- Positive: the JW Outward DC list and detail now show the real SO; a JWSO-sourced outward
  correctly shows "—" (there is no SO). No schema/data change.
- Negative: one LATERAL subquery per outward row on the list read (bounded by page size,
  indexed FKs).
- Note: Inward DC not touched (user asked for Outward). Verified by shared+api+web
  typecheck and api+web lint.
