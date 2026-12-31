---
id: ADR-261
topic: 'Lists and tables'
subject: 'Fixed first columns on lists'
rev: R3
status: Partly replaced
decided: 31-10-2026
replaces:
partly_replaces: ADR-209
replaced_by:
partly_replaced_by: ADR-286, ADR-295, ADR-303, ADR-306
checked: '29-12-2026, live version 28f13d72: apps/web/src/ui/data/lead-columns.tsx:158; apps/web/src/ui/data/lead-columns.guard.test.ts:100; apps/web/src/ui/data/lead-columns.tsx:25'
---

> **Partly replaced.** Some of the text below is old. The order is now Sr No, own number, Created On, SO No., POL, Item Code, Item Name; the Internal SO No. and Created Time columns are gone, and document lists show one row per document.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-261: Fixed lead columns on every SO-linked list

**Date:** 2026-10-31
**Status:** Accepted (owner)

### Context

The 2026-10-31 audit (about 150 tables) found that no SO-linked list opened with the same
columns. SO No., POL, Created On or Item Code were missing on many pages, and SO No. often
came after Item Name. The Columns ▾ engine locked only column 0, put a newly added column
at the END of every saved layout, and re-showed a hidden column at the end.

### Decision

- Every SO-linked list opens with six columns, in this order: **SO No. · Internal SO No. ·
  POL · Created On · Item Code (CODE/REV in the cell) · Item Name**. Every other column,
  including the page's own number (JC No., PO No. …) and Sr No, comes after Item Name.
- They are built only by `leadColumns()` (`apps/web/src/ui/data/lead-columns.tsx`, flag
  `lead: true`). The table engine locks the block: it cannot be moved, hidden, pinned or
  crossed, and it never drops off screen. A new column lands in its code position after
  Item Name. A re-shown column returns to its own slot.
- There is no separate Drawing Rev column. JWSO-only lists show JWSO No. and no Internal
  SO No. column.
- Owner decisions for the next phases: header-level lists (PO, Invoice, Dispatch, DC, SO,
  GRN, Store Issue) change to one row per line, and reports and exports follow the same
  order.

### Consequences

- Positive: one builder and one lock. A page can no longer drift.
- Negative: users' saved layouts on the changed tables re-order to the lead block.
- Risks: until the server sends `createdAt`, Created On shows — on op, queue and QC rows
  (phase 3).

### Amendment (owner, 2026-10-31): own document number first

- The page's own number now comes FIRST, before SO No.: **Own No. · SO No. · Internal SO
  No. · POL · Created On · Item Code · Item Name · rest** (e.g. Plan No. on Plans, JC No. on
  Op Entry, GRN No. on GRN). It is passed as `leadColumns({ doc })` and locked with the block.
- Where the row is the SO / JWSO itself (SO list, SO Overview, SO Planning …) SO No. is the
  own number and nothing goes in front. Only one number is locked; a second number on the
  row (JC No. on Op Log / Outsource Jobs) stays after Item Name.
- BOM, ML BOM and Route Card lists put their number before Sr No. Reports follow the same
  order. Masters (Client, Vendor, Item, Operator) are unchanged.
- Guard: `lead-columns.guard.test.ts` fails when a lead list leaves out `doc:` and is not on
  the row-is-the-order list.
- Own date next to the own number (owner, same day): `leadColumns({ doc, docDate })` →
  Plan No. · Plan Date · SO No. … (GRN No. · GRN Date, JC No. · JC Date …), both locked.
  JC-led op/queue/QC lists get `jcDate` (job_cards.jc_date) from the server; QC Call Register
  rows get `docDate` (GRN / Party GRN grn_date or JC jc_date). Documents with no date of their
  own (Production Order, ML Plan, ML BOM, Route Card) keep only Created On.

## ADR-261 revision (2026-11-02): lead block order, Created On locked, Created Time / Created By

**Date:** 2026-11-02
**Status:** Accepted (owner) — supersedes the 31-Oct "own number + own date FIRST" amendment

### Decision

- Locked block on every SO-linked list (`leadColumns`): **Sr No · SO No. · Internal SO No. · POL · Item Code · Item Name · own No. · Created On**. Sr No = row counter continuing across server pages (`firstRowNo` = offset + 1); added to every list (owner chose "Sr No on all").
- Created On = the entry date (`<table>.created_at`, set by the system at Save). The typed document date (PO Date, JC Date …) is no longer locked — it is the first ordinary column after the block.
- **Created Time** (India-time HH:MM of the same created_at): unlocked, OFF by default (new column flag `hiddenByDefault`); ticked in Columns ▾ it returns to its slot next to Created On. The classic DataTable (no Columns menu) does not draw it.
- **Created By** (`createdByColumn`) LAST on every lead list, shown, movable, hideable. Server: one helper `apps/api/src/lib/created-by-sql.ts createdByNameSql(col)` (full name, else e-mail before @) on the created_by of the SAME record whose created_at feeds Created On (line, else header); screen shortens with shared `shortName`. `createdBy` sort/filter field wherever `createdOn` has one. SO list: `lineCreatedByName` (the header `createdByName` stays the SO creator).
- One name per fact: Op Log "Logged By" → "Created By" (list, export, JC print, op-log history, NAMING); Job Queue's old "Sr No" (queue position) → "Queue No."; Reserved Stock pop-up drops Reserved On / Reserved By (same facts as Created On / Created By).
- Guard test: every file that builds `leadColumns` must also add `createdByColumn`.
