---
id: ADR-177
topic: 'Lists and tables'
subject: 'Look of the master lists'
rev: R0
status: Replaced
decided: 22-09-2026
replaces:
partly_replaces:
replaced_by: ADR-199, ADR-200, ADR-295, ADR-296
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/items/components/item-list-columns.tsx:73-145; apps/web/src/modules/items/routes/list.tsx:375,389; apps/web/src/modules/clients/routes/list.tsx:319'
---

> **Replaced.** The text below is old. Do not follow it. Master lists now use the one shared table with Sort & Filter on every column and a row menu for actions, and only the code opens the row; the icon Action column and the no-sort rule are gone.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-177: Every master list is the SO ruled sheet — Sr No first, icon-only Action column, sticky band, no per-column sort

**Date:** 2026-09-22
**Status:** Accepted

### Context

The SO Master list (2026-09-21) settled the list standard: the ruled sheet
(`.innovic-table.tbl-grid` — bold blue column names, gridlines, fixed `%` widths that sum to
100 so nothing scrolls sideways, Sr No first, every cell centred except the name column),
under a sticky header band (title · count · search · filters · + New). Plans, Job Cards, PO,
QC Call Register and Incoming QC already used it. The eleven master lists (Items, Vendors,
Clients, Machines, Operators, Cost Centers, QC Processes, Users, TPI Masters, BOM Master,
Route Cards) were still plain tables, most with clickable column sort and text action
buttons ("View", "Edit", "Del"), some with no sticky band.

### Decision

1. Every master list renders the ruled sheet with the SAME data columns it showed before,
   plus `Sr No` first and `Action` last; `<colgroup>` widths sum to 100; one `COLUMN_COUNT`
   const drives every `colSpan`.
2. The **Action column is icons only** — View `Eye`, Edit `Pencil`, Delete `Trash2` (danger),
   Print `Printer`, each with `title` + `aria-label` naming the action, on one centred row; the
   row itself still opens the detail. The SO and Job Card sheets get the same treatment; the
   JC sub-components (`PrintJcButton`, `ExcelJcButton`, `JcRowWriteActions`) gain an opt-in
   `iconOnly` prop so the card view is unchanged.
3. Per-column sorting is dropped on masters (the sheet has no sortable headers, matching SO).
   On Items / Vendors / Clients that sort was server-side; the lists now come in the API's
   default order.
4. Sticky header band on every master; stat strip kept where the response already carries a
   summary, never counted client-side.
5. Masters that already had a lazy expand row (BOM part list, Route Card op sequence) keep it
   in the sheet's chevron-beside-the-code form — behaviour is never removed by a restyle.

### Consequences

- Positive: one look for every list; item/master codes strong; actions readable on hover;
  no horizontal scroll at any width.
- Negative: no column sort on masters; two e2e checks retired (`Del` → `Delete`, Item sort
  toggles). If sorting is wanted back it returns as a "Sort by" select in the band, not
  clickable headers.
