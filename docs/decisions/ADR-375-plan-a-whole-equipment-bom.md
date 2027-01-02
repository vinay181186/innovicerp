---
id: ADR-375
topic: 'Planning'
subject: 'Plan every part of an equipment BOM in one save'
rev: R0
status: Proposed
decided: 02-01-2027
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '02-01-2027, live version fa624f58: apps/web/src/modules/so-planning/components/bom-planning-modal.tsx, apps/api/src/modules/plans/service.ts'
---

## ADR-375: Plan every part of an equipment BOM in one save (owner 2027-01-02)

**Date:** 2027-01-02

### Context

SO-575 is an Equipment SO with a BOM of 275 parts, 100 Make and 175 Buy. Plan Equipment BOM could not plan it:

- Editing an SO made before its BOM said "attached automatically" and left the BOM blank.
- One save took 200 Plans at most.
- Every Buy part needed a vendor picked by hand, and then its own Raise PR.
- There was no tick for all parts. Dates were fixed at today + 5 days.
- A part planned for some of its qty was locked, so its balance could not be planned there.
- Stock on the shelf was taken off the qty, stock reserved for other orders too. A part covered by stock got no Plan, so the order never showed as fully planned.

### Decision

- Edit of an Equipment SO whose saved BOM is blank attaches the BOM of its parent item. A saved BOM is never replaced.
- One save takes up to 500 Plans, as Multi-Level Plan does.
- The box has one tick for all parts, All Make and All Buy.
- A Buy part gets its Plan and its PR in the same save (owner). The PR has no vendor ("TBD"); Purchase picks the vendor on the PO. Entry on Planning is enough, as for Raise PR on a Buy line. The PR's Required Date is the Planned End Date.
- The Plan stays, linked to its PR, so the count of complete sets (ADR-221) does not change.
- Every part is filled with its full qty still to plan. Free stock is shown and not taken off (owner), as in Plan All Pending (ADR-369).
- A part planned for some of its qty can be planned again for the balance.
- Planned Start, Planned End, Customer Dispatch Date and Remarks are typed once for all parts. Planned End Date has to be typed.
- All or none: one refused part means no Plan and no PR is saved, and every refused part is named.
- The BOM Planning box of an assembly line is the same box and follows the same rules.

### Other options

- A PR with no Plan for a Buy part: refused. The count of complete sets reads Plans, so the order would stay unplanned.
- Multi-Level Plan for Equipment SOs: not needed for one level (owner: the BOM is okay as it is).

### Consequences

- No migration.
- Making Route Cards and PROs for many parts is still one by one.
