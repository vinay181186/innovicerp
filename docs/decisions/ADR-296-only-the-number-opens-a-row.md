---
id: ADR-296
topic: 'Lists and tables'
subject: 'Only the number opens a row'
rev: R1
status: Latest
decided: 15-11-2026
replaces: ADR-177
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/ui/data/data-table-cells.ts:102; apps/web/src/ui/data/FitRows.tsx:32; apps/web/src/styles/innovic-theme.css:1231'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-296: Only the document number opens a list row

**Date:** 2026-11-15
**Status:** Accepted (owner 2026-11-15)

### Context

Every list opened a record on a click anywhere on the row (`rowOpenProps` put the click on the whole
`<tr>`). The owner wants only the document's own number to open it, e.g. the SO No. on SO Master List.

### Decision

- The shared table (`DataTable` classic renderer and `FitRows`) no longer puts the click on the row. One
  cell per row opens it: the column marked `opensRow`, else the first code / text column after Sr No,
  which is the own No. on every lead-block list (ADR-295) and the Code on a master.
  `openerIndex` / `openCell` in `ui/data/data-table-cells.ts`.
- The number shows blue and bold with **no underline** (owner choice). The hand cursor appears over the
  number only. Tab reaches it and Enter opens it. A cell that already renders its own `<Link>` keeps it,
  and an empty cell ("—") gets nothing to click.
- Lists that open a pop-up instead of a page (CAPA, Tasks, Instruments, Store Issue, Tool Issue, Daily
  Task Report) follow the same rule: the number opens the pop-up.
- Rows whose click ticks or expands rather than opening a document keep the whole-row click through
  `wholeRowClick`: My Day Log, Day Log pending calendar, Day Log person view, NC pick table on the DC screen.
- The row ⋯, tick boxes, ▸ and in-cell controls are unchanged. Server-side access checks are unchanged.

### Alternatives Considered

- Edit all ~57 list screens to render their own link: rejected. 57 places to keep in step, against one
  rule in the shared table (§21.4).
- Underline the number, always or on hover: rejected by the owner.

### Consequences

- Positive: one place decides what opens a row; new lists get the rule without any code.
- Negative: users used to clicking anywhere on the row must click the number.
