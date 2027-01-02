# Sales Order (SO)

|                       |                                                                |
| --------------------- | -------------------------------------------------------------- |
| **Latest Rev**        | R3                                                             |
| **Live on main site** | 02-01-2027 10:53 AM, version 8c504127                          |
| **Basis**             | 10 rules from the owner, 35 from the live code or live records |

## 1. Scope

- **Covers:** making an SO, its number, Client PO No., lines, Drawing Rev, GST and total, edit approval, status, Close, Cancel and delete.
- **Does not cover:** Plan, PRO, Job Card, Dispatch entry, Invoice entry, Assembly, Drawing Register, BOM entry. Each gets its own file; only their effect on the SO is here. Job Work Sales Order has its own file.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making an SO

| No. | Rule                                                                                                                                    | Source                    | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------- |
| 1   | An SO needs a customer from Customer Master and at least one line. Only an Equipment SO can be saved without a line.                    | `sales-orders/service.ts` | Live code             |
| 2   | One SO has one number. Type 433 and it becomes SO-433; leave it blank and the ERP gives the next IN-SO number.                          | ADR-306, ADR-308          | **Owner, 17-11-2026** |
| 3   | An SO No. is never used twice, even if the first SO was cancelled, deleted or renumbered.                                               | ADR-306                   | Live code             |
| 4   | The SO No. can be changed later. The new number then shows on every document of that order.                                             | ADR-306                   | **Owner, 17-11-2026** |
| 5   | A new SO needs a Client PO No. or an attached e-mail.                                                                                   | `sales-order-form.tsx`    | Live code             |
| 6   | The same customer cannot have the same Client PO No. on two SOs. Another customer may use it, and so may one JWSO of the same customer. | ADR-238, ADR-245          | **Owner, 21-10-2026** |
| 7   | Cancelling or deleting an SO frees its Client PO No. Closing it does not.                                                               | ADR-259                   | **Owner, 31-10-2026** |

### Lines and Drawing Rev

