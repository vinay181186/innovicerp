---
features: drawing-revision, sales-order, job-work-sales-order, bom-assembly, plan, production-order, non-conformance, route-card, other-screens, common
adr: ADR-370
what: An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one
---

- drawing-revision change 7: Verify needs the PDF. Verify, Undo Verify, Mark Obsolete and Undo Obsolete need the Approve right on Drawing Register.
- drawing-revision change 8: Undo Verify, Mark Obsolete and Undo Obsolete need a reason. Undo Obsolete brings the Rev back as Unverified, never straight to Verified.
- drawing-revision add: Mark Obsolete is refused while an open SO / JWSO line or a BOM line uses the Rev and that line's Rev can still be changed. If work has already started, the documents are listed (Multi-Level Plans too) and a tick is needed. A Plan that still needs a PRO or Job Card then stops.
- drawing-revision add: A new or changed SO, JWSO or BOM line cannot take an Obsolete Rev. The message names the latest Verified Rev. A line that is not changed can still be saved.
- sales-order add: A new line, or a line whose item or Drawing Rev is changed, cannot take an Obsolete Drawing Rev.
- job-work-sales-order add: A new line, or a line whose item or Drawing Rev is changed, cannot take an Obsolete Drawing Rev.
- bom-assembly add: A new part, or a part whose Drawing Rev is changed, cannot take an Obsolete Drawing Rev. The Multi-Level BOM Excel check names the row.
- other-screens change 63: Home › Design shows four drawing checks: drawings to verify, open lines with no drawing PDF, open lines on an Obsolete drawing, and PDF replaced on a Verified drawing.
- common change CAN-6: Taking something back is always called Cancel: Cancel entry, Cancel decision, Cancel QC. The Drawing Register keeps its own words: Undo verify and Undo Obsolete.
