---
id: ADR-319
topic: 'Files and attachments'
subject: 'First drawing upload in Register'
rev: R1
status: Partly replaced
decided: 24-11-2026
replaces:
partly_replaces: ADR-032
replaced_by:
partly_replaced_by: ADR-323
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/item-revision-drawing.ts:100; apps/api/src/lib/item-revision-drawing.ts:285'
---

> **Partly replaced.** Some of the text below is old. The right is now Drawing Register Entry / Edit, not Route Card Master Edit, and a first file leaves the Rev Unverified instead of sending it to Under Review.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-319: Upload drawing — a Rev with no file gets its first file from the Drawing Register (owner 2026-11-24)

Owner: "if user want to upload drawing file from drawing register in case of missing file — is it
possible. File must sync and update to every doc."

1. **Drawing Register ⋯ and the drawing page** show **"Upload drawing…"** on a Rev with no file
   (same right as "Replace drawing…": Route Card Master Edit; not on Obsolete). A Rev with a file keeps
   "Replace drawing…". One label per control.
2. **Same server call** (`replaceItemRevisionDrawing` → `applyDrawingReplacement`, §20.1 one writer):
   the file goes on the drawing record, every SO line (plus its so_line_drawing_revisions row), every
   JWSO line; Route Card reads the record live, Job Card reads its SO / JWSO line live. §20.4 version check
   unchanged.
3. **First file:** no reason needed (stored as "First drawing uploaded"); history action `adopted`;
   log "Drawing uploaded". Not released / Rejected → Under Review at once (ADR-311). Unverified stays
   Unverified (Verify & Release now possible). A replace still needs a reason (min 5).
4. Shared `replaceItemRevisionDrawingInputSchema.reason` defaults to '' — the server enforces the
   min-5 rule only when the Rev already has a file. No migration.
