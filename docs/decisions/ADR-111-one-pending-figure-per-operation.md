---
id: ADR-111
topic: 'Job Card'
subject: 'One Pending figure per operation'
rev: R2
status: Latest
decided: 10-08-2026
replaces:
partly_replaces: ADR-071, ADR-090
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/migrations/0196_qc_op_available.sql:261-278; apps/web/src/modules/job-cards/components/jc-op-card.tsx:279-286; apps/web/src/modules/job-cards/components/jc-ops-qty-cells.tsx:88; apps/web/src/modules/op-entry/components/jc-ops-table.tsx:238-244'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-111: "Pending" is one number, computed once, in the view

**Date:** 2026-08-10
**Status:** Accepted

### Context

The user reported that Job Card `IN-JC-26-00085` (item 229619569, PIN UNI ISO
2338-A-8x40, order 50) showed **"Op2 — 5 pending"** at a QC operation that had
already inspected every piece.

The trace found the ledger correct and the screens wrong. Op1 cut 50; Op2 (QC)
logged 25 accepted, then 20 accepted + **5 rejected**; the auto-NC
`NC-AUTO-IN-JC-26-00085-Op2-113117058` was dispositioned **rework at op_seq 1**,
which wrote `jc_ops(op1).rework_qty = 5`. So 50 arrived at Op2 and 50 were
resolved — `v_jc_op_status` correctly returned `qc_pending = 0`,
`computed_status = 'complete'`, and the QC Command / QC Dashboard queues
correctly did not list it.

Three screens each did their own arithmetic and produced three answers for that
one op:

| Screen                                 | Formula                     | Op2             |
| -------------------------------------- | --------------------------- | --------------- |
| JC detail card (`jc-op-card.tsx:138`)  | `inputAvail − qcAccepted`   | **5**           |
| Op Entry table (`jc-ops-table.tsx:82`) | `available`                 | **50**          |
| QC dashboards                          | `v_jc_op_status.qc_pending` | **0** ← correct |

The JC card subtracted what QC **accepted** but never what it **rejected**, so
every rejected piece stayed on that screen as "still to inspect" forever —
whatever the NC disposition was. The 5 pins were advertised twice over: as
rework owed at Op1 and as pending inspection at Op2. It also grew: once the 5
are re-cut and logged, Op1 completed goes 50 → 55 and the card would have
printed `55 − 45 = 10`. The Op Entry column was worse — `available` on a QC op
is `input − op_log completes`, and a QC op never gets a complete log, so it
printed the whole batch.

### Decision

`v_jc_op_status` publishes **`pending_qty`** (migration 0087) and every screen
labelled "Pending" prints it and nothing else.

It is deliberately **not new arithmetic** — it selects between two columns the
view already computes:

- `op_type = 'qc'` → `qc_pending` (`input − accepted − rejected`; a reject
  resolves a piece exactly as an accept does)
- everything else → `available` (`input − done − sent + rework`; the work still
  on that bench)

So no existing consumer of `available` / `qc_pending` changes value, and the
three screens cannot drift apart again.

### Alternatives Considered

- **Fix the formula in `jc-op-card.tsx`** (subtract `qcRejectedQty` too) —
  rejected. It repairs one screen and leaves the Op Entry table printing 50,
  and it keeps a business calculation in a React component, which CLAUDE.md
  §6 rule 1 forbids. The bug existed _because_ the number had three definitions.
- **Have the card read `qcPending` for QC ops and `available` otherwise** —
  rejected. Correct output, but the op-type switch is itself the business rule
  and would then have to be duplicated into every screen that grows a Pending
  column later.
- **Change what `available` means on a QC op** — rejected outright.
  `submitOpLog` validates against `available` (`service.ts:445`) and the
  op-entry availability snapshot depends on it; redefining it to fix a label
  would move a display bug into the write path.

### Consequences

- Positive: one definition. JC-85 Op2 now reads 0 on both screens; Op4 reads 2
  on both (it was 2 and 40).
- Positive: rework finally surfaces where the work is. Op1's pending goes 0 → 5,
  and the JC card gained the `♻ N` tag the Op Entry table always had — before
  this, the 5 rework pins were invisible on the JC screen entirely.
- Negative: `available` and `pending_qty` are now different numbers on a QC op,
  which will read as a redundancy to anyone who doesn't know why. The view
  comment and this ADR are the defence.
- Risk: none to data — the migration is `CREATE OR REPLACE` with an appended
  column and writes nothing.

### Open — two real defects this audit found and this ADR does NOT fix

1. **An op reads `complete` while it owes rework.** The complete branch fires on
   `completed_qty >= order_qty` before it looks at rework. `v_jc_status`
   (`0006_phase3_views.sql:145`) calls a JC complete when every op is complete,
   and `op-entry/sales-cascade.ts:106,138-141` then stamps `closed_at` and
   closes the SO/JW line. **A Job Card whose only outstanding work is rework can
   auto-close and close its sales-order line.**
2. **`jc_ops.rework_qty` only ever increments.** `nc-register/cascades.ts:130`
   adds to it; `closeNcReworkCascade` (`:369-409`) records
   `nc_register.rework_done_qty` and closes the NC but never decrements it. Once
   the 5 are re-cut, Op1's pending stays at 5 permanently.

They must be fixed in that order **reversed** — 2 before 1. Fixing 1 against a
counter that never comes down would mean an op that has ever had rework can
never complete, so the JC never closes and the SO line never closes.
