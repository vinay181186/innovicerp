---
id: ADR-193
topic: 'Store and stock'
subject: 'One stock writer, item issue, stock count'
rev: R3
status: Partly replaced
decided: 28-09-2026
replaces: ADR-109, ADR-115
partly_replaces: ADR-030, ADR-116, ADR-128, ADR-129
replaced_by:
partly_replaced_by: ADR-218, ADR-235
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/stock-ledger.ts:145-262; packages/shared/src/enums/item-type.ts:10-110; apps/api/src/modules/stock-counts/service.ts:293-314; apps/api/src/modules/store-issues/routes.ts:59-63; apps/web/src/modules/plans/components/plan-form.tsx:6, 183'
---

> **Partly replaced.** Some of the text below is old. Item Issue is taken back by a Cancel Request instead of a direct Reverse, plan screens only show the raw material, and a sixth Item Type, Party Supplied Material, was added.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-193: Store redesign — one stock writer, decimal stock, issue against the job

**Date:** 2026-09-28
**Status:** Accepted (phase 1a delivered; phases 1b–5 follow, see `docs/specs/STORE_REDESIGN_ADR-193.md`)

### Context

The Store Department audit (22 findings) and the owner's decisions (Q1–Q6, 2026-09-28): the store
issues parts against the assembly SO and "Complete" only checks them (Q3); item type is chosen at
item creation (Q2); instruments by serial number (Q4); reorder with one-click PR (Q5). Eleven modules
each wrote ledger rows with their own lock / read / check code, and every stock quantity was an
integer, so KGS / MTR material could not be issued as 12.5.

### Decision (phase 1a)

1. **One writer.** `lib/stock-ledger.ts postStockMove` is the only code that inserts
   `store_transactions`: locks the item, reads In Stock / Booked / Available inside the lock, refuses a
   fractional qty for NOS / SET, applies the caller's guard, inserts. Guards: `available` (store issue,
   tool issue, JW DC out, adjust −), `on_hand` (dispatch, JW return — they consume their own booking),
   `none` (credits and compensating reversals; legacy assembly until phase 3).
2. **Decimal stock** (0153): ledger qty / before / after and `item_stock_balances.on_hand_qty` are
   numeric(14,3); trigger and the two stock views recreated numeric. Drizzle custom type `stockQty`
   maps numeric ↔ JS number, so no caller changes type. Stock read-outs cast `::float8`, not `::int`.
3. **Ledger names its document**: source types store_issue, store_return, tool_issue, tool_return,
   stock_count (item / tool issues no longer post as 'other').
4. Tool issue, JW DC outward and manual adjust − now take **Available** stock (booked pieces refused).
5. Dead ledger writers removed (`writeStoreTxnOnQcAccept`, `writeStoreTxnOnDcReceive`).

### Alternatives considered

- Upgrade drizzle for numeric `mode: 'number'` — rejected for now: a framework upgrade across the repo for one type.
- Keep integer and store grams / millimetres — rejected: every screen would convert units.
- Patch each writer in place — rejected: the drift between eleven copies is what the audit found.

### Consequences

- Verified on TEST: 11 scenario tests (NOS 2.5 refused, KGS 12.5 / 12.25 end to end, booked stock
  refused for adjust / tool issue, new ledger source types, balances = Σ ledger) and 529 + 923
  cross-screen figures, 0 mismatches.
- PROD must run 0153 before test → main. Reservations stay whole numbers (finished goods).

### ADR-193 phase 1b — item types + small gaps (2026-09-28)

- **Item Type chosen at creation** (Q2, 0154): raw_material | component | assembly | consumable | tool.
  No default — the form starts on "Choose Item Type…", the Excel import refuses a blank cell. One
  capability map `ITEM_TYPE_RULES` (shared) holds label + behaviour flags; screens read it.
- Type change to / from Tool / Instrument refused once stock has moved (instrument history differs);
  other changes allowed and logged with before → after.
- **Store reads need a view right**: Store / Inventory, ledger, item balance, Item and Tool Issue lists
  accept any of item / issue / tool issue / GRN / plan / PR / PO / production order / job card /
  dispatch view (wide on purpose so no planner or buyer is locked out).
- JW DC outward / inward: `ospdc_create` entry + activity log (0 JW DC rows on either DB).
- Activity log on Set Min Stock and Party Material create / edit / delete; Tool Issue pager total
  follows the filter; Stock Balance report offers every item type.
- Verified on TEST: 11 scenario tests pass (incl. non-admin manager still opens Store / Inventory);
  541 + 927 cross-screen figures, 0 mismatches. PROD must run 0154 before test → main.

