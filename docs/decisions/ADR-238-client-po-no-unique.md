---
id: ADR-238
topic: 'Sales orders'
subject: 'Client PO No. unique'
rev: R2
status: Partly replaced
decided: 17-10-2026
replaces:
partly_replaces: ADR-053
replaced_by:
partly_replaced_by: ADR-245, ADR-259
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/client-po-unique.ts:48'
---

> **Partly replaced.** Some of the text below is old. The number is now unique per customer, not in the whole list, and a cancelled order no longer holds it.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-238: Client PO No. is unique within its own list (SO list, JWSO list)

**Date:** 2026-10-17
**Status:** Accepted (owner: "in jwso creation client po no must be unique in jwso module means jwso list. in so creation client pono must be unique in so module means so list." — "go")

### Context

Only SO create checked the Client PO No., and against SOs AND JWSOs together (legacy
addSO L12431). SO edit, JWSO create and JWSO edit did not check, and two saves at
the same moment could both pass.

### Decision

One helper, `apps/api/src/lib/client-po-unique.ts` (`assertClientPoNoFree`), used by
SO create/update and JWSO create/update (the edit-approval apply path runs the same
update Tx). Scope: SO vs other live SOs; JWSO vs other live JWSOs; the same number on
one SO and one JWSO is allowed. Whole list (any customer); cancelled documents count;
deleted ones do not. Compared trimmed and case-insensitive; blank never checked. A
transaction advisory lock on the number (lockDocSeries pattern) serialises two saves
(§20). No unique index / migration, so legacy duplicates cannot fail a release; an
old duplicate still saves while its number is unchanged.

### Consequences

- Positive: one rule in one place; race-safe; no schema change.
- Negative: an edit staged for approval (gate OFF today) is checked when approved, not when staged.
