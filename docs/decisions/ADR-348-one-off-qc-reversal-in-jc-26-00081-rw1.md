---
id: ADR-348
topic: 'Quality'
subject: 'One-off QC reversal, IN-JC-26-00081-RW1'
rev: R0
status: Finished work
decided: 23-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/migrations/0282_reverse_rw1_qc_for_reinspection.sql:3'
---

> **Finished work.** One-time work. It leaves no rule to follow.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-348: One-off reversal of the 22-Dec QC on IN-JC-26-00081-RW1 (owner 2026-12-23)

**Date:** 2026-12-23
**Status:** Accepted

### Context

The owner wants all 10 pieces of rework card IN-JC-26-00081-RW1 re-inspected. Its last QC entry
(LOG-20261222101502, 10 accepted) closed the card, put the 10 back on parent Op 70 and closed NC-00013.
Reverse on the screens refuses it on purpose (last op of a rework card, card closed and complete).

### Decision

Data migration 0282 undoes that one save, in the row shapes the app writes: REV- row on RW1 Op 20,
`LOG-NC-NC-00013-REV` on parent Op 70 (keeps the `LOG-NC-` prefix the status view nets by), NC-00013
Closed → Under Rework with cleared 0, RW1 reopened, four activity-log rows. It runs only if production
still matches the 23-Dec state (nothing logged since, nothing running, NC-00013 closed with 10); a
database without the chain is skipped. QC then re-inspects through the normal QC Entry.

### Alternatives Considered

- A new NC on parent Op 80 — rejected by the owner: no scrap, the entry itself is to be reversed.
- A general "reverse a closed rework QC" screen action — not asked for; one case.

### Consequences

- Rehearsed on a copy of production: RW1 Op 20 QC Pending 10, parent Op 80 Available 0, a second run refused.
- Task TSK-0114 stays completed; QC Center assigns the re-inspection afresh.
