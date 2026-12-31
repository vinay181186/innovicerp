---
id: ADR-309
topic: 'Alerts and messages'
subject: 'Desktop pop-ups for tasks'
rev: R0
status: Partly replaced
decided: 18-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-314, ADR-344, ADR-350
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/push/sender.ts:412; apps/api/src/modules/tasks/notices.ts:24; apps/web/src/modules/dashboard/components/desktop-popups-banner.tsx:27'
---

> **Partly replaced.** Some of the text below is old. The band is no longer only for people with Task Board: it also shows to those who close PROs, issue customer material or do Incoming QC, and pop-ups can be switched off for one login.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-309: Task pop-ups on the laptop (Web Push)

**Date:** 2026-11-18
**Status:** Accepted (owner, 18-11-2026: plan + mockups https://claude.ai/artifact/Apisxix7xPHBK99qdpv6MW
and https://claude.ai/artifact/7xgSsfQoATmGyeo1XkwxJU; "even if my erp screen is not open" → option A;
cancelled = yes; completed → assigner and creator both; Day Log re-ping = no pop-up)

### Context

The owner wants a Windows pop-up when a task is assigned to them or a task they gave is completed,
also when the ERP tab is closed. Before this, task assign / complete did not even reach the bell, and
`tasks` stays off Realtime (private to-dos, ADR-254).

### Decision

- **One record per person per event:** `task_notices` (migration 0257). It feeds the bell (key
  `task:<id>`) AND the pop-up, so they never disagree. Written in the same transaction as the task
  change, from the four writers: `insertAssignedTask`, `moveTaskTo`, `transitionStatus`
  (completed / cancelled), `autoCloseLinkedTasks`. Unique (task, kind, recipient, event time).
- **Who:** assigned → new assignee; completed (by hand or automatically) → assigned_by and created_by;
  cancelled → assignee. Never the person who did it; never a private to-do; no notice for a Day Log
  reply on an already-open task.
- **Delivery:** Web Push (VAPID, `web-push` library) from the API after commit, retried every 60 s up
  to 3 times, dropped after 24 h. A failed push never fails the task action. Keys come from Railway
  env (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`); without them pop-ups are off and the
  bell still works.
- **Browser:** `apps/web/public/sw.js` shows the pop-up and opens `/task-board?view=…&task=<id>` on
  click. It has no fetch handler and caches nothing. Each laptop switches on from the bell
  ("Desktop pop-ups" › Turn on); `push_subscriptions` holds one row per browser. Sign-out removes it.

### Alternatives Considered

- In-tab `new Notification()` from the bell's 60 s poll — rejected: nothing when the ERP tab is
  closed, which is what the owner asked for.
- Making `tasks` live — rejected: Realtime sends whole rows company-wide (ADR-254 privacy).

### Consequences

- Positive: pop-up within seconds with the ERP closed (Chrome / Edge still running); task events now
  also on the bell.
- Negative: one new dependency and two env keys per stack (owner approved). Browser fully quit or
  Windows Do Not Disturb → no pop-up (bell / Windows notification centre keep it).
- No backfill: only events after release make notices.

## ADR-309 addendum: near-instant pop-ups + every-page band

**Date:** 2026-11-19 (owner). (1) The send now waits for the save to commit (`db/after-commit.ts`, used by
`withUserContext` and the Day Log `dayTx`), so a pop-up follows the save in about a second; what remains is the
save itself (≈3–4 s on TEST). (2) A blue band on every page, under the Day Log band, "Desktop pop-ups are off on
this computer. … Turn on", no close button, shown until pop-ups are On in that browser, also after a deliberate
Turn off ("should come back"). Generic wording, not task-specific. Red "blocked" variant with the browser fix
steps; "No box? Click the 🔔 …" hint when the Allow box got no answer (also in the bell row). Hidden for people
without Task Board access, browsers that cannot show pop-ups, and a server without keys. Mockup
https://claude.ai/artifact/XCBvQjZpJSMK12ZMqkMZc1. A browser never lets a site switch pop-ups on without the
person's click, so "on by default" is this band.
