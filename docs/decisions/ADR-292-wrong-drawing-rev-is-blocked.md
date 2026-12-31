---
id: ADR-292
topic: 'Dispatch'
subject: 'Wrong Drawing Rev is blocked'
rev: R0
status: Latest
decided: 14-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/customer-dispatches/rev-check.ts:98; apps/api/src/modules/store-issues/rev.ts:165; apps/api/src/lib/drawing-rev-strict.ts:4; apps/api/src/modules/rev-substitutions/service.ts:169'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-292: Wrong Drawing Rev blocked at Item Issue and Dispatch; approved substitutions; Drawing Rev strict; six reports

**Date:** 2026-11-14
**Status:** Accepted (owner approved the fix list, points 7, 8, 13 and new item 5)

### Decision

- Dispatch: no auto-pick of another Rev. Allowed Revs for an SO line = its own Rev, the Revs of Job Cards made for it, and approved substitutions. Anything else: "Revision mismatch with the order … An Engineering-approved substitution is needed."
- Item Issue: a make item with Rev stock is issued from a named bucket; to a Job Card of another Rev it is refused unless a substitution covers it.
- `rev_substitutions` (page Rev Substitutions, Engineering Change Approve tick): Stock Drawing Rev → Order Drawing Rev for one SO line, JWSO line or Job Card, Qty Allowed; `lib/rev-substitution.ts` `consumeSubstitution` is the one writer of Qty Used (§20.1/§20.3); dispatch cancel and issue return give it back.
- `approval_config.drawing_rev_strict` (default off): when on, a PRO or Job Card for a make item with no Drawing Rev is refused. Turn on only after the Drawing Rev Fix List is clean.
- Reports: Drawing Rev Register, Open Order Rev Mismatch, Affected WIP / OSP / Stock, Rev Traceability, Pending ECR, Drawing Print / Download History.
