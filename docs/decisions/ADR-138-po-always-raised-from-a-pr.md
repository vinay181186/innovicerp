---
id: ADR-138
topic: 'Purchase'
subject: 'PO always raised from a PR'
rev: R0
status: Partly replaced
decided: 01-09-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-152, ADR-217
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/purchase-order.ts:362-374; apps/web/src/modules/purchase-orders/components/po-form.tsx:542-568; apps/web/src/modules/purchase-orders/routes/list.tsx:365'
---

> **Partly replaced.** Some of the text below is old. One PO can now cover several PRs, one PR can be ordered in parts on several POs, and an NC is also accepted; the form asks for the vendor first, not the PR first.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-138: A Purchase Order is always raised against a Purchase Request ("+ New PO" is PR-first)

**Date:** 2026-09-01
**Status:** Accepted

### Context

Two doors created a PO with different data integrity:

- "+ New PO" (`/purchase-orders/new`) → the multi-line `PurchaseOrderForm` → `POST /purchase-orders` (`createPurchaseOrder`). This path could NOT truly link a PR — its header carries only `prCodeText` (free-text audit note), no `prId` FK. A PO raised here for a PR left the PR `open`/un-converted, so the same PR could be converted again (duplicate PO), `pr.poId` stayed null, and an OSP `jc_op` stayed stuck at `pr_raised`.
- "PO from PR" (`/purchase-orders/from-pr?prId=`) → `createPurchaseOrderFromPr`, which correctly sets `pr_id`, flips the PR to `po_created`, stamps `poId`/`poCreatedAt`, advances the linked `jc_op`, emits `PR_CONVERT`, and re-resolves the item link.

User rule: a PO cannot be created without a PR — the buyer must pick the PR first, then the PO number.

### Decision

The "+ New PO" list button now routes into the PR-first conversion flow (`/purchase-orders/from-pr`, no `prId`). That one route serves both doors:

- **From a PR page** (`?prId=<id>` supplied): the PR is fixed, the picker is hidden — unchanged classic behaviour.
- **From "+ New PO"** (no `prId`): step 1 is a compulsory `<PrPicker>` (searchable, convertible PRs only — `poId===null && status not in {po_created, cancelled}`); once a PR is chosen the same conversion form renders (step 2) with the PR as a changeable first field, then PO No.
  Both submit through the single tested `createPurchaseOrderFromPr` backend, so every PO created through the UI is PR-linked and the PR is locked against a second PO. New component `PrPicker` mirrors `VendorPicker` (own search + list hook over `<SearchableSelect>`). `from-pr` route's `prId` search param is now optional; the form body is extracted into an inner `FromPrForm` (keyed by PR id so a PR change remounts it clean).

### Alternatives Considered

- Add required `prId` to the main `createPurchaseOrder` + a PR picker on the multi-line `PurchaseOrderForm` — rejected for now: larger blast radius (shared schema, backend service + shared linking helper, form prefill/reset, tests) and it duplicates the conversion logic the from-pr path already does correctly. The chosen option reuses tested code with zero backend change.
- Two-screen wizard at `/purchase-orders/new` (pick PR → redirect to from-pr) — rejected: the user wants PR No. then PO No. on one form.

### Consequences

- Positive: the UI can no longer raise a PR-less PO through "+ New PO"; duplicate-PO / orphaned-PR / stuck-OSP gap is closed for this door; one code path and one backend for both doors.
- Negative / not covered: enforcement is UI-only. The `POST /purchase-orders` (`createPurchaseOrder`) endpoint still accepts a PR-less PO and is still reachable (a) by typing `/purchase-orders/new`, and (b) from SO-Status → "🛒 Create PO" (`so-status-detail.tsx`, which passes `soLineId` — a legitimately different, SO-line-driven purchase, not a shop PR). Making PR compulsory for EVERY PO server-side is a deliberate follow-up, not done here.
- The from-pr form is single-line (qty/rate come from the PR estimate, not editable at conversion) — unchanged limitation; multi-PR→one-PO stays the batch flow.
