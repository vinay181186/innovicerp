# Job Work Sales Order (JWSO)

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R2                                                            |
| **Live on main site** | 31-12-2026 06:46 PM, version 37be34c9                         |
| **Basis**             | 8 rules from the owner, 27 from the live code or live records |

## 1. Scope

- **Covers:** making a JWSO, its number, Client PO No., lines, customer material on the line, Drawing Rev, GST and total, edit approval, status, Short Close, Cancel, Undo chain and files.
- **Does not cover:** Party GRN entry, issue of customer material, Plan, PRO, Job Card, return DC to the customer, JW Invoice entry, Drawing Register. Each gets its own file; only their effect on the JWSO is here. Sales Order has its own file.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making a JWSO

| No. | Rule                                                                                                                                    | Source                       | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------- |
| 1   | A JWSO needs a customer from Customer Master and at least one line.                                                                     | `job-work-orders/service.ts` | Live code             |
| 2   | The ERP gives the next IN-JW number. Nobody types it.                                                                                   | ADR-227                      | Live code             |
| 3   | The same customer cannot have the same Client PO No. on two JWSOs. Another customer may use it, and so may one SO of the same customer. | ADR-238, ADR-245             | **Owner, 21-10-2026** |
| 4   | Cancelling or deleting a JWSO frees its Client PO No. Closing it does not.                                                              | ADR-259                      | **Owner, 31-10-2026** |

### Lines and Drawing Rev

