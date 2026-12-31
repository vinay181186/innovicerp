---
id: ADR-225
topic: 'BOM'
subject: 'Multi-Level BOM and Plan'
rev: R5
status: Latest
decided: 08-10-2026
replaces:
partly_replaces: ADR-215, ADR-218
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/ml-bom/guards.ts:214; apps/api/src/modules/ml-bom/lines.ts:100'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-225: Multi-Level BOM — a separate BOM that nests, built the ERPNext way

**Date:** 2026-10-08
**Status:** Accepted (owner, 2026-10-08) — phase 1 building

### Context

BOM Master is one level deep: a line points at an item, never at that item's BOM, and nothing reads
a child's own BOM (ADR-109/110 open items; BOM store audit G1, G3, G16). The owner decided to keep
BOM Master exactly as it is and add a SEPARATE multi-level BOM, the ERPNext way, reusing the
documents the ERP already has. Plan: `Master-Plan/Multi-Level-BOM-Plan.md` (outside the repo).

### Decision

- New document **Multi-Level BOM** (`IN-MLB-#####`, Design, access key `mlbom_create`). Tables
  `ml_boms`, `ml_bom_lines`, `ml_bom_revisions` (0202). BOM Master tables, screens and the
  Equipment SO → Assembly Tracker flow are not touched. The new feature never writes
  `sales_orders.bom_master_id` or `sales_order_lines.source_bom_master_id`, so the BOM-8 cascade can
  never fire from it.
- A line nests by **link**: a Manufacture line whose child item has a Default Multi-Level BOM links
  that BOM (`child_ml_bom_id`), resolved on the server, never chosen by the caller. A composite FK
  `(child_ml_bom_id, child_item_id) → ml_boms(id, item_id)` makes a link to another item's BOM
  impossible even for a bug.
- **Buy / Outsource lines ignore the child's BOM** (owner decision 9) — the line type is what the
  author typed on purpose; "has a BOM somewhere" is only an inference.
- One **Default** per item (partial unique index). Every BOM is created with no status (as ADR-223).
- **No loops, max 10 levels.** Checked on every write that can change links, under a per-company
  advisory lock so two concurrent saves cannot each add half a loop; the check also walks upward so
  no ancestor tree exceeds 10 levels.
- **Exploded Qty** is computed in full precision down the tree and rounded to 3 decimals once
  (TEST DB check found decimals growing per level when rounded at each step).
- Names reuse NAMING.md: `Qty per Set`, BOM line type labels (Manufacture / Buy / Outsource),
  `RM Grade` / `RM Size`. New names added there: Multi-Level BOM, Default, Sub-Assembly, Level,
  Levels, Exploded Qty, Exploded Items, Used In.

