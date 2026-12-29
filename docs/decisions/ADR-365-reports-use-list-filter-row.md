---
id: ADR-365
topic: 'Reports'
subject: 'Reports use list filter row'
rev: R0
status: Latest
decided: 28-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/ui/data/ReportShell.tsx:26; apps/web/src/ui/layout/ListHeader.tsx:32; apps/api/src/modules/reports/definitions/op-qty-status.ts:38'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-365: Reports use the same search / filter row as the lists (owner 2026-12-28)

**Date:** 2026-12-28
**Status:** Accepted

### Context

The Reports page had its own filter bar: a caption above every box, no SO / JWSO dropdown, and a Clear
that came and went. JC Operation Qty Status had five text boxes, and an item typed as shown (CODE/REV)
found nothing, because only the code was searched.

### Decision

1. The row is one shared component, `ListFilterBar` (`ui/layout`). `ListHeader` and every report use it.
2. On a report each text box has a × outside it that clears only that box. A dropdown names itself
   ("Stage: All"). Clear is always there. Date boxes keep a caption, to tell From and To apart.
3. JC Operation Qty Status has Search, SO / JWSO, OSP / In-house and Stage. Search covers SO No.,
   internal SO No., POL, item code with Rev, item name, JC No., operation and vendor / machine; every
   word typed must be in the row.
4. Drawing Rev Traceability and Multi-Level Plan — To Raise pick the SO from the shared dropdown. An
   order is matched on its exact code or internal SO No.; part of a number finds nothing.
5. The 10 report pages outside `/reports/<name>` use the same row through `ReportShell`: Daily Production
   Report, Pending SO Value, SO Cycle Time, Stock Valuation, SO / JWSO Status, the JWSO and SO Line / Qty
   Status, Customer JWSO Status, the SO and JWSO Sales Report. The last six keep their captions and
   button groups. The search box with its × is the shared `ClearableSearch`.
6. Clear returns a page to its opening view. A one-day page keeps its date; Customer JWSO Status keeps
   its View.

### Consequences

- No quantity, column or permission changes. No migration.
- An old link to JC Operation Qty Status with `so`, `item`, `jc`, `operation` or `party` opens
  unfiltered.
