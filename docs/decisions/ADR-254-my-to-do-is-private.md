---
id: ADR-254
topic: 'Tasks and Day Log'
subject: 'My To-Do is private'
rev: R2
status: Latest
decided: 29-10-2026
replaces:
partly_replaces: ADR-176
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/tasks/history.ts:75; apps/api/src/modules/tasks/history.ts:93; apps/api/src/modules/global-search/service.ts:88; apps/api/src/modules/tasks/list.ts:96'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-254: A My To-Do is private — admins no longer see other people's to-dos

**Date:** 2026-10-29
**Status:** Accepted (owner "yes", 2026-10-29)

### Context

ADR-176 gave admins an All Tasks tab over "every company task". On PROD that put all
14 personal to-dos of 7 people in front of 6 admin logins, who could also open, edit,
cancel and reassign them. Global Search had no per-person rule for tasks at all: any
user with the Tasks page found all 24 PROD tasks.

### Decision

- A My To-Do row (`created_by = assigned_to`, the board's own To-Do test) is seen only
  by its writer — admins included. One rule: `isPrivateTodo` / `privateTodoSql` in
  `tasks/history.ts`, applied inside `canViewTask` and `visibleTasksWhere`, so the
  board, the task detail / link, every task write and Global Search all agree.
- All Tasks (admin) lists and counts only tasks between two people — never a to-do,
  not even the admin's own.
- Global Search scopes `task` rows by `visibleTasksWhere` (per-kind `KindScopes`
  passed into the pure query builder).

### Consequences

- No migration, no data change. Opening someone else's to-do by link → "Task not
  found".
- A personal to-do still cannot be reassigned (unchanged); to hand work over, Assign a
  new task.
- Verified read-only on PROD data: 864 user × task combinations, 0 mismatches.
