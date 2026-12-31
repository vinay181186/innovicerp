---
id: ADR-268
topic: 'Planning'
subject: 'Planning list, one row per POL'
rev: R0
status: Partly replaced
decided: 04-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-279, ADR-295, ADR-306
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/so-planning/components/line-list-columns.tsx:1; apps/api/src/modules/so-planning/list-lines.ts:1; main/packages/shared/src/lib/planning-doc-codes.ts:13; apps/api/src/modules/so-planning/service.ts:228'
---

> **Partly replaced.** Some of the text below is old. The column set changed: Created On sits after the SO No. with the time under it, Internal SO No. is gone, and a Party GRN Status column was added.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-268: SO/JWSO Planning list — one row per POL (owner 2026-11-04)

**Date:** 2026-11-04
**Status:** Accepted (owner approved plan + mockup)

### Context

The first Planning screen drew one row per order ("Lines 4"), so a planner had to open each
order to see which POL had which item, Route Card or Production Order. An order covered only by
draft plans also read "Fully Planned" while its lines read "In Planning" (open since ADR-209).

### Decision

- `GET /so-planning/lines` — one row per live line (not cancelled, on an open SO or JWSO). SO and
  JWSO alike. Columns: lead block (Sr No · SO No. · Internal SO No. · POL · Item Code · Item Name ·
  Created On · Created Time) · Ln · Customer · Type · Due Date · Order Qty · Plan Qty · To Plan ·
  % Planned · Plan Status · Created By. Lines column gone.
- RC No. / PRO No. / JC No. are NOT on this list (owner, after seeing it on TEST): they stay inside the
  order, after clicking a row, unchanged. Search still finds a line by those numbers.
- A POL with several plans / PROs stays ONE row — two rows would make the Order Qty read double.
- `GET /so-planning` stays: the Create Plan picker reads it, one row per order.
- The "Matching lines" tab is deleted: the list IS the lines, and search now covers every page.
- RC / PRO / JC rule moved to `packages/shared/src/lib/planning-doc-codes.ts`, so the cells inside
  the order and the server's search read one rule. Plan loading is one batched helper
  (`so-planning/plan-summaries.ts`) for SO and JWSO detail. The list reads named columns only
  (`list-lines-plans.ts`, same live-plan rule and RC join), one query for both sources, because it
  runs for every open line on every page; `list-lines.test.ts` compares each plan with the detail.
- JWSO order view fixed so it agrees with the list: a short-closed line reads To Plan 0 / Fully
  Planned, and a direct rework or repair Job Card is not cover (both already so on the SO path).
- New table key `planningLineList`, so an old saved ▾ filter cannot ask for a dead field; each
  user's saved column layout for this screen resets once.

- Direct Job Card rule, SO and JWSO: a card that is any live plan's `jc_id`, wherever that plan sits, is
  not direct cover. Same as the SQL twin `soLineDirectJcRaw`; the old code checked only the order's plans.

### Alternatives Considered

- One row per PRO — rejected by the owner's "one row per POL"; doubles Order Qty.
- Per-order detail in a loop — rejected: about 15 queries per order on every page (rule 6).
- SQL paging — rejected: Plan Status and % are worked out by the shared rule in code, so filter and
  sort stay in memory like ADR-201's list.

### Consequences

- Positive: same figure on the list and in the order; at most 8 queries for a page however many orders.
- Negative: every page request reads every open line. Speed on PROD-size data not measured before
  release (PROD read not available to the session).
- A plan or Job Card change reaches the list by the 60 s poll, not live: `plans` is not a live table,
  and `job_cards` changes at every op log. Production Orders, Route Cards, SO lines and PRs are live.
- Open: the JW branch of `GET /so-planning` (Create Plan picker) still counts a short-closed line as
  not covered, so the picker can offer a JWSO with nothing left to plan; the server refuses the plan.
