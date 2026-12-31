---
id: ADR-262
topic: 'Purchase'
subject: 'PR has no approval'
rev: R5
status: Latest
decided: 31-10-2026
replaces:
partly_replaces: ADR-015, ADR-036, ADR-189, ADR-190, ADR-198, ADR-235, ADR-249
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/purchase-orders/service.ts:727; apps/api/src/modules/purchase-requests/service.ts:1482; apps/api/src/modules/purchase-requests/service.ts:438; main/packages/shared/src/schemas/cancel-request.ts:89'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-262: Purchase Requests have no approval

**Date:** 2026-10-31
**Status:** Accepted (owner)

### Context

One session kept approving generated PRs; the approval step added nothing. Owner: "remove approval from PR — from now onwards PR generated" (D3: no approval for edit or cancel either).

### Decision

- A PR is ready for a PO the moment it is raised, on every creation path. `assertPrConvertible` refuses only a Cancelled PR. Old `approved` PRs keep the status as history; `open` and `approved` both mean ready.
- Approve / Reject routes answer 409 ("PRs no longer need approval…"); PRs are out of the Approvals page, Home "to approve", notifications (PR raised → PO creators, "ready for a PO").
- Edits save directly (never staged). A PR edit staged before this rule must be decided first (409).
- Cancel is one step on the PR page's Edit tick (`ONE_STEP_CANCEL_DOC_TYPES`, `cancelDeciderRight` in shared — read by server, Cancel dialog and Approvals tab). Short close moves Approve → Edit.
- One "PR waiting for a PO" rule `prWaitingForPoSql` (not cancelled, not short-closed, qty > ordered) for the KPI tile and AL-002 / AL-006 (renamed "PRs Waiting for PO…").
- `approval_config.pr_approval` is no longer read; column kept. Supersedes ADR-198 for PRs (PO self-approval unchanged).
