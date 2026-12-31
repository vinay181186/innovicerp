---
id: ADR-158
topic: 'Sales orders'
subject: 'Drawing Rev typed on line'
rev: R2
status: Partly replaced
decided: 10-09-2026
replaces: ADR-140
partly_replaces: ADR-143
replaced_by:
partly_replaced_by: ADR-178, ADR-323, ADR-352, ADR-359
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/sales-order.ts:329-337; apps/web/src/modules/sales-orders/components/sales-order-form.tsx:189,725-731; apps/api/src/modules/item-revisions/line-rev.ts:1-20'
---

> **Partly replaced.** Some of the text below is old. A Rev is saved in capitals, is linked to the Drawing Register, can change only until a PRO, Job Card or PO is made, and the drawing file is uploaded only in the Drawing Register.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-158: The SO line's Rev is the customer's drawing revision, typed and compulsory — not a consequence of the upload

**Date:** 2026-09-10
**Status:** Accepted. Supersedes the Rev half of ADR-143.

### Context

ADR-143 (migration 0112) made `sales_order_lines.revision` an integer the server owned: a line was born at Rev 0 and the number climbed by one every time the drawing FILE changed. It was a tidy rule and it was modelling the wrong thing.

A revision is printed on the drawing the customer sends. It is a letter as often as a number. It moves when they re-issue the drawing, whether or not anyone uploads a file. Welding it to the upload meant a planner could not record "this is Rev B" at all, and re-uploading the same drawing after a bad scan minted a Rev that appears on no piece of paper anywhere.

### Decision

Rev becomes text the user types, compulsory, and independent of the drawing in BOTH directions — typing a Rev writes no drawing history, and uploading a drawing does not move the Rev. Nothing on the server computes it.

Compulsory bites in two places: the form blocks the save and names the offending line, and the input schema requires a non-empty string so a client that skips the form is refused too.

### Alternatives Considered

- **Keep the integer and add a separate text field** — rejected. Two revision fields on one line is two things to disagree; the users only ever meant one.
- **Leave Rev server-owned and let the user override** — rejected. An override that the next upload silently overwrites is worse than no field.
- **Drop the column default now that the form insists** — rejected. The BOM cascade and JW-sourced lines insert without going through the schema and have no human to ask; a NOT NULL column with no default would make those paths fail. The form is the layer that can actually insist.

### Consequences

- The cast was proved lossless against live data before it was written: **PROD 45 live lines — 41 at 0, 4 at 1; TEST 2 lines, both 0.** Every value a small non-negative integer.
- **The drawing history would have started lying, and that is the part worth remembering.** Its rows were labelled "Rev 0", "Rev 1" — those numbers WERE the line's Rev. They cannot be once Rev is typed: a drawing can change three times under one revision, and a revision can move without the drawing changing at all. So `revision_no` keeps its old job under an honest new name — "the Nth time this line's drawing changed" — still an integer because it orders the history and backs a `(so_line_id, revision_no)` unique index. The tab writes it as `#1, #2, #3` and shows the line's real Rev beside it, snapshotted per row as `line_revision_text`.
- That backfill is **exact, not a guess**: until 0119 the two were the same number, so `revision_no::text` is precisely what the Rev was at that moment. A row the backfill could not reach shows a dash and says so on hover rather than inventing one.
- `revision_no` can no longer be derived from the Rev, so it is allocated from `MAX(revision_no)` per line, seeded once per save and handed out by one closure. That also closes a latent crash: the same line named twice in one payload could previously write two rows on the same number and hit the unique index.
- Costs one extra grouped query on the SO update path — scoped to one SO and indexed, but it is a new query on a hot write path.
- The Excel line-import template gains a Rev column. Without it, importing fifty lines leaves fifty lines on '0' with no way to correct them but typing.
- Equipment-type SOs have no Rev box of their own and save on the '0' default. Unchanged behaviour for them; a typed Rev there is a small follow-up, not something taken on here.
- Migration 0119 applied to TEST and verified live. **Not applied to production** — it needs the user's word, and the code must not ship there before it.
