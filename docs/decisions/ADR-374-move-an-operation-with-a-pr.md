---
id: ADR-374
topic: 'Job Card'
subject: 'Move an operation until a DC is made'
rev: R4
status: Latest
decided: 01-01-2027
replaces:
partly_replaces: ADR-083, ADR-362, ADR-366
replaced_by:
partly_replaced_by:
checked: 'Live since 01-01-2027 04:35 PM, version 2c06a427'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-374: Move an operation until a DC is made (owner 2027-01-01)

**Date:** 2027-01-01

### Context

An operation could be added above one with a live PR / PO (ADR-366), but an operation already on the card could not be moved there. Save answered "Cannot move Op 30 - its PR / PO exists. Cancel it first" (IN-JC-26-00071, IN-JC-26-00072).

### Decision

- An operation that has not started and is not on a DC can be moved anywhere, even when it or the one it passes has a live PR / PO (owner). The PR and PO stay with their own operation.
- Started operations and operations on a DC keep their place. Cancelling the DC frees them.
- Remove and change of type stay refused while a PR / PO is live.
- Move up and Move down are greyed with the reason.
- The history of the Job Card records the old and new order.

### Consequences

- No migration, contract or permission change. Only TPI straight after OSP, and Final Inspection last, stay as they were.
- With Document Edit Approval ON, a change of order alone is still refused (ADR-220).
