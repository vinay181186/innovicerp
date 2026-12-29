---
id: ADR-340
topic: 'Quality'
subject: 'QC Hold decision'
rev: R0
status: Latest
decided: 21-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/qc-holds/service.ts:2; apps/api/src/modules/qc-holds/release.ts:55'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-340: QC Hold — a third QC decision beside Accepted and Deviated (owner 2026-12-21)

**Date:** 2026-12-21
**Status:** Accepted

### Context

QC could only accept or deviate. Pieces waiting for a certificate or a second opinion had no
record: they sat in QC Pending like pieces nobody had looked at. The owner asked for Hold, removed
only by a QC person or a Super Admin.

### Decision

- Hold Qty + Hold Reason on the three QC entries: Party GRN QC, Incoming QC (purchase, OSP and NC
  returns) and the QC Call Register operation entry. TPI and the Op Entry QC form have no Hold box
  but obey the same limit.
- Held pieces STAY in QC Pending. No stock, no next operation, no NC. Every existing QC Pending
  figure keeps its meaning. Limit, under the line / operation lock:
  Accepted + Deviated + new Hold <= QC Pending - open Hold Qty.
- Hold only is not an inspection: no QC date, status, report or op_log row.
- **Release QC Hold** needs a note; the pieces are then inspected as usual. Who: anyone with Entry
  on that QC screen (`qc_submit` for operations, `qc_incoming` for GRN lines), L6 included.
- A cancel, edit, Reverse QC, short close or reversal that would touch held pieces is refused:
  release the QC Hold first.
- New table `qc_holds` (0276), one writer (`modules/qc-holds/service.ts`), live.

### Alternatives Considered

- A `held_qty` column on the three tables: rejected. No reason or release history per hold, and
  three copies of one rule.
- Taking held pieces out of QC Pending: rejected. Every report would show fewer pieces waiting than
  there are.
- Reusing the Job Card operation hold (ADR-291): rejected. That stops the whole operation.

### Consequences

- Rollback = revert the commit; the table may stay unused, but open holds are then not enforced.

---
