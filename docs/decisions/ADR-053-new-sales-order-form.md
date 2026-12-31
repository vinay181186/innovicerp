---
id: ADR-053
topic: 'Sales orders'
subject: 'New Sales Order form'
rev: R1
status: Partly replaced
decided: 28-06-2026
replaces:
partly_replaces: ADR-048
replaced_by:
partly_replaced_by: ADR-238, ADR-245
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/sales-orders/components/sales-order-form.tsx:20-32,678-735; apps/api/src/lib/client-po-unique.ts:1-14'
---

> **Partly replaced.** Some of the text below is old. Client PO No. is now unique per customer inside the SO list only, not across SO and JWSO; status can no longer be chosen on edit.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-053: "+ New SO" brought to 1:1 legacy parity, with 3 deliberate deviations

**Date:** 2026-06-28
**Status:** Accepted

### Context

Live-trial request (Vinay) to map the entire "+ New Sales Order" form against the legacy
HTML (`soHeaderForm` L12183 / `_soLinesHtml` L12158 / `addSO` L12413) and rebuild it
1:1 including all logic. Mapping surfaced parity gaps (plain selects vs. type-to-search,
card line layout vs. table, no PO-doc upload, no duplicate-PO guard, no item-master
enforcement) and three genuine conflicts between the legacy spec and recent product
decisions / existing ADRs, each resolved by the user before building.

### Decision

Rebuilt `sales-order-form.tsx` to mirror the HTML, **no DB/schema change**:

- **Searchable master pickers** — client and per-line Item Code are now server-searched
  `SearchableSelect`s (scales past the old 200-row datalist cap; 1149 items in trial).
- **Inline client quick-add** — "+ New" opens a modal (mirrors legacy `addClientQuick`)
  instead of navigating away; created client is auto-selected.
- **Line items as a table** with per-line Amount, SO totals (subtotal / GST / grand) +
  an "N items / M pcs" count (legacy `_soTotalsHtml` L12366).
- **Client-PO document upload** — captured in the form, uploaded after save against the
  new SO into `file_registry` category `client_po` (legacy post-save upload, `addSO` L12459).
- **Duplicate Client PO No. guard** — `createSalesOrder` rejects a `client_po_no` that
  already exists on another SO **or** JWSO (legacy L12431). App-level (no DB unique index).
- **Item Master required on SO component lines** — the master-only picker + a submit guard
  reject any component line without a master item (legacy `_badIC` L12443). **Supersedes
  ADR-012 #10 for SO component lines** (off-master `itemCodeText` still allowed for
  equipment Part No. and other modules).
- Milestones saved only when `qty > 0` (legacy `_getSoBaseData` L12310).

**Three deliberate deviations from the HTML (user-approved):**

1. **Status** is NOT shown on create (defaults `open`); selectable only on edit.
2. **Cost Center** field removed from the SO form; Finance/SO-costing derives the cost
   centre from the SO No. via `COALESCE(so.cost_center, so.code)`. Legacy `cost_center`
   column retained for legacy rows.
3. **Equipment value** captured as ₹/unit (total = rate × qty), not the legacy absolute
   `SO Total Value`.

### Alternatives Considered

- Restore Status + Cost Center to match HTML exactly — rejected by user (settled product
  decisions; cost centre = SO No.).
- Keep ADR-012 #10 free-text item codes on SO lines — rejected by user (wants Item-Master
  enforcement like legacy); achieved via the picker so off-master is structurally impossible.
- Enforce item-master server-side for all line types — rejected: equipment Part No. is
  legitimately free text in legacy; enforcement is scoped to component lines (client-side
  via picker + submit guard).

### Consequences

- Positive: form matches legacy behaviour + layout; pickers scale; duplicate POs blocked;
  master-only items. Shared/API/web typecheck + lint clean, web build green.
- Negative / Risks: duplicate-PO + item-master checks are app-level (not DB constraints) —
  consistent with the repo's `MAX+1` / app-guard convention. Skipped the cosmetic
  green/amber item-code border cue (the picker shows the resolved item instead).
