# Job Card

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R3                                                            |
| **Live on main site** | 01-01-2027 04:35 PM, version 2c06a427                         |
| **Basis**             | 3 rules from the owner, 60 from the live code or live records |

## 1. Scope

- **Covers:** making a Job Card, its operations, OSP operations on the card, qty, rework and finish.
- **Does not cover:** Plan, Route Card approval, PR / PO entry, Delivery Challan entry, Incoming QC entry, NC decisions, PRO close entry. Each gets its own file; only their effect on the Job Card is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making a Job Card

| No. | Rule                                                                                                                                    | Source                                          | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | --------------------- |
| 1   | One click creates the PRO and its Job Card together. One PRO = one Job Card. A normal Job Card is never made on its own.                | ADR-170. Live: 233 of 233 pairs                 | **Owner, 28-12-2026** |
| 2   | Operations come from the Route Card. No Route Card, no Job Card.                                                                        | ADR-170                                         | Live code             |
| 3   | One plan can have several PROs, never above the Plan Qty.                                                                               | ADR-182                                         | Live code             |
| 29  | The Job Card date cannot be before the SO date.                                                                                         | ADR-320, `CLAUDE.md` 26                         | **Owner, 24-11-2026** |
| 28  | Raw material is copied from the Plan and is not read again from the Route Card. A replacement card copies it from the card it replaces. | ADR-218, `CLAUDE.md` 17                         | Live code             |
| 4   | A rework card has no PRO No. of its own. It belongs to its parent card's PRO.                                                           | ADR-170. Live: 3 cards, e.g. IN-JC-26-00156-RW1 | Live code             |

### Operations

| No. | Rule                                                                                                                                                                                                                                                                                   | Source                    | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------- |
| 5   | If the last operation is in-house machining, Final Inspection is added at the end.                                                                                                                                                                                                     | ADR-168, ADR-179          | Live code |
| 6   | Straight after an OSP operation only TPI is allowed. Other QC is done at Incoming QC.                                                                                                                                                                                                  | ADR-168, ADR-179          | Live code |
| 7   | A started operation cannot be moved, removed or changed to another type. Its machine can be changed once the running session is stopped; each qty keeps the machine that made it. Reversed or cancelled work does not count as started. An operation with a live NC cannot be removed. | ADR-083, ADR-125, ADR-366 | Live code |
| 8   | With Document Edit Approval ON (it is OFF on the main site on 28-12-2026), each operation change goes for approval, one box per change. Changing only the order cannot go for approval: remove the operation and add it again.                                                         | ADR-220                   | Live code |
| 9   | A Job Card keeps the Route Card Rev it was made from.                                                                                                                                                                                                                                  | ADR-282                   | Live code |
| 22  | An operation (in-house, QC or OSP) can be added above or below another one, if the operations from that place on have no live work and no DC. A live PR / PO does not block it.                                                                                                        | ADR-366                   | Live code |

### OSP operations

| No. | Rule                                                                                                                                                                              | Source           | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 10  | Changing an operation to OSP raises its PR automatically.                                                                                                                         | ADR-085          | Live code             |
| 11  | An OSP operation with any live PR or PO cannot be removed or retyped. It can be moved, and other operations can be moved past it, until a DC is made; its PR and PO stay with it. | ADR-374          | Live code             |
| 12  | An operation on a DC keeps its place and number. Cancelling the DC frees it.                                                                                                      | ADR-374          | Live code             |
| 13  | An in-house operation not yet started can go to OSP while later OSP operations have a PO but no DC. It applies to that Job Card only, not the Route Card.                         | ADR-362          | Live code             |
| 14  | Send to vendor: never more than the operation before it has cleared.                                                                                                              | ADR-078          | Live code             |
| 15  | Completed Qty of an OSP operation = accepted qty, not received qty.                                                                                                               | ADR-070, ADR-073 | Live code             |
| 16  | Cancelling a PR frees its operation.                                                                                                                                              | ADR-101          | Live code             |
| 23  | Balance pieces sent to OSP from a started operation are inspected twice: at Incoming QC and again at DIR.                                                                         | ADR-362          | **Owner, 28-12-2026** |

### Qty, rework and finish

