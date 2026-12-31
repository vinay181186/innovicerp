---
id: ADR-335
topic: 'Cancel and delete'
subject: 'Delete tick on three masters'
rev: R5
status: Latest
decided: 12-12-2026
replaces:
partly_replaces: ADR-232
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/access-control.ts:512; apps/api/src/modules/items/service.ts:898; apps/api/src/modules/vendors/service.ts:866'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-335: 🗑 Delete tick per master page (Item / Customer / Vendor), blocked while in use

**Date:** 2026-12-12
**Status:** Accepted (owner, 12-12-2026). Replaces the delete half of ADR-232 for three pages.

### Context

ADR-232 made every delete L6 Super Admin only, fixed in code with no tick. The owner wants
named non-Super-Admin users to delete masters — "any user who has the tick on Item Master can
delete items" — while a master that is used anywhere can never be deleted.

### Decision

- Access Rights gets a 🗑 **Delete** tick per page, stored in `user_access.forms[page].delete`
  (jsonb, default false — no migration). It exists **only** on `DELETE_TICK_FORMS` = Item
  Master, Customer Master, Vendor Master. Documents and every other master stay L6 only.
- No department tier grants Delete. Delete ⇒ View. Hide page and the L7 Auditor beat it.
  L6 Super Admin always deletes.
- **Only an L6 Super Admin may give the tick**; any admin may take it away. A department tier
  change wipes that department's page ticks, Delete included (owner D3 — re-tick on purpose).
  Every give/remove is written to the Activity Log with the access save.
- One question everywhere: `canDeleteForm(eff, formKey)` on the web,
  `requireDeleteRight(user, what, formKey)` on the server.
- **In use = cannot delete.** Customer / Vendor: `party-usage.ts` (owner D3 2026-12-03).
  Item: `item-usage.ts` counts every record that points to the item (SO / PO / PR / GRN / Plan /
  PRO / Route Card / Job Card / BOM / ML BOM / store / dispatch / invoice / JW / NC / design …);
  cancelled documents still count; the item's own revisions and zero stock balances do not.
  Refusal names the documents ("Used on 4 Sales Order, 2 Purchase Order — cannot delete").
- Delete stays a soft delete to Trash with a reason in the Activity Log; Restore is admin only.

### Delete vs the other ways out

| Action              | For                                        | Right                        |
| ------------------- | ------------------------------------------ | ---------------------------- |
| Delete (Trash)      | made by mistake, never used                | Delete tick (3 masters) / L6 |
| Cancel (ADR-235)    | a real document that must stop             | page rights + approver       |
| Short close / Close | finished with less qty                     | Advance (ADR-231)            |
| Undo chain (0266)   | step back everything on one SO / JWSO line | Undo chain tick, given by L6 |

### Alternatives Considered

- Tick on all ~28 pages with a Delete — rejected by owner: documents are cancelled, not deleted.
- A senior tier (L4/L5) gives Delete, like ERPNext's Manager role — rejected for now: too wide
  while most masters have no in-use block.

### Consequences

- Add a page to `DELETE_TICK_FORMS` only after its delete has an in-use block.
- Open: in-use blocks for Cost Centre, Machine, Raw Material, Operator, TPI, Route Card, ML BOM.
