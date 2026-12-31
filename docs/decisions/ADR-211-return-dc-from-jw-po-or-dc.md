---
id: ADR-211
topic: 'Delivery Challan and GRN'
subject: 'Return DC from JW PO or DC'
rev: R0
status: Partly replaced
decided: 03-10-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-217
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/nc-register/create-nc-dc.ts:1-12, 78-83; apps/api/src/modules/delivery-challans/rtv-candidates.ts:238-309; apps/api/src/modules/delivery-challans/service.ts:1302-1310; apps/api/src/modules/jw-dc/service.ts:1024'
---

> **Partly replaced.** Some of the text below is old. A return DC can now carry several NCs, and the store JW DC has the same guard.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-211: Return-to-vendor challan also from "Against JW PO / DC" on +New DC

**Date:** 2026-10-03
**Status:** Accepted (owner, 2026-10-03)

### Context

A return-to-vendor (RTV) challan could be raised only by NC No. (NC page "Create DC", or +New DC →
Against NC). The store knows the JW PO No. / the DC No. the pieces went out on, not the NC No. Sending
the rejected pieces on an ordinary Against PO challan instead double counts: the JW PO "sent" rises
past the order, the NC stays "waiting for challan" (a second challan is possible), and the return is
booked as an ordinary receipt so the NC never closes.

### Decision

- +New DC gets a third source, **Against JW PO / DC**: search by PO No. or Sent on DC No., list the
  RTV NCs behind it (`GET /delivery-challans/rtv-candidates`), pick ONE, and save through the existing
  `POST /nc-register/:id/create-dc` (createNcDc). One writer for RTV qty (CLAUDE.md §20.1); the
  one-challan-per-NC lock + 0181 unique index cover every route.
- "Ready" uses the same SQL predicate as the NC list's `pendingRtvChallan` (one shared fragment).
  Vendor-sourced NCs still pending QC show greyed as "Waiting for QC Decision".
- **One challan per NC** (owner) — no multi-NC challan, no schema change.
- **Permission (owner):** OSP Outward DC **entry** alone raises the RTV challan, on every route
  (createNcDc no longer needs NC Register edit or the op-entry role). Disposing the NC stays with QC.
- **Against PO guard:** the save is refused (409, details.kind = 'rtv_pending') when a PO line on
  the challan has an RTV NC ready or awaiting decision, unless the store ticks "These are new pieces,
  not the ones waiting to go back" (`rtvConfirmedNcIds` = the NCs shown when ticked, not stored; an NC
  not in that list blocks again). Checked inside the save's transaction, before any write. The NC
  writers do not take the PO-line lock, so an NC committed in the same instant as the save can slip
  past; the next save re-checks. A plain block was rejected: a JW PO with balance still due must be
  able to send genuinely new pieces.

### Consequences

- No migration. Old routes (NC page, Against NC, GRN Against NC / JW PO / DC, cancel) unchanged.
- An NC logged at an outsource op without a GRN, or a repeat reject (tied to the return challan), has
  no "Sent on DC No." of the original DC — it is found by PO No.
- Not covered: the store JW DC Outward (jw-dc module) has no such guard.
