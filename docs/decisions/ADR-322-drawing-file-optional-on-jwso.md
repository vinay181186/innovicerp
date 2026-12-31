---
id: ADR-322
topic: 'Job work orders'
subject: 'Drawing file optional on JWSO'
rev: R3
status: Replaced
decided: 26-11-2026
replaces: ADR-311
partly_replaces:
replaced_by: ADR-323
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/item-revisions/line-rev.ts:44'
---

> **Replaced.** The text below is old. Do not follow it. Same day, ADR-323 removed the drawing file from the JWSO line altogether.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-322 — Drawing file optional on JWSO too (owner 26-Nov-2026)

Owner: "go fix jwso — no compulsory file upload". Extends ADR-321 (SO) to JWSO; ADR-311's compulsory
file is now gone on both. `item-revisions/line-rev.ts` no longer refuses a line without a file; the JWSO
form no longer runs the drawing-file check on Save. A line saved with no file leaves its Rev as Draft
("Not released") until Design uploads the drawing in the Drawing Register (ADR-319). The release gate
before Plan / PRO / Job Card is unchanged.
