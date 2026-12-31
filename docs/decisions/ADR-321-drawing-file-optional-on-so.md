---
id: ADR-321
topic: 'Sales orders'
subject: 'Drawing file optional on SO'
rev: R3
status: Replaced
decided: 24-11-2026
replaces: ADR-311
partly_replaces:
replaced_by: ADR-323
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/item-revisions/line-rev.ts:44; apps/api/src/modules/sales-orders/service.ts:2743'
---

> **Replaced.** The text below is old. Do not follow it. The SO line now takes no drawing file at all; the PDF is uploaded only in the Drawing Register.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-321: Drawing file optional on a Sales Order (owner 2026-11-24)

Owner: "during SO creation … user compulsory have to upload drawing file. Change it not compulsory.
Without that file SO can be saved."

1. **SO only.** New SO line, edited SO line (Item / Rev changed, file cleared) and the Equipment SO
   line all save without a drawing file. Drawing Rev stays compulsory. ADR-311's rule is withdrawn for
   SO; **JWSO keeps it** (owner asked about SO only).
2. **Server:** `item-revisions/line-rev.ts` refuses a missing file only when `kind === 'jw'`
   (`fileCompulsory`); the Equipment-line check in `sales-orders/service.ts` createSalesOrder is gone.
   **Web:** `sales-order-form.tsx` no longer calls `useDrawingFileCheck`; the Equipment "Drawing File"
   field lost its ★. Shared refusal text now names JWSO only.
3. **Effect:** an SO line saved with no file leaves its Drawing Rev **Draft** (only a Rev with a file
   goes to Under Review, ADR-311). Design adds the file later with "Upload drawing…" (ADR-319). The
   release gate before Plan / PRO / Job Card is unchanged. No migration.
