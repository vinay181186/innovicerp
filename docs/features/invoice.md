# Invoice

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R2                                                            |
| **Live on main site** | 31-12-2026 07:43 PM, version 60d28f46                         |
| **Basis**             | 3 rules from the owner, 30 from the live code or live records |

## 1. Scope

- **Covers:** Invoice against an SO and JW Invoice against a JWSO (a tab on the same page): qty, rate, tax, payment and cancel.
- **Does not cover:** SO / JWSO rates, Customer Dispatch and JW Return entry, vendor bills, IRN and e-way bill (done on the GST portal, not in the ERP).

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making an Invoice

| No. | Rule                                                                                                                        | Source                | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------- |
| 1   | An Invoice is made from one SO. It can carry several lines, each SO line once.                                              | ADR-185               | Live code |
| 2   | To Invoice = Dispatched Qty less Already Invoiced Qty. An Invoice can never be more than this.                              | ADR-185               | Live code |
| 3   | Part invoicing is allowed. One SO line can be billed on several Invoices.                                                   | `invoices/service.ts` | Live code |
| 4   | No Invoice against a Draft or Cancelled SO, or to a customer who is switched off in Customer Master.                        | ADR-185               | Live code |
| 5   | The rate must be the SO rate. To bill another rate, change it on the SO first. If the SO rate is zero, a rate can be typed. | ADR-185               | Live code |
| 6   | An Invoice does not move stock. Stock went out at dispatch.                                                                 | `invoices/service.ts` | Live code |
| 7   | The Invoice No. is given by the ERP and cannot be typed.                                                                    | ADR-227               | Live code |

### Tax and due date

| No. | Rule                                                                                                                                                   | Source                           | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- | --------------------- |
| 8   | GST % is filled from the SO and can be changed on the Invoice.                                                                                         | ADR-188                          | **Owner, 26-09-2026** |
| 9   | Customer in our State: CGST + SGST. Customer in another State, SEZ or Overseas: IGST. A choice that does not match is refused when the State is known. | `party-copy.ts`                  | Live code             |
| 10  | The Invoice total is rounded to the nearest rupee, and the round-off is stored.                                                                        | ADR-248                          | **Owner, 21-10-2026** |
| 11  | Payment Terms are filled from the customer's Payment Days and can be changed on the Invoice.                                                           | ADR-188                          | **Owner, 26-09-2026** |
| 12  | If the customer has no Payment Days, 45 days is used. It can be changed on the SO Invoice; the JW Invoice has no box for it.                           | ADR-188, `invoices/constants.ts` | Live code             |
| 13  | Due Date = Invoice Date + Payment Terms.                                                                                                               | ADR-188                          | Live code             |
| 14  | The Invoice keeps the customer name, address and GSTIN as they were on the day it was made.                                                            | `invoices/service.ts`            | Live code             |

### Payment

| No. | Rule                                                                                                        | Source                | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------- | --------------------- | --------- |
| 15  | Payments can be entered in parts. Amount + TDS / Short Amount cannot be more than the Outstanding Amount.   | ADR-185               | Live code |
| 16  | An Invoice is Paid when payments + TDS / Short Amount cover the total. Before that it is Partial or Unpaid. | `invoices/service.ts` | Live code |
| 17  | An Invoice is overdue when it is past its Due Date and not fully paid.                                      | `invoice-overdue.ts`  | Live code |

### Change and cancel

| No. | Rule                                                                                                                                                  | Source           | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 18  | An Invoice cannot be edited. Cancel it and make a new one.                                                                                            | ADR-202          | Live code |
| 19  | To cancel, a person with the Edit right gives a reason and a person with the Approve right approves. It can be the same person if he has both rights. | ADR-235          | Live code |
| 20  | An Invoice with any payment on it, even only TDS, cannot be cancelled.                                                                                | ADR-202, ADR-235 | Live code |
| 21  | Cancelling frees the qty to be invoiced again. The cancelled Invoice and its number stay.                                                             | ADR-202, ADR-235 | Live code |

### JW Invoice

| No. | Rule                                                                                                     | Source           | Basis     |
| --- | -------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 22  | A JW Invoice bills labour only, against one JWSO line.                                                   | ADR-079          | Live code |
| 23  | Its qty cannot be more than Returned Qty less Already Invoiced Qty.                                      | ADR-079          | Live code |
| 24  | A Closed JWSO can still be billed.                                                                       | ADR-104          | Live code |
| 25  | The rate is filled from the JWSO line. A person who can see prices can change it on the JW Invoice.      | ADR-203          | Live code |
| 26  | GST % always comes from the JWSO.                                                                        | ADR-079          | Live code |
| 27  | A JW Invoice is only Issued or Cancelled. No payment can be entered against it.                          | ADR-194          | Live code |
| 28  | A JW Invoice is cancelled with a reason and approval, like an Invoice. Its qty can then be billed again. | ADR-194, ADR-235 | Live code |

### Rights

| No. | Rule                                                                                     | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------- | ------- | --------- |
| 29  | Making an Invoice or JW Invoice and entering a payment need the Entry right on Invoices. | ADR-203 | Live code |
| 30  | A person without the price right does not see amounts.                                   | ADR-203 | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                             | Source  | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 31  | The JW Invoice prints on the shared sheet and says that only labour is charged, not the customer's material. Special Notes in Print Templates replace this text. | ADR-157 | Live code             |
| 32  | A user who may not see prices still gets the JW Invoice print, without Rate, Amount and totals.                                                                  | ADR-157 | Live code             |
| 33  | An invoice made before round-off existed still shows and prints exactly as it was issued, with no Round-off line.                                                | ADR-248 | Live code             |
| 34  | An Invoice can have any date, also a future date or a date before the dispatch.                                                                                  | Owner   | **Owner, 29-12-2026** |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                | Replaced | Approved by          |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30                                                                                                                                                                  | -        | Release by the owner |
| R1     | 31-12-2026 03:21 PM (7dd52ead)          | Rule 34 new. Two rules confirmed by the owner. Nothing changes on the screens.                                                                                                              | -        | Release by the owner |
| R2     | 31-12-2026 07:43 PM (60d28f46)          | No rule changed. Clicking a row opens its details again on SO Status (QC Documents), Activity Log, Design Tracker, JW Invoices, JW Dispatch, Customer Material and Customer Material Issue. | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: corrected 12. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                       | Replaced by        | Replaced on         |
| -------------------------------------------------------------- | ------------------ | ------------------- |
| Any rate can be typed on the Invoice.                          | Rule 5             | 26-09-2026, ADR-185 |
| GST % always starts at 18 and Payment Terms always at 45 days. | Rules 8, 11 and 12 | 26-09-2026, ADR-188 |
| The Invoice total is not rounded to the rupee.                 | Rule 10            | 21-10-2026, ADR-248 |
| A JW Invoice, once made, can never be cancelled.               | Rule 28            | 28-09-2026, ADR-194 |
| An Invoice is cancelled at once, without approval.             | Rule 19            | 24-10-2026, ADR-235 |
| A JW Invoice can be made only while the JWSO is Open.          | Rule 24            | 05-08-2026, ADR-104 |
