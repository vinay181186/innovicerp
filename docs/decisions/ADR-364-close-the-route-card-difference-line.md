---
id: ADR-364
topic: 'Job Card'
subject: 'Close the Route Card difference line'
rev: R3
status: Latest
decided: 26-12-2026
replaces:
partly_replaces: ADR-362
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/job-cards/route-card-sync.ts:322; apps/web/src/modules/job-cards/components/jc-route-card-notice.tsx:29'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-364: The "Differs from Route Card" line on a Job Card can be closed (owner 2026-12-26)

**Date:** 2026-12-26
**Status:** Accepted

### Context

An operation put on Outsource for one Job Card only (ADR-362) leaves the yellow line on for good. Its
only button sent the change to the Route Card, which is what the owner did not want.

### Decision

1. The line has a Close button, for logins that may edit the Job Card. It closes for everyone.
2. Who and when are stored on the Job Card (`route_card_notice_closed_at` / `_by`, migration 0288).
   `route_card_not_sent` is not touched: ADR-362 reads it to keep a job-only switch off the Route Card.
3. The line returns when the operations of that Job Card change again, or it moves to another card.
4. After Close, Send to Route Card is in the ⋯ menu.

### Consequences

- The Route Card, PR, PO, DC and quantities are not affected. A second Close does nothing.
- Close is an edit of the Job Card row, so an Edit form already open on it is asked to reload.
