# Item Master

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R1                                                            |
| **Live on main site** | 31-12-2026 03:21 PM, version 7dd52ead                         |
| **Basis**             | 5 rules from the owner, 25 from the live code or live records |

## 1. Scope

- **Covers:** making an item, its code, type, Source Make / Buy, customer material (-RM) items, changing, importing and deleting an item.
- **Does not cover:** Drawing Rev, BOM, stock movement, PR / PO entry, instrument register. Each gets its own file; only what the item decides for them is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and the code does it.

### Making an item

| No. | Rule                                                                                                                                               | Source             | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------- |
| 1   | An item code is unique. Capital and small letters are the same code: abc-1 and ABC-1 cannot both exist.                                            | ADR-297            | **Owner, 16-11-2026** |
| 2   | If the code is left blank, the ERP gives the next ITM number.                                                                                      | `items/service.ts` | Live code             |
| 3   | A code may have letters, digits, dot, underscore and hyphen only, up to 64 characters.                                                             | `item.ts`          | Live code             |
| 4   | The code of an item in Trash cannot be used again. Restore that item instead.                                                                      | `items/service.ts` | Live code             |
| 5   | An item code can never be changed after the item is saved.                                                                                         | ADR-195            | Live code             |
| 6   | Item Type must be chosen: Raw Material, Component, Assembly, Consumable, Tool / Instrument or Party Supplied Material. The ERP does not choose it. | ADR-193            | Live code             |
| 7   | If nothing else is chosen, the unit is NOS and the Source is Make.                                                                                 | `item.ts`          | Live code             |
| 8   | When the HSN check is ON, a Component or Assembly needs an HSN Code. The setting decides whether the ERP only warns or refuses to save.            | `items/service.ts` | Live code             |

### Source: Make or Buy

| No. | Rule                                                                                                            | Source                  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------- | ----------------------- | --------- |
| 9   | A Buy item on a Sales Order line is not planned. Planning raises its PR with + PR.                              | ADR-171                 | Live code |
| 10  | That PR can never be above the qty still Pending to Plan on the line.                                           | ADR-171, ADR-185        | Live code |
| 11  | + PR is refused for a Make item, a JWSO line and a line closed short.                                           | ADR-171, ADR-196        | Live code |
| 12  | Only a Make item has Drawing Revs, and only its stock is kept Rev by Rev.                                       | `item-revision.ts`      | Live code |
| 29  | Material on Item Master is free text only. The raw material of a job comes from the Route Card or the BOM line. | ADR-218, `CLAUDE.md` 17 | Live code |

### Customer material (-RM items)

| No. | Rule                                                                                                   | Source           | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------ | ---------------- | --------------------- |
| 13  | Each JWSO item has one customer material item. Its code is the item code plus -RM.                     | ADR-203          | **Owner, 02-10-2026** |
| 14  | Saving the JWSO finds that -RM item or makes it. The same -RM item is used for every customer.         | ADR-203          | **Owner, 02-10-2026** |
| 15  | A Party Supplied Material code typed without -RM gets -RM added.                                       | ADR-203          | Live code             |
| 16  | Customer material is never put on a Sales Order, PR or PO. It cannot be the part to be made on a JWSO. | ADR-195, ADR-203 | Live code             |
| 17  | Customer material is never company stock. It is kept in a separate customer material stock.            | ADR-203          | Live code             |

### Changing an item

| No. | Rule                                                                                                                   | Source             | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ------------------ | --------- |
| 18  | An item cannot be changed to or from Party Supplied Material.                                                          | `type-lock.ts`     | Live code |
| 19  | An item cannot be changed to or from Tool / Instrument once its stock has moved.                                       | `type-lock.ts`     | Live code |
| 20  | Track by Serial No. is only for Tool / Instrument. It cannot be changed once stock has moved or pieces are registered. | `type-lock.ts`     | Live code |
| 21  | An Assembly or a Party Supplied Material cannot have a Reorder Level.                                                  | `reorder-check.ts` | Live code |
| 22  | With edit approval ON, a change to a saved item goes for approval first.                                               | ADR-249            | Live code |

### Delete and rights

| No. | Rule                                                                                                                         | Source             | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------- |
| 23  | An item used on any document, stock entry or master cannot be deleted. A cancelled document still counts as used.            | ADR-335            | **Owner, 12-12-2026** |
| 24  | Deleting needs the Delete tick for Item Master, or L6 Super Admin. A reason must be given.                                   | ADR-335            | **Owner, 12-12-2026** |
| 25  | A deleted item goes to Trash. Only an admin can restore it.                                                                  | `trash/service.ts` | Live code             |
| 26  | Adding an item needs the Entry right on Item Master. Changing one needs the Edit right.                                      | `items/service.ts` | Live code             |
| 27  | Excel import: new items need the Entry right, changes need the Edit right. Bad rows are skipped and the good rows are saved. | `items/service.ts` | Live code             |
| 28  | Excel import cannot change Item Type or Track by Serial No.                                                                  | `items/service.ts` | Live code             |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                            | Source  | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 30  | The Item form says while typing that a code is used or has a wrong symbol, and Save stays off until it is corrected.                            | ADR-297 | Live code             |
| 31  | The unit of an item can be changed at any time by a person with the Edit right on Item Master, also when it has stock or is used on a document. | Owner   | **Owner, 29-12-2026** |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                   | Replaced | Approved by          |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------ | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 28.                                                    | -        | Release by the owner |
| R1     | 31-12-2026 03:21 PM (7dd52ead)          | Rule 31 new. Two rules confirmed by the owner. Nothing changes on the screens. | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 29. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                           | Replaced by     | Replaced on         |
| ------------------------------------------------------------------ | --------------- | ------------------- |
| Only L6 Super Admin can delete an item.                            | Rules 23 and 24 | 12-12-2026, ADR-335 |
| Capital and small letters make two different codes.                | Rule 1          | 16-11-2026, ADR-297 |
| The customer material code ends in small -rm.                      | Rule 13         | 02-10-2026, ADR-203 |
| A bought item is handled with a Route Card marked Direct Purchase. | Rule 9          | 17-09-2026, ADR-171 |
