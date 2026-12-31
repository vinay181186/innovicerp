# Drawing and Rev

|                       |                                                                |
| --------------------- | -------------------------------------------------------------- |
| **Latest Rev**        | R1                                                             |
| **Live on main site** | 31-12-2026 06:46 PM, version 37be34c9                          |
| **Basis**             | 10 rules from the owner, 27 from the live code or live records |

## 1. Scope

- **Covers:** making a Drawing Rev, its drawing PDF, Verify and Obsolete, Rev on SO / JWSO lines, changing a Rev, Engineering Change, and use of another Rev's stock.
- **Does not cover:** Route Card operations and approval, Plan qty, Job Card entry, Item Issue and Dispatch entry. Each gets its own file; only the Rev part is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and the code does it.

### Making a Rev

| No. | Rule                                                                                                                                  | Source                 | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------- |
| 1   | Every SO line, JWSO line and Make part on a new BOM line needs a Drawing Rev. The ERP never fills in Rev 0 by itself.                 | ADR-359                | **Owner, 26-12-2026** |
| 2   | The first document that names an Item + Rev adds it to the Drawing Register. It can also be added there by hand with the Entry right. | ADR-323, `register.ts` | Live code             |
| 3   | Only Make items have Drawing Revs in the register.                                                                                    | `item-revision.ts`     | Live code             |
| 4   | A Rev is always saved in capital letters. Letters, digits, dot, hyphen and slash are allowed.                                         | ADR-178                | Live code             |

### Drawing PDF and status

| No. | Rule                                                                                                                                          | Source                     | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------- |
| 5   | The drawing PDF is uploaded only in the Drawing Register. An SO or JWSO is saved without a drawing file.                                      | ADR-323                    | **Owner, 26-11-2026** |
| 6   | A Rev is Unverified, Verified or Obsolete. A new Rev starts as Unverified.                                                                    | ADR-323                    | **Owner, 26-11-2026** |
| 7   | Verify needs the PDF. Verify, Undo Verify, Mark Obsolete and Undo Obsolete need the Approve right on Drawing Register.                        | ADR-370                    | Live code             |
| 8   | Undo Verify, Mark Obsolete and Undo Obsolete need a reason. Undo Obsolete brings the Rev back as Unverified, never straight to Verified.      | ADR-370                    | Live code             |
| 9   | The first PDF needs the Entry right. Replacing it needs the Edit right and a reason.                                                          | `item-revision-drawing.ts` | Live code             |
| 10  | A replaced drawing applies at once to every order line on that Rev. A different file turns Verified back to Unverified. The old file is kept. | ADR-323                    | Live code             |

### Rev on Plan, Route Card and Job Card

| No. | Rule                                                                                                                  | Source                         | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------------------- |
| 11  | Plan, PRO and Job Card can be made on an Unverified or Verified Rev. Only an Obsolete Rev is refused.                 | ADR-323                        | **Owner, 26-11-2026** |
| 12  | A new Route Card for a Make item needs its Rev in the Drawing Register with a PDF, and not Obsolete.                  | ADR-323                        | **Owner, 26-11-2026** |
| 13  | Each Item + Rev has one Route Card. The Rev of a saved Route Card cannot be changed; make a new card for the new Rev. | `route-cards/service.ts`       | Live code             |
| 14  | A PRO can use only the Route Card of the Rev on its Plan.                                                             | `production-orders/service.ts` | Live code             |

### Changing the Rev on an order line

| No. | Rule                                                                                                                                               | Source  | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 15  | A Rev may go up or down. With no Plan or PR on the line it is a free change.                                                                       | ADR-352 | **Owner, 24-12-2026** |
| 16  | With only a Plan or PR, the change needs a reason. The Plan moves to the new Rev in the same save.                                                 | ADR-352 | **Owner, 24-12-2026** |
| 17  | With a PRO or Job Card, the change is refused. Raise an Engineering Change.                                                                        | ADR-352 | **Owner, 24-12-2026** |
| 18  | With a PO for the line's own item, or pieces dispatched, invoiced or booked from stock, the change is refused. A raw material PO does not stop it. | ADR-352 | **Owner, 24-12-2026** |

### Engineering Change

| No. | Rule                                                                                                                                                                 | Source  | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 19  | Raising one needs the Entry right. Only a Draft can be changed.                                                                                                      | ADR-291 | Live code |
| 20  | Submit puts the unfinished operations of the affected Job Cards on hold, if that option is chosen.                                                                   | ADR-291 | Live code |
| 21  | It needs three approvals: Design, Quality and Production, each from L4 or above. The person who raised it cannot approve, and one person can give only one approval. | ADR-291 | Live code |
| 22  | It cannot be implemented while the customer's approval is pending.                                                                                                   | ADR-291 | Live code |
| 23  | Implement moves only pieces not yet started, to a new PRO and Job Card on the new Rev. Started and finished pieces stay on the old Rev.                              | ADR-291 | Live code |
| 24  | Pieces move only if the change is Interchangeable and the new Rev has an approved Route Card.                                                                        | ADR-291 | Live code |
| 25  | It can be cancelled only while Draft or Submitted. Cancel or Reject lifts its holds.                                                                                 | ADR-291 | Live code |

