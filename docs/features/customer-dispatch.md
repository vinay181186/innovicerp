# Customer Dispatch

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R1                                                            |
| **Live on main site** | 31-12-2026 07:43 PM, version 60d28f46                         |
| **Basis**             | 2 rules from the owner, 31 from the live code or live records |

## 1. Scope

- **Covers:** Customer Dispatch against an SO, and JW Return against a JWSO (the JW Dispatch tab on the same page): what is ready, qty limits, edit, cancel and the effect on the order.
- **Does not cover:** SO / JWSO entry, stock booking and release, PRO close, Invoice and JW Invoice entry, return of spare customer material. Each gets its own file; only their effect on dispatch is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making a dispatch

| No. | Rule                                                                              | Source                           | Basis     |
| --- | --------------------------------------------------------------------------------- | -------------------------------- | --------- |
| 1   | A Customer Dispatch is made from one SO and can carry several of its lines.       | `customer-dispatches/service.ts` | Live code |
| 2   | No dispatch against a Draft or Cancelled SO. A Closed SO can still be dispatched. | ADR-185, ADR-347                 | Live code |
| 3   | No dispatch to a customer who is switched off in Customer Master.                 | `customer-dispatches/service.ts` | Live code |
| 4   | A dispatch is final when saved. It needs no approval, and stock goes out at once. | `customer-dispatches/service.ts` | Live code |
| 5   | Part dispatch is allowed. One SO line can go out on several dispatches.           | `customer-dispatches/service.ts` | Live code |

### What can be dispatched

| No. | Rule                                                                                                                    | Source           | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 6   | Dispatchable = stock booked for that SO line + free stock of the item, up to the line's pending qty.                    | ADR-180          | Live code             |
| 7   | Never more than Order Qty less Already Dispatched.                                                                      | ADR-180          | Live code             |
| 8   | Finished pieces can go only after the PRO is closed, in part or in full, because that is when they come into stock.     | ADR-170, ADR-347 | Live code             |
| 9   | Pieces booked for another order cannot be dispatched. Release that booking first.                                       | ADR-180          | Live code             |
| 10  | A line that was closed short has nothing more to dispatch.                                                              | ADR-196          | Live code             |
| 11  | Only the order's Drawing Rev, or a Rev made on its Job Cards, can go out. Any other Rev needs an approved substitution. | ADR-292          | **Owner, 14-11-2026** |
| 12  | For an equipment SO the finished machine goes out of stock, not its parts.                                              | ADR-115, ADR-193 | Live code             |

### Effect on the order

| No. | Rule                                                                                 | Source                           | Basis     |
| --- | ------------------------------------------------------------------------------------ | -------------------------------- | --------- |
| 13  | A dispatch uses the line's own booking first, then free stock.                       | ADR-180                          | Live code |
| 14  | The SO becomes Dispatched when every line that is not cancelled is fully dispatched. | `customer-dispatches/service.ts` | Live code |
| 15  | Only dispatched qty can be invoiced.                                                 | ADR-185                          | Live code |

### Edit and cancel

| No. | Rule                                                                                                                                                  | Source           | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 16  | After saving, only Dispatch Qty, Dispatch Date, Transporter, Vehicle No. and Remarks can be changed. Lines cannot be added or removed.                | ADR-202          | Live code |
| 17  | With edit approval ON, a dispatch edit goes for approval first.                                                                                       | ADR-202          | Live code |
| 18  | Dispatch Qty cannot be reduced below what is already invoiced.                                                                                        | ADR-202          | Live code |
| 19  | To cancel, a person with the Edit right gives a reason and a person with the Approve right approves. It can be the same person if he has both rights. | ADR-235          | Live code |
| 20  | A dispatch cannot be cancelled while its qty is invoiced. Cancel the invoice first.                                                                   | ADR-202, ADR-235 | Live code |
| 21  | Cancelling puts the stock and the booking back, and the order qty is pending again. The Dispatch No. stays.                                           | ADR-202, ADR-235 | Live code |

### JW Return (JWSO goods)

| No. | Rule                                                                                                                             | Source           | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 22  | Finished JWSO goods go back to the customer on a JW Return, made against one JWSO line.                                          | ADR-079          | Live code             |
| 23  | A JW Return cannot be more than the qty passed at the last operation less Already Returned, nor more than the order still needs. | ADR-079, ADR-203 | Live code             |
| 24  | Finished JWSO pieces are kept in our stock until they are returned. The pieces must be in stock first.                           | ADR-106, ADR-170 | **Owner, 06-08-2026** |
| 25  | A Closed JWSO can still be returned.                                                                                             | ADR-104          | Live code             |
| 26  | The JWSO becomes Dispatched when every line is fully returned or closed short.                                                   | ADR-203          | Live code             |
| 27  | A JW Return cannot be edited. Cancel it the same way as a dispatch and make a new one.                                           | ADR-235          | Live code             |
| 28  | A JW Return cannot be cancelled while its qty is billed. Cancel the JW Invoice first.                                            | ADR-194, ADR-235 | Live code             |

### Rights

| No. | Rule                                                                                                                            | Source                                                    | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------- |
| 29  | Making a Customer Dispatch needs the Entry right on Customer Dispatch. Making a JW Return needs the Entry right on JWSO Master. | `jw-returns/service.ts`, `customer-dispatches/service.ts` | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                            | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 30  | Cancelling a JW Return puts the pieces back with a new stock entry; the old entry is never deleted.             | ADR-106 | Live code |
| 31  | For a JWSO line with a BOM, the qty ready to return is the number of complete sets, set by the part made least. | ADR-110 | Live code |
| 32  | Returning such a line takes each part out of stock at Return Qty x Qty per Set.                                 | ADR-110 | Live code |
| 33  | The billed qty of a dispatch is worked out per SO line, oldest dispatch first.                                  | ADR-190 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                | Replaced | Approved by          |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 29                                                                                                                                                                  | -        | Release by the owner |
| R1     | 31-12-2026 07:43 PM (60d28f46)          | No rule changed. Clicking a row opens its details again on SO Status (QC Documents), Activity Log, Design Tracker, JW Invoices, JW Dispatch, Customer Material and Customer Material Issue. | -        | Release by the owner |

## 4. Old, not to be used

| Old rule                                                                     | Replaced by | Replaced on         |
| ---------------------------------------------------------------------------- | ----------- | ------------------- |
| Dispatching a machine takes its parts out of stock.                          | Rule 12     | 11-08-2026, ADR-115 |
| Finished JWSO goods do not enter our stock.                                  | Rule 24     | 06-08-2026, ADR-106 |
| Finished pieces come into stock at final QC and can be dispatched from then. | Rule 8      | 17-09-2026, ADR-170 |
| The ERP picks any Drawing Rev that has enough stock.                         | Rule 11     | 14-11-2026, ADR-292 |
| A dispatch is cancelled at once, without approval.                           | Rule 19     | 24-10-2026, ADR-235 |
| Return is offered only while the JWSO is Open.                               | Rule 25     | 05-08-2026, ADR-104 |
