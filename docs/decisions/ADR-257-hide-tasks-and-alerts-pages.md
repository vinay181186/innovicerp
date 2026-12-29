---
id: ADR-257
topic: 'Access rights'
subject: 'Hide Tasks and Alerts pages'
rev: R2
status: Latest
decided: 30-10-2026
replaces:
partly_replaces: ADR-176
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: main/packages/shared/src/enums/access-control.ts:145; main/packages/shared/src/lib/page-access.ts:312; apps/api/src/modules/activity-log/routes.ts:14; apps/api/src/modules/tasks/service.ts:168'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-257: Tasks & Alerts pages get their own "Hide page" rows

**Date:** 2026-10-30
**Status:** Accepted (owner "all four task" / "go", 2026-10-30)

### Context

The Tasks department had no page rows, so Task Board, Day Log, Alerts and Activity Log
showed to everyone with a Tasks tier and none could be hidden for one person. The server
did not check any right on GET /activity-log: any signed-in user could read the whole
company's log, menu or not.

### Decision

- Four View-only ACCESS_FORMS under `tasks`: `taskboard_view`, `daylog_view`,
  `alerts_view`, `activitylog_view`. Every Tasks tier gives View, so nothing changes for
  anyone with a Tasks tier until an admin ticks **Hide page** on that row. A login with
  no Tasks tier (the menu already hid these pages from them) now also gets no task, Day
  Log or Alerts data from the server. PROD 2026-10-30: every active non-admin login has a
  Tasks tier. No migration.
- PAGE_ACCESS uses them; Task Board and Day Log share `/task-board` and `canOpenPage`
  tells them apart by `?view=` (`DAY_LOG_VIEWS`). The route itself opens on either.
- The server refuses each page's own data when hidden (task list/detail and task actions,
  every /day-logs route, /alerts\*, GET /activity-log, alert e-mail digests).
- Kept open: assigning a task from other pages and Home "Remind" (POST /tasks), and the
  document History tab (/activity-log/history follows the document's rights).
- Owner decision: a person whose Task Board is hidden cannot be given a task — left out of
  the Assign To / Reassign pickers (GET /tasks/user-options still lists everyone, flagged
  `opensTaskBoard`, because Operators and CAPA pick people from it), skipped as the Home
  Remind target, and refused by POST /tasks.
- Team Day Logs leaves out people whose Day Log is hidden; their waiting edits stay in
  Approvals so they can still be decided.
- One rule for "may this other person open page X": `personHolds`
  (access-control/users-with-right.ts), used by the task pickers, the alert digest, Day Log
  Team and the Remind target.

### Consequences

- Positive: each page can be taken away from one person; the Activity Log is no longer
  open to every login.
- Negative: none for existing users (default View).
- Risks: a page hidden while open — the next request is refused by the server.
