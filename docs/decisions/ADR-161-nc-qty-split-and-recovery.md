---
id: ADR-161
topic: 'Quality'
subject: 'NC qty split and recovery'
rev: R3
status: Partly replaced
decided: 12-09-2026
replaces:
partly_replaces: ADR-017, ADR-069, ADR-112, ADR-114, ADR-117
replaced_by:
partly_replaced_by: ADR-165, ADR-168, ADR-179, ADR-184, ADR-217
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/nc-register/recovery.ts:93-150,195-300; apps/api/src/modules/nc-register/cascades.ts:518,1109; apps/api/src/modules/goods-receipt-notes/cascades.ts:50-105'
---

> **Partly replaced.** Some of the text below is old. Make Fresh is refused on a PRO's Job Card, the added last QC is Final Inspection and not DIR, TPI after OSP is not filled from Incoming QC, and a failed replacement is counted only on the next NC.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-161: QC–NC handling — rejected pieces are a quantity ledger with a location, not a status flag

**Date:** 2026-09-12
**Status:** Accepted

### Context

The Innovic QC–NC Handling Procedure (R2) requires that every rejected piece has a
visible location (NC raised / under rework / under repair / at vendor / received –
QC pending / scrap / closed), that a disposition may cover part of an NC, that
rework and repair raise a CHILD job card whose output must pass QC before it
rejoins the parent route, that return-to-vendor raises a challan from the NC with
no PO behind it, that an NC cannot close while any of its quantity is unresolved,
and that an outsource op followed by a QC op produces ONE inspection, not two.

The NC module before this had five dispositions, all-or-nothing (ADR-117
"granularity is the whole NC"), rework that stayed in-route (ADR-112), a
return-to-vendor that was a status flag with a "Replacement received" button, and
closure as a bare status flip.

### Decision

1. **Every NC row is exactly one disposition.** `dispose` takes a `qty`; when it
   is less than the open qty, the remainder is SPLIT into a sibling row
   (`split_from_nc_id`, code `<code>/2`) that stays pending. No child table: the
   row's `rejected_qty` is what it owes, `cleared_qty + failed_qty` is what
   recovery has resolved, and the difference is the open qty every gate reads.
2. **Rework and repair raise a child job card** (`<parent>-RW<n>` / `-RP<n>`,
   `parent_job_card_id`, `parent_nc_id`, `origin_op_seq`, `recovery_kind`),
   with NO operations — the user defines the recovery route — and a terminal
   DIR QC is ALWAYS appended when ops are saved. The child's last-op QC credits
   the NC's `cleared_qty` / `failed_qty` and re-injects accepted pieces into the
   parent's origin op as an `op_log` qc row (the mechanism `use_as_is` already
   used). Legacy in-route rework rows (`rework_op_seq` set) keep the ADR-112
   behaviour; new rework dispositions never set `rework_op_seq`.
3. **Return to vendor is a challan raised from the NC** (`delivery_challans.nc_id`,
   `job_card_id`, `reason`; `po_code_text` carries the NC code). Receipt goes
   through the existing DC-receive → auto-GRN (`goods_receipt_notes.nc_id`) →
   Incoming QC path, which credits the NC and re-injects into the origin op
   (through the PO line for an outsource origin, through an op_log row for an
   in-house one).
4. **PO received qty is recomputed, never adjusted in place.**
   `recalcPoLineReceivedQty` now equals Σ ordinary GRN lines − Σ (rejected −
   cleared) over NCs on the line's ops whose challan has been issued. That is
   §12.2 and §12.6 of the procedure as one formula, and it survives every later
   GRN on the line — an additive "-=" would have been overwritten by the next
   recalc.
5. **One closure gate.** `ncCloseBlockedReason` refuses closure while any qty is
   under rework/repair, at vendor, or awaiting Incoming QC, and names the
   shortfall. Scrap requires the `approve` tier on NC Register.
6. **OSP de-duplication.** Incoming QC on an outsource op whose NEXT op is a QC
   op writes that QC op's `op_log` row directly (accepted qty only — rejected
   pieces never reach the next op), so the route shows one inspection.
7. **The job card shows the breakup.** `v_nc_op_breakup` partitions an op's NC
   qty into the procedure's eight locations; the op card renders the non-zero
   rows beside the existing accepted / rejected / pending figures.

### Alternatives considered

- An `nc_dispositions` child table — correct in the abstract, but every screen,
  view and cascade keys on `nc_register.id`; splitting into sibling rows reuses
  all of it and keeps one row = one disposition, which is also how ADR-117 said
  partials should be handled, now done by the system instead of by hand.
- Keeping rework in-route (ADR-112) — the procedure is explicit that rework
  raises a child job card; the in-route path is kept only for rows that already
  use it.
- Deriving the PO received figure on screen instead of changing `received_qty` —
  rejected because the procedure says the PO's received/supplied qty itself is
  adjusted, and because the recompute makes it consistent with the GRN rollup
  rather than fighting it.

### Consequences

- Positive: every requirement of the procedure is enforced server-side; the
  traceability chain SO → JC → op → inspection row → NC → child JC / DC →
  re-inspection → closure is a set of real foreign keys.
- Negative: a pre-existing return-to-vendor NC with no challan can no longer be
  closed by hand — it must go Create DC → receive → Incoming QC. An L3 who
  could scrap before now needs the approve tier.
- Risks: `v_jc_op_status` was re-emitted (from the 0093 text, one additive
  term); `jc-op-card.tsx` and `jc-status-content.tsx` grew past the 400-line
  rule and want splitting.
