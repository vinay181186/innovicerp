---
id: ADR-159
topic: 'Document numbers and names'
subject: 'Item code shown as CODE/REV'
rev: R0
status: Partly replaced
decided: 10-09-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-160, ADR-289
checked: '29-12-2026, live version 28f13d72: packages/shared/src/lib/item-code.ts:17-40; apps/api/src/lib/drawing-rev.ts:11; apps/web/src/modules/job-cards/lib/export-job-card-excel.ts:85'
---

> **Partly replaced.** Some of the text below is old. CODE/REV is now on nearly all documents, not five screens; a Job Card shows its own saved Rev first and the order line Rev only as a fallback; Excel cells also carry CODE/REV.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-159: An item code carries its drawing revision — `CODE/REV` — and only where an SO line is genuinely behind it

**Date:** 2026-09-10
**Status:** Accepted

### Context

An item code alone does not say which drawing it is being made to. The revision sat in its own cell on the SO detail and nowhere at all on the Job Card, so the shop floor read `IN-IT-0007` and had to go looking. The user asked for `itemcode/revision` "whichever the location itemcode shows", naming Job Card view.

### Decision

One shared helper (`apps/web/src/lib/item-code.ts`) writes it as a single string, so the separator and the empty cases cannot drift between screens. Applied to: SO detail line table, SO list expanded lines, Job Card view's Item tile, Job Card list, and the printed Job Card.

### Alternatives Considered

- **Every screen that shows an item code** — rejected as stated. 88 files render one; about 60 could technically reach an SO line. Several would be actively wrong: an OSP delivery challan line shows a SERVICE, not the customer's part, and stamping their drawing revision on it would mislead. The full map exists; the rest waits on the user naming which they want.
- **Snapshot the revision onto the job card** — rejected. If the customer re-issues at Rev C, every job card against that line should say Rev C: they are all making that drawing. It is read live through the LEFT JOIN the query already had.
- **`CODE/REV` in the Excel export cell** — rejected. That sheet is read in Excel, not looked at as a picture of the screen. The code is what people filter and VLOOKUP against the Items master, and `IN-IT-0007/B` there would break every one of those lookups and split one item into as many "items" as it has revisions. It gets its own `Drawing Rev` row instead.

### Consequences

- **`items.revision` is a different column about the item itself and is never substituted.** Doing so would put a plausible-looking wrong revision on every card, which is worse than a blank. Anyone extending this must check which of the two they are holding.
- **Null is a correct answer, not a gap.** A job card may be raised from a JW line or standalone (`source_so_line_id` is nullable, and a CHECK allows neither source), and the SO line may since have been deleted (ON DELETE SET NULL). Those show the bare code — no slash, no placeholder.
- The join is cast `::text`, so it behaves identically on a database where 0119 has not landed yet.
- The SO detail's separate "Rev 1" line is gone: it is the same value the Item Code cell now carries, and one fact printed twice in one row reads as two facts that might disagree.
- Job Card list search does not match a typed revision — the search runs server-side and that column is not in the query. Left as a known gap rather than filtered on the client, which would hide rows the server never sent.
