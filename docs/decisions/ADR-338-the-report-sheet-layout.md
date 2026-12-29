---
id: ADR-338
topic: 'Print, PDF and Excel'
subject: 'The report sheet layout'
rev: R0
status: Partly replaced
decided: 15-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-361
checked: '29-12-2026, live version 28f13d72: apps/web/src/lib/print/report-sheet.ts:1; apps/web/src/modules/reports/lib/export.ts:1'
---

> **Partly replaced.** Some of the text below is old. It is no longer for two reports only: every report of the Reports page uses it (ADR-361).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-338: The report sheet — one print / PDF layout for reports, written as real text (owner 2026-12-15)

**Date:** 2026-12-15
**Status:** Accepted (owner approved the sample PDFs). On Customer JWSO Status (ADR-337) and
JWSO Line / Qty Status (ADR-333).

### Context

The owner called the Customer JWSO Status PDF unprofessional. The PDF was a picture of the page:
blurred, not searchable, every table line drawn twice. 21 narrow columns, empty boxes under each
line, and no customer name on the rows.

### Decision

- **One layout:** `apps/web/src/lib/print/report-sheet.ts`. Slim letterhead, every filter in
  words, banded headings, one thin box per fact, centred top to bottom. A heading row per customer
  and per document, a total per customer, a Grand Total. Still open = bold.
- One customer picked: the name stands large at the top, not again in the table; one Total.
- A line is never cut by a page end. A document that runs on repeats its heading with "contd.".
- **Real text:** `sheet-pdf-text.ts` reads where the browser placed each word and box and writes
  the same into the PDF with jsPDF, which we already ship. No new library, no server work. Print,
  preview and PDF are one layout.
- The PDF's built-in Times has no ₹ and no Gujarati. A report holding such a letter is saved the
  old way, as a picture, so nothing is ever missing.
- JWSO Line / Qty Status: the day page prints the columns on screen; Customer, JWSO No., Created
  On and Created By become heading rows. Lines come under their customer and JWSO, in the order
  they first appear on screen. Excel is unchanged.

### Consequences

- Documents (PO, GRN, Job Card…) and the other reports keep the Innovic Sheet and the picture PDF.
  Moving them is a separate, owner-approved step.
- Rollback = revert the commit.

---
