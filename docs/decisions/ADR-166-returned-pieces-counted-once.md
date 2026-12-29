---
id: ADR-166
topic: 'Outsourcing (OSP)'
subject: 'Returned pieces counted once'
rev: R2
status: Partly replaced
decided: 16-09-2026
replaces:
partly_replaces: ADR-026, ADR-072, ADR-117
replaced_by:
partly_replaced_by: ADR-179
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/delivery-challans/receipt-cascades.ts:112-223; apps/api/src/modules/delivery-challans/service.ts:1156,1649; apps/api/src/modules/incoming-qc/service.ts:171-225,705'
---

> **Partly replaced.** Some of the text below is old. Incoming QC still fills a normal QC straight after OSP, but no longer a TPI, which must be entered separately.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-166: A returned-to-vendor piece is one piece everywhere — op status, at-vendor, next QC op, stock, JC close

**Date:** 2026-09-16
**Status:** Accepted

### Context

The OSP chain audit (`docs/audits/2026-09-16-osp-chain-gap-report.md`) traced one outsource
op through three return-to-vendor cycles. The PO side was right after ADR-165; the job-card
side was not:

- G1 Accepted replacement pieces never reached the following QC op (the Incoming-QC mirror
  was skipped for `nc_id` GRN lines and the recovery cascade does not reinject for an OSP
  origin) → op 2 "3 pending", JC stuck at qc_pending, a second inspection required, whose
  reject could not be returned to the vendor.
- G2 Incoming QC never ran the JC-completion cascade → a JC whose last op is the OSP op
  never closed and its SO line never closed.
- G3 Stock was never credited for mirrored pieces when the QC op after the OSP op is the JC's
  last op (`creditGrnQcStock` defers mid-route, the mirrored op_log row skipped the QC stock
  cascade).
- G4 `v_jc_op_status` / `v_osp_wip` counted a replacement awaiting Incoming QC as both
  "at vendor" and "in QC" (replacement GRNs inflated `osp_received_qty`; the rtv term used the
  NC's whole rejected qty, even while `disposed` with no challan).
- G5 `outsource_status` froze at `received` for the whole cycle; replacement receipts were
  compared against ordinary sent qty (early `received`, repeated audits/cascades).
- G6 Return challans counted as "already sent" on the PO line, under-allowing a later
  ordinary challan by the returned qty.

### Decision

1. The Incoming-QC mirror onto op_seq+1 runs for replacement lines too (its own guards —
   source op outsource, next op QC, accepted > 0 — are the only conditions).
2. When the mirrored QC op is the JC's last op, the same QC stock cascade op-entry uses
   credits the accepted pieces (`source_type='qc_accept'`); `grn_qc` stays skipped mid-route,
   so each piece is credited once.
3. `submitIncomingQc` ends with `tryCascadeJcComplete` for the source job card.
4. Views (migration 0128): the "not yet returned" term uses ORDINARY receipts
   (`grn.nc_id IS NULL`); the rtv term is split into `at_vendor_qty` (Σ rtv_sent − rtv_received)
   and `open_qty` (Σ rejected − cleared − failed); `at_vendor` uses the first, `available` and
   the `complete` guard the second; `in_qc` keeps all GRNs. `v_osp_wip.returned_qty` is
   ordinary receipts, so it can never exceed sent.
5. `applyReceiveToJcOp` counts ordinary challans only; a return challan going out moves a
   `received` op back to `sent`; when every RTV piece is back and ordinary receipts cover the
   sent qty, the op is `received` again. One helper computes ordinary receipts for both.
6. `sumSentQtyByPoLine` ignores return challans.

### Consequences

- Positive: after any number of cycles the op card, OSP register, Store "At Vendor", next
  QC op, stock ledger and JC/SO closure all agree with the physical pieces.
- Negative: 0128 must be applied to each database by hand before the code that reads the
  new view columns is useful (the code reads no new column, so it is safe either way; the
  numbers are simply still wrong until the views are re-emitted). Existing mirrored rows
  before this change are not back-filled.
- Out of scope (batch 2/3): `v_nc_op_breakup` per-generation double count and its missing
  `disposed` bucket (G7), `parent_nc_id` (G8), PO-reject release / multi-PO rollups / SO
  status op-log-only (G9).

### Addendum (2026-09-16, after `/code-review` of the batch)

Three findings, all fixed before the batch went further:

- The mirror's stock credit lacked op-entry's recovery-child guard (a rework child whose
  origin op is not the parent's terminal op would have booked every recovered piece twice).
  One helper, `recoveryChildCreditsStock`, now serves both `submitQcLog` and the mirror.
- Cancelling a return-to-vendor challan left the NC at `sent_to_vendor` with `rtv_sent_qty`
  set, so the op could never return to `received` and the pieces stayed "at vendor" on
  paper. `cancelDeliveryChallan` now calls `onNcChallanCancelled` (NC back to `disposed`,
  challan link cleared, op restored through the same fully-back predicate, PO line
  recomputed) and no longer reverses `outsource_sent_qty` for a challan that never added
  to it.
- `creditOutsourceReturn` could mark an op `received` while a second RTV NC still had
  pieces out; it now consults `isOspOpFullyBack` too, so there is one definition of
  "received".
