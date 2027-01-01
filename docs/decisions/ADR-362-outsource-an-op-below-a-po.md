---
id: ADR-362
topic: 'Job Card'
subject: 'Outsource an op below a PO'
rev: R2
status: Partly replaced
decided: 26-12-2026
replaces:
partly_replaces: ADR-083
replaced_by:
partly_replaced_by: ADR-364, ADR-366, ADR-374
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/job-cards/jc-op-edit.ts:200; apps/api/src/modules/job-cards/jc-op-edit.ts:233'
---

> **Partly replaced.** Some of the text below is old. Changed by ADR-374. Reversed work no longer counts as started, the save now locks the operations first instead of re-checking the sent qty, and the yellow 'Differs from Route Card' line can be closed.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-362: An in-house operation can go to Outsource while later OSP operations have a PO but no DC (owner 2026-12-26)

**Date:** 2026-12-26
**Status:** Accepted

### Context

On IN-JC-26-00039 the owner ticked Outsource on Op 70 Drilling (not started). Op 80 DIR then sat
directly after an OSP step, which ADR-168 refuses. Removing Op 80 was refused too: Ops 90, 100 and
110 had POs, and any op with a PR / PO was locked against a change of number. There was no way out
except cancelling three correct POs.

### Decision

1. An outsource op with a PR / PO and nothing sent may change its **number** when a step before it is
   removed or added. Its order among the ops that stay, its type and its presence stay locked. PR, PO
   and DC point at the op or the PO line, never at the number.
2. Once a Delivery Challan is made (sent or returned qty above 0, or status sent / received) the
   number is locked too. Cancelling the challan frees it. Started ops stay locked as before.
3. One rule, `jcOpMoveRefusal`, is asked by the writer and by the edit-approval pre-check. The
   renumbering update re-reads the sent qty under the row lock and answers 409 if a challan was made
   meanwhile.
4. The OSP → QC message says to remove the QC step, shows once, and carries a Remove Op button.
   Nothing is removed without the click.
5. The switch is for that Job Card only: the save does not rewrite or stage the item's Route Card.
   The Job Card says so, and Send to Route Card (ADR-282) copies it when every job should follow.

### Consequences

- While such a switch exists, other routing edits on that Job Card also wait for Send to Route Card.
- The hold is remembered on the Job Card (`route_card_not_sent`), so renaming the op does not leak it.
- No migration.
