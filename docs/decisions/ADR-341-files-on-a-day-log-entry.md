---
id: ADR-341
topic: 'Tasks and Day Log'
subject: 'Files on a Day Log entry'
rev: R1
status: Latest
decided: 21-12-2026
replaces:
partly_replaces: ADR-032, ADR-047
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/day-logs/files.ts:8; packages/shared/src/schemas/day-log-file.ts:20'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-341: Files on a Day Log entry's Working On (owner 2026-12-21)

**Date:** 2026-12-21
**Status:** Accepted (owner approved the plan).

### Context

A Day Log entry held text only. The owner wants people to attach files, or paste a screenshot, in
the Working On box, and to see them on the print, the History PDF and the Excel.

### Decision

- **Where:** the Working On box of a new row and of "Edit Working on". Optional, up to 10 files an
  entry, 50 MB each: PDF, photo, Word or Excel. Ctrl+V of a picture attaches a screenshot; when the
  clipboard also holds text (Excel cells), only the text is pasted.
- **Privacy:** other ERP files open for the whole company; a Day Log entry does not. So the files
  have their own private bucket `day-log-files` with no storage policy: the server gives a one-time
  upload ticket, and a short-lived link only to someone who may see that entry (`canSeeUser`).
- **Table** `daily_report_line_files` (0277). Files save with the entry, all or nothing, under the
  day lock. A stored path belongs to one entry only.
- **A file change makes no Entry Rev.** A removed file is hidden, never erased; a Super Admin's
  History PDF shows `File added` / `File removed` with the date and time.
- **Print and History PDF:** pictures print small under the entry; other files by name. A picture
  that cannot be read prints its name.
- **CSV / Excel:** `File 1`, `File 2`… hold the names; in Excel each is a link to
  `/day-log-file/<id>`, which needs a login and checks the same right.

### Consequences

- A file uploaded for a save that never succeeds stays in the bucket with no row. No clean-up job.
- An Excel link works only while the reader may still see the entry.
- Rollback = revert the commit. The table and the bucket can stay unused.

---
