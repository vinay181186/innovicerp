---
id: ADR-189
topic: 'Purchase'
subject: 'GRN receives, QC inspects, PO approval'
rev: R2
status: Partly replaced
decided: 26-09-2026
replaces:
partly_replaces: ADR-017, ADR-037, ADR-134, ADR-149, ADR-152, ADR-162
replaced_by:
partly_replaced_by: ADR-246, ADR-262
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/purchase-orders/service.ts:704-721, 1594, 2370-2405; apps/api/src/lib/po-pending.ts:1-60; apps/api/src/modules/goods-receipt-notes/service.ts:1413; apps/api/src/modules/nc-register/cascades.ts:751-754; apps/api/src/modules/purchase-requests/service.ts:1470-1490'
---

> **Partly replaced.** Some of the text below is old. Purchase Requests no longer need approval, a PO has one GST %, and PO Pending is now counted from accepted qty, not received qty.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-189: Purchasing truth — Incoming QC is the only inspector, approval is real, an issued PO can be stopped

**Date:** 2026-09-26
**Status:** Accepted (TEST stack)

### Context

The procure-to-stock audit ("Procure-to-Stock Audit (SO-PR-PO-GRN-Inventory) - Innovic vs ERPNext.pdf")
found 24 code defects against ERPNext. The High ones: a GRN edit credited stock a second time for pieces
Incoming QC had already credited; QC could be typed on the GRN form, bypassing Incoming QC, its NC and
its job-card cascade; a GRN edit had no PO cap or lock; deleting a partly inspected GRN left its stock
credit behind; every PO on TEST was issued without approval (manual POs were born 'open' while approval
only ran on drafts) and PRs were converted unapproved; an issued PO could never be stopped; two
inspectors could race on one GRN line; bought-material rejects left no record.

### Decision

1. **A GRN receives; Incoming QC inspects.** GRN create saves every line QC-pending and ignores QC
   fields; GRN edit never writes QC fields and never credits stock. A line with any inspected qty is
   frozen (qty, item, PO line) and cannot be removed; a GRN with any inspected line cannot be deleted.
   GRN edit locks the touched PO lines and refuses received above PO qty. The GRN form shows QC read-only.
2. **Approval is read, not bypassed.** `approval_config.po_approval` / `pr_approval` (column defaults ON
   when a company has no row): new POs start 'draft' while PO approval is on and go through the
   existing approve (amount ceiling, not self); a PR must be 'approved' to convert while PR approval is
   on. A DC cannot be sent against a draft, closed or cancelled PO.
3. **Short Close of an issued PO** (0151, `purchase_orders.short_closed_*`, all-or-none CHECK): nothing
   received or sent → 'cancelled' and its PRs / outsourced ops released; otherwise 'closed' and every PR
   it drew on counts only what was received (`liveOrderedQtySql`), so the rest is Pending on the PR
   again. Refused while DC material is still at the vendor. The GRN status recompute leaves a stopped PO
   alone.
4. **Incoming QC locks the GRN line** it inspects, and a **bought-material reject raises an NC** with
   no job card (0151: `nc_register.job_card_id` nullable, CHECK job card OR GRN line). Such an NC can
   only be scrapped (closes it with who / when / cost) or returned to the vendor ('disposed'; the RTV DC
   raised from it takes the qty off the PO line's received, so the vendor owes it again); every NC query
   and alert now LEFT JOINs job cards so it is listed.
5. **An approved PO that is edited commercially goes back to draft.** While PO approval is on, an edit
   of an 'open' PO that changes lines, vendor or tax (a revision bump) clears the approval stamps and
   sets 'draft' (logged APPROVAL_WITHDRAWN), so the amount ceiling cannot be bypassed by approving small
   and editing big. Due date / remarks edits do not re-draft, nor does any edit once goods have moved.
   Taking more from a PR on edit applies the same PR-approval rule as create. PRs the system raised from
   a job-card op (`pr_type = 'jw_osp'` / `source_jc_op_id`) are exempt from PR approval — the PO made
   from them is still approved — so the API refuses a hand-made PR that claims either field.

### Consequences

- On TEST all five existing POs were issued unapproved; new ones will wait for approval unless the
  switch is turned off on the Approval Configuration screen.
- Old rows are not rewritten: the two historical bought-material rejects (IN-GRN-00004 / 00005) keep no
  NC.
- A partly received PO that is short-closed keeps its outsourced-op links; the op's un-received
  remainder is ordered on a new PO, which the multi-PO op links already allow.

### Round 2 (same ADR) — one number per fact across the purchasing screens

6. **One On PO / PO Pending rule** (`lib/po-pending.ts`, twin `poLinePendingQty` in shared): a PO
   line's Pending = qty − received_qty, clamped at 0, and 0 once the PO is closed, short-closed or
   cancelled. An item's On PO = Σ Pending over ISSUED (open / partial / qc_pending) POs, except lines
   that cover a job-card op (our own pieces out for processing — At Vendor / in production, and their
   GRN credits no stock) and service POs; a draft is not an order yet. Store Inventory, Item Tracker,
   Open PO Ageing, Vendor PO Summary (Pending Value), the PO saved-report source, the SC dashboard,
   the PO list (server `pendingQty`) and PO detail all read it. Vendor PO Summary's Total Value is the
   saved PO total incl. GST (cancelled excluded), one row per vendor. received_qty is the stored line figure
   (receipts minus return-to-vendor), not a fresh sum of GRN lines.
7. **The PO print states the saved totals** (`subtotal` / `taxAmount` / `totalAmount`), with one tax
   row per GST % the PO carries — the same formula the saved tax uses.
8. **PO edit follows PO create**: a line added against a PR inherits the PR's SO line and job-card op,
   the op is linked (`linkJcOpToPoLine`), the PR is marked converted; a PR the PO stops drawing on
   reopens (Approved / Open) when no other live PO line holds it. A line that covers an outsourced op
   cannot be dropped on edit — reject or short-close releases the op.
9. **A balance-closed PR covers only what was ordered** on its SO line (`prCoverQtyRaw` in
   `lib/so-line-coverage.ts`, used by the shared coverage rule and SO Planning), so the abandoned
   remainder is To Plan again.
10. **Store issue takes Available, not On Hand** (pieces booked for an SO are promised), needs a
    Purpose, is on the activity log, and can be **Reversed** once with a reason (0152): an opposite
    'in' ledger entry; the issue stays listed, marked Reversed. Manual stock adjust is on the activity
    log with its reason. Pager totals of Store Issues and Party GRN now count under the page's filters;
    Party GRN create is logged.
11. **Valuation rate** ignores draft and cancelled POs. **GRN QC**: the tile, the list filter, the
    per-GRN pending count and Incoming QC share one rule — a line waits while received − accepted −
    rejected > 0. **DC receive page** shows Received and Rejected as separate columns, as DC detail
    does, so "Received" means good pieces on both.

### Deferred (round 2)

- **Party (customer) material stays outside the stock ledger.** It is not our stock and is not valued;
  `party_materials.stock_qty` with the Party GRN / cancel trail already accounts for it. Moving it into
  `store_transactions` would mix owned and customer stock in every stock screen — a separate decision.

---