### Stock of another Rev

| No. | Rule                                                                                                                                     | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 26  | Dispatch takes only the Rev of the order line, or a Rev made on that line's own Job Cards. Any other Rev needs an approved substitution. | ADR-292 | Live code |
| 27  | Issuing a Make item to its own Job Card on another Rev is refused without an approved substitution.                                      | ADR-292 | Live code |
| 28  | A substitution is for one order line or one Job Card, up to its Qty Allowed. It needs the Approve right on Engineering Change.           | ADR-292 | Live code |
| 29  | A substitution can be cancelled only while none of its qty is used.                                                                      | ADR-292 | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                                                                                                                                                 | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 30  | Drawing links are given only by the server, which checks the person and logs every view and save.                                                                                                                                                                                    | ADR-032 | Live code |
| 31  | Printing a drawing needs the person's Drawing Print button right, and every print is logged. A print from the browser's own viewer cannot be stopped.                                                                                                                                | ADR-289 | Live code |
| 32  | Changing the Drawing Rev of an order line that has a Plan or PR needs a reason.                                                                                                                                                                                                      | ADR-289 | Live code |
| 33  | There is one Drawing Register record for each Item and Drawing Rev. The history of its drawings is never changed or deleted.                                                                                                                                                         | ADR-323 | Live code |
| 34  | The Drawing Rev strict switch is off unless the owner turns it on. When on, a Make item with no Drawing Rev cannot get a PRO or Job Card.                                                                                                                                            | ADR-292 | Live code |
| 35  | The Drawing Register shows every SO / JWSO that names the Rev: the newest number, and +N for the others.                                                                                                                                                                             | ADR-315 | Live code |
| 36  | The Drawing Register starts with the standard columns: Sr No, SO No., Created On, Item Code, Item Name.                                                                                                                                                                              | ADR-317 | Live code |
| 37  | A Rev with no PDF shows 'Upload drawing…'; one with a PDF shows 'Replace drawing…'. The first upload needs no reason, a replace does.                                                                                                                                                | ADR-319 | Live code |
| 38  | Mark Obsolete is refused while an open SO / JWSO line or a BOM line uses the Rev and that line's Rev can still be changed. If work has already started, the documents are listed (Multi-Level Plans too) and a tick is needed. A Plan that still needs a PRO or Job Card then stops. | ADR-370 | Live code |
| 39  | A new or changed SO, JWSO or BOM line cannot take an Obsolete Rev. The message names the latest Verified Rev. A line that is not changed can still be saved.                                                                                                                         | ADR-370 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                                                                                                 | Replaced                                                                                                                                                                                     | Approved by          |
| ------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 29.                                                                                                                                                                                                                                                                  | -                                                                                                                                                                                            | Release by the owner |
| R1     | 31-12-2026 06:46 PM (37be34c9)          | Rule 7 changed, Rule 8 changed, Rule 38 new, Rule 39 new. In the Verify, Undo Verify, Mark Obsolete and Undo Obsolete boxes, the lines are one below the other, not side by side. ADR-370. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370. | Verify needs the PDF. Verify, Undo Verify and Mark Obsolete need the Approve right on Drawing Register. Undo Verify and Mark Obsolete need a reason. An Obsolete Rev cannot be brought back. | Release by the owner |

## 4. Old, not to be used

| Old rule                                                                                                | Replaced by     | Replaced on                                             |
| ------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------- |
| Verify needs the PDF. Verify, Undo Verify and Mark Obsolete need the Approve right on Drawing Register. | Rule 7          | 31-12-2026, ADR-370                                     |
| Undo Verify and Mark Obsolete need a reason. An Obsolete Rev cannot be brought back.                    | Rule 8          | 31-12-2026, ADR-370                                     |
| A Rev can only go up, never back.                                                                       | Rule 15         | 24-12-2026, ADR-352                                     |
| Changing the Rev on a line moves its open Job Cards to the new Rev.                                     | Rules 17 and 23 | 14-11-2026, ADR-291                                     |
| The drawing file is compulsory on a new SO / JWSO line.                                                 | Rule 5          | 24-11-2026 (SO, ADR-321) and 26-11-2026 (JWSO, ADR-322) |
| A drawing passes Review, Approve and Release before work can start.                                     | Rules 6 and 11  | 26-11-2026, ADR-323                                     |
| A JWSO line with a blank Rev is saved as Rev 0.                                                         | Rule 1          | 26-12-2026, ADR-359                                     |
