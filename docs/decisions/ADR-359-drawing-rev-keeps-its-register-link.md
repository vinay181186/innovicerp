---
id: ADR-359
topic: 'Files and attachments'
subject: 'Drawing Rev keeps its Register link'
rev: R3
status: Latest
decided: 26-12-2026
replaces:
partly_replaces: ADR-158
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/sales-orders/service.ts:2207; apps/api/src/modules/job-work-orders/service.ts:1547; apps/api/src/db/migrations/0286_rev_link_guard.sql:43'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-359: A Drawing Rev always carries its Drawing Register link (owner 2026-12-26)

**Date:** 2026-12-26
**Status:** Accepted

### Context

PLN-0093 and PLN-0096 (IN-JW-00016) had approved Rev 0 Route Cards but Create Production Order said
"No Route Card for 01037968/0". Migration 0234 (31-Oct) had unlinked every JWSO line on Rev '0', and its
plans, taking '0' for a server default. The screen kept showing 0 (the line's text) while the link
(`item_revision_id`) that the Route Card is matched on was blank. Saving the line again changed nothing,
because its Rev text had not changed. Live: 6 open JWSO lines and their 6 plans; no SO line.

### Decision

1. **Repair (0285).** The two lines whose Rev the owner confirmed, and their plans, get the link. The
   other four open lines wait for the Rev the owner reads off the drawing. Closed and cancelled orders stay.
2. **Every save repairs.** `restoreOrderRevLinks` (item-revisions/relink.ts) runs at the end of every
   SO / JWSO save on the stored Rev: the line, its plans and their blank RM. It never fails or delays the
   save: a line whose work is already made / bought / booked / sent keeps no link (its stock has no Rev)
   while its plans get theirs, an Obsolete Rev is left, and a plan held by someone else is left for the
   next save. With edit approval ON an unchanged save repairs directly instead of "Nothing to approve".
3. **The database refuses a lost link (0286).** Order line of a MAKE item: a new or changed open line needs
   the link, and an existing link cannot be removed while the Rev stays. A plan cannot be without the link
   its own order line has. An unrelated edit of an old unlinked row still saves.
4. **No automatic '0'.** A new JWSO line without a Rev is refused by the server, as the form already does.
   A stored 0 means the drawing says 0.
5. **Seen early.** Home › Planning check "Drawing Rev link missing" (should be 0), and Create Production
   Order names the lost link instead of a missing Route Card.

### Consequences

- The strict match rule is unchanged: a Rev 3 plan still needs a Rev 3 Route Card.
- A later migration that unlinks a line or a plan stops with an error instead of passing silently.
- The API test harness is let through the guard (as in 0149); rev-link.test.ts turns it on.
