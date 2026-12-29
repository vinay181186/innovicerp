---
id: ADR-336
topic: 'Print, PDF and Excel'
subject: 'Files write what table shows'
rev: R1
status: Partly replaced
decided: 15-12-2026
replaces:
partly_replaces: ADR-310, ADR-333
replaced_by:
partly_replaced_by: ADR-339
checked: '29-12-2026, live version 28f13d72: apps/web/src/ui/data/table-view.ts:23; apps/web/src/ui/data/table-view.guard.test.ts:16'
---

> **Partly replaced.** Some of the text below is old. JWSO Line / Qty Status no longer keeps the 5-sheet server Excel on its days page; that file is now made from the screen.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-336: Print, PDF and Excel write what the table shows

**Date:** 2026-12-15
**Status:** Accepted (owner-approved plan, 15-12-2026)

### Context

The ▾ column filters (ADR-200) of a browser-filtered table live inside `<DataTable>`. A page that
prints or exports its own `rows` therefore writes rows the user filtered out. Owner, JWSO Line /
Qty Status: one customer ticked, screen 36 of 173 lines, PDF and Excel had all 173. The same fault
was on SO / JWSO Status (day), Drawing Rev Fix List, QC Documents SO Status, Team Day Logs, Pending
Entries and a person's Day Log.

### Decision

- **One source:** `viewRef` (`useTableView`, `ui/data/table-view.ts`). The table fills it with the
  rows on screen (filtered, in shown order) and the filters in words. Buttons read it at the click.
  `ListExportSpec.viewRef` does the same for the shared Export (ADR-310) beside `rows`.
- The sheet says which filter was used. A total is summed from the rows written.
- `toolbarTitleOf(shown)` for titles that count rows; `sortFilterScope` keeps the filters when only
  the day in the address changes (both by-day reports).
- A tick filter kept across days that leaves only a few values out is stored as "all but these"
  (`not`), so a customer who first appears on another day is not hidden. Ticking a few = only those.
- JWSO Line / Qty Status day page: PDF and Excel hold the visible columns (Columns ▾). Excel there
  is one sheet built in the browser; the 5-sheet file (ADR-333) stays on the days page.
- Print: opt-in `data-landscape` + `SHEET_LANDSCAPE_STYLE` (A4 on its side) for wide tables.
- Every downloaded PDF drew its text low and cut off: Tailwind's block `img` broke html2canvas's
  baseline measure. `downloadHtmlPdf` now sets it inline while it draws.
- **Guard:** `table-view.guard.test.ts` fails when a page has an export button and a
  browser-filtered table without `viewRef`.

### Exceptions

- Daily Report prints the whole day; a person's Day Log PRINT is the whole-day record (ADR-288).
- Pending Entries: the file has one row per person + date, for the people shown.

### Alternatives Considered

- Lift the filter state to each page — rejected: every page would repeat the filter logic.
- Filter the 5-sheet Excel on the server — rejected: its day figures describe whole days.

### Consequences

- A filter on one of these pages now also limits its file; Clear filters gives every row again.

---
