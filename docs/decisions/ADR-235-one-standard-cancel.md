---
id: ADR-235
topic: 'Cancel and delete'
subject: 'One standard Cancel'
rev: R4
status: Partly replaced
decided: 24-10-2026
replaces:
partly_replaces: ADR-026, ADR-051, ADR-102, ADR-103, ADR-193, ADR-194
replaced_by:
partly_replaced_by: ADR-262, ADR-324, ADR-353
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/cancel-requests/registry.ts:70; apps/api/src/modules/cancel-requests/service.ts:11; main/packages/shared/src/schemas/cancel-request.ts:89; apps/api/src/modules/cancel-requests/pending-guard.ts:15'
---

> **Partly replaced.** Some of the text below is old. A Purchase Request and an untouched Party GRN line are now cancelled in one step with the Edit right only, and the same Cancel was extended to NC decisions and Party GRN QC.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-235: One standard Cancel — reason → Cancel Request → Approve → Cancelled, stock reversed, never cascade

**Date:** 2026-10-24
**Status:** Accepted (owner rule 2026-10-16 "to cancel any doc user must write reason, doc go for approval, system must store reason, after approved doc become cancelled"; audit + plan approved 2026-10-24 "continue")

### Context

The 2026-10-23 audit of every document found no single Cancel: Reject, Short Close,
Delete, Reverse and Cancel were mixed per module; GRN, Incoming QC, JW DC, JWSO, Plan,
PRO and Job Card had no real cancel; Party GRN / Party Material Issue "cancel" hid the
document; SO header cancel left stock bookings; Job Card delete checked almost nothing;
the reason sat only in the activity log on ~9 documents. ERPNext / SAP B1 / Odoo all
keep a posted document and mark it Cancelled, reverse stock with opposite entries,
refuse while a downstream document is live, and never reuse the number.

### Decision

1. A live document is never deleted — only Cancelled. Delete (Trash) stays for drafts /
   never-used records (Phase D).
2. Cancel = mandatory reason → `cancel_requests` row (one pending per document) →
   approved by a holder of the Approve tick on that document's page (the requester may
   approve their own; "Cancel now" = request + approve at once) → the document's own
   cancel worker runs in ONE transaction with blockers re-checked. Edit tick = may request.
3. Never cascade. A live downstream document blocks; the preview lists every blocker
   in cancel order with a link ("cancel these first").
4. Stock and counters are reversed by the document's existing single writer
   (`postStockMove` / `postPartyStockMove` opposite entries; §20.1) — the ledger is
   never edited. A cancel that would need stock already used is refused, naming the
   document that used it.
5. The cancelled document stays visible and read-only with its reason, who and when;
   lists filter it; print carries a CANCELLED mark. Numbers are never reused; a
   correction is a new document.
6. While a request is pending the document cannot be edited.
7. One registry (`modules/cancel-requests/registry.ts`): each document type supplies
   lock / blockers / effects / run. Routes: `GET /cancel/:type/:id/preview`,
   `POST /cancel/:type/:id`, `POST /cancel-requests/:id/decide | withdraw`,
   `GET /cancel-requests`. Approvals inbox has a Cancel Requests tab.
8. Phases: A foundation + Invoice, JW Invoice, Customer Dispatch (migration 0217);
   B the other existing cancels (JW Return, CMR, Party GRN / Issue made visible, DC,
   Store Issue, Stock Count, Tool Issue, PR, PO); C new cancels (SO, JWSO, Plan, PRO,
   Job Card, GRN + Incoming QC, DC receipt, JW DC); D delete-only-drafts, master
   in-use checks, Trash restore recompute.
9. GST: the system raises no e-invoice IRN / e-way bill; the invoice cancel dialog
   reminds the user to cancel an IRN / e-way bill on the portal within 24 h.

### Alternatives Considered

- Cascade cancel of the chain — rejected (ERP standard is block; silent chain cancels
  hide stock moves).
- Hard delete / editing the ledger — rejected (CLAUDE.md §6 rule 8, ADR-185).
- Amend (`DOC-0001-1`) — not now; correction = new document (owner may ask later).

### Phase B (2026-10-24, migration 0218)

Ten more documents enrolled through the same registry — no second cancel path:
JW Return, Customer Material Return, Party GRN, Party Material Issue, Delivery
Challan, Item Issue (store issue — its "Reverse" is now its Cancel), Stock Count,
Tool Issue, Purchase Request, Purchase Order. Each module supplies
`lockXForCancel` / `xCancelBlockers` (one rule, preview and worker) /
`cancelXTx` (the module's own writer, in the approval's transaction); the old
`POST /…/:id/cancel` (and `/store-issues/:id/reverse`) routes only create a
Cancel Request. Edit / return / QC / receive / post paths refuse while a
cancel is pending.

