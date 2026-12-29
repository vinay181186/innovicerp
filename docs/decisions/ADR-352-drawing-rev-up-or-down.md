---
id: ADR-352
topic: 'Sales orders'
subject: 'Drawing Rev up or down'
rev: R4
status: Latest
decided: 24-12-2026
replaces:
partly_replaces: ADR-158, ADR-178, ADR-289, ADR-291
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/item-revisions/line-rev.ts:15; apps/api/src/modules/item-revisions/line-rev.ts:118'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-352: A line's Drawing Rev may go up or down until a PRO, Job Card or PO is made (owner 2026-12-24)

**Replaces** the "a Rev never goes backwards" rule of ADR-178.

**Why.** A Rev typed 3 by mistake could not be put back to 2, even on an SO line nothing was made from.

**Decision.** One rule for SO and JWSO, up and down alike (`item-revisions/line-rev.ts`):

| The line has                                                 | Rev change                               | Reason |
| ------------------------------------------------------------ | ---------------------------------------- | ------ |
| No Plan or PR                                                | Allowed                                  | No     |
| A Plan or PR only                                            | Allowed; the Plan moves in the same save | Yes    |
| A PRO or Job Card                                            | Refused: Engineering Change (ADR-291)    | -      |
| A PO for the line's own item                                 | Refused, naming the PO                   | -      |
| Pieces dispatched, invoiced / returned, or booked from stock | Refused                                  | -      |

- A raw-material PO does not block. Cancelled and deleted documents do not count.
- The PO stop is new and also applies going up. It covers Buy items, which have no Drawing Register row.
- The line, its Plans and its PRs are locked before the rule is read, so a PRO or PO made in the same
  second either stops the change or waits for it.
- The Plan keeps its operations and raw material. After Save the order page says so, and names the wrong
  Rev's Route Card. Nothing is trashed or made Obsolete automatically: another order may use that Rev.
- An edit that goes for approval says the same when it is sent (to the requester) and when it is approved
  (to the approver). The order page note shows only after a direct save.
- A PO with goods received cannot be cancelled, so its refusal says to add a new line. So does work in
  progress on a line with no Drawing Register row, which an ECR cannot move.
- The Drawing Register list shows the RC No.

No migration.
