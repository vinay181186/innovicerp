---
id: ADR-339
topic: 'Print, PDF and Excel'
subject: 'Report Excel looks like screen'
rev: R2
status: Latest
decided: 17-12-2026
replaces:
partly_replaces: ADR-333, ADR-336
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/customer-jwso-status/lib/excel.ts:1; apps/web/src/modules/jwso-line-status/lib/excel.ts:2; apps/api/src/modules/jwso-line-status/routes.ts:8'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-339: Excel that looks like the screen — one shared piece, first on Customer JWSO Status (owner 2026-12-17)

**Date:** 2026-12-17
**Status:** Accepted (owner approved the sample files). On Customer JWSO Status (ADR-337).

### Context

The Excel of Customer JWSO Status held three plain sheets with other columns than the screen.
The owner wants the file to be the table he sees: same columns, order, colours and words.

### Decision

- **`ui/data/excel-look.ts`** draws a sheet from the screen's OWN `DataTable` columns, so the
  file cannot drift from the screen. `exportLook(fileName, [lookSheet(table), …])`; one
  `lookSheet` per sheet. `ui/data/excel-cell-look.ts` reads a cell's words and colours from
  what its column draws. Colours come from the theme tokens, never a hex in code.
- A page gives: its columns in the user's order without the hidden ones
  (`visibleColumnIds` + `exportLayoutInputs`), the rows on screen (`useTableView`), and its
  filters in words. Optional: the band, the rows opened under a row (an Excel + / − group, open
  as on screen), a dark line after a group, the looks of the page's own cell classes.
- No band on screen = no band row; no column `total` = no Total row.
- Numbers, dates stay real numbers and dates (Indian commas, dd-mm-yyyy).
- ExcelJS (already used by the API) is now also a web dependency, loaded on the first click only.
- The server file `GET /customer-jwso-status/export.xlsx` is removed; the page logs the EXPORT
  itself (ADR-310).
- A list that is exported, edited and imported back keeps the plain file (`writeWorkbook`).
- Also on JWSO Line / Qty Status (owner 17-12-2026): the one-day page, and the days page — one
  sheet per table picked, or the two % Summary panels. Its 5-sheet server file (ADR-333), with the
  Lines and About sheets, and `GET /jwso-line-status/export.xlsx` are removed.

### Consequences

- Not the ERP fonts (they are not on every PC): Calibri and Consolas. Detail rows share the main
  table's column widths. Created On shows the date only.
- No migration. Rollback = revert the commit.

---
