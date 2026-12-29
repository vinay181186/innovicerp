---
id: ADR-363
topic: 'Job Card'
subject: 'Operation edited in a pop-up'
rev: R1
status: Partly replaced
decided: 26-12-2026
replaces: ADR-088b
partly_replaces:
replaced_by:
partly_replaced_by: ADR-366
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/job-cards/components/jc-edit-op-popup.tsx:8; apps/web/src/modules/job-cards/components/jc-edit-op-row.tsx:311'
---

> **Partly replaced.** Some of the text below is old. The menu can now add an operation above as well as below, by one rule for both.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-363: Job Card Edit — an operation is edited in a pop-up (owner 2026-12-26)

**Date:** 2026-12-26
**Status:** Accepted

### Context

The operations table on Job Card Edit had 23 columns, 1,916 px wide. On a 1440 screen it scrolled
sideways to reach Op Status and the ⋯ menu. The owner chose mock-up 3 of 4, the pop-up.

### Decision

1. The table is text, 12 columns, and fits 1280 px and up with no sideways scroll.
2. The Operation name opens one pop-up (`jc-edit-op-popup.tsx`) with every field of that operation,
   the 12 quantities, the Check and the recent logs. A new operation opens its pop-up at once.
3. The pop-up saves nothing. Done closes it, Undo changes puts that operation back as it was when
   opened, and the page's Save Changes saves the whole card as before.
4. The ⋯ menu adds an operation below the row. It is off when a later operation has started or is
   on a Delivery Challan, because the server refuses to renumber it.

### Consequences

- Payload, checks, locks, edit approval and the two-user merge are unchanged. No migration.
- New Job Card and Route Card keep their tables.
