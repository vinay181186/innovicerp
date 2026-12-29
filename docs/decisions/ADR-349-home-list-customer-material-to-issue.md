---
id: ADR-349
topic: 'Store and stock'
subject: 'Home list: customer material to issue'
rev: R0
status: Latest
decided: 23-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/dashboard/checks/jc-issue.ts:21; apps/api/src/modules/dashboard/checks/store.ts:16'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-349: Home shows Store the customer material still to issue to released Job Cards (owner 2026-12-23)

**Date:** 2026-12-23
**Status:** Accepted (owner approved the table and the plan).

### Context

Customer material was received and through Incoming QC, and its JWSO Job Card was released, but nothing told
Store to issue it. On live, 15 Job Cards (84 pieces) were waiting, three of them for 22 days.

### Decision

- New list in Home › Store: **JC released – item to issue pending** (`store_jc_issue`), one row per open JWSO
  Job Card, with Line, JC Qty, Received Qty, Issued Qty and **Available to Issue**. The JC No. opens New Item
  Issue for that card for someone with the right, else the Job Card.
- Available to Issue = the JWSO line's register balance (accepted − net issued − good returned), up to
  JC Qty − issued to this card. These are the two caps of `createPartyMaterialIssue`; the query is
  `dashboard/checks/jc-issue.ts`.
- Two cards on one line: the older card is served first, so a piece is never listed twice.
- Left out: closed / cancelled / rework cards, short-closed / closed / cancelled lines, and cards with
  nothing in store to issue (they wait for the customer, not for Store).
- A Home check may carry its own extra number columns (`extraCols` / row `extra`). A check with none is
  unchanged.

### Alternatives Considered

- Received and issued folded into the Qty cell: rejected, one fact per column.
- Also listing cards with nothing in store: rejected by the owner.

### Consequences

- Received Qty counts pieces still waiting for QC, so it can be more than Available + Issued.
- The issue screen offers a newer card the whole line balance; this list gives it only what older cards leave.
