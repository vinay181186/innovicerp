# BOM and Assembly

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R3                                                            |
| **Live on main site** | 02-01-2027 10:53 AM, version 8c504127                         |
| **Basis**             | 6 rules from the owner, 31 from the live code or live records |

## 1. Scope

- **Covers:** BOM Master, Equipment SO parts and sets, reserving and issuing parts, the Assembly Tracker, Multi-Level BOM and Multi-Level Plan.
- **Does not cover:** SO entry, PRO, Job Card, PR / PO, Party GRN and Dispatch entry. Each gets its own file; only the BOM and assembly part is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and the code does it.

### BOM Master

| No. | Rule                                                                                                                                                             | Source                           | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------- |
| 1   | A BOM needs a name, the item it builds and at least one part.                                                                                                    | ADR-108, ADR-223                 | Live code             |
| 2   | A BOM is Active as soon as it is saved.                                                                                                                          | ADR-223                          | **Owner, 08-10-2026** |
| 3   | The item cannot be a part of itself, and each part is listed only once.                                                                                          | `bom-master/service.ts`          | Live code             |
| 4   | Each edit raises the BOM Rev by 1 and keeps the old version in history.                                                                                          | `bom-master/service.ts`          | Live code             |
| 5   | A part sent by the customer is marked Party Supplied, and must be a customer material (-RM) item.                                                                | ADR-307                          | **Owner, 17-11-2026** |
| 6   | A Party Supplied part cannot leave the BOM once an open Equipment SO has received it.                                                                            | ADR-307                          | Live code             |
| 7   | Making a BOM needs the Entry right, changing it the Edit right. Only L6 Super Admin can delete it, and not while a live SO line has that BOM on the line itself. | ADR-232, `bom-master/service.ts` | Live code             |
| 32  | A BOM line has its own RM Grade and RM Size. The Plan and Job Card of that part take them first, and the Route Card fills only what is blank.                    | ADR-215, ADR-218, `CLAUDE.md` 17 | Live code             |
| 31  | A BOM change applies at once to every open Equipment SO that uses it. Only a Multi-Level Plan keeps the BOM it was made with.                                    | ADR-193, ADR-225                 | Live code             |

### Planning an Equipment SO

| No. | Rule                                                                                       | Source                | Basis                 |
| --- | ------------------------------------------------------------------------------------------ | --------------------- | --------------------- |
| 8   | The equipment itself is not planned. Only its parts are planned.                           | `plans/service.ts`    | Live code             |
| 9   | A part can be planned up to Qty per Set x Order Qty, and no more.                          | ADR-107               | Live code             |
| 10  | The line counts complete sets. The part with the least planned decides the number of sets. | `so-line-coverage.ts` | Live code             |
| 11  | A Party Supplied part is never planned or bought. It is received on a Party GRN.           | ADR-307               | **Owner, 17-11-2026** |

### Reserving and issuing parts

| No. | Rule                                                                                                                                    | Source                | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------- |
| 12  | Reserving parts is optional and needs the Entry right on Planning. It cannot be above the qty still to issue, nor above the free stock. | ADR-193               | Live code |
| 13  | An Item Issue to the SO can take free stock plus that SO's own reserved qty. The reserved qty is used first.                            | ADR-193               | Live code |
| 14  | Releasing a reservation needs a reason.                                                                                                 | `material/reserve.ts` | Live code |
| 15  | Parts already fitted into a machine cannot be returned to store.                                                                        | ADR-193               | Live code |

### Assembly

