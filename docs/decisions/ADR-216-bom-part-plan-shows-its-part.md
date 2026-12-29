---
id: ADR-216
topic: 'Planning'
subject: 'BOM part plan shows its part'
rev: R0
status: Partly replaced
decided: 05-10-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-305
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/so-planning/components/plan-chip.tsx:87-111; packages/shared/src/schemas/so-planning.ts:218-238; apps/api/src/lib/so-line-coverage.ts:10-37, 152'
---

> **Partly replaced.** Some of the text below is old. Point 3 is gone: Plan Qty no longer adds up child parts as if they were machines. The parts table was moved to the standard table.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-216: A BOM child plan names its part, and the row shows the per-part account

**Date:** 2026-10-05
**Status:** Accepted (owner, from a screenshot of SO/JWSO Planning: "item code, name details
missing of child part")

### Context

`IN-SO-00521` line 1 is **1 × `554117193000` WASHER DRG**. `BOM-0001 "lock elevation"` says one
washer needs **10 × `01037541` WHEEL** and **10 × `01037543-RM` GEAR WHEEL**, so the line carries
two plans — PLN-0008 (WHEEL, 10) and PLN-0009 (GEAR WHEEL, 10). Both rendered as
`PLN-0008 Make · 10 pcs` and `PLN-0009 Make · 10 pcs`: identical. A planner could not tell which
part was in production and which was still waiting on a route card.

The data was never missing. `plans` records the child five ways — `item_id`, `item_code_text`,
`item_name_text`, `bom_child_code`, `bom_parent_code` — and the query already selected the whole
row. `planningPlanSummarySchema` had 26 fields and not one naming an item, so the mapper dropped
them and the screen had nothing to draw.

Tracing that exposed a second fault. `totalPlanned` sums a line's plan quantities, and for these
lines it sums **child parts into a column counted in assemblies**: Order Qty 1 against Plan Qty 20,
and on `IN-SO-00520` Order 5 against Plan 100. `remaining` then floors to zero, so a line can read
**fully planned** while a child part has nothing planned against it.

### Decision

**1. A plan names its part.** `planningPlanSummarySchema` gains `itemId`, `itemCode`,
`itemCodeText`, `itemName`, `itemNameText` and `bomChildCode`, filled from an **aliased**
`plan_item` left-join and mapped in all three places that build a plan summary. Read as
`itemCode ?? itemCodeText` — live wins, snapshot is the fallback, the pattern the Plans list
already uses. The chip, the collapsed Plans cell and the Sort & Filter text all name the part, so
a planner can search for one.

**No revision on a child.** `CODE/REV` carries the CUSTOMER's drawing revision off the parent SO
line and says nothing about a child part. A child shows its bare code.

**`bomChildCode` is THE discriminator** — an ordinary SO-line plan leaves every BOM column null.

**2. The row states the per-part account.** `planningLineSchema` gains `bomChildren`
(`childItemCode`, `childItemName`, `qtyPerSet`, `requiredQty`, `plannedQty`), shown as a table in
the row's ▸ panel, with a part short of its requirement marked and a part planned in full left
unpainted. `requiredQty` is ADR-107's own formula to the letter, so the panel and the server's
create-time cap state the same requirement. Read against the line's **current**
`source_bom_master_id`, so a line whose BOM was swapped lists the parts it uses today. Empty for an
ordinary line, and for a short-closed one whose parts will never be made (ADR-196).

**3. The quantity columns are NOT changed. This is the deliberate half.** `totalPlanned` and
`remaining` keep today's arithmetic, including the fault described above. Correcting the number
means changing `soLinePlannedRaw` (`apps/api/src/lib/so-line-coverage.ts`), which has **five**
readers — the create-plan cap `assertPlanQtyWithinRemaining`, Needs Planning, the Unplanned SO
Lines report, the Planning list's Plan %, and this screen. Changing only this screen was built,
reviewed and **withdrawn**, because it was worse than the fault:

- The ⋯ menu would offer **"Plan 1"** on a line the server then refuses —
  `"Plan Qty (1) cannot be more than Pending to Plan (0)"` — since the cap still sums child plans
  raw. Before the change `remaining` was 0 there, so the action was hidden and screen and server
  agreed by accident.
- Needs Planning and the Unplanned SO Lines report would omit a line this screen said had work
  left, and the Planning list would show 100 % beside a line reading 0 %.
- Replacing the plan sum with covered sets discarded a sibling **assembly** plan's quantity
  (it carries `bom_master_id` but no `bom_child_code`), so adding a child plan made a line go
  _backwards_ from Fully Planned to Partly Planned.

So the per-part account carries the truth instead: the planner sees `GEAR WHEEL 0 of 10` in the ▸
panel even while the line's own figures still read the old way. **The number needs its own
decision, taken across all five readers at once, including the write-path cap.**

### Alternatives considered

- **Show the child code and nothing else** — rejected: it answers the complaint and leaves the
  "fully planned while a part is unplanned" state completely invisible.
- **Correct `totalPlanned` on this screen only** — built and withdrawn; see above. Half a
  correction across a shared rule is a contradiction, not a fix.
- **Correct `soLinePlannedRaw` here too** — rejected for this change: it alters a guard on the
  write path and four read screens at once, which deserves its own plan and its own approval.
- **A second field for "sets planned"** — rejected under §20.1 (one number, one writer).

### Consequences

- No migration, no new table, no new endpoint. Read path only — nothing is written, so §20.1–20.4
  have no surface. §20.5 (_a screen only offers an action whose data that screen already loads_) is
  the rule satisfied: the fields go onto that screen's own response in the same change.
- The plan-item join is **aliased** `plan_item`. The bare `items` name is already taken in that
  file by the parent LINE's item; an unaliased join would show "WASHER DRG" on every chip — the bug
  would look fixed and be worse. `leftJoin` with a `deleted_at` guard: an ad-hoc plan has no item,
  and a deleted item must not make a plan vanish.
- An ordinary line is bit-for-bit unchanged — `bomChildren` empty, `totalPlanned` the original
  expression, and the extra query does not run at all.
- Job-work keeps `bomChildren: []`: a JW line cannot carry a BOM child plan (the BOM modal reads
  `sales_order_lines` only, the JWSO branch reports no BOM, and ADR-107's cap recognises a child
  plan only when `soLineId` is set). Confirmed on both databases — 0 rows.
- Four child-part plans exist today, all on parent `554117193000`, across `IN-SO-00520` and
  `IN-SO-00521`.
- **Open, specified, not built:** the quantity roll-up, as set out in point 3.
