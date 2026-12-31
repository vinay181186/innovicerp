---
id: ADR-092
topic: 'Store and stock'
subject: 'OSP return in mid-route adds no stock'
rev: R0
status: Partly replaced
decided: 03-08-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-170
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/goods-receipt-notes/cascades.ts:237-268,338-368'
---

> **Partly replaced.** Some of the text below is old. Mid-route rule holds; for Job Cards of a PRO the stock is added at PRO close, not at the last QC.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-092: Mid-route OSP returns credit WIP, not store — store is credited once at JC close

**Date:** 2026-08-03
**Status:** Accepted

### Context

Innovic runs **no BOM**: the raw bar and the finished part carry the same item code
end-to-end (e.g. 554117146000 LEVER CATCH RAMMER on the SO line, plan, PR, PO, DC,
GRN). A job-work return is therefore byte-identical to a purchase receipt at the
GRN, and `creditGrnQcStock` (goods-receipt-notes/cascades.ts) credited stock for
**any** GRN line with a resolved item — no check on where the outsource op sits in
the routing.

The business rule (confirmed with the user, 2026-08-03):

1. No BOM → track material in/out on the actual item code.
2. Full outsource starts with zero stock; nothing is issued from store, so the
   outward DC must not debit (already true — ADR-067).
3. A **mid-route** OSP return feeds the **next operation's input qty**, not store.
4. Store stock is credited **once**, at JC close, via final QC — internal QC when
   the last op is in-house, incoming QC when the last op is the vendor return.

Rule 4 was already satisfied for the common case: 9 of the 10 outsource ops in prod
are `op_seq 1 of 1` on `full_outsource` JCs, so the OSP op _is_ the last op and the
grn_qc credit is correct. Audit confirmed IN-GRN-00016 (+10, PLN-0009) and
IN-GRN-00002/00004 (+45/+4, PLN-0003) are all legitimate last-op credits — an earlier
reading of these as "phantom stock" was wrong and is retracted.

Rule 3 was violated. The one mid-route op in prod is IN-JC-26-00003 (PLUNGER, 50):
op1 machining (process) → op2 machinning (process) → **op3 machining (outsource)** →
op4 DIR (qc). When op3's parts return, the GRN would credit store +50 even though the
parts still owe op4; op4's internal QC then credits +50 again via
op-entry/qc-stock-cascade → **+100 booked for 50 physical pieces**. Latent only
because op3 has `outsource_status = NULL` (never sent).

### Decision

Guard inside `creditGrnQcStock` — the single choke point for grn_qc credits (the
three `writeStoreTxnOnQcAccept` call sites in goods-receipt-notes/service.ts delegate
to it, and incoming-qc/service.ts:322 calls it directly, so one guard covers all four
paths). Skip the ledger write when the GRN line is the return of an outsource op whose
`op_seq < MAX(op_seq)` for its Job Card.

The GRN line resolves to its jc_op by two paths, because
`jc_ops.outsource_po_line_id` is only stamped once the outward DC is issued (populated
on 2 of 10 prod ops):

1. `jc_ops.outsource_po_line_id = grn_line.purchase_order_line_id`
2. GRN → PO → `purchase_orders.pr_id` → `purchase_requests.source_jc_op_id`
   An ordinary purchase GRN resolves to no op and is never blocked.

Mirrors the `MAX(op_seq)` last-op test that op-entry/qc-stock-cascade.ts already
applies before crediting on internal QC — same rule, now enforced on both paths.

### Alternatives Considered

- Blanket "never credit on `po_type='job_work'` GRNs" — rejected: correct for the
  mid-route case but breaks the 9 last-op full_outsource JCs, which would then never
  credit finished goods at all (a full_outsource JC has no final QC op to fall back on
  — executeFullOutsource seeds exactly one outsource op).
- Restore a `jw_out` debit on OSP send and keep both legs — rejected: this is what
  ADR-067 removed after SO-517 drove on-hand to −30. Reintroduces negative-stock
  exposure on mid-route ops, where nothing was ever in store to debit.

### Consequences

- Positive: the double-credit is closed before it ever fires; last-op behaviour is
  untouched, so no existing ledger row changes meaning and no data repair is needed.
- Positive: the "credit once, at JC close" rule is now enforced identically whether
  the last op is in-house (qc_accept) or outsourced (grn_qc).
- Negative: adds one SQL round-trip per credited GRN line. Bounded (per line, per QC
  accept) and indexed on PK/FK columns.
- Open: `plans.fo_material_src = 'From Stock'` on a full-outsource plan raises no
  material PR and issues nothing from store. Given rule 2 (full outsource starts with
  zero stock), the label's intended meaning is unresolved — see TASKS.md.
