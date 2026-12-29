---
id: ADR-310
topic: 'Print, PDF and Excel'
subject: 'One Export on every list'
rev: R0
status: Partly replaced
decided: 19-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-336, ADR-361
checked: '29-12-2026, live version 28f13d72: apps/web/src/ui/data/list-export.tsx:14; apps/web/src/ui/data/list-export.guard.test.ts:14; apps/api/src/lib/jc-open-sql.ts:20'
---

> **Partly replaced.** Some of the text below is old. A table filtered in the browser now exports the rows left after its column filters, and Reports page Excel is made and logged in the browser, not on the server.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-310: One Export on every list (Excel, logged)

**Date:** 2026-11-19
**Status:** Accepted (owner decisions 18-11-2026: D1 a, D2 a, D3 log every export, D4 a; two sheets for document lists)

### Context

Only 7 lists had an Export button (SO Master, Production Orders, Customer Dispatch, Op Log, TPI,
QC Call Register, QC History), each hand-made. JWSO Master and most masters had none, and no export
was recorded anywhere.

### Decision

- ONE shared Export in `ListHeader` (`exportSpec` prop; `ui/data/list-export.tsx`,
  `lib/excel-export.ts`). Columns = the user's visible columns in their order (saved layout, or
  the on-screen layout while its save is still pending). Rows = every row matching the list's own
  search / filters / Sort & Filter, read 200 per page, capped at 10,000 with a "first N of M" note.
- Document lists with a per-line endpoint add a second sheet `<Doc> Lines`: fixed line headings,
  every line of exactly the sheet-1 documents (lines read with the status filter only, never the
  search, then kept to sheet-1 docs; read in parallel with sheet 1).
- Anyone who can open the list may export it. No-price users: money columns are left out of both
  sheets (not blanked), as on the price-hidden print.
- Every export writes one Activity Log row: action `EXPORT` ("Exported"), entity `List Export`,
  detail "<List> — N rows / M lines · filters". POST /activity-log/export (204); Reports and Saved
  Reports downloads log server-side. Written only after the file is made; a failed log never stops
  the file. No migration (activity_log.action is plain text).
- The 7 hand-made exports keep their own columns and now also write the log row.
- Guard: `ui/data/list-export.guard.test.ts` fails when a list draws ListHeader without
  exportSpec and is not on its exclusion list (dashboards, Gantt, Trash, Approvals, ZIP dossier).
- File name `<List> YYYY-MM-DD.xlsx` (IST date); the `xlsx` library loads only on click.

### Alternatives Considered

- One server-side export endpoint per list — rejected: ~70 new routes; the list endpoints already
  page and filter (§21.2 reuse).
- Fixed export columns per list — rejected by the owner (D1 a: what you see is what you get).

### Consequences

- Positive: every list exports the same way; every export is traceable.
- Negative: Excel cells carry no alignment (community xlsx build has no styles, §24 gap).
- Risk: the lines sheet's 10,000 cap counts all lines of that status, not only sheet-1 docs.

## ADR-310 addendum: group-heading facts and always-exported columns (Job Queue)

**Date:** 2026-11-23 (owner: "master export missed necessary fields like machine"; plan choices 1a 2a 3b).
Job Queue shows its machine only as the group heading, which is not a column, so the Export had no machine at
all; Actual Machine (a component cell with no `exportValue`) came out blank. Two opt-in fields on
`ListExportSpec`: `groupColumns` (facts drawn outside the columns, written right after the lead block, never on
screen) and `alwaysExport` (column ids written even while hidden in Columns ▾, beside their neighbour). Job Queue
writes `Planned Machine` + `Machine Name` (NAMING.md), always writes the ▸ detail facts (Customer, Priority, Order
Qty, Completed, Actual Machine) — a Job Queue exception to D1 — and Actual Machine as `CNC-01` or
`CNC-01: 5 pcs · CNC-02: 3 pcs`. Machine Load stays out (whole-machine summary). Guard: a list with `groupRow` and
`exportSpec` must give `groupColumns`. Web only, no migration. Other lists' exports unchanged.

## ADR-310 addendum 2: Excel sheet heading + raw-time dates; a Closed Job Card has no pending work

**Date:** 2026-11-24 (owner: Job Queue Excel showed `2026-11-01 05:16:00.515278+00`, no title, only Closed JCs,
"Sr No from 14", POL blanks; decisions 1a + 2a, mockup https://claude.ai/artifact/WnGuPgpUhJ78FBfH6VAMuT).
(1) Every shared Export sheet now starts with a heading: row 1 the list name, row 2
`Exported dd-mm-yyyy hh:mm AM · <filters | ListExportSpec.allLabel> · N rows`, a blank row, then the column
headings (`ExcelSheet.title`, `sheetRows`). The Export date check also reads a raw Postgres `+00` time (made ISO
first, for Safari); Job Queue's server sends ISO. (2) `lib/jc-open-sql.ts` `jcOpenSql`/`jcOpenCond` =
`closed_at IS NULL AND deleted_at IS NULL` is THE rule for "this card's leftover ops are pending work", used by Job
Queue (+▲/▼ clears a Closed card's queue_position so a reopen joins at the back), Machine Loading list + cards,
Production Dashboard in-house counters (Outsource / At Vendor / Running stay physical) + Ready list, Home Ready for
You, Home JC Status (a Closed card with leftovers is neither Open nor Completed; Total unchanged), Stuck dashboard,
WIP by Operation, Affected WIP (WIP part only). "Sr No from 14" was Queue No. behind 13 Closed-card ops. No migration.
