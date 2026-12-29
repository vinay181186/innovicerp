---
id: ADR-246
topic: 'Purchase'
subject: 'PO GST split and vendor GSTIN'
rev: R3
status: Latest
decided: 21-10-2026
replaces:
partly_replaces: ADR-015, ADR-187, ADR-189
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/purchase-orders/service.ts:545; apps/api/src/modules/purchase-orders/service.ts:2323; apps/api/src/modules/vendors/service.ts:313'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-246: PO GST split by vendor State, one GST %, round-off; vendor GSTIN compulsory; Vendor Address

**Date:** 2026-10-21
**Status:** Accepted (owner approved 2026-10-21; decisions 1-3 = recommendations)

### Context

The PO form only SUGGESTED SGST + CGST / IGST from the vendor and let the
buyer override it; the server never checked. Three free % boxes accepted
CGST 9 + SGST 5. No round-off. PR has no GST (Est. Cost only) — unchanged.

### Decision

1. One "GST %" (SO_GST_PERCENTS) on the PO form; the SERVER decides the tax
   type from the vendor's State / GSTIN vs ours (`decideVendorTax`,
   apps/api/src/lib/order-totals.ts) and stores the split itself
   (`splitGstPercent`: CGST = half, SGST = rest; or IGST) in the existing
   sgst/cgst/igst_pct columns. Browser taxType is ignored. Unknown State warns.
2. Stored totals via `computeGstTotals`: tax_amount = GST, total_amount =
   Grand Total rounded to the rupee (decision 1). All four save paths:
   create, update, from PR, from PR batch. The auto zero-value OSP/RTV JW PO
   is untouched.
3. Nothing changes on a PO unless a user changes what drives it: on edit the
   tax type / % / totals are recomputed ONLY when the GST %, the vendor or the
   lines change, never on a locked PO. A remarks-only edit, or a later
   vendor-master State change, never moves a saved PO.
4. Detail / save responses return `totals` from the STORED figures
   (`poTotalsFromStored`), so detail = list = reports = approval for old and
   new POs; an old PO with mixed % gets totals = null and prints its stored
   rows as before.
5. Vendor GSTIN compulsory exactly like customers (ADR-244, decision 3),
   sharing `applyCustomerGstRules` / `customerBlockingIssues` /
   `partyGstinRuleApplies`; web rule helpers in settings/master-rules-ui.
6. Read-only "Vendor Address" next to Vendor on the PO form.
7. Approval limit unchanged: it compares Σ qty × rate (before tax).

### Consequences

- New POs carry a Round-off line; old POs keep their stored totals.
- Open: the api test harness global-setup sweep fails on TEST data
  (route_cards → T-prefixed items FK), so api tests could not be run.
