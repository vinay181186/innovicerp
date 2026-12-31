---
id: ADR-356
topic: 'Reports'
subject: 'New and duplicate Route Cards pending'
rev: R1
status: Latest
decided: 25-12-2026
replaces:
partly_replaces: ADR-333
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/jwso-line-status.ts:157; apps/web/src/modules/jwso-line-status/lib/rc-choice.ts:15'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-356: New Pending and Duplicate Route Cards on JWSO Line / Qty Status (owner 2026-12-25)

**Date:** 2026-12-25
**Status:** Accepted

### Context

RC Pending counts lines. Several lines can wait for the same Route Card, so it did not say how many cards
have to be made.

### Decision

1. Line-wise adds New Pending, Duplicate, Unique Needed and Unique Ready to the Route Card block.
   RC Ready and RC Pending stay line counts.
2. The key is Item Code + Rev. Another Rev is another item. A blank Rev is never Rev 0.
3. The oldest JWSO line of a key is New, the later ones are Duplicate. One rule, `rcPendingLines` in
   `packages/shared`, feeds the days page, the day page, print and Excel.
   A pending line whose Item + Rev already has a Route Card on another line is Duplicate, never New.
4. RC Pending = New Pending + Duplicate. Unique Needed = Unique Ready + New Pending.
5. The day page adds the Route Card buttons, RC Count and Duplicate Of (our line no., not POL).

### Consequences

- No migration: the saved copies already hold Item Code, Rev and the Route Card state, so past days work.
- An item planned once with a blank Rev and once with Rev 0 counts as two until its Rev is set.
- Unique figures count items, not lines, so % Summary leaves them out.
