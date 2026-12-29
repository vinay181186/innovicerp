---
id: ADR-329
topic: 'Route Card'
subject: 'Approver edits a waiting card'
rev: R3
status: Latest
decided: 03-12-2026
replaces:
partly_replaces: ADR-253, ADR-277
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/enums/route-card-approval.ts:65; apps/api/src/modules/route-cards/service.ts:1559'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-329: Route Card — the approver may edit a card waiting for approval (Save Changes / Save & Approve)

**Date:** 2026-12-03
**Status:** Accepted (owner: "Edit + Return", plan approved 2026-12-03, "yes the creator also get a bell. go")

### Context

ADR-277 locked a Pending Approval card for everybody, approver included. For a one-box fix (a cycle
time, a machine) the approver had to Return to Creator and wait for a resubmit, so small mistakes were
approved as they were.

### Decision

- A Pending card opens for edit only for someone with BOTH the Edit and the Approve tick on Route Card
  Master (`canApproverEditRouteCard` in `packages/shared/src/enums/route-card-approval.ts`; the one
  `canEditRouteCard` rule now reads the Approve tick). The creator with Entry only, Delete and the
  edit-approval replay stay locked.
- Form buttons for this case: **Save Changes** (stays Pending) and **Save & Approve** (the edit and the
  approval in one transaction, `approveAfterSave` on `PUT /route-cards/:id`). Return to Creator stays for
  big rework.
- The card keeps its Route Card Rev (never live). The Item cannot change. Every change is in History,
  old → new, under the approver's name.
- Bells to the creator: Save & Approve → "approved with N changes"; Save Changes by an approver who is
  not the creator → `raiser_rc_changed`.
- §20: plans → card lock order, `expectedUpdatedAt` required for Save & Approve, status re-checked under
  the row lock, conditional UPDATE, save key for retries. 0 migrations.

### Consequences

- Positive: small fixes no longer need a round trip; the creator still sees every change.
- Negative: an approver's own edit is approved by the same person (allowed, like self-approval ADR-198).
