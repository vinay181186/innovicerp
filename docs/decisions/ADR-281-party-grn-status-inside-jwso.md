---
id: ADR-281
topic: 'Planning'
subject: 'Party GRN Status inside JWSO'
rev: R2
status: Latest
decided: 06-11-2026
replaces:
partly_replaces: ADR-279
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/so-planning/components/planning-line-columns.tsx:282; apps/web/src/modules/so-planning/components/line-list-columns.tsx:244'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-281: Party GRN Status also on the lines inside a JWSO

**Date:** 2026-11-06. **Owner decided:** a planner inside a JWSO must see whether Party GRN is done for each line. Supersedes the "First list only" point of ADR-279.

**Decisions:**

- **One field.** `partyGrnStatus` moves into `planningLineSchema`, so the first list and the order's lines carry the same field. `partyGrnStatusByLine` (`job-work-orders/customer-rm.ts`) is the one read both use; a line it does not return, and every SO line, reads —.
- **One column.** `party-grn-status-column.tsx` serves both tables. The first list adds its server Sort & Filter on top.
- **Width.** On a JWSO order Plan Status, Party GRN Status and Plans are pinned, as on the first list; other columns leave first. A user's saved layout still gets the new column, pinned (`use-table-layout` `normalize`). An SO order shows no column.
- **Accepted limit.** SO and JWSO orders share one table key. Hiding the column on a JWSO and then changing columns on an SO order brings it back. Harmless, so not built around.

**Refresh:** same as ADR-279; a JWSO edit now refreshes Planning on the same PC too. An edit approved from Approvals reaches Planning through the 60-second poll.

**No migration.**
