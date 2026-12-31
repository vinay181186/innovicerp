---
id: ADR-312
topic: 'Home and dashboard'
subject: 'Home check View all page'
rev: R3
status: Latest
decided: 23-11-2026
replaces:
partly_replaces: ADR-250, ADR-264, ADR-279
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/dashboard/checks/page.ts:1; apps/web/src/modules/dashboard/routes/check-page.tsx:40; packages/shared/src/lib/page-access.ts:373'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-312: Home check "View all N" = the check's own list; the number opens the next step (owner 2026-11-23)

**Date:** 2026-11-23
**Status:** Accepted (owner approved the real-kit mockup and Phase 1 with "go")

### Context

Home › QC › "QC reports to upload" › "View all 48" opened `/qc-docs?view=dossier`, which is blank
until an order is picked. Audit of all 42 checks: 2 opened a page with the same rows, 26 an
unfiltered or differently-grained list (counts differ), 14 a wrong page (other document type,
empty picker, folder tree). Cause: each check counts with its own query and links to an ordinary
list page that counts with another. Owner also asked for the page to be actionable.

### Decision

- `GET /dashboard/checks/:key` pages the check's OWN inner query (same `checkSummarySql`
  wrapper, same row order) with search; visibility = the home's. `/checks/$key` shows it in the
  SAME table as the home check (no row actions, owner 31-Oct) with ListHeader / ListFooter.
  "View all N" on every check opens it, so N always equals the page total.
- Actionable = the document number opens the page where the check's next step is done
  (`CheckDef.actionHref`, gated by the next-step right; otherwise the document). Phase 1 covers
  the checks whose ids are already in the SQL; Phase 2 adds the missing ids (ops over time,
  OSP send / at vendor, RC pending) and auto-open for TPI / new BOM.
- No migration, no new write path: every next step runs on its existing page.

### Alternatives Considered

- Fix each `href` to a filtered list page — rejected: 14 checks have no such page, and two
  counts could still drift.
- Row ⋯ menus / buttons on the page — rejected by the owner: the home check list has no row
  actions.

### Consequences

- Positive: count and list can never disagree; a new check gets its page for free.
- Negative: the check page shows the check's columns, not the full list page's columns.

## ADR-312 addendum: the home's departments follow the top menu's rule (owner 2026-11-24)

**Date:** 2026-11-24
**Status:** Accepted (owner chose option a)

One shared rule, `canSeeDeptMenu` (packages/shared page-access), decides both the top
menu's department menus and the home's left-menu departments: any access tier in the
department (Full Access / Auditor see all) or Super Admin. The API's `hasDept` and the
web's `shouldShowSection` both call it; the rule itself is unchanged. The home lists
departments in the top menu's order (Quality before Store) under the top menu's names
(Sales & CRM, Quality). Option b (hide a department whose every real page is hidden)
was not chosen.
