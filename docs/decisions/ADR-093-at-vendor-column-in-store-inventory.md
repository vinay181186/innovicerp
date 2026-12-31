---
id: ADR-093
topic: 'Store and stock'
subject: 'At Vendor column in Store Inventory'
rev: R0
status: Latest
decided: 03-08-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/store-inventory/list.ts:219-235; apps/web/src/modules/store-inventory/components/store-inventory-columns.tsx:228-243'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-093: Store/Inventory gains an "At Vendor" column

**Date:** 2026-08-03
**Status:** Accepted

### Context

ADR-067 made OSP send stock-neutral and put "material at the vendor" in
`v_osp_wip`, not the ledger. That is correct accounting, but the Store screen
(`store-inventory/service.ts`) only ever selected in_stock / min_qty / on_po_qty /
mfg_pending_qty — three of the four terms in ADR-067's own identity
(Ordered = In-store + At-vendor + On-PO + Dispatched).

With no BOM the pieces at the vendor carry the same item code as the pieces on the
shelf, so the omission is invisible: LEVER CATCH RAMMER read `in stock 5 · on PO 15`
while 5 more sat at VND-004 on IN-DC-00004. That row is what prompted the
"why does stock still show 5?" investigation — the number was right, the screen just
could not say where the material was.

Compounding it, `on_po_qty` blends two different meanings: genuinely inbound
purchases (IN-PO-00004, 10 pcs from VND-005) and the shop's own pieces returning on
a job-work PO (IN-PO-00008, 5 pcs). Left as-is for now; the At-Vendor column gives
the missing signal without changing an existing number's definition.

### Decision

Add `atVendorQty` to `storeInventoryRowSchema` and a matching `at_vendor` CTE
(`SUM(v_osp_wip.at_vendor_qty)` grouped by item, company-scoped) to the Store
rollup query, surfaced as an "At Vendor" column between On PO and Mfg Pending,
coloured `--orange` with a hover title. Read-only and additive — no ledger,
filter, summary-tile or write path changes.

Verified against live data: the one item with material out now reads
`in stock 5 · at vendor 5 · on PO 15`.

### Alternatives Considered

- Net at-vendor _into_ in_stock — rejected: in_stock must stay the shelf count and
  the ledger's balance; conflating them re-creates the ambiguity ADR-067 removed.
- Split `on_po_qty` into purchase vs job-work in the same change — deferred: it
  redefines an existing displayed number, so it wants its own decision.

### Consequences

- Positive: the storekeeper can see that 5 pcs are out at a vendor and will return.
- Negative: one more CTE per Store list query; `v_osp_wip` is document-derived, so
  the cost scales with jc_ops rather than items.
- Note: `atVendorQty` is NOT part of in_stock and must not be summed into the
  totalStockPieces tile (left untouched deliberately).