| No. | Rule                                                                                                                                                                  | Source           | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 8   | Every line needs an item from Item Master, a whole Order Qty above 0, and the Drawing Rev. The drawing file itself is not needed.                                     | ADR-178, ADR-321 | Live code             |
| 9   | Every line needs the POL (the customer's PO line number). Two lines may have the same POL.                                                                            | ADR-236          | **Owner, 16-10-2026** |
| 10  | The customer's own material (Party Supplied Material) cannot be sold on an SO line.                                                                                   | ADR-203          | Live code             |
| 11  | A line's Drawing Rev can go up or down. Once the line has a Plan or PR, a reason is needed, and the Plan moves to the new Rev.                                        | ADR-352          | **Owner, 24-12-2026** |
| 12  | The Drawing Rev is locked once the line has a PRO, a Job Card, a PO for the item, booked stock, a dispatch or an invoice. A PO for its raw material does not lock it. | ADR-352          | **Owner, 24-12-2026** |

### Changing an SO

| No. | Rule                                                                                                                                                                                        | Source                  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------- |
| 13  | Order Qty cannot go below the qty already planned, dispatched or invoiced, whichever is largest.                                                                                            | ADR-184                 | Live code |
| 14  | A line that has a Plan, PRO, dispatch or invoice cannot be removed, and its item cannot be changed.                                                                                         | ADR-184                 | Live code |
| 32  | Two people can edit the same document. Each save sends only the fields that person changed. If both changed the same field, the later value stays and a notice shows the value it replaced. | ADR-226, `CLAUDE.md` 20 | Live code |
| 15  | With edit approval ON, changes to an SO in use go for approval, one box per change. A Draft SO, or one not yet in use, saves directly.                                                      | ADR-202, ADR-249        | Live code |
| 16  | Only one edit can wait for approval on an SO at a time. A person with the Approve right decides it, even on his own edit.                                                                   | ADR-202                 | Live code |

### GST and total

| No. | Rule                                                                                                                                 | Source               | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------------- | --------------------- |
| 17  | Customer in our State: CGST + SGST. Customer in another State, SEZ or overseas: IGST.                                                | ADR-243              | **Owner, 21-10-2026** |
| 18  | Each save checks the CGST + SGST or IGST choice again. Once the SO has a live Tax Invoice, it stays as it is.                        | `lib/party-usage.ts` | **Owner, 03-12-2026** |
| 19  | One GST % applies to the whole SO, 18 to start with. The total is rounded to the nearest rupee, and cancelled lines are not counted. | ADR-243              | Live code             |

### Status

| No. | Rule                                                                                                                                                      | Source                           | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------- |
| 20  | An SO is saved as Draft or Open. A Draft or Cancelled SO cannot be planned, booked from stock, dispatched or invoiced.                                    | ADR-185                          | Live code             |
| 21  | A line closes by itself when its Job Cards have made the full Order Qty. Rework cards are not counted twice. The SO closes when all its lines are closed. | ADR-099                          | Live code             |
| 22  | Closed here means made, not delivered. A line closed this way can still be dispatched and invoiced.                                                       | ADR-099, ADR-196                 | Live code             |
| 23  | An Equipment SO closes only when all its units are assembled. If an assembly is undone, it opens again.                                                   | ADR-132                          | Live code             |
| 24  | An SO becomes Dispatched when every line is fully dispatched. Cancelling a dispatch takes it back.                                                        | `customer-dispatches/service.ts` | Live code             |
| 25  | In the SO status, work has started only when an operation has real work on it. A PR, a PO, a new Job Card or a material issue does not count.             | ADR-276                          | **Owner, 06-11-2026** |

### Close, Cancel, delete and rights

| No. | Rule                                                                                                                                                                                    | Source           | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 26  | One line or the whole SO can be closed with qty still undelivered. It needs a reason, and both the Advance and Approve rights.                                                          | ADR-196, ADR-231 | Live code |
| 27  | Close is refused while a Job Card or PRO is still open on the line. It frees the booked stock; pieces already dispatched can still be invoiced.                                         | ADR-196          | Live code |
| 28  | Only a Draft or Open SO with no live document on it can be cancelled. Each document that blocks it is named and must be cancelled first.                                                | ADR-235          | Live code |
| 29  | Cancel needs a reason and goes for approval: Edit right to ask, Approve right to decide, own request included. It cancels all lines, frees booked stock and cannot be undone.           | ADR-235          | Live code |
| 30  | Making an SO needs the Entry right; changing it needs the Edit right. Only the Super Admin (L6) can delete an SO, with a reason, and not while it has a Plan, PRO, dispatch or invoice. | ADR-232          | Live code |
| 31  | An SO line entered by mistake has no Undo chain. Each document on it is cancelled on its own page, newest first.                                                                        | ADR-324          | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                                         | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 33  | A new SO can be Component Manufacturing or Equipment. With Material stays only for old orders.                                                                               | ADR-012 | Live code |
| 34  | Opening SO Documents needs the View right on the SO; adding a file needs Entry or Edit; deleting is for the Super Admin only.                                                | ADR-047 | Live code |
| 35  | An SO can have a Delivery Schedule of lots, each with Qty, due date and remarks.                                                                                             | ADR-048 | Live code |
| 36  | The Client PO file of an SO is kept in the shared file table and opens from the SO.                                                                                          | ADR-048 | Live code |
| 37  | SO status and Cost Centre are not typed on the SO form. If Cost Centre is blank, SO Costing uses the SO No.                                                                  | ADR-053 | Live code |
| 38  | For an Equipment SO the value typed is per unit; total = unit value x qty.                                                                                                   | ADR-053 | Live code |
| 39  | Every change of an SO line's drawing file is kept in the Drawing History of the SO, and the old file can still be opened. A save that does not change the file adds nothing. | ADR-143 | Live code |
| 40  | Reducing, cancelling or closing an SO line releases the stock booked above what it still needs.                                                                              | ADR-180 | Live code |
| 41  | To Deliver, To Bill and Completed are worked out from dispatch and invoice. They are never stored.                                                                           | ADR-196 | Live code |
| 42  | The SO page of an Equipment SO shows the parts of its BOM between the line items and the level table.                                                                        | ADR-222 | Live code |
| 43  | In the level table each PRO and Job Card shows its own item code and name, never the SO line item.                                                                           | ADR-222 | Live code |
| 44  | A cancelled line has no value and is left out of the total.                                                                                                                  | ADR-302 | Live code |
| 45  | The SO Master list shows Total SO Value and Pending SO Value before GST, and no qty columns.                                                                                 | ADR-303 | Live code |
| 46  | SO Documents shows every current QC report of the order, also the ones attached at Submit QC. Reports of a cancelled QC entry are left out.                                  | ADR-371 | Live code |
| 47  | A new line, or a line whose item or Drawing Rev is changed, cannot take an Obsolete Drawing Rev.                                                                             | ADR-370 | Live code |
| 48  | Editing an Equipment SO that has no BOM attaches the BOM of its parent item. A BOM already saved on the SO is not replaced.                                                  | ADR-375 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                | Replaced | Approved by          |
| ------ | --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30                                                                                                                                                                                  | -        | Release by the owner |
| R1     | 31-12-2026 03:21 PM (7dd52ead)          | No rule changed. All pending lines of one SO or JWSO can be planned in one save from the Planning page. ADR-369.                                                                                            | -        | Release by the owner |
| R2     | 31-12-2026 06:46 PM (37be34c9)          | Rule 46 new, Rule 47 new. One QC entry can hold several reports, for example one for each piece. ADR-371. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370. | -        | Release by the owner |
| R3     | 02-01-2027 10:53 AM (8c504127)          | Rule 48 new. All parts of an equipment BOM can be planned in one save, Buy parts with their PR, and Edit SO attaches a BOM made later. ADR-375.                                                             | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 31, 32. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                               | Replaced by     | Replaced on          |
| -------------------------------------------------------------------------------------- | --------------- | -------------------- |
| An SO has two numbers: the IN-SO number and a separate Internal SO No. (ADR-207)       | Rule 2          | 17-11-2026 (ADR-306) |
| A Client PO No. can be used only once in the whole SO list, for any customer (ADR-238) | Rule 6          | 21-10-2026 (ADR-245) |
| A cancelled SO keeps its Client PO No. (ADR-238, ADR-245)                              | Rule 7          | 31-10-2026 (ADR-259) |
| A new line needs the drawing file (ADR-311)                                            | Rule 8          | 24-11-2026 (ADR-321) |
| A Drawing Rev never goes backwards (ADR-178)                                           | Rules 11 and 12 | 24-12-2026 (ADR-352) |
| GST is one figure, not split (before ADR-243)                                          | Rule 17         | 21-10-2026 (ADR-243) |
| GST choice follows the customer's State on every save, even after an invoice (ADR-243) | Rule 18         | 03-12-2026           |
| An Equipment SO closes when one part's Job Card finishes                               | Rule 23         | 18-08-2026 (ADR-132) |
| Close needs the Edit and Approve rights and a manager login (ADR-196)                  | Rule 26         | 14-10-2026 (ADR-231) |
| An SO is cancelled by changing its status, with no approval                            | Rules 28 and 29 | 24-10-2026 (ADR-235) |
