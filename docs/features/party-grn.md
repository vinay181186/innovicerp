# Party GRN and Customer Material

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R2                                                            |
| **Live on main site** | 01-01-2027 09:50 AM, version cabb24fb                         |
| **Basis**             | 9 rules from the owner, 24 from the live code or live records |

## 1. Scope

- **Covers:** receiving customer material on a Party GRN, its Incoming QC, issue to a Job Card or to assembly, return to store, return to customer.
- **Does not cover:** JWSO entry, Job Card entry, material bought by us (GRN), dispatch of finished parts to the customer.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and the live code does it.

### Receiving

| No. | Rule                                                                                                                                                                                                                    | Source                    | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------- |
| 1   | A Party GRN is made against a JWSO, or against an Equipment SO for the BOM parts the customer supplies.                                                                                                                 | ADR-307                   | **Owner, 17-11-2026** |
| 2   | The JWSO line must be open. A cancelled, closed or short closed line cannot receive material.                                                                                                                           | ADR-203                   | Live code             |
| 3   | Customer Challan No. is compulsory. The same challan number cannot be used twice for one customer. Cancelling the Party GRN frees it.                                                                                   | `party-grn-dc-unique.ts`  | Live code             |
| 4   | JWSO: material received can never be more than the Order Qty of the line. One customer piece is needed per finished part. Deviated pieces do not count once their NC is decided, so the customer can send replacements. | ADR-100, ADR-203, ADR-247 | Live code             |
| 5   | Equipment SO: received can never be more than what the BOM part still needs.                                                                                                                                            | ADR-307                   | Live code             |
| 6   | Customer material is kept apart from our own stock and has no value.                                                                                                                                                    | ADR-194                   | Live code             |
| 7   | Making a Party GRN, issuing, returning to store and returning to the customer all need the Entry right on the Party GRN page.                                                                                           | `party-grn/service.ts`    | Live code             |

### Incoming QC

| No. | Rule                                                                                            | Source  | Basis                 |
| --- | ----------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 8   | Every Party GRN goes through Incoming QC. Only accepted pieces enter customer material stock.   | ADR-203 | **Owner, 02-10-2026** |
| 9   | QC can be done in parts, in whole pieces. It needs the Entry right on Incoming QC.              | ADR-260 | **Owner, 31-10-2026** |
| 10  | Deviated pieces need a reason and raise an NC.                                                  | ADR-247 | **Owner, 21-10-2026** |
| 11  | That NC can only be decided as Use As Is, Return to Customer or Scrap. There is no rework.      | ADR-247 | **Owner, 21-10-2026** |
| 12  | Scrap needs the Approve right for NC decisions, and the customer's approval written in Remarks. | ADR-247 | Live code             |

### Edit, remove line and cancel

| No. | Rule                                                                                                                                                                      | Source           | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 13  | Qty of a line can be edited only before any QC on it. With Document Edit Approval ON, the edit goes for approval.                                                         | ADR-202, ADR-249 | Live code             |
| 14  | A line with no QC can be removed in one step, with a reason. The only line of a Party GRN cannot be removed.                                                              | ADR-324          | **Owner, 27-11-2026** |
| 15  | Cancel QC takes a line back to waiting for QC, with reason and approval. It works only for a JWSO, and only if no NC decision is made and no piece is issued or returned. | ADR-324          | **Owner, 27-11-2026** |
| 16  | Cancelling a Party GRN needs a reason and an approval. It is refused once any of its material is issued or returned to the customer.                                      | ADR-235          | **Owner, 24-10-2026** |

### Issue to Job Card or assembly

