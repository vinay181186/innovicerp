---
id: ADR-315
topic: 'Lists and tables'
subject: 'SO No. on Drawing Register'
rev: R0
status: Latest
decided: 24-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/item-revisions/components/drawing-register-columns.tsx:42'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-315: SO No. column on the Drawing Register (first filed as a second "ADR-312" — renumbered 24-Nov; ADR-312 is the Home check record)

**Date:** 2026-11-24 · **Status:** Accepted (owner, 23-Nov "approve")

The Drawing Register shows **SO No.** after Sr No: every live SO / JWSO line naming the Rev
(closed orders included — history), newest first. The cell shows the first number (opens that
order) and "+N" for more; the tooltip and Excel list them all. Register search matches SO / JWSO
No.; Sort & Filter on `orders` (`so.codes`). Field `orders: {kind, id, code}[]` on
`DrawingRegisterRow`. No migration — reuses the SO / JWSO line → Rev link (`item_revision_id`).
