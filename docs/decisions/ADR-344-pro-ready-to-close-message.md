---
id: ADR-344
topic: 'Alerts and messages'
subject: 'PRO ready to close message'
rev: R1
status: Latest
decided: 21-12-2026
replaces:
partly_replaces: ADR-309
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/production-orders/close-notices.ts:27; apps/api/src/modules/production-orders/close-notice-rule.ts:32'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-344: Production is told when a Production Order is ready to close (owner 2026-12-21)

**Date:** 2026-12-21
**Status:** Accepted (owner approved the plan).

### Context

ADR-342 shows on Home which orders can be closed, but nobody is told when a new one appears. On the
day of the decision 23 of 120 running orders were waiting, 19 of them fully finished.

### Decision

- Everyone who may close a Production Order (`prodorder_create` Advance, Super Admin and Full Access
  included) gets a bell note and, where switched on, a desktop pop-up.
- **When:** the first finished pieces; again after a part close once more pieces are finished; and once
  when fully finished (once more if the PRO Qty changes). Not on every entry.
- The figure is ADR-342's Available to Close, read every 5 minutes for all running orders
  (`production-orders/close-notices.ts`). `PRO_CLOSE_NOTICES_ENABLED=false` switches it off.
- One `pro_close_notices` row (0278) per person per stage feeds both. The newest note of an order reads
  the live figures, so it stops asking once the order is closed, cancelled or the qty is reversed.
- Orders already waiting at release are marked in the migration and make no message.
- The system never closes and never says when to Finish Short: the note only offers it (ADR-342).

### Alternatives Considered

- A hook on every save that moves finished qty: rejected. Op Entry, QC, OSP receipts, NC recovery and
  each reversal would all need one, and a missed one is silent.
- Reusing `task_notices`: rejected. Its rows belong to a task.

### Consequences

- A message can come up to 5 minutes after the entry.
- The pop-up band now also shows to someone whose Task Board is hidden but who may close orders.
