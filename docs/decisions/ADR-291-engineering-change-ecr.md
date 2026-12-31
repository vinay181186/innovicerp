---
id: ADR-291
topic: 'Masters'
subject: 'Engineering Change (ECR)'
rev: R3
status: Partly replaced
decided: 14-11-2026
replaces:
partly_replaces: ADR-289
replaced_by:
partly_replaced_by: ADR-323, ADR-352
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/item-revisions/line-rev.ts:364; apps/api/src/modules/engineering-changes/workflow.ts:238; apps/api/src/modules/engineering-changes/implement.ts:251; apps/api/src/lib/jc-op-hold.ts:14'
---

> **Partly replaced.** Some of the text below is old. An Unverified drawing no longer stops a running Job Card or an ECR (323), and a Rev change is now also refused once a PO is made for the item (352).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-291: Engineering Change (ECR) — a Rev change on running work is held, approved by three functions, and split

**Date:** 2026-11-14
**Status:** Accepted (owner approved the fix list, points 3, 4, 5 and new item 3; replaces the D1 rule of 2026-10-31 "a Rev change on a line moves its open Job Cards")

### Context

SOP §5–§6: no silent change to released Job Cards; hold, disposition, then split by revision. Under D1 a line Rev change moved every open Job Card, Plan and PRO at once, so pieces in progress were credited to the new Rev.

### Decision

- A line with an open Job Card or open PRO can no longer change its Drawing Rev directly: "Ln N: ABC/1 has work in progress — raise an Engineering Change (ECR) to move it to ABC/2." Plans with no PRO still move (with the reason rule).
- New document Engineering Change, `IN-ECR-#####` (`engineering_changes`), page `/ecrs` (form key `ecr_create`, Design). Change Type: Documentation only / Interchangeable / Not interchangeable (new item code — records the Replacement Item, moves no work).
- Submit builds the Impact list (open SO / JWSO lines, open Job Cards with Qty Done / WIP / Not Started, stock of the old Rev) and holds every unfinished operation of the affected Job Cards.
- Hold: `jc_ops.hold_*`, one writer `lib/jc-op-hold.ts`. `assertJcOpWorkable` runs after the existing `jc_ops` lock at every writer that moves qty (Op Entry, QC / Final Inspection, start, OSP PR / PO / DC / balance, Incoming QC, NC create / dispose / recovery). It also refuses work on a Job Card whose Rev is not released (closes the BOM-cascade path of ADR-290). Receipts of goods physically back from a vendor are accepted and noted. Reverse of an entry stays allowed. Release: `POST /jc-ops/release-hold` with a note.
- Three sign-offs — Design, Quality, Production — each by a person at L4+ of that department (or Full Access); the raiser cannot sign; one person signs one role only. Approvals page kind `ecr`. A reject lifts the holds.
- Implement (To Rev released, customer approval not pending): per Job Card, Move Qty (≤ not started) goes to a new PRO + Job Card at the new Rev under the same plan — the new `reduceProductionOrderQty` lowers the old PRO / Job Card under the op-1 lock (§20.3), then the in-transaction `createProductionOrderTx` builds the new one. A Job Card with nothing started moves whole through the existing short close. Finished pieces stay on the old Rev. The line takes the new Rev. The ECR closes when no hold is left.

### Alternatives Considered

- Second Job Card under the same PRO — rejected: PRO ↔ Job Card is 1:1 (credit, short close and qty checks read `po.job_card_id`).
- Short close + new plan — rejected: short close takes the whole order and would stop the 6 in progress.

### Consequences

- Positive: every piece keeps the Rev it was made to; nothing moves without three signatures.
- Negative: OSP purchase requests already raised for the old Job Card are not reduced by the move (reduce or cancel by hand); a hand-made JW Job Card (no PRO) is moved by hand.
