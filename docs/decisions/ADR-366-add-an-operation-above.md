---
id: ADR-366
topic: 'Job Card'
subject: 'Add an operation above'
rev: R3
status: Partly replaced
decided: 28-12-2026
replaces:
partly_replaces: ADR-083, ADR-362, ADR-363
replaced_by:
partly_replaced_by: ADR-374
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/job-cards/service.ts:2370; apps/api/src/modules/job-cards/service.ts:2445; apps/web/src/modules/job-cards/components/jc-edit-op-row.tsx:311'
---

> **Partly replaced.** Some of the text below is old. Changed by ADR-374.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-366: Add an operation above one that has not started (owner 2026-12-28)

**Date:** 2026-12-28
**Status:** Accepted

### Context

On Job Card Edit a step could only be added below an operation, so nothing could go before the
first one. An operation whose entries were all reversed stayed locked for ever, because a reversal
is itself an `op_log` row (IN-JC-26-00122, IN-JC-26-00173).

### Decision

1. The ⋯ menu has Add Op Above, Add QC Op Above and Add Outsource Op Above. One rule greys Above
   and Below: the operations from that place on must have no live work and no Delivery Challan. A
   live PR / PO does not block it (ADR-362) and stays with its own operation.
2. Reversed or cancelled does not count. "Started" = a running session, or entries that do not net
   to zero (`OP_STARTED_SQL`). Such an operation can again be moved, removed or changed to
   Outsource. A cancelled NC no longer blocks Remove.
3. The save locks the card's operations before it reads what blocks a change, so a machine start or
   Delivery Challan made in that moment is seen. This replaces `movedOpDispatchedSinceRead`.
   Entry reversal and NC decision cancel now take the same locks in the same order (ascending id),
   so two of them at once cannot deadlock.
4. A live PR raised for the operation blocks Remove and change of type even when it is not the
   newest one (`livePrOpIds`). `outsource_pr_id` holds only the newest.

### Alternatives Considered

- Counting a live NC as "started": rejected. On live data every such operation already has entries
  or a Delivery Challan, and the reason shown would have been wrong.
- Blocking a step after an accepted last TPI: rejected by the owner.

### Consequences

- No migration, contract or permission change. No QC straight after Outsource, and Final Inspection
  last, stay as they were.
- Two users editing the operations of one Job Card is still open (OW-166).