| No. | Rule                                                                                                                              | Source                                                                   | Basis        |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------ |
| 17  | JWSO card: the first operation is limited to customer material issued to that Job Card. Received on Party GRN is not enough.      | ADR-103                                                                  | Live code    |
| 18  | An operation that owes rework is not complete.                                                                                    | ADR-113                                                                  | Live code    |
| 19  | Stock is added only when the PRO is closed, in part or in full.                                                                   | ADR-170, ADR-179                                                         | Live code    |
| 20  | Available to Close = JC Finished Qty - Stock Received.                                                                            | ADR-342                                                                  | Live code    |
| 21  | Once a PRO is Short Closed, no more work can be entered on its Job Card.                                                          | ADR-182                                                                  | Live code    |
| 24  | Scrapped pieces do not hold the Job Card open. It completes with the good qty, and the PRO is credited with the good pieces only. | Live: 4 cards, e.g. IN-JC-26-00101 (25 ordered, 1 scrapped, 24 credited) | Live records |

### Cancel and rights

| No. | Rule                                                                                                                                                                                                                                                                                 | Source                 | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | --------- |
| 25  | A Job Card can be cancelled only while nothing was done on it: no live entry, running operation, PR / PO / DC, NC, rework card, material or tool issue, QC report, or stock from it. Each one is named and must be cancelled first. A report of a cancelled QC entry does not count. | ADR-371                | Live code |
| 26  | A Job Card made by a PRO is cancelled by cancelling the PRO, not on its own.                                                                                                                                                                                                         | ADR-235                | Live code |
| 27  | On the Job Card page, creating needs the Entry right; editing needs the Edit right.                                                                                                                                                                                                  | `job-cards/service.ts` | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                                                                           | Source   | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------- |
| 30  | Job Card numbers are IN-JC-YY-#####, starting again each year.                                                                                                                                                 | ADR-051  | Live code |
| 31  | Job Card qty cannot be more than the qty of that order line not yet on other Job Cards; for a BOM part, not more than the part needs. Rework cards are not counted.                                            | ADR-051  | Live code |
| 32  | The Job Card operations table shows Input, Done, Accepted, Deviated, Reworked, Rejected and Pending, the vendor figures, and a Check that they add up.                                                         | ADR-212  | Live code |
| 33  | Pieces back but not yet inspected are In QC; the operation then reads "Received - QC Pending".                                                                                                                 | ADR-073  | Live code |
| 34  | Operations of a completed Job Card cannot be changed.                                                                                                                                                          | ADR-083  | Live code |
| 35  | The balance of an operation cannot go to a vendor while a machine session is running on it. Stop the operation first.                                                                                          | ADR-084  | Live code |
| 36  | Job Card operations are one table, one row per operation. The operation name opens a pop-up with the details.                                                                                                  | ADR-363  | Live code |
| 37  | Pending on an operation is counted from what the operation before has cleared, not from the Order Qty.                                                                                                         | ADR-090  | Live code |
| 38  | Tool No. can be entered for each operation (up to 120 characters).                                                                                                                                             | ADR-090  | Live code |
| 39  | The operation flow on a Job Card shows done / pieces that reached that operation, not done / Order Qty.                                                                                                        | ADR-114  | Live code |
| 40  | A machine-change record in the history names each machine with its own qty.                                                                                                                                    | ADR-126b | Live code |
| 41  | The Job Card of a part still closes by itself when its own operations are finished.                                                                                                                            | ADR-132  | Live code |
| 42  | Each operation on a Job Card shows its next step as a button that opens the page doing that work. Without the right for that page, the button is hidden, not greyed.                                           | ADR-145  | Live code |
| 43  | There is no separate GRN button on an OSP operation: receiving the DC also books the GRN.                                                                                                                      | ADR-145  | Live code |
| 44  | Related Documents of a Job Card also lists its OSP Delivery Challans and OSP Goods Receipts, cancelled DCs included.                                                                                           | ADR-145  | Live code |
| 45  | An OSP operation offers every step possible now, each by its own check: Gen PO (PR with no PO), Gen DC (pieces ready to send), Receive (a DC is still out), Inspect (pieces back and not inspected).           | ADR-148  | Live code |
| 46  | The NC button shows only on a QC operation with deviated pieces, and opens the NC Register for that Job Card. The NC itself is raised automatically.                                                           | ADR-148  | Live code |
| 47  | Changing the Actual Machine never changes the Planned Machine on the Job Card.                                                                                                                                 | ADR-164  | Live code |
| 48  | An old Job Card that already has QC straight after OSP can still be edited. Rework and repair cards are not checked.                                                                                           | ADR-168  | Live code |
| 49  | A rework or repair card shows its Parent JC, and the parent shows its Child JC.                                                                                                                                | ADR-174  | Live code |
| 50  | An operation reads Running only while a machine is on it. Some pieces done with no machine on it reads Partly Completed.                                                                                       | ADR-186  | Live code |
| 51  | For a QC operation, Available = pieces received from the earlier step that are not yet inspected.                                                                                                              | ADR-206  | Live code |
| 52  | An outsourced operation shows Returned to Vendor, Re-received and At Vendor.                                                                                                                                   | ADR-206  | Live code |
| 53  | Deviated = failed inspection. Reworked = pieces recovered by the NC. Rejected = the final NC decision only.                                                                                                    | ADR-212  | Live code |
| 54  | The Check column shows a tick when Input is fully accounted for. The server works it out.                                                                                                                      | ADR-212  | Live code |
| 55  | A change that could not be approved (operation started, committed or with an NC) is refused at once. It is never sent for approval.                                                                            | ADR-220  | Live code |
| 56  | A Job Card must keep at least one operation.                                                                                                                                                                   | ADR-220  | Live code |
| 57  | While approval is ON, the separate change-machine action on a Job Card is refused; make the change on the Job Card edit form.                                                                                  | ADR-220  | Live code |
| 58  | A Job Card shows the Drawing No. typed on its own order line first, if that line is still the same item and Drawing Rev. Then the Drawing Register, then the Item Master. Screen and print use the same value. | ADR-285  | Live code |
| 59  | The Job Card Item row names each fact with its own label: Item Code, Item Name, Drawing No., Customer, SO / JWSO No., Ln, POL.                                                                                 | ADR-285  | Live code |
| 60  | On the Job Cards list, Immediate OSP = the operation the card is on now is OSP; Available OSP = any operation of the card is OSP.                                                                              | ADR-351  | Live code |
| 61  | On Job Card Edit the operation name opens a pop-up with all its fields. The pop-up saves nothing: only Save Changes on the page saves.                                                                         | ADR-363  | Live code |
| 62  | The 'Differs from Route Card' line can be closed by anyone who may edit the Job Card, for everyone. It returns when the operations change again.                                                               | ADR-364  | Live code |
| 63  | Closing it does not change the Route Card; Send to Route Card is still possible.                                                                                                                               | ADR-364  | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                                                | Replaced                                                                                                                                                                                                                            | Approved by          |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **R0** | 28-12-2026 11:58 AM (a6f4d389)          | First issue: rules 1 to 21. Rules 23 to 27 were already true then, written down later the same day.                                                                                                                                         | -                                                                                                                                                                                                                                   | Release by the owner |
| **R1** | 28-12-2026 04:10 PM (28f13d72)          | Rule 22 new: Add Op, QC Op and Outsource Op Above on Job Card Edit. Rule 7: reversed or cancelled work no longer counts as started; a cancelled NC no longer blocks Remove. Rule 11: any live PR blocks Remove and change of type. ADR-366. | Add below only; reversed operations stayed locked; only the newest PR was checked                                                                                                                                                   | Release by the owner |
| R2     | 31-12-2026 06:46 PM (37be34c9)          | Rule 25 changed. One QC entry can hold several reports, for example one for each piece. ADR-371.                                                                                                                                            | A Job Card can be cancelled only while nothing was done on it: no live entry, running operation, PR / PO / DC, NC, rework card, material or tool issue, QC report, or stock from it. Each one is named and must be cancelled first. | Release by the owner |
| R3     | 01-01-2027 04:35 PM (2c06a427)          | Rule 11 changed, Rule 12 changed. On Job Card Edit an operation can be moved above or below one that has a PR or PO, until a DC is made. ADR-374.                                                                                           | An OSP operation with any live PR or PO cannot be removed, retyped or put in a different order. Only its number may change. The number is also locked once a DC is made. Cancelling the DC frees it.                                | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 28, 29. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                                                                                                                                                                            | Replaced by | Replaced on         |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------- |
| An OSP operation with any live PR or PO cannot be removed, retyped or put in a different order. Only its number may change.                                                                                                         | Rule 11     | 01-01-2027, ADR-374 |
| The number is also locked once a DC is made. Cancelling the DC frees it.                                                                                                                                                            | Rule 12     | 01-01-2027, ADR-374 |
| A Job Card can be cancelled only while nothing was done on it: no live entry, running operation, PR / PO / DC, NC, rework card, material or tool issue, QC report, or stock from it. Each one is named and must be cancelled first. | Rule 25     | 31-12-2026, ADR-371 |
| A normal Job Card can be raised by hand without a PRO. Its wording is still in the New Job Card screen; removing it is a separate job.                                                                                              | Rule 1      | 17-09-2026, ADR-170 |
| DIR is the default last QC.                                                                                                                                                                                                         | Rule 5      | 17-09-2026, ADR-168 |
| The number of an OSP operation is locked at PR / PO.                                                                                                                                                                                | Rule 12     | 26-12-2026, ADR-362 |
| An operation whose entries were all reversed stays locked.                                                                                                                                                                          | Rule 7      | 28-12-2026, ADR-366 |
| The machine of a started operation cannot be changed.                                                                                                                                                                               | Rule 7      | 16-08-2026, ADR-125 |
| JWSO first operation is limited to customer material received.                                                                                                                                                                      | Rule 17     | 05-08-2026, ADR-103 |

