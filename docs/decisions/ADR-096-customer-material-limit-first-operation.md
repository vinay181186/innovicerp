---
id: ADR-096
topic: 'Raw material'
subject: 'Customer material limit, first operation'
rev: R0
status: Replaced
decided: 04-08-2026
replaces:
partly_replaces:
replaced_by: ADR-103
partly_replaced_by: ADR-097
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/op-entry/service.ts:866-905'
---

> **Replaced.** The text below is old. Do not follow it. The first operation of a JWSO Job Card is now limited to material issued to that Job Card, not to material received.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-096: Client-material gate — first op of a JWSO Job Card is capped at Party-GRN received qty

**Date:** 2026-08-04
**Status:** Accepted

### Context

In job-work (JWSO), the client supplies the raw material, recorded via a Party
Material GRN. Audit found NO gate: `startOp`/`submitOpLog` only checked
`v_jc_op_status.available` (derived from `jc.order_qty`), never material
received. A JWSO Job Card could be started and fully completed with zero client
material recorded — the only signal was a display-only "Not received" badge.
Requirement from the operator: work must be limited to the quantity of material
actually received for that part, rising automatically as more material arrives
(order 50, received 30 → only 30 workable; +20 received → remaining 20 unlock).

### Decision

Enforce a client-material cap in the op-entry service guards:

- New helper `loadMaterialCap(tx, op, companyId)` in `op-entry/service.ts`.
- Applies ONLY to the FIRST op (lowest non-deleted `op_seq`) of a JWSO-sourced
  Job Card (`job_cards.source_jw_line_id IS NOT NULL`). Later ops need no check
  — they are already bounded by the previous op's output. SO-sourced / direct
  Job Cards are never capped.
- Received-for-part = SUM(`party_grn_lines.received_qty`) for the JC's JWSO.
  Single-line JWSO → all receipts count (robust even if line-no text is blank);
  multi-line JWSO → matched on `jw_line_no_text = line_no` so one part's
  material never covers another.
- `startOp`: block when `available - shortfall <= 0`
  (`shortfall = max(0, orderQty - received)`).
- `submitOpLog`: cap loggable qty at `available - shortfall`.
- Recomputed on every start/log, so posting a new Party GRN lifts the limit
  automatically. No DB migration, no schema change — pure code, computed from
  existing Party-GRN data.

### Alternatives Considered

- Add a real FK `party_grn_lines.jw_line_id` + per-line expected qty + a
  "client supplies material" flag — rejected FOR NOW: needs a migration,
  backfill, and a Party-GRN form change; higher risk, can't be applied/tested
  from this environment. Left as future hardening (see Consequences/Risks).
- Enforce in the `v_jc_op_status` view — rejected: the view is shared and
  critical; a surgical guard-layer change is lower blast-radius.
- All-or-nothing hard block until fully received — rejected: the operator
  explicitly wants partial progress up to the received qty.

### Consequences

- Positive: closes the biggest control gap — no JWSO production without recorded
  client material; partial-material flow works; limit self-updates on each GRN.
- Negative / behavior change: any in-flight JWSO Job Card with no recorded Party
  GRN will now be blocked at op 1. Must be validated in staging before prod;
  do NOT flip on a live floor without checking GRN-recording habits first.
- Risks: multi-line JWSOs with a BLANK `jw_line_no_text` compute received=0 for
  that part and block — intended safety direction, but surfaces sloppy GRN data.
  Not covered: QC-first-op (uses qc-log, not guarded here), and OSP first ops
  (separate procurement path). Future: add the `jw_line_id` FK for exact
  per-line matching independent of the free-text line number.
