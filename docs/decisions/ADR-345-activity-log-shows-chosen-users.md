---
id: ADR-345
topic: 'Access rights'
subject: 'Activity Log shows chosen users'
rev: R1
status: Latest
decided: 21-12-2026
replaces:
partly_replaces: ADR-019
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/activity-log/service.ts:95; apps/api/src/db/migrations/0279_activity_log_scope.sql:19'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-345: The Activity Log shows a person only the users chosen for them (owner 2026-12-21)

**Date:** 2026-12-21
**Status:** Accepted (owner approved the plan and the mockup).

### Context

The `activitylog_view` right (ADR-257) decides who opens the Activity Log, but whoever opened it read
everyone's entries. So only Super Admins had it. The owner wants to give the page to some people and
choose, per person, whose entries they see.

### Decision

- Access Control › Configure › Tasks › Activity Log gains **Can see entries of**: `All users` or
  `Selected users`. Own entries are always included. Nothing chosen = own entries only.
- Stored on `user_access` (0279): `activity_log_all`, `activity_log_users`. One rule,
  `activityLogUserIds` in `packages/shared`. L6, L7 Auditor and the admin role see everyone; system
  entries (no user) show only to them and to `All users`.
- `listActivityLog` applies it inside the query to the rows, the count and both filter lists, so a
  typed link, a search or an export cannot get around it.
- Amounts in the Detail text (and the two wordings that print one without ₹) read `₹ hidden` for someone without See ₹ on that
  document's page. Search and column filters match the hidden text, not the amount.
- The database policy that let any login read the whole log directly is removed. The API is the only
  reader.
- A save without the two fields (an old tab) keeps the stored choice. Every change is logged by name.

### Alternatives Considered

- Choosing a department instead of users: rejected. The owner asked for particular people.
- Filtering on the screen: rejected. The entries would still reach the browser.

### Consequences

- The History tab of a document is unchanged: it follows the document's own right and shows everyone.
  History of a type with no page of its own (User, Task) follows the Activity Log's right and choice.
- A new employee is not added to anyone's list by itself, except for `All users`.
