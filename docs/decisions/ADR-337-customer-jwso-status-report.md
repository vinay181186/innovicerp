---
id: ADR-337
topic: 'Reports'
subject: 'Customer JWSO Status report'
rev: R0
status: Latest
decided: 15-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/customer-jwso-status.ts:90; packages/shared/src/schemas/customer-jwso-status.ts:133; apps/web/src/modules/customer-jwso-status/routes/page.tsx:421'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-337: Reports › Customer JWSO Status — JWSOs by customer and item, with Plan / RC / PRO / JC (owner 2026-12-15)

### Context

The owner wants to pick a customer and see its open and closed JWSOs and, against each JWSO,
what is still pending: Plan, Route Card, Production Order, Job Card. JWSO Line / Qty Status
(ADR-333) answers "how much per day", not "what is stuck for this customer".

### Decision

- New page `/customer-jwso-status` under Reports, own right `customerjwsostatus_view`. Views:
  Customer-wise, JWSO-wise, Item-wise (one row per CODE/REV). Filters: Customer, Item, JWSO
  Status, Pending, search. JWSO only; no SO.
- A separate page, not a row of the Reports catalogue (ADR-191): the catalogue draws one flat
  table, this one has three views and rows that open onto their documents.
- **One reader:** the line figures are `loadJwsoLineRows` of ADR-333; documents are added beside
  them. **One rule set:** `packages/shared/src/schemas/customer-jwso-status.ts` filters and counts
  for the screen, the Excel and the print.
- Level is the JWSO line. Cancelled and deleted documents and rework Job Cards are left out.
  Child-part Job Cards are listed, their pieces are never added to the line.
- **Pending means work is still owed.** A line with Balance Qty 0 has no Plan, RC or PRO pending.
  - Not Planned: qty still to plan, so a part-planned line counts here. ADR-333 counts a line as
    Not Planned only when it has no plan at all; the two counts can differ on part-planned lines.
  - RC: the card of exactly the Item + Rev is missing or not approved.
  - PRO: a plan has no live order; a Short Closed order leaves its plan pending again.
  - JC: a Job Card on the line is not finished. Dispatch: completed more than dispatched.
- Closed JWSO includes Dispatched. No column ▾ filters: everything that narrows the table is in
  the filter row, so Excel and print always hold the rows on screen.

### Consequences

- Read only: no migration, no stored copy, always the figures of now.
- Rollback = revert the commit.

---
