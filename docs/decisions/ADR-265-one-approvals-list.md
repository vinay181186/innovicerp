---
id: ADR-265
topic: 'Approvals'
subject: 'One Approvals list'
rev: R3
status: Latest
decided: 31-10-2026
replaces:
partly_replaces: ADR-130, ADR-190, ADR-202b, ADR-249
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/approvals/routes.ts:24; apps/api/src/modules/approvals/waiting.ts:1; apps/web/src/modules/dashboard/components/approvals-view.tsx:14; apps/web/src/modules/approvals/routes/page.tsx:67'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-265: One Approvals list — waiting for me, decided in place (owner 2026-10-31)

**Date:** 2026-10-31
**Status:** Accepted (owner approved mockup ApprovalsV3 and the 6-point plan with "go")

### Context

Approvals lived in six queues (PO release, new Route Card, Op Entry time change,
change requests on 27 document types, Cancel Requests, Day Log edits). The home showed
some rows and jump-links to Settings → Approvals, whose fixed row of 30+ tabs showed
types with nothing pending. Change-request counts were company-wide (people saw counts
they could not decide) and the top-menu badge added PRs and missed Cancel / Day Log.
Owner: "it's not professional." ERPNext (Frappe Workflow Action) keeps ONE list of open
actions for the user only; decided items leave it.

### Decision

- `GET /approvals/waiting` — one caller-scoped list of every waiting row with counts per
  Approval Type (only types with rows) and `canApprove`. Each source keeps its existing
  eligibility rule; change requests are now filtered to the forms the caller may approve.
- `GET /approvals/history` — Approved / Rejected decisions on the types the caller may
  approve (activity_log for PO / Route Card; decided requests for the rest). Day Log edits
  have no history store and are not listed there.
- Deciding stays on every existing approve / reject endpoint (conditional UPDATE + 409,
  §20.2). No new write path, no migration.
- Web: ONE `ApprovalsList` (DataTable) used by the home Approvals view and the Approvals
  page; `Review (n)` side panel for per-field change requests; the page adds
  `Show: Waiting / Approved / Rejected`. Top-menu badge = the same list's total.
- Removed: the fixed tab row and Masters picker (reverses the earlier "fixed tab row
  always shown" decision), the per-type tab screens, the home jump-links. Home `approvals`
  field is always null (kept for old browsers).

### Alternatives Considered

- Keep the tabs, hide empty ones — rejected: still two places and two counts.
- Client-side merge of the six existing reads — rejected: six round trips and the counts
  could still disagree with the badge.

### Consequences

- Positive: home, page and badge show the same rows and numbers; nothing shown that the
  caller cannot decide; every decision in place.
- Negative: per-type column sets are gone (one common column set).
- Risks: list over 500 rows shows the first 500 (total still exact).
