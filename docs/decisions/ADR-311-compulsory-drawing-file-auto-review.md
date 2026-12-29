---
id: ADR-311
topic: 'Files and attachments'
subject: 'Compulsory drawing file, auto review'
rev: R2
status: Replaced
decided: 23-11-2026
replaces:
partly_replaces: ADR-290
replaced_by: ADR-321, ADR-322, ADR-323
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/item-revisions/line-rev.ts:44; packages/shared/src/schemas/drawing-register.ts:37'
---

> **Replaced.** The text below is old. Do not follow it. The drawing file is no longer asked for on SO (ADR-321) or JWSO (ADR-322), and Review / Approve / Release became Unverified / Verified (ADR-323).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-311: Drawing file compulsory on new SO / JWSO lines; a Rev with a file goes straight to Under Review

**Date:** 2026-11-23
**Status:** Accepted (owner, 23-Nov)

### Context

A Rev typed on an SO line started "Not released" and waited for somebody to press **Send for Review**.
Nobody was told when a Rev waited for Approve or Release (no Approvals row, no bell notice), the SO line
could be saved with no drawing at all, and Design could not release a Rev that had no file.

### Decision

1. **File compulsory:** every NEW SO line and NEW JWSO line of a Make item must carry a drawing file;
   so must a saved line whose Item or Rev changes, and such a file cannot be cleared. Old lines edited
   for other fields are not blocked (owner D3). Equipment SO: the Rev is typed (no `'0'` fallback) and
   the equipment line's file is compulsory on a new SO. One sentence: `drawingFileRequiredMessage`.
   Enforced in `resolveLineRevision` (one point for create, edit and approved edit requests).
2. **No Send for Review:** a Rev that holds a file is `under_review` (`REV_AUTO_REVIEW_FROM`) — born with
   a file, first file adopted, file replaced (also after a Reject, and from Under Review / Approved), from
   every source: SO, JWSO, Route Card, + New Drawing Rev (owner D2 = A). One helper in
   `lib/item-revision.ts`; Activity Log `SUBMIT … sent for review automatically`. The button is gone;
   the endpoint stays for old clients. Unverified records keep Verify & Release.
3. **Approvals:** Home › Approvals lists `rev` (Approve / Reject, Drawing Register Approve tick),
   `revRelease` (Release, Drawing Release switch) and `drawingCorrection` (Drawing Release switch), plus
   bell notices to the same people. Decided through the existing endpoints (§20.2 conditional update,
   `updatedAt` version).
4. **Self-approval (owner D4):** the raiser may Approve, Release, and approve their own drawing correction
   (lifts the ADR-290 second-person rule on corrections).
5. **Backfill 0260:** `draft` + file → `under_review`, one Activity Log row each.

### Alternatives Considered

- SO lines only, keep Send for Review elsewhere — rejected by the owner (D2 = A: one rule).
- Block every edit of an old SO line with no file — rejected (D3: only new lines / Item or Rev change).

### Consequences

- Positive: no Rev waits unseen; Design sees every drawing to check in one list.
- Negative: an SO line can no longer be saved first and the drawing added later.
- Risk: a line with a Plan still needs its new Rev released first (ADR-290 Step 3) — unchanged.
