# Store Issue and Stock

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R1                                                            |
| **Live on main site** | 01-01-2027 02:32 PM, version 47ea70cd                         |
| **Basis**             | 5 rules from the owner, 30 from the live code or live records |

## 1. Scope

- **Covers:** In Stock, Reserved and Available, Item Issue to a Job Card, an Assembly SO or a department, customer material issue, tool issue, return, cancel, manual stock change and Stock Count.
- **Does not cover:** GRN, Party GRN, Incoming QC, PRO close and Customer Dispatch entry. Each gets its own file. The stock ledger has no page of its own: it is seen inside Store Inventory and Item detail. Tool Issue is a tab of the Item Issue Register.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Stock and booking

| No. | Rule                                                                                                                                   | Source           | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 1   | Available = In Stock - Reserved. Reserved = stock booked for sales orders + parts reserved for assembly orders.                        | ADR-180, ADR-193 | Live code |
| 2   | Booking stock does not move it. In Stock changes only when goods really come in, go out or are corrected.                              | ADR-180          | Live code |
| 3   | Stock can never go below zero.                                                                                                         | ADR-193          | Live code |
| 4   | Pieces booked for an order cannot be issued to other work. Release the booking first.                                                  | ADR-189, ADR-193 | Live code |
| 5   | Stock can be booked to an SO line up to the Available Qty, and up to the qty of that line not yet dispatched or booked.                | ADR-180          | Live code |
| 6   | Closing a PRO books the finished pieces to its SO line automatically, up to what the line still needs. A PRO for a JWSO books nothing. | ADR-180          | Live code |
| 7   | BOM parts can be reserved for an Assembly SO, up to what is still to issue and what is Available. Reserving is optional.               | ADR-193          | Live code |

### Item Issue

| No. | Rule                                                                                                                                                         | Source           | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | --------------------- |
| 8   | An Item Issue is made against one Job Card, one Assembly SO, or a department (General). Purpose and Issued To must be filled.                                | ADR-193          | Live code             |
| 9   | Stock goes out as soon as the Item Issue is saved. There is no approval for a normal issue.                                                                  | ADR-193          | Live code             |
| 31  | On a Job Card issue, only the items the card needs are limited to To Issue. Any other item can be issued without a limit or approval, up to Available stock. | ADR-193, ADR-225 | Live code             |
| 10  | To Issue for a Job Card = RM Qty per piece x JC Qty, less what is already issued, plus what came back.                                                       | ADR-193, ADR-225 | Live code             |
| 11  | To Issue for an Assembly SO = Qty per set x number of sets, less what is already issued, plus what came back. Only parts on its BOM can be issued to it.     | ADR-193          | Live code             |
| 12  | Issuing more than To Issue needs a reason and a person with the Approve right.                                                                               | ADR-193          | Live code             |
| 13  | No issue to a closed or cancelled Job Card, or to one whose PRO is Short Closed.                                                                             | ADR-182, ADR-235 | Live code             |
| 14  | For a make item with stock by Drawing Rev, the issue names the Rev. A Rev different from the Job Card is refused unless an approved substitution covers it.  | ADR-292          | **Owner, 14-11-2026** |
| 15  | Assembly parts are issued by the store. Completing the machine only checks that the parts are out; it takes no more stock.                                   | ADR-193          | **Owner, 28-09-2026** |

### Customer material and tools

| No. | Rule                                                                                                                                                  | Source           | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 16  | A JWSO Job Card gets only the customer material of its own JWSO line. Company stock cannot be issued to it.                                           | ADR-203, ADR-332 | Live code             |
| 17  | Customer material is kept in a separate register at zero value and never enters company stock.                                                        | ADR-194, ADR-203 | **Owner, 28-09-2026** |
| 18  | One piece of customer material makes one finished piece. Issue is limited to the JC Qty and to the accepted material still in store for that line.    | ADR-203          | **Owner, 02-10-2026** |
| 19  | Tools and instruments go out only on a Tool Issue, not on an Item Issue.                                                                              | ADR-193          | Live code             |
| 20  | A tool returned good goes back to stock. A tool returned damaged or lost waits for a write-off decision by a different person with the Approve right. | ADR-193          | Live code             |

