---
id: ADR-350
topic: 'Alerts and messages'
subject: 'Store and QC work messages'
rev: R1
status: Latest
decided: 24-12-2026
replaces:
partly_replaces: ADR-309
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/work-notices/jc-issue.ts:28; apps/api/src/modules/work-notices/jc-issue.ts:43; apps/api/src/modules/work-notices/switch.ts:1'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-350: Store and QC are told when it is their turn (owner 2026-12-24)

**Date:** 2026-12-24
**Status:** Accepted (owner approved the plan).

### Context

Production is told when a Production Order can be closed (ADR-344). Store was told nothing when a Job
Card was released: 15 cards (84 pieces) were waiting on live, seen only on Home (ADR-349). QC had a bell
note for a new Party GRN, but no pop-up.

### Decision

- **Job Card released → Store:** bell and pop-up to whoever may issue customer material (`party_create`
  and `issue_create` Entry, Super Admin and Full Access included). The figure is ADR-349's Available to
  Issue, read every 5 minutes (`work-notices/jc-issue.ts`). A card released before its material is in
  store is announced when the material passes Incoming QC.
- Told again only when new material arrives: available + issued rises above its lowest value since the
  last message (`base_qty`). Issuing, or returning unused pieces to store, is never news.
- **Party GRN received → QC:** a pop-up to whoever holds Incoming QC Entry, except the GRN's maker. The
  bell note stays the activity rule.
- One `work_notices` row (0283) per person per event. The pop-up is dropped when the work is already done.
- Cards already waiting at the first check get a bell note without a pop-up (one `jc_issue_start` marker).
- `WORK_NOTICES_ENABLED=false` switches both off.

### Alternatives Considered

- An activity-log rule on Job Card CREATE: rejected. Only 2 of 112 cards in 30 days were logged that way;
  the rest are made with their Production Order.
- A daily reminder: rejected by the owner.

### Consequences

- SO Job Cards (own material) are not covered, as on the Home list.
- The Store message can come up to 5 minutes after the event.