| No. | Rule                                                                                                                         | Source           | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 17  | Material is issued to a Job Card of the same JWSO. A Job Card is compulsory. A rework card cannot take material.             | ADR-103, ADR-203 | Live code             |
| 18  | Issue can never be more than the balance of that JWSO line, or more than the Job Card still needs.                           | ADR-203          | Live code             |
| 19  | The first operation can work only up to the qty issued to that Job Card. Received is not enough.                             | ADR-103          | Live code             |
| 20  | Equipment SO: customer parts are issued to the assembly, never more than that SO's stock of the part, or more than it needs. | ADR-307          | Live code             |
| 21  | Return to store needs a reason but no approval. Only unused pieces can come back.                                            | ADR-203          | Live code             |
| 22  | Used = pieces done on the first operation, good and deviated, plus pieces sent from it to a vendor.                          | ADR-208          | **Owner, 03-10-2026** |
| 23  | Cancelling an issue needs a reason and an approval. It is refused once any piece is used or returned to store.               | ADR-235          | Live code             |

### Return to customer

| No. | Rule                                                                                                                  | Source                                 | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | --------- |
| 24  | Good pieces: never more than the balance of that JWSO line. They leave customer material stock at once.               | ADR-203                                | Live code |
| 25  | Deviated pieces: only from the Party GRN they came on, after QC. Pieces whose NC is undecided or scrapped cannot go.  | ADR-247                                | Live code |
| 26  | The Return to Customer NC closes when all its pieces are sent back. If the return is cancelled, the NC opens again.   | ADR-247                                | Live code |
| 27  | Material can be returned to the customer even after the JWSO is closed.                                               | `customer-material-returns/service.ts` | Live code |
| 28  | Cancelling a return to customer needs a reason and an approval. The good pieces go back into customer material stock. | ADR-235                                | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                             | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 29  | Every Party GRN line against a JWSO must name a line of that JWSO. The material is that line's own customer material (-RM); the user does not pick another part. | ADR-102 | Live code |
| 30  | Customer material can only be received against its own customer's order.                                                                                         | ADR-102 | Live code |
| 31  | A Party GRN opens on its own page. Details are not shown under the row in the list.                                                                              | ADR-294 | Live code |
| 32  | A person with View on Party GRN or View on Incoming QC can open that page.                                                                                       | ADR-294 | Live code |
| 33  | QC gets a pop-up when a Party GRN is received, except the person who made it.                                                                                    | ADR-350 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                                                                                                                         | Replaced | Approved by          |
| ------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 28                                                                                                                                                                                                                                                                                           | -        | Release by the owner |
| R1     | 31-12-2026 07:43 PM (60d28f46)          | No rule changed. Clicking a row opens its details again on SO Status (QC Documents), Activity Log, Design Tracker, JW Invoices, JW Dispatch, Customer Material and Customer Material Issue.                                                                                                                          | -        | Release by the owner |
| R2     | 01-01-2027 09:50 AM (cabb24fb)          | No rule changed. Incoming QC and the QC Call Register show the POL, Client PO No. and Drawing Rev of an item bought straight for an SO, an item can be searched by its code with the Rev there and on the GRN list, the Completed list shows the Report column, and Customer Material shows who recorded it by name. | -        | Release by the owner |

## 4. Old, not to be used

| Old rule                                                                | Replaced by | Replaced on         |
| ----------------------------------------------------------------------- | ----------- | ------------------- |
| Any qty can be received on a Party GRN.                                 | Rule 4      | 04-08-2026, ADR-100 |
| Material received on a Party GRN is enough to start work.               | Rule 19     | 05-08-2026, ADR-103 |
| Party GRN has no Incoming QC. Material goes into stock when received.   | Rule 8      | 02-10-2026, ADR-203 |
| Pieces of the first operation sent to a vendor are not counted as used. | Rule 22     | 03-10-2026, ADR-208 |
| Deviated customer material raises no NC.                                | Rule 10     | 21-10-2026, ADR-247 |
| QC of a Party GRN line must be done for the full qty in one go.         | Rule 9      | 31-10-2026, ADR-260 |
| A Party GRN is cancelled directly, without approval.                    | Rule 16     | 24-10-2026, ADR-235 |
