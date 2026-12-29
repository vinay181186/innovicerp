---
id: ADR-295
topic: 'Lists and tables'
subject: 'Sr No, own No., Created On'
rev: R5
status: Partly replaced
decided: 15-11-2026
replaces: ADR-177
partly_replaces: ADR-199, ADR-261, ADR-268, ADR-286
replaced_by:
partly_replaced_by: ADR-303, ADR-306
checked: '29-12-2026, live version 28f13d72: apps/web/src/ui/data/lead-columns.tsx:4; apps/web/src/ui/data/lead-columns.tsx:96; apps/web/src/ui/data/lead-columns.guard.test.ts:90'
---

> **Partly replaced.** Some of the text below is old. After Created On the block has only one SO No. now, with no Internal SO No. (306), and document lists have no POL or item columns (303).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-295: Every list starts Sr No · own No. · Created On (time under the date)

**Date:** 2026-11-15. **Owner decided** (mockup approved): every table starts with **Sr No**, then the page's own document number, then **Created On**, then the other columns; Created By stays last. Amends ADR-261 (2-Nov / 3-Nov order) and ADR-286.

- SO-linked lists (`leadColumns`): Sr No · own No. · Created On · SO No. · Internal SO No. · POL · Item Code · Item Name. A list whose row IS the order: Sr No · SO No. · Created On · …
- **No Created Time column.** The India-time 12-hour clock (02:35 PM) sits under the date in small grey text (`--fs-xs`, `--text3`); a date-only value shows the date alone. The time has no sort or filter of its own; Created On ▾ sorts and filters on the date.
- Created On stays locked and user-hideable (ADR-286).
- **Sr No on every full list**: added to ~40 lists that had none; moved to first on BOM, Multi-Level BOM and Route Card; reports' "#" and the Home check table's "Sr" read "Sr No". Paged lists count on from the page start (page 2 starts at 26). Small tables inside other screens (pickers, pop-ups, detail-page tabs, dashboard widgets) are left without one.
- Built through `srNoColumn` / `createdOnColumn` in `apps/web/src/ui/data/lead-columns.tsx`; a hand-written "Created Time" header fails `lead-columns.guard.test.ts`.
- Saved column layouts move to the new order by themselves. Where Sr No became column 0, the old first column's automatic pin (every save pinned column 0) is dropped (`normalize`, use-table-layout.ts). Lists with a hand-written Created On (ECR, Stock Counts, Tool Issues, Party Materials) put it after the own number by default; a user's saved order keeps their own position until Reset.
