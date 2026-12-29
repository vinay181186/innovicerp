---
id: ADR-308
topic: 'Sales orders'
subject: 'New SO number box'
rev: R7
status: Latest
decided: 17-11-2026
replaces:
partly_replaces: ADR-306
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/sales-orders/components/sales-order-form.tsx:1093'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-308: New SO — the Internal SO No. box shows no "SO-"

**Date:** 2026-11-17
**Status:** Accepted (owner, 17-11-2026: "i want internal sono filed. but so- this text hidden on
so creation form only")
**Amends:** ADR-306 (the fixed "SO-" in the box).

### Decision

- On **New SO** the Internal SO No. box shows only the digits typed, and starts empty. On
  **Edit** the fixed "SO-" stays in front, as ADR-306 set it.
- Nothing else changes: digits only (a pasted "SO-433" becomes 433), the read-only SO No. box
  next to it previews SO-433 / the next IN-SO, and the saved SO No. is SO-433 everywhere.
- One line in `sales-order-form.tsx` (`value`); no server, schema or migration change.

### Consequences

- Positive: a new SO opens with a truly empty box, so "Blank = next system number" reads right.
- Negative: the box looks different on New and Edit (SO No. preview beside it shows the full number on both).
