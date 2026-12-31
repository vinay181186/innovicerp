---
id: ADR-056
topic: 'Job work orders'
subject: 'JWSO header like the SO header'
rev: R0
status: Partly replaced
decided: 14-07-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-102, ADR-110, ADR-227
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/job-work-orders/components/job-work-order-form.tsx:741,1177,1226-1237,1609; packages/shared/src/schemas/job-work-order.ts:254'
---

> **Partly replaced.** Some of the text below is old. JWSO No. is no longer typed, lines must use Item Master items and may carry a BOM, lines have their own Due Date again, and status is read-only.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-056: JWSO create/edit header brought to Sales-Order parity

**Date:** 2026-07-14
**Status:** Accepted

### Context

The "+ New JWSO Order" header lagged the "+ New Sales Order" header: plain
auto-generated JWSO No. (no live check), a native `<select>` client picker capped
at 200 with a navigate-away "+ New", a visible Status dropdown on create, no
GST %/totals, no header-level Due Date, and a plain optional Client PO No. with no
Email Ref option. User asked for the JWSO header to behave exactly like the SO
header.

### Decision

Mirror the SO header on JWSO, minus the fields that don't fit the job-work domain:

- **JWSO No.** → `DocNumberInput type="job_work_order"` (live duplicate/format check
  - prefill). Added `job_work_order` → `IN-JW-#####` to `DOC_NUMBER_FORMATS` +
    `TABLE_NAME` (`job_work_orders`) — no migration; reuses the existing series.
- **Client** → server-searched `SearchableSelect` + inline quick-add modal.
- **GST %** → new `job_work_orders.gst_percent numeric(5,2) NOT NULL DEFAULT 18`
  (migration 0061) + a subtotal / GST / grand totals box under the lines.
- **Header Due Date** → UI-only, applied to every line on save (as SO does); the
  per-line due-date input is removed from the JWSO line card.
- **Client PO No. required OR Email Ref** → on create at least one is required; the
  Email Ref uploads under the existing `email_reference` category (no backend change
  — JWSO documents already reuse `soDocCategorySchema`) and is viewable inline + in
  the JWSO Documents panel.
- **Status** → hidden on create (defaults to `'open'`); still editable on the edit form.

Kept JWSO-specific: the free-text line editor (JWSO does NOT enforce Item Master)
and the Client Material Details block.

### Alternatives Considered

- **Also add Order Type + BOM/equipment branch (full SO parity)** — rejected by the
  user: "no type field in create jwso" and "in jwso we don't create bom". Type/BOM
  don't fit job-work (client supplies material, we bill a processing charge).
- **Add Delivery Schedule / Milestones** — deferred: not a header field, needs a new
  `job_work_order_milestones` table.
- **`gst_percent` as a UI-only field (no column)** — rejected: SO persists it; parity
  means the JWSO remembers its GST % on reopen.
- **`gstPercent` with `.default(18)` in the create schema** — rejected: the inferred
  output type then makes it required and breaks 13 direct-construction service tests.
  Used `.optional()` + service/DB default 18 instead (identical behaviour).

### Consequences

- Positive: one consistent order-header UX; JWSOs now show priced totals; stronger
  proof-of-order (PO No. or email) on create.
- Negative: JWSO lines lose their independent per-line due dates (collapse to the
  header Due Date on save, same trade-off SO made).
- Risks: `0061_jw_gst_percent.sql` is **deploy-blocking** — the JWSO service selects
  `gst_percent`; must be applied before/with the code deploy or every JWSO read 500s.