| No. | Rule                                                                                                                                                    | Source                    | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------- |
| 5   | Every line needs an item from Item Master, a whole Order Qty above 0, and the Drawing Rev. The drawing file itself is not needed.                       | ADR-178, ADR-203, ADR-322 | Live code             |
| 6   | Every line needs the POL (the customer's PO line number). Two lines may have the same POL.                                                              | ADR-236                   | **Owner, 16-10-2026** |
| 7   | A line's Drawing Rev can go up or down. Once the line has a Plan or PR, a reason is needed, and the Plan moves to the new Rev.                          | ADR-352                   | **Owner, 24-12-2026** |
| 8   | The Drawing Rev is locked once the line has a PRO, a Job Card, a PO for the item, a return to the customer or an invoice. A Party GRN does not lock it. | ADR-352                   | **Owner, 24-12-2026** |
| 9   | A BOM on a line makes one Job Card for each of its parts. A BOM with bought or customer-supplied parts is refused.                                      | ADR-110, ADR-307          | Live code             |

### Customer material

| No. | Rule                                                                                                                                                   | Source           | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | --------- |
| 10  | Each line has its own customer material: the item code with -RM at the end. The ERP makes it by itself and uses the same one next time.                | ADR-203          | Live code |
| 11  | One piece of customer material makes one part.                                                                                                         | ADR-203          | Live code |
| 12  | Customer material accepted, waiting for QC or under an open NC can never be more than the line's Order Qty. Pieces sent back or scrapped do not count. | ADR-100, ADR-247 | Live code |

### Changing a JWSO

| No. | Rule                                                                                                                                                          | Source           | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 13  | A line in use cannot be removed, and its item, UOM and BOM cannot be changed. In use = it has a Plan, Job Card, Party GRN, material issue, return or invoice. | ADR-203          | Live code |
| 14  | The customer cannot be changed once any line is in use.                                                                                                       | ADR-203          | Live code |
| 15  | Order Qty cannot go below the qty returned, invoiced, on Job Cards, or already received as customer material, whichever is largest.                           | ADR-203          | Live code |
| 16  | With edit approval ON, changes to a JWSO in use go for approval, one box per change. A JWSO not yet in use saves directly.                                    | ADR-202, ADR-249 | Live code |
| 17  | Only one edit can wait for approval on a JWSO at a time. A person with the Approve right decides it, even on his own edit.                                    | ADR-202          | Live code |

### GST and total

| No. | Rule                                                                                                                                   | Source               | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | --------------------- |
| 18  | Customer in our State: CGST + SGST. Customer in another State, SEZ or overseas: IGST.                                                  | ADR-243              | **Owner, 21-10-2026** |
| 19  | Each save checks the CGST + SGST or IGST choice again. Once the JWSO has a live JW Invoice, it stays as it is.                         | `lib/party-usage.ts` | **Owner, 03-12-2026** |
| 20  | One GST % applies to the whole JWSO, 18 to start with. The total is rounded to the nearest rupee, and cancelled lines are not counted. | ADR-243              | Live code             |

### Status

| No. | Rule                                                                                                                                                       | Source                 | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------- |
| 21  | A JWSO starts as Open. There is no Draft, and nobody sets the status by hand.                                                                              | ADR-203                | Live code |
| 22  | A line closes by itself when its Job Cards have made the full Order Qty. The JWSO closes when all its lines are closed.                                    | ADR-099                | Live code |
| 23  | A JWSO becomes Dispatched when every line is fully returned to the customer or short closed. Cancelling a return takes it back.                            | `lib/jw-line-state.ts` | Live code |
| 24  | A Job Card, Party GRN or material issue can be made only on an open line. Pieces already made can still be returned and invoiced after the line is closed. | ADR-203                | Live code |

### Short Close, Cancel, Undo and rights

| No. | Rule                                                                                                                                                                                            | Source           | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 25  | An open line can be short closed when the customer will not take the balance, even with a Job Card, PRO or customer material on it. It needs a reason, and both the Advance and Approve rights. | ADR-194, ADR-231 | Live code             |
| 26  | A JWSO can be cancelled only while no line has a live document and no customer material is left in store. Each document that blocks it is named.                                                | ADR-235          | Live code             |
| 27  | Cancel needs a reason and goes for approval: Edit right to ask, Approve right to decide, own request included. It cancels all lines and cannot be undone.                                       | ADR-235          | Live code             |
| 28  | A line entered by mistake can be undone step by step, newest document first. It needs the special right "Undo chain", and any step that needs approval still goes for approval.                 | ADR-324          | **Owner, 27-11-2026** |
| 29  | Files on a JWSO can be added with the Entry or Edit right. Only the Super Admin (L6) can remove a file.                                                                                         | ADR-232, ADR-234 | Live code             |
| 30  | Making a JWSO needs the Entry right; changing it needs the Edit right. Only the Super Admin (L6) can delete a JWSO, with a reason, and not while any line is in use.                            | ADR-232          | Live code             |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                            | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 31  | Each JWSO line has its own rate. Line amount = Qty x Rate.                                                                      | ADR-045 | Live code |
| 32  | A new JWSO needs a Client PO No. or an attached e-mail.                                                                         | ADR-056 | Live code |
| 33  | The Due Date on the JWSO header fills the lines; each line has its own Due Date box.                                            | ADR-056 | Live code |
| 34  | A JWSO can be read with View on JWSO Master, Customer Material, Invoices or OSP Outward DC. Saving still needs the JWSO rights. | ADR-237 | Live code |
| 35  | Someone who reads a JWSO without JWSO Master View sees its rates only if they may see prices on Invoices.                       | ADR-237 | Live code |
| 36  | A new line, or a line whose item or Drawing Rev is changed, cannot take an Obsolete Drawing Rev.                                | ADR-370 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                     | Replaced | Approved by          |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30                                                                                       | -        | Release by the owner |
| R1     | 31-12-2026 03:21 PM (7dd52ead)          | No rule changed. All pending lines of one SO or JWSO can be planned in one save from the Planning page. ADR-369. | -        | Release by the owner |
| R2     | 31-12-2026 06:46 PM (37be34c9)          | Rule 36 new. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370.   | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: corrected 25. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                                 | Replaced by     | Replaced on            |
| ---------------------------------------------------------------------------------------- | --------------- | ---------------------- |
| A Client PO No. can be used only once in the whole JWSO list, for any customer (ADR-238) | Rule 3          | 21-10-2026 (ADR-245)   |
| A cancelled JWSO keeps its Client PO No. (ADR-238, ADR-245)                              | Rule 4          | 31-10-2026 (ADR-259)   |
| A new line needs the drawing file (ADR-311)                                              | Rule 5          | 26-11-2026 (ADR-322)   |
| POL is not compulsory on a JWSO line                                                     | Rule 6          | 16-10-2026 (ADR-236)   |
| A Drawing Rev never goes backwards (ADR-178)                                             | Rules 7 and 8   | 24-12-2026 (ADR-352)   |
| Customer material is entered once for the whole JWSO (ADR-045)                           | Rule 10         | October 2026 (ADR-203) |
| GST is one figure, not split (before ADR-243)                                            | Rule 18         | 21-10-2026 (ADR-243)   |
| GST choice follows the customer's State on every save, even after an invoice (ADR-243)   | Rule 19         | 03-12-2026             |
| Short Close needs the Edit and Approve rights and a manager login (ADR-194)              | Rule 25         | 14-10-2026 (ADR-231)   |
| A JWSO is cancelled by changing its status, with no approval                             | Rules 26 and 27 | 24-10-2026 (ADR-235)   |