- Party GRN / Party Material Issue keep stamping `deleted_at` (every live reader
  unchanged) and now also carry `cancel_reason / cancelled_at / cancelled_by`;
  their lists take `includeCancelled` and show them as Cancelled. 0218 backfills
  old cancels from the deleted stamp and the "[Cancelled] …" remarks line.
- PR / PO: Reject, Short Close and Close Balance stay as they are and share ONE
  writer with Cancel. PR Cancel = nothing ordered; PO Cancel = Draft, or nothing
  received / sent (else Short Close). The PO cancel stamp reuses the
  `short_closed_*` columns (as stop-wholly always did); the screen labels it
  Cancelled.
- GRN, OSP DC, JW DC and return-to-vendor DC senders re-read the PO status after
  locking its lines (`assertPoLinesStillOrderable`) so nothing is received / sent
  against a PO cancelled — or with a cancel pending — a moment earlier.
- Open: an Item Issue against a Job Card has no "material already used" blocker
  (store qty is in kg, JC ops log pieces — owner to decide the rule).

### Phase C, part 1 (2026-10-24, migration 0220)

Five documents that had no real cancel join the registry:

- **Sales Order** — the standard Cancel is the ONLY header-cancel writer
  (`PATCH` status → cancelled is refused). Only a Draft / Open SO; blocked by any
  live plan, Multi-Level Plan, Production Order, hand-raised Job Card, PR / PO
  line, DC, dispatch, invoice, Item Issue, assembly reservation or Service PO.
  The worker releases every stock booking through the delete path's writer
  (`reconcileLineReservations`, order qty 0) and sets the header AND every line
  Cancelled. A Cancelled SO / JWSO is read-only.
- **JWSO** — blocked by any document using a line (`jwLineUsageRows`, now
  ignoring cancelled plans / deleted returns), header-level Party GRN / Issue,
  returned / invoiced pieces, or customer material still in the party store.
- **Plan** — `plan_status = 'cancelled'`; blocked by a Production Order, a live
  Job Card or a live PR made from it. SO stock bookings stay on the SO line.
- **JW DC (outward)** — stock comes back (opposite `jw_out`), PO line Sent
  reopens; blocked by a JW DC receipt. Stamps `deleted_at` + `cancelled_*`.
- **GRN** — only while Incoming QC is untouched and only a GRN not made by a
  DC receipt / JW DC receipt / NC replacement (those wait for the receipt-level
  cancel). Stamps `deleted_at` + `cancelled_*`, recalculates PO received qty and
  status. GRN Delete now refuses the receipt-made GRNs too. Trash never lists or
  restores a cancelled GRN.
- **Item Issue** (owner rule): refused once the Job Card's first operation has an
  entry or is running.
  Part 2 (next): Job Card, Production Order (cancels its own unused Job Card),
  DC receipt, and Incoming QC reversal.

### Phase C, part 2 (2026-10-26, migration 0221)

- **Job Card** — only a card with nothing done on it: no net Op Entry, no
  running op, no live PR / PO / OSP DC for its ops (the auto-raised OSP PR too —
  never cascaded), no NC or rework child, no Item / Tool / Customer Material
  Issue, no stock booking, no JW Return, no stock credited, not built by a
  Production Order (cancel the PRO instead) and not under a short-closed PRO.
  Cancel stamps `deleted_at` on the card + its ops (one stamp) + `cancelled_*`,
  so the ~76 readers of `job_cards.deleted_at` skip it unchanged. Job Card
  Delete now uses the same blocker rule. A plan whose card is cancelled keeps
  its status (as Delete always did) — cancel the plan too if the work is gone.
- **Production Order** — only an Open order with nothing received and no stock
  booked from it; its own Job Card(s) are cancelled with it (owner rule, the one
  exception to "never cascade": the card is part of the order). No new status:
  `deleted_at` + `cancelled_*`, so every status-reading twin (plan coverage,
  JC effective qty, short-closed qty, reports) drops it. The plan's Pending comes
  back through `shiftPlanPending`; a plan this order had covered goes back to
  Planned.
- **DC Receipt (OSP)** and **JW DC Receipt** — only while the auto-GRN's
  Incoming QC is untouched; the receipt cancels its GRN with it. The JC op goes
  back to Sent and the DC to Issued when no longer fully received.
  `delivery_challan_receipts.goods_receipt_note_id` links a receipt to its GRN
  (written on receive; 0221 backfills only certain matches — an unmatched old
  receipt refuses). A return-to-vendor replacement receipt is refused (the NC
  side has no inverse yet).
- Trash never lists or restores a cancelled Job Card / Production Order.
  Part 3 (next): reversing a finished Incoming QC.