### Return and cancel

| No. | Rule                                                                                                                                                                                                  | Source           | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 21  | Any qty still out on an Item Issue can be returned, with a reason. Parts already fitted in a machine cannot.                                                                                          | ADR-193          | Live code             |
| 22  | To cancel an Item Issue, a person with the Edit right gives a reason and a person with the Approve right approves. It can be the same person if he has both rights. The full slip goes back to stock. | ADR-235          | Live code             |
| 23  | An Item Issue cannot be cancelled once work has started on the Job Card's first operation. Return the unused material instead.                                                                        | ADR-235          | **Owner, 24-10-2026** |
| 24  | An Item Issue also cannot be cancelled if anything on it was returned or fitted in a machine.                                                                                                         | ADR-193, ADR-235 | Live code             |

### Stock corrections

| No. | Rule                                                                                                                                                                   | Source                                             | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | --------- |
| 25  | A Stock Count goes Draft, Submitted, Posted. Stock changes only when it is approved, by the difference between Counted Qty and the system qty at the time of counting. | ADR-193                                            | Live code |
| 26  | The person who counted or submitted a Stock Count cannot approve it.                                                                                                   | ADR-193                                            | Live code |
| 27  | A Posted Stock Count cannot be cancelled. Make a new count to correct it.                                                                                              | ADR-193, ADR-235                                   | Live code |
| 28  | A manual stock change needs a reason and the Edit right on Item Master. It can reduce only Available stock.                                                            | ADR-189, ADR-193                                   | Live code |
| 32  | Releasing parts booked for an Assembly SO needs the Entry right on SO/JWSO Planning. Releasing an SO line booking needs the Edit right. Both need a reason.            | ADR-193, `material/reserve.ts`, `plans/service.ts` | Live code |
| 29  | Purchased material cannot be added by a manual stock change. It must come through a GRN.                                                                               | `store-inventory/service.ts`                       | Live code |
| 30  | On the Item Issue Register, issuing and returning need the Entry right.                                                                                                | `store-issues/service.ts`                          | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                 | Source  | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------------------- |
| 33  | Stock ledger rows are never edited or deleted. A correction is an opposite row.                                                      | ADR-185 | Live code             |
| 34  | Material returned or cancelled goes back to the stock of the same Drawing Rev it came from.                                          | ADR-289 | Live code             |
| 35  | Store gets a bell note and pop-up when a released Job Card has customer material to issue, and again only when new material arrives. | ADR-350 | Live code             |
| 36  | The Reorder List never suggests a vendor who only worked on our own pieces as the vendor to buy from.                                | Owner   | **Owner, 01-01-2027** |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                               | Replaced | Approved by          |
| ------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30                                                                                                                                                                                                 | -        | Release by the owner |
| R1     | 01-01-2027 02:32 PM (47ea70cd)          | Rule 36 new. Own pieces coming back from a vendor on a Service PO, or on a Job Work PO without a Job Card, no longer add to store stock, and the Procurement Tracker shows the Drawing Rev only on the item it belongs to. | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 31, 32. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                              | Replaced by | Replaced on         |
| --------------------------------------------------------------------- | ----------- | ------------------- |
| Booking stock for an order takes it out of stock.                     | Rule 2      | 22-09-2026, ADR-180 |
| Completing a machine takes its parts out of stock.                    | Rule 15     | 28-09-2026, ADR-193 |
| An Item Issue can take all of In Stock, booked pieces included.       | Rule 4      | 26-09-2026, ADR-189 |
| An Item Issue is taken back at once with "Reverse", without approval. | Rule 22     | 24-10-2026, ADR-235 |
| Company stock can be issued to a JWSO Job Card.                       | Rule 16     | 05-12-2026, ADR-332 |