| No. | Rule                                                                                                                                         | Source                | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------- |
| 16  | The Assembly Tracker is only for an Equipment SO. The qty started and completed together can never be above the Order Qty.                   | ADR-116, ADR-129      | Live code             |
| 17  | Start moves no stock. A batch can be completed in part.                                                                                      | ADR-129               | Live code             |
| 18  | Complete is refused until the parts are issued from store against that SO.                                                                   | ADR-193               | **Owner, 28-09-2026** |
| 19  | Parts leave stock at Item Issue. The finished machine is added to stock at Complete.                                                         | ADR-193               | Live code             |
| 20  | On the last unit all parts still out are taken as fitted. If the qty differs from the BOM, a reason is needed.                               | ADR-193               | Live code             |
| 21  | An Equipment SO closes when the assembled qty reaches the Order Qty, not when a part's Job Card is finished.                                 | ADR-132               | Live code             |
| 22  | Undo takes back only the last batch. The machine leaves stock, its parts are again out with assembly, and the SO opens again if it is short. | ADR-132, ADR-193      | Live code             |
| 23  | Start and Complete need the Entry right on Assembly Tracker. Undo needs the Edit right.                                                      | `assembly/service.ts` | Live code             |
| 24  | An SO with a live Item Issue or reserved parts cannot be cancelled.                                                                          | ADR-193, ADR-235      | Live code             |

### Multi-Level BOM and Multi-Level Plan

| No. | Rule                                                                                                                                            | Source           | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 25  | Each item has one Default Multi-Level BOM. A Manufacture part uses its own Default BOM below it; a Buy or Outsource part does not.              | ADR-225          | **Owner, 08-10-2026** |
| 26  | A Multi-Level BOM can go 10 levels deep, and a part can never be inside itself.                                                                 | ADR-225          | Live code             |
| 27  | A Multi-Level Plan is only for an Assembly item on a Component Manufacturing or With Material SO, never above the Order Qty.                    | ADR-225          | Live code             |
| 28  | One SO line uses a Multi-Level Plan or ordinary plans, never both.                                                                              | ADR-225          | **Owner, 08-10-2026** |
| 29  | Net Need = needed qty less free stock and, for Buy and Outsource parts, less qty already on PO / PR. Orders raised can never be above Net Need. | ADR-225          | Live code             |
| 30  | A Multi-Level Plan can be cancelled, with a reason, only when no live order made from it is left. While it is live, its SO cannot be cancelled. | ADR-225, ADR-235 | Live code             |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                    | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 33  | On the Assembly Tracker, Short = parts needed for the units still to build, less the parts already issued to this SO and not yet used.  | ADR-128 | Live code |
| 34  | Assembled By lists people who may make a Plan or a Route Card, plus Super Admins last. It is optional and a name may be typed.          | ADR-221 | Live code |
| 35  | The server checks again at save that the chosen person is active and still has the Planning right.                                      | ADR-221 | Live code |
| 36  | There is no Retire or Obsolete action. A BOM that is finished with is deleted by the Super Admin.                                       | ADR-223 | Live code |
| 37  | Only an Active BOM can be linked to an SO.                                                                                              | ADR-223 | Live code |
| 38  | A new part, or a part whose Drawing Rev is changed, cannot take an Obsolete Drawing Rev. The Multi-Level BOM Excel check names the row. | ADR-370 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                        | Replaced | Approved by          |
| ------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30.                                                                                                                         | -        | Release by the owner |
| R1     | 31-12-2026 03:21 PM (7dd52ead)          | No rule changed. All pending lines of one SO or JWSO can be planned in one save from the Planning page. ADR-369.                                    | -        | Release by the owner |
| R2     | 31-12-2026 06:46 PM (37be34c9)          | Rule 38 new. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370.                                      | -        | Release by the owner |
| R3     | 02-01-2027 10:53 AM (8c504127)          | No rule changed. All parts of an equipment BOM can be planned in one save, Buy parts with their PR, and Edit SO attaches a BOM made later. ADR-375. | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 31, 32. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                            | Replaced by     | Replaced on         |
| ----------------------------------------------------------------------------------- | --------------- | ------------------- |
| A new BOM opens as Draft and is made Active later.                                  | Rule 2          | 08-10-2026, ADR-223 |
| Complete on the Assembly Tracker takes the parts out of stock.                      | Rules 18 and 19 | 28-09-2026, ADR-193 |
| An Equipment SO closes when a part's Job Card is finished.                          | Rule 21         | 18-08-2026, ADR-132 |
| The customer cannot supply parts for an Equipment SO; Party GRN is only for a JWSO. | Rules 5 and 11  | 17-11-2026, ADR-307 |