Owner decisions (2026-10-08, the plan's recommendations): 1 names IN-MLB / IN-MLP; 2 every level is
built Plan → Production Order → Job Card (Assembly Tracker not used); 3 first release on
Component / With-Material SO lines whose item is an assembly; 4 no skip-a-level switch; 5 Short =
Required − Available − Open PO − Open PR; 6 one SO line uses old or new BOM, never both; 7 import
over an item that has a BOM makes a new revision; 8 an import code not in Item Master is refused;
9 Buy wins over the item's own BOM.

### Phases

1 Multi-Level BOM master · 2 Excel import · 3 Multi-Level Plan (read-only, tree copied and revision
pinned) · 4 create orders (the only phase that changes existing code: plan coverage rule + SQL twin,
plan cap, Production Order grade check, Job Card material need, Item Issue guard, old BOM popup and
BOM-8 cascade must ignore new plans) · 5 reports & print · 6 cost (only if asked).

### Alternatives considered

- Add a child-BOM column to `bom_master_lines` — rejected: the owner asked for BOM Master to stay as
  it is, and every downstream service is hard-wired to its one-level shape.
- Store the exploded list on the BOM (ERPNext `exploded_items`) — rejected: a stored copy goes stale
  when a child BOM changes. The tree is computed on read; the Multi-Level Plan (phase 3) copies it
  at plan time, which is where pinning is actually needed.
- Reuse the Assembly Tracker for sub-assemblies — rejected: Equipment-SO only, one BOM per SO,
  parts pooled per SO.

### Consequences

- Phase 1 and 2 cannot affect any existing figure — new tables only.
- No edit-approval gate on Multi-Level BOM yet (the gate ships OFF); registry entry is a follow-up.

### ADR-225 update — phases 2 and 3 (2026-10-09)

- **Excel import** (`POST /ml-boms/import`): one parent → child row per sheet row; Preview (dry run) and
  Import run ONE rule set; the whole file saves in one transaction or nothing does, bottom-up so each
  parent links its child's new Default; a revise writes the same per-line History as a screen edit.
  Template built by the app (Text code columns, Line Type list, Qty > 0).
- **Multi-Level Plan** (`IN-MLP-#####`, Planning, `mlplan_create`): copies the tree and works out
  Gross Need / From Stock / On PO / PR / Net Need ONCE (ERPNext "Get Sub Assembly Items"); a
  sub-assembly's children are worked from ITS Net Need. Refresh (Draft only) re-copies from the item's
  live Default BOM. Live netting was rejected: it re-opens Net Need every time issued stock leaves.
- **One SO line = Multi-Level Plan OR ordinary plans, never both** (decision 6 widened after review:
  an ML plan beside a route-card plan double-planned the line). Guards: SO cancel / back-to-draft /
  delete / type change / line close-short / line qty below Plan Qty all refused while a live
  Multi-Level Plan exists.
- **Supply pools exclude PRs already bound to demand** (`source_so_line_id`) and PO lines raised from
  them (also the legacy `pr.po_id` path) — they are someone else's supply. The base filters are now one
  shared SQL builder in `lib/po-pending.ts` / `reorder-rule.ts` (existing callers render byte-identical).
- Names: `On Order` and `Ordered` are banned in NAMING.md, so the plan uses `On PO / PR`, `Raised`,
  `To Raise`. Known limit: free stock is not reserved by a plan — two plans see the same stock (as
  ERPNext's projected qty).

### ADR-225 update — phase 4, raising orders (2026-10-09)

- `POST /ml-plans/:id/orders` raises, per chosen row, the existing document: Manufacture → route-card
  Plan; Buy → PR (vendor TBD, like a Planning PR); Outsource → full-outsource Plan (Vendor + Process).
  Only the TOP row's plan carries the SO line; every other doc carries `ml_plan_node_id` and no SO
  line, so SO-line coverage never moves. One transaction; the first order Releases the plan.
- **The To Raise cap is enforced by EVERY writer** (§20.3): raise (under the ml_plans row lock), plan
  qty edit, PR qty edit, and Trash restore of a raised PR. A raised PR's item cannot change.
- Raising needs Multi-Level Plan entry **and** Plan create (Manufacture / Outsource rows) **and** PR
  create (Buy rows) rights — per-page OFF switches hold.
- Lock order: the ml_plans row first, then the creators' own series / line locks (no up-front SO line
  lock — the SO guards and createPlanInTx already refuse anything else on that line).
- A plan raised from a row that has child rows (`mlIsAssembly`) needs no raw material: the Production
  Order check skips it (server `planIsMlAssembly`, screen `plan.mlIsAssembly`); a leaf part still
  needs RM. Its Job Card's material = its child rows × JC qty (`jcRequirements`, one function for the
  Material view and the Item Issue cap). The issue cap now sums every slip line of an item (Job Card
  and Assembly SO) — before, a part on two lines passed.
- DI-001 no longer reports Job Cards whose plan came from a Multi-Level Plan.

### ADR-225 update — phases 5 and 6, reports, prints, cost (2026-10-09)

- Reports: `ml-bom-exploded` (Design) and `ml-plan-to-raise` (Planning, one statement, same Raised
  rule as the plan detail via `raisedByNodeSql`). Prints: Multi-Level BOM tree and Multi-Level Plan
  rows on the Innovic Sheet; the print window opens inside the click (`openSheetHtmlWindow` gained an
  optional target window — every existing caller unchanged).
- **Cost is an ESTIMATE**, price-gated (`canSeeFormPrice(user,'mlbom_create')`, Cost tab hidden
  otherwise). Bought rate = the Stock Valuation rule (last GRN's PO rate, else last PO), now one shared
  SQL builder (`stock-valuation/rate-rule.ts`, Stock Valuation's query proven byte-identical). Made
  leaf = Route Card RM item rate × RM Qty per Piece + operations (cycle time × machine Hour Rate);
  Outsource row's rate is a processing charge → Operations; sub-assemblies roll up. A row that needed
  a rate and had none (no RM rate, an OSP step, a timed step on a machine with no Hour Rate) counts in
  No Rate and adds 0 — the screen says the total is a floor. Route Card OSP steps have no rate column
  today; costing them needs a schema change (not done).
- End-to-end check: phases 1-6 server code run against the TEST database inside one rolled-back
  transaction (BOMs, links, loop refusal, tree, cost, import preview, eligibility, plan snapshot, raise,
  To Raise cap, SO guard, both reports) — all as designed; nothing left on TEST.

---