## 5. Before R0 (background only, never use as a rule)

| Date       | What changed                                                                                                                                     | Replaced                                       | ADR           |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ------------- |
| 13-06-2026 | First Job Card: create, edit, delete. Raised by hand from an SO / JWSO line, operations typed in.                                                | -                                              | 051           |
| 21-07-2026 | Sending to a vendor no longer reduces finished stock. DIR added as the default last QC.                                                          | -                                              | 066-069       |
| 23-07-2026 | Order / Completed / Pending Qty columns. OSP counts accepted qty. At Vendor and In QC shown.                                                     | Received qty counted as done                   | 070-073       |
| 25-07-2026 | Cannot send to a vendor more than the operation before it cleared.                                                                               | -                                              | 077, 078      |
| 28-07-2026 | Locks on started, OSP and finished operations.                                                                                                   | Free editing                                   | 083, 084      |
| 30-07-2026 | Changing an operation to OSP raises the PR automatically.                                                                                        | PR raised by hand                              | 085           |
| 03-08-2026 | OSP in the middle of the route does not add store stock.                                                                                         | Every OSP return added stock                   | 092           |
| 04-08-2026 | First operation limited to customer material received. Cancelled PR frees its operation.                                                         | -                                              | 096, 097, 101 |
| 05-08-2026 | Final QC on a JWSO card does not add own stock.                                                                                                  | -                                              | 105           |
| 10-08-2026 | Rework owed is counted from the NC, and keeps the operation open.                                                                                | Old rework counter                             | 112, 113      |
| 16-09-2026 | A piece returned to the vendor is counted once everywhere.                                                                                       | -                                              | 161, 165, 166 |
| 17-09-2026 | PRO introduced: Plan + Route Card makes the PRO and Job Card. Stock added at PRO close. Final Inspection replaces DIR. No QC straight after OSP. | Job Card raised by hand, plan Execute, DIR     | 168, 170      |
| 21-09-2026 | Every NC decision settles the rework chain up to the parent card.                                                                                | -                                              | 175           |
| 22-09-2026 | PRO can be closed in part. TPI allowed after OSP. Final Inspection also added when there is OSP earlier.                                         | Single close; "no QC after OSP"                | 179           |
| 24-09-2026 | Several PROs per plan. Short Close at any stage.                                                                                                 | One PRO per plan                               | 182           |
| 07-10-2026 | Operation changes go for approval, one box per change.                                                                                           | Refused when approval was ON                   | 220           |
| 07-11-2026 | Job Card keeps its Route Card Rev. Labelled Item row on the detail page.                                                                         | -                                              | 282, 285      |
| 21-12-2026 | JC Finish Status, Available to Close and Pending to Close.                                                                                       | "Completed" / "Pending" names                  | 342           |
| 24-12-2026 | OSP filter on the list. One word "Cancel" for taking things back.                                                                                | Reverse / Undo                                 | 351, 353      |
| 26-12-2026 | OSP number locked at DC, not PR / PO. Operation edited in a pop-up. "Differs from Route Card" line can be closed.                                | Number locked at PR / PO; 23-column edit table | 362, 363, 364 |
