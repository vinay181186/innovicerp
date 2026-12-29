---
id: ADR-273
topic: 'Tasks and Day Log'
subject: 'Pending Entries per person'
rev: R0
status: Latest
decided: 05-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/day-logs/routes.ts:173; apps/web/src/modules/day-logs/components/pending-calendar.tsx:1; apps/api/src/modules/day-logs/pending.ts:158'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-273: Pending Entries, one row per person with a calendar pop-up

**Date:** 2026-11-05
**Status:** Accepted

### Context

Owner: Pending Entries should open per person on a calendar, green for filled and red for pending. Chosen from four mockups: Option D, one row per person, calendar in a pop-up.

### Decision

- The list groups the existing `GET /day-logs/pending` rows per person. Print and file stay one row per date.
- New read `GET /day-logs/pending/:id/calendar`, Super Admin only. Red comes from `pendingOf`, so it cannot differ from the banner. An old Leave day is neither green nor red.
- The pop-up reuses `Modal`, `usePersonDay`, `DayReplies` and `PersonReplies`. A green date replies under an entry, not on the whole day. Inbox behaviour is out of scope, another terminal owns it.

### Alternatives Considered

- Calendar under the row, or on its own page: rejected by the owner.
- One reply box on a green date: needs reply and task rule changes that the other terminal owns.

### Consequences

- Positive: no database change; one pending rule for banner, list and calendar.
- Negative: the person page's `from=pending` link is now unused. Left in place because it is read in `tasks/routes/board.tsx`; remove it when that work is done.
