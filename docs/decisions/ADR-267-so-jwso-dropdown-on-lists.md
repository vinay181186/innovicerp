---
id: ADR-267
topic: 'Lists and tables'
subject: 'SO / JWSO dropdown on lists'
rev: R1
status: Latest
decided: 04-11-2026
replaces:
partly_replaces: ADR-061
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/order-options/service.ts:2; apps/api/src/modules/order-options/routes.ts:1; apps/web/src/modules/order-options/components/order-sf-filter.tsx:1; apps/api/src/modules/job-cards/sf-columns.ts:30'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-267: One SO / JWSO dropdown beside the list search (owner 2026-11-04)

**Date:** 2026-11-04
**Status:** Accepted. Batch 1 built: SO Master, Job Cards, Production Orders, QC Documents (Dossier, SO Status, Register). Batches 2-5 follow.

### Context

The owner wants one dropdown beside the search box on every list tied to an SO: find an order by SO No., Internal SO No., Client PO No. or customer, pick it, see only that order. Mockup approved in Claude Design. Row: `IN-SO-00009 · SO-100 — Customer`, Client PO searchable but not shown; × outside the box, light red with a black ×.

### Decision

- The pick is one exact `values` filter on the list's existing Sort & Filter state (ADR-200), so table, count, paging, Clear and export follow with no per-endpoint parameter and no migration.
- `GET /order-options` (one module, replaces `GET /qc-documents/dossier/orders`) is login-only by owner decision: the dropdown sits on many departments' pages, and a page-gated list would read as "No matches" (ADR-237). It exposes numbers, customer and Client PO to every login of the company.
- Job Cards, Production Orders and the QC Register get an `orderCode` filter field: `sourceCode` adds `/lineNo`, a plan's snapshot can be blank, and a JWSO upload leaves `so_code_text` blank. It reads the live order first and the snapshot only as a fallback (§18).
- Closed and cancelled orders are listed on list filters; the QC Dossier picker keeps leaving cancelled out. Each list keeps its own pick. Op Entry and the 16 unclear screens are left out.
- `SearchableSelect`: ↑ ↓ scrolls the highlighted row into view (keyboard only).
- Rollout: where JWSO rows showed a blank SO No. (Machine Loading, OSP at Vendor, QC History, QC Call Register, Purchase Requests, Stock Ledger) `soCode` now reads the SO, else the JWSO, through `lib/order-code.ts`; the cell, filter and search use the same value. Plans and NC Register get `orderCode` because their column prints a snapshot.
- One dropdown per screen: it replaces the old SO box on Customer Dispatches and Supply Chain Pending. CAPA gets none, because its SO No. is typed free text that an exact pick would miss. Supply Chain Purchase Summary gets none, because it holds only line 1's SO.
- Exception to no per-endpoint parameter: Job Queue, QC Center, TPI and Daily Report have no Sort & Filter state, so each takes an optional exact `orderCode`. Open Job Cards reads `sf` for this one field and keeps its browser column menus.

### Alternatives Considered

- A new `orderId` query parameter on every list endpoint: rejected, about 50 endpoints changed for what the filter already does (§21).
- Reusing `/day-logs/order-options`: rejected, open orders only, no Client PO search, needs Day Log write.

### Consequences

- Positive: one filter per list. Where the column prints a different value (Job Cards, Production Orders, QC Register) a pick replaces that column's ▾ filter, so the two never combine into an empty list.
- Negative: users without JWSO rights can see JWSO numbers and customers in this dropdown.
- Risk: a list whose map lacks the field answers 400, so a list is wired only once its field exists (§20.5).