### ADR-193 phase 2 — Stock Count (2026-09-28)

- New document **Stock Count** `IN-SC-#####` (0155, ERPNext Stock Reconciliation) for opening stock and
  periodic counts: Draft → Submitted → Posted | Cancelled. Many items per count or an Excel upload
  (codes resolved by the server; unknown codes listed, never guessed).
- Each line's In Stock is **snapshotted when the line is keyed** (kept while its counted qty is unchanged); **Approve** (a different user, `stockcount_create` approve)
  posts counted − snapshot through the single stock writer (source `stock_count`), so issues made
  after the count stay real. A count that would leave stock below what was issued since is refused
  ("recount"); one that would leave less than is booked for SOs needs a confirmed reason.
- A posted count is never edited or cancelled — a new count corrects it. Number under an advisory
  lock (no duplicate IN-SC numbers).
- Verified on TEST: 14 scenario tests (C1–C14) pass.

### ADR-193 phase 3a — raw-material item + qty per piece (2026-09-28)

- Route Card (source of truth) → Plan → Production Order / Execute → Job Card carry `raw_material_item_id`
  - `rm_qty_per_piece` (0156) beside grade / size. Required on a JC = qty per piece × JC qty.
- One check `lib/rm-item.ts resolveRmItem`: both or neither; the item must be Raw Material or Component
  (ITEM_TYPE_RULES.jobMaterial). On update an omitted field keeps the saved value; only null clears.
- SO Planning "+ Plan" (sends nothing) defaults the pair from the item's Route Card. Supplementary JC
  copies it; rework / repair cards carry none (nothing new is cut). BOM child JCs: none.
- Verified on TEST: 5 scenarios pass; 642 + 967 cross-screen figures, 0 mismatches.

### ADR-193 phase 3b — Item Issue slip with lines; issue against the job (2026-09-28)

- An Item Issue is a slip (store_issues) with lines (store_issue_lines, 0157), issued against ONE of: a Job
  Card, an Assembly (Equipment) SO, or General / Consumable (Department required). Issued To = an Operator
  (preferred) or a typed name.
- Required / Issued / Returned / To Issue are DERIVED (`lib/material-requirement.ts`), never stored. Reversed
  slips never count. Job Card: Required = RM Qty per piece × Order Qty (only the RM item is capped).
  Assembly SO: Required = Qty per Set × Units (Σ order qty of live lines); only BOM parts may be issued.
- More than To Issue → 409 `{ needsConfirmation, over[{ itemCode, toIssueQty, qty }] }`; posting it needs a
  reason AND Approve on Item Issue (403 otherwise). The reason goes to the activity log.
- Return: leftovers back, any qty up to Still Out, per line; the slip stays. Reverse: whole slip, only while
  nothing was returned from it (else 409 "use Return"). Both lock the slip, then the items.
- Create locks every line's item in id order, then reads To Issue under the lock; the ISS- number is
  allocated under a per-company advisory lock (review F1 — item locks do not serialise the MAX+1).
- Read-only Material view: `GET /material/job-cards/:id`, `GET /material/sales-orders/:id`; shown as the Job
  Card's "Material" tab and a Material panel on the Assembly Tracker, each with "Issue from Store".
