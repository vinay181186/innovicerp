---
id: ADR-368
topic: 'Outsourcing (OSP)'
subject: 'Vendor return uses the original PO'
rev: R5
status: Latest
decided: 29-12-2026
replaces:
partly_replaces: ADR-217
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/nc-register/cascades.ts:375, 782, 1057'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-368: A return to vendor uses the original PO

**Date:** 2026-12-29 (written down now; the change was already live)

### Context

ADR-217 raised a new zero-value job work PO for every return to a vendor. The live code no longer raises it, but no decision was written.

### Decision

- A return to vendor raises no new PO. The return DC and the replacement GRN use the original PO.
- The other parts of ADR-217 stay, such as asking which DC the pieces went out on.

### Consequences

The zero-value PO part of ADR-217 is replaced.
