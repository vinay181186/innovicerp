---
id: ADR-097
topic: 'Raw material'
subject: 'Material limit on every first operation'
rev: R1
status: Partly replaced
decided: 04-08-2026
replaces:
partly_replaces: ADR-096
replaced_by:
partly_replaced_by: ADR-103
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/delivery-challans/cascades.ts:205; apps/api/src/modules/op-entry/service.ts:1108,2378; apps/api/src/modules/op-entry/qc-op-gate.ts:98-104'
---

> **Partly replaced.** Some of the text below is old. The limit still holds for machining and for sending to a vendor, but it now counts issued material and there is no longer a material limit on a QC operation.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-097: Client-material gate extended to ALL first-op doors (QC + outsource)

**Date:** 2026-08-04
**Status:** Accepted (extends ADR-096)

### Context

ADR-096 gated only the machining doors (`startOp` + `submitOpLog`). Operator
requirement clarified: the restriction must apply to the FIRST op of a JWSO Job
Card WHATEVER its type — no client material → no action at all.

### Decision

`loadMaterialCap` is now exported and reused across the three first-op doors:

- **Machining** (`op-entry/service.ts` `startOp`, `submitOpLog`) — ADR-096.
- **QC / inspection** (`op-entry/service.ts` `submitQcLog`) — cap the inspected
  qty (`qty + rejectQty`) at material received when the QC op is the first op.
- **Outsource / send-to-vendor** (`delivery-challans/cascades.ts`
  `applyOutwardToJcOp`) — cap the sendable qty at material received, so client
  material cannot be dispatched to a vendor before it has arrived. Reduces the
  existing ADR-078 `sendable` by the material shortfall.

Rule everywhere: first op of a JWSO Job Card, capped at Party-GRN received qty,
zero received → fully locked, limit rises automatically on each new GRN.

### Consequences

- Positive: the gate now holds regardless of routing shape (machining-first,
  QC-first incoming inspection, or full-outsource send-first).
- Not covered: the alternate `jw-dc` outward path is op-unaware (does not touch
  `jc_ops`) — it stays ungated until the duplicate OSP-outward system (Stage-4
  audit) is consolidated onto the canonical `delivery-challans` path. Flagged.
- Verified: `pnpm --filter api typecheck` + `lint` both clean; no import cycle
  (op-entry deps do not import delivery-challans).
