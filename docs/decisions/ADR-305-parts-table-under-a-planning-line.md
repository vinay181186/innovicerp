---
id: ADR-305
topic: 'Planning'
subject: 'Parts table under a Planning line'
rev: R1
status: Latest
decided: 17-11-2026
replaces:
partly_replaces: ADR-216
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/so-planning/components/planning-line-expand.tsx:393; apps/web/src/modules/so-planning/components/planning-line-columns.tsx:303'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-305: Planning's per-part table under a line is the standard table

**Date:** 2026-11-17
**Status:** Accepted

**Problem (owner, 17-11-2026):** on SO/JWSO Planning › an equipment SO, the plan table under the
line "is horizontal, not the standard table". Since ADR-301 it opens by default.

**Cause:** the table (ADR-216, 5-Oct) was hand-written to look like the standard table two days
after the line sheet moved onto it (ADR-208). It had no fit engine, so its 15 columns ran off the
screen into a side scroll, and no ▾ sort/filter or Columns button. Separately, the line's Plans cell
put every part's plan side by side, cut off with "…".

**Decision:**

- `planning-line-expand.tsx` draws the per-item rows on the shared `DataTable` (fit engine,
  `TABLE_KEYS.planningParts`, nested `compact` density, ▾ on), as BOM Master's part list. Same columns
  and names; a part with no plan reads "No plan yet" in Plan No. (was a 10-column span); the part's
  qty still prints on its first row only; the ⚠ short warning and each row's ⋯ menu stay.
- The Plans cell of a BOM line with two or more plans reads "n plans"; the full list is its tooltip
  and the rows are in the table under it. An ordinary line (no parts table) is unchanged.
- `standard-frozen.json`: the file's hand-made table allowance is removed.

**Consequences:** no side scroll; extra columns go behind "n columns not on screen". Sorting the
table can move a part's second plan away from the row carrying the part's qty (Item Code is on
every row). No server change.
