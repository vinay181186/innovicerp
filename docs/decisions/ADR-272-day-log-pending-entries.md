---
id: ADR-272
topic: 'Tasks and Day Log'
subject: 'Day Log pending entries'
rev: R0
status: Partly replaced
decided: 05-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-274
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/day-logs/pending.ts:1; apps/api/src/modules/day-logs/pending.ts:53; apps/api/src/modules/day-logs/leave.ts:1; apps/web/src/modules/day-logs/components/my-day-table.tsx:2'
---

> **Partly replaced.** Some of the text below is old. A person can now mark Personal Leave (live code, 27-11-2026, no decision written), and a reply on a blank date raises one task per sender instead of one per date (274).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-272: Day Log pending entries, Log Date / Log Time, edit lines for Super Admin

**Date:** 2026-11-05
**Status:** Accepted (owner, mockup https://claude.ai/artifact/RzcSYKKJcnkqQyaXKTSG6r, Option I)

### Context

A person could skip a date and nothing showed it. The Super Admin wanted to see who skipped, reply on a date with no entry, and see when an entry was saved and edited.

### Decision

- A date is pending when it is a working day before today, on or after both `companies.day_log_pending_from` (0240) and the login's creation date, with no entry. One rule: `isPendingDate`; SQL returns only the blank dates, and holidays drop through the shared `isWorkingDay`. Part-filled days are not pending.
- Super Admins and Auditors are never pending. Hide page removes a person.
- Orange banner in the shell header on every page, every date, no close, until entered. Mark Leave declined by the owner, so a leave date stays until something is entered.
- Log Date + Log Time after Sr No = `daily_report_lines.created_at`, first save, for every viewer.
- Edit date and time are Super Admin only (Option I): ✎ count on the row, lines inside the opened Working On box. Never in Print / Export.
- Pending Entries tab is Super Admin only. Replies on a blank date hang on the day header (`daily_report_day_replies`, 0239), under the existing day lock. One open task per date (`tasks_day_log_date_open_uq`), closed by `autoCloseLinkedTasks` in the same save as the entry.

### Consequences

- Positive: no second working-day rule, no new lock; a blank day with a reply still counts as blank.
- Negative: a day header can exist with no lines (reply only). `day_log_pending_from` defaults to the IST date 0240 runs on. Owner then asked to count from 28-10-2026 (same day), so 0241 sets every existing company, PROD and TEST, to 2026-10-28. A login created later still starts on its creation date.
- Risks: people who never log see the banner from release until Hide page is set.