- Names follow docs/NAMING.md: `To Issue` (not Balance — reserved/banned), `Still Out`, `Reserved`
  (register name for booked qty), `Fitted` (register's `Consumed` means reserved qty used — different fact).
- Deferred to 3c (by design): assembly reservations, Complete consuming issued parts (`Fitted`), M5–M9,
  M12–M15. A closed / cancelled Assembly SO takes no more issues; a Job Card's status is not checked yet.
- Verified on TEST: 25 scenarios pass; 695 + 1009 cross-screen figures, 0 mismatches.

### ADR-193 phase 3c — reserve parts for an assembly SO; Complete only checks and fits (2026-09-28)

- Owner decision (Q3): the store issues parts against the assembly SO; Complete only checks the parts are
  out and adds the finished machine. Complete no longer takes component stock (0 assembly units existed on
  TEST and PROD, so no old unit needed converting).
- Reserve Parts (Planning entry): holds free stock for an SO's BOM parts in `assembly_part_reservations`
  (0158) — never beyond To Issue − Reserved, never beyond Available (409 names who holds the rest). Release
  (Planning entry + reason). "Reserved" everywhere = sales + assembly reservations (the view sums both).
- An issue against the SO may use Available + its own reservation (`postStockMove` `allowance`); the own
  reservation is used first and recorded on the line; a Reverse gives it back (never into a released row
  or a closed / cancelled SO).
- Complete: SO row locked (`FOR NO KEY UPDATE` — `FOR UPDATE` would deadlock with inserts whose foreign key
  points at the SO). Parts short → 409 "issue from the store first"; last units with Still Out ≠ BOM need →
  reason required; fitted rows in `assembly_unit_consumptions`; last unit releases leftover reservations.
  Undo soft-deletes the fitted rows (parts are Still Out again) and reverses the machine credit.
- Fitted parts cannot be Returned or the slip Reversed. An SO holding item issues or reserved parts cannot
  be cancelled or deleted. No new reservations once every unit is assembled.
- Tracker "can assemble" counts Still Out ÷ Qty per Set, not store stock.
- Verified on TEST: 27 scenarios pass (+ phase 3b 25 / 25 again); 881 + 1223 cross-screen figures, 0 mismatches.
- Not done: modules/assembly/service.test.ts + routes.test.ts still expect the old stock debit (they run on
  PROD, so not run); a rare lock-order case when the finished item is itself issued in the same moment.

### ADR-193 phase 4 — instrument register + tool issue rewrite (2026-09-28)

- Owner decision Q4: instruments tracked one by one by Instrument Serial No.; the Store In-charge (approve
  tier, never the person who recorded it) decides write-offs.
- A Tool / Instrument item is bulk (qty) or `track_serial` (one `instruments` row per piece). Registering never
  moves stock — it names a piece already received (GRN / Stock Count): In Store + At Calibration ≤ On Hand,
  enforced inside `postStockMove` for every move of a serial item ("mark the missing one Lost or Scrapped first").
- Tool Issue: to an Operator (or a typed name), optional Job Card, expected return. Serial tools by picking
  instruments; overdue or failed calibration, At Calibration and a pending write-off block issue.
- Return: Good → stock; Consumed → closed (normal wear); Damaged / Lost → write-off pending. Approve moves no
  stock (it left at issue); Scrap of an in-store instrument → OUT `tool_writeoff`. Reject Damaged → back to
  stock as Good; reject Lost → Still Out again. Cancel only while nothing was returned.
- Tools cannot go out on an Item Issue (P39). Alerts AL-020 (calibration due in 7 days / overdue) and AL-021
  (tools not returned by the expected date).
- Names: Instrument Serial No. (plain "Serial No." is the assembly batch serial), Still Out (the register bans
  "Outstanding" for qty).
- Review fixes: flags re-read after the instrument lock; Mark Missing (Lost write-off, OUT 1 on approval);
  serial correction while never issued; no future / back-dated dates that dodge calibration.
- Verified on TEST: 31 scenarios pass; 3b 25/25 and 3c 27/27 again; 972 + 1369 cross-screen figures, 0 mismatches.

### ADR-193 phase 5 — reorder level, one-click PR, consumption report (2026-09-29)

- Owner decision Q5: Reorder Level + Reorder Qty per item; alert + one-click PR, never automatic.
- "Min Qty" is renamed **Reorder Level** (same column, now decimal). **Below Reorder** = reorderable item type, Reorder
  Level > 0 and Available + On PO < Reorder Level (Available leaves out reserved stock) — the same rule on Store
  Inventory, the Reorder List, AL-019, the production dashboard and stock valuation.
- **Reorder List** (Store): suggested PR qty = max(Reorder Qty, shortfall to the level), whole for NOS / SET; suggested
  vendor = last live PO's active vendor (no OSP / service POs). Raise PRs → one Open PR per item through the PR
  module's own insert (`insertPurchaseRequestTx`), so numbering, approval (ADR-189) and the activity log are the
  same as a hand-raised PR; per-company lock; an item with an open standard PR balance is skipped. The Store row's
  Raise PR now opens the Reorder List so there is one path.
- Tools are reorderable (inserts and bits wear out); assemblies are not.
- Report **Material Consumption**: Item Issue lines net of returns, reversed slips excluded, by month / item /
  issue against / reference / department / issued to.
- Verified on TEST: 13 scenarios pass; 3b 25/25, 3c 27/27, 4 31/31 again; 1148 + 1547 cross-screen figures, 0 mismatches.
- Follow-up (2026-09-29): a closed Job Card, or one whose Production Order was short-closed (ADR-182), takes no
  new Item Issues (returns still allowed). Reports can carry a plain-words `note`; Material Consumption says so when
  it stops at 2,000 rows.
