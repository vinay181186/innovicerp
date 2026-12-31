---
id: ADR-070
topic: 'Outsourcing (OSP)'
subject: 'OSP Completed Qty = accepted qty'
rev: R0
status: Partly replaced
decided: 23-07-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-073
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/migrations/0196_qc_op_available.sql:158-164,170-182'
---

> **Partly replaced.** Some of the text below is old. Accepted now means passed at Incoming QC; before it meant received less rejected.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-070: Outsource op numeric columns (completed_qty / available) reflect accepted qty

**Date:** 2026-07-23
**Status:** Accepted

### Context

0065 made an outsource op's _status_ qty-driven but left `v_jc_op_status.completed_qty` and
`available` deriving from op_log 'complete' rows — which outsource ops never have. So the Job Card
op detail showed "Order 60 / Input 60 / Done 0 / Avail 60" for IN-JC-26-00020, contradicting the
OSP At-Vendor register (accepted 30, not-sent 30) and the op's own `in_progress` status. Found
during test Part-B (user: "order 60, input 60, avail 60").

### Decision

0068 (CREATE OR REPLACE `v_jc_op_status`): for OUTSOURCE ops only, both numeric columns use the
accepted qty (received − rejected) as "done" — the same figure the register and the prev_op_output
LAG already use:
`completed_qty = accepted` (was 0); `available = input − accepted` (was input). Non-outsource ops
and the status CASE are unchanged. A consumer sweep (Explore agent) confirmed it safe:
`so-costing` machine cost excludes `op_type IN ('outsource','qc')` (no money impact; outsource cost
is PO qty×rate); op-entry gates + the OSP send/PR/PO path short-circuit outsource before any numeric
gate (send qty is order_qty-driven); dispatch + the so_progress widget already special-case
outsource. Last-op "production credit" for an outsource-last JC now credits accepted (30) instead
of 0 — more correct.

### Consequences

- Positive: JC detail, jc-ops board, and every op-qty display now agree with the register for
  outsource ops (IN-JC-26-00020 → Done 30 / Avail 30).
- Negative: none functional. Ops note: 0068 is a view change applied via `apply-sql.ts` with
  operator approval, separate from the code push (the auto classifier now gates all prod applies).
