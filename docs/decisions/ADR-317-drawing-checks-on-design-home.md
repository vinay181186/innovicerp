---
id: ADR-317
topic: 'Home and dashboard'
subject: 'Drawing checks on Design home'
rev: R0
status: Partly replaced
decided: 24-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-323, ADR-370
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/dashboard/checks/design.ts:309; apps/api/src/modules/dashboard/checks/design.ts:333'
---

> **Partly replaced.** Some of the text below is old. Changed by ADR-370. The five checks became three when Review / Approve / Release was removed; the waiting-release, correction and old-drawings checks are gone.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-317: Drawing Register checks on the Design home; Drawing Register on the standard lead block

**Date:** 2026-11-24 · **Status:** Accepted (owner "approve. go build")

1. **Five Design checks** (`dashboard/checks/design.ts`, keys in `DASH_CHECK_KEYS`), each read with the
   SAME status rule as Home › Approvals (ADR-311) so the counts agree:
   `des_rev_review` Drawing Revs waiting approval (Under Review, by Sent On) ·
   `des_rev_release` Drawing Revs waiting release (Approved, by Approved On) ·
   `des_rev_correction` Drawing corrections waiting (pending, by Asked On) ·
   `des_rev_blocking` Order lines blocked by drawing (one row per open SO / JWSO line — drafts left out — whose
   Rev is Not released / Under Review / Approved / Rejected, by Due Date; the SO No. opens the order, the Drawing
   Rev the drawing; NOT in the Design badge, its Revs are already counted) ·
   `des_rev_unverified` Old drawings to verify (one row per Unverified Rev with an open line, by earliest Due Date).
   Rev rows open the drawing page (`/drawings/<id>`), whose buttons follow the reader's rights; no
   `actionHref`. The SO No. shown beside a Rev prefers an open order. Visible by Design department tier, as the other Design checks.
2. **Drawing Register lead block (ADR-261):** `leadColumns()` — Sr No · SO No. (ADR-315 "+N" cell via
   overrides) · Created On · Item Code (ABC/1 link) · Item Name, `createdByColumn` last. Row gains
   `createdAt` / `createdByName` (item_revisions.created_at / created_by). The register has no own
   document number, so it joins the guard's no-own-No. list. Fixes the lead-columns guard.
   No migration.
