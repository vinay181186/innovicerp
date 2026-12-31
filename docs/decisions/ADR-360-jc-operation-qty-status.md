---
id: ADR-360
topic: 'Reports'
subject: 'JC Operation Qty Status'
rev: R0
status: Latest
decided: 26-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/reports/definitions/op-qty-status.ts:29; apps/api/src/modules/reports/definitions/op-qty-status-rows.ts:71'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-360: Reports › JC Operation Qty Status (owner 2026-12-26)

**Date:** 2026-12-26
**Status:** Accepted

### Context

The owner wants one report that says where every quantity is now, e.g. IN-JC-26-00010 Op 30: 14 received back
and waiting for QC (which QC), 4 at the vendor (which vendor). WIP by operation has one "In QC" figure and no vendor.

### Decision

1. **One row per operation of an open Job Card that holds pieces**, 18 columns approved by the owner: SO No., POL,
   Item Code, Item Name (added 2026-12-26), JC No., JC Qty, Op No., Operation, OSP / In-house, Vendor / Machine, Ready to Start, To Send to Vendor,
   At Vendor, Incoming QC, In-process QC, QC Hold, Rework / NC, Total at this Op.
2. **A piece is counted once**, so the rows of a Job Card add up to JC Qty − finished − scrapped (checked on the 140 open
   Job Cards of PRODUCTION on 2026-12-26: 138 exact; the other 2 are IN-JC-26-00081 and its RW1, whose 10 pieces are on RW1-RW1). Held pieces leave the QC column they waited in. Pieces on an
   open rework Job Card show on that Job Card, not again on the first one.
3. **Incoming QC** = received from the vendor, QC not done; **In-process QC** = QC pending on the Job Card.
4. Figures are `v_jc_op_status` + `loadAtVendorByOp` + `v_osp_wip.ready_to_send_qty`; no new calculation, no migration.
5. The vendor is the one on the operation's PO. An operation on POs of two vendors (none live) names both in one row.

### Consequences

- Like Op Entry and WIP by operation, the first operation shows its qty even when the raw material is not issued yet.
- It is a report of the shared Reports page: filters, column filters, totals and Excel come from there; access = Production reports.
