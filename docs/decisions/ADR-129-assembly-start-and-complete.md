---
id: ADR-129
topic: 'BOM'
subject: 'Assembly Start and Complete'
rev: R2
status: Partly replaced
decided: 16-08-2026
replaces:
partly_replaces: ADR-116
replaced_by:
partly_replaced_by: ADR-193
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/assembly/service.ts:811-1090'
---

> **Partly replaced.** Some of the text below is old. Complete no longer takes parts out of store stock; the parts must already be issued to the SO and are marked as used.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-129: Assembly Start / Stop (WIP) with partial completion

**Date:** 2026-08-16
**Status:** Accepted

### Context

Assembling an Equipment SO was atomic: one "Assemble" click built N units, debited
their BOM components, and the batch was done. The user wanted a two-step floor
flow — START a batch (parts go to the bench, nothing leaves stock yet), then STOP
it entering how many actually came out good; the good qty completes and the
remainder stays "in assembly" to finish later.

### Decision

Add a `status` column to `assembly_units` (`in_progress` | `completed`, default
`completed` so existing/one-shot rows are unaffected). Model:

- **START** (`startAssembly`) inserts an `in_progress` batch of the started qty.
  **No stock movement.** Capped so committed (completed + in-progress) never
  exceeds the order.
- **STOP** (`stopAssembly`) takes the good qty. It spawns a normal `completed`
  batch for that qty — which debits components through the existing ADR-115
  cascade, exactly like a one-shot assemble — and shrinks the in-progress batch
  by that amount; at 0 the in-progress row is soft-deleted. Stock is gated here
  (good qty ≤ what stock can build). The remainder stays in assembly.
- One-shot `markUnitAssembled` is retained (creates a `completed` row directly),
  so the quick path and all its tests keep working.

Rollups: `assembledQty = SUM(qty) FILTER (status='completed')`,
`inProgressQty = SUM(qty) FILTER (status='in_progress')` (the new "In Assembly"
count). `Short` (ADR-128) measures against `order − assembledQty(completed)`.
Dispatch is blocked on an in-progress batch.

### Alternatives Considered

- **Debit components at START (reserve)** — rejected by the user; a start now
  reserves nothing and stock only moves at STOP for the good units.
- **A `completed_qty` counter on one row** instead of spawning completed rows —
  rejected: it would fork the stock-cascade's per-unit source_ref bookkeeping and
  complicate undo. Spawning a normal completed row per Stop reuses the existing
  debit + reverse paths unchanged.
- **Scrap the leftover at a partial stop** — rejected by the user; the leftover
  stays in assembly (the in-progress batch keeps the remainder) to complete later.

### Consequences

- Positive: real WIP tracking; the "In Assembly" column is now a true started-
  but-not-completed count instead of a derived remainder; partial yields are
  first-class; the stock ledger and undo paths are untouched (each completed
  batch is an ordinary assembly_units row).
- Negative / Risk: two ways to build (one-shot Assemble via service + Start/Stop
  via UI) — the UI now leads with Start/Stop; the one-shot stays for the API/tests.
  Unit numbers are per-batch and no longer strictly sequential with meaning.
- Additive migration only (`0096_assembly_wip_status.sql`): new `status` column
  with a safe default + a check + a WIP lookup index. No data migration.
