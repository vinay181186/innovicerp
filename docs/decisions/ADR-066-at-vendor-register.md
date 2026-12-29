---
id: ADR-066
topic: 'Outsourcing (OSP)'
subject: 'At-Vendor Register'
rev: R0
status: Partly replaced
decided: 21-07-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-073, ADR-141, ADR-276
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/delivery-challans/routes/list.tsx:60-62,232; apps/web/src/modules/osp-wip/components/osp-at-vendor-register.tsx:1-11; apps/api/src/db/migrations/0130_osp_rollups_all_po_lines.sql:336'
---

> **Partly replaced.** Some of the text below is old. It is no longer its own page in Store; it is a tab on OSP Outward DC and has more columns (In QC, Ready to Send, returned pieces).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-066: OSP At-Vendor / WIP reconciliation register (read-only, increment #1 of the OSP inventory fix)

**Date:** 2026-07-21
**Status:** Accepted

### Context

The SO-517 / CONNECTING ROD trace showed on-hand stock going negative (−30) and job-card
status wrong throughout, because outsource (OSP) send debited finished stock (`jw_out`) while
receive credited it (`grn_qc`) — netting to zero production, then dispatch drove it negative —
and because there was nowhere to see "how much is physically at the vendor / in process". The
agreed fix is four gated increments (Option A: make OSP send stock-neutral; a document-derived
at-vendor register; qty-driven JC/SO status; a backfill). This ADR is **increment #1** — the
safe, read-only foundation shipped first so the numbers can be eyeballed before any posting,
status view, or data is touched.

### Decision

Add a read-only view `v_osp_wip` (migration 0064) — one row per outsource `jc_op` reconciling
every ordered unit as `order_qty = accepted + at_vendor + not_sent`, all derived from existing
documents (JC op counters + outward-DC receipt lines; identical receipt rollup to
`v_jc_op_status` so they stay consistent). Surfaced through a new module `osp-wip`
(service → `GET /osp-wip` → `useOspWip` → **Store ▸ OSP At-Vendor Register** page) with KPI
tiles (Outsourced Ops · At-Vendor pcs · Not-Sent pcs · Total Sent) and a filterable table.
No writes, no schema change beyond the additive view. Validated against IN-JC-26-00020
(SO-517): order 60 = accepted 30 + at_vendor 0 + not_sent 30.

Also fixed a latent typecheck error in items/routes/list.tsx (`p.code` became optional after
ADR item-code auto-assign; import result lists now fall back to `p.code ?? p.name`).

### Consequences

- Positive: at-vendor / in-process qty is now visible and reconciles to ordered — without
  polluting the finished-stock ledger. Foundation for increments #2–#4.
- Negative: none functional; one more read-only view + page to maintain.
- Next: increment #2 (OSP send → stock-neutral, `delivery-challans/cascades.ts`), #3
  (qty-driven `v_jc_op_status`), #4 (one-time backfill of negatively-driven items). Verified
  by workspace typecheck + api/web lint before ship.
