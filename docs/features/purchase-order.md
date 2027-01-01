# Purchase Order (PO)

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R3                                                            |
| **Live on main site** | 01-01-2027 03:01 PM, version 956dc33d                         |
| **Basis**             | 6 rules from the owner, 35 from the live code or live records |

## 1. Scope

- **Covers:** raising a PO from a PR, kinds of PO, rate and GST, approval, edit, cancel, short close and completion.
- **Does not cover:** PR entry, Delivery Challan, GRN, Incoming QC, NC decisions and Vendor Master. Each gets its own file; only their effect on the PO is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Raising a PO

| No. | Rule                                                                                                           | Source           | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 1   | A PO is raised from a PR. At least one line must come from a PR (or an NC); other lines may be typed in.       | ADR-138, ADR-139 | Live code             |
| 2   | Raising a PO needs the Entry right on Purchase Orders.                                                         | ADR-232          | Live code             |
| 3   | The Qty ordered from a PR cannot be more than its Pending Qty.                                                 | ADR-152          | Live code             |
| 4   | A cancelled or short closed PR cannot go on a PO.                                                              | ADR-262          | Live code             |
| 5   | One PO = one vendor and one SO (or one JWSO). A PR without an order goes only with other PRs without an order. | ADR-316          | **Owner, 24-11-2026** |
| 6   | The PO date cannot be before the date of its PR.                                                               | ADR-320          | **Owner, 24-11-2026** |
| 7   | Customer's material can never be on a PO.                                                                      | ADR-195          | Live code             |

### Kinds of PO

| No. | Rule                                                                                                                                                                      | Source                 | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------- |
| 8   | A Standard PO is for buying. A Job Work or Service PO sends material out on a DC and receives it back.                                                                    | `po-type.ts`           | Live code |
| 9   | The PO type is filled from the PR: Job Work PR gives Job Work PO, Service PR gives Service PO, any other PR gives Standard PO. The buyer can still change it on the form. | ADR-086, `po-form.tsx` | Live code |

### OSP operations

| No. | Rule                                                                                                        | Source           | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 10  | Each OSP operation has its own PR, so it gets its own PO line. One operation can be covered by several POs. | ADR-141, ADR-152 | Live code |
| 11  | No PO can be made for an operation on hold or whose Rev is not released.                                    | ADR-291          | Live code |

### Rate and GST

| No. | Rule                                                                                                      | Source                       | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------- |
| 12  | The rate can be 0 but not negative. A user who cannot see prices cannot change a saved rate or GST.       | `purchase-orders/service.ts` | Live code             |
| 13  | One GST % for the whole PO. Vendor in our State = CGST + SGST, other State = IGST. The ERP decides which. | ADR-246                      | **Owner, 21-10-2026** |

### Approval

| No. | Rule                                                                                                                              | Source                       | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------- |
| 14  | With PO approval ON, a new PO is a Draft until approved. With it OFF, the PO is Open at once.                                     | ADR-189                      | Live code             |
| 15  | The approver needs the Approve right on Purchase Orders and must be on the PO approvers list. An Admin is always on the list.     | ADR-037, ADR-232             | Live code             |
| 31  | The approvers list and the amount limit are only for approving a PO. Short Close and Cancel approval need only the Approve right. | `purchase-orders/service.ts` | Live code             |
| 16  | An approver can approve only up to the approval limit, on the value before GST. Admin has no limit.                               | ADR-038                      | Live code             |
| 17  | The person who raised the PO may approve it, at any value, if rule 15 is met.                                                     | ADR-198                      | **Owner, 01-10-2026** |
| 18  | No DC or GRN can be made against a Draft PO.                                                                                      | ADR-189                      | Live code             |
| 19  | Rejecting a Draft PO needs a reason. The PO becomes Cancelled and its PRs and OSP operations are freed.                           | ADR-189                      | Live code             |

### Edit

| No. | Rule                                                                                                                                                                                                                                             | Source                       | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- | --------- |
| 20  | Changing the items, Qty, rate, vendor or GST of an Open PO sends it back to Draft for approval, if PO approval is ON. Changing only Due Date or Remarks does not. If Document Edit Approval is also ON, the edit is approved first, then the PO. | ADR-189, ADR-202             | Live code |
| 21  | Once a GRN or DC is made, the items, Qty, rate, vendor, type, date and GST are locked. Due Date and Remarks can still change.                                                                                                                    | `purchase-orders/service.ts` | Live code |
| 22  | A line for an OSP operation cannot be removed by editing the PO. Reject or Short Close the PO instead.                                                                                                                                           | ADR-189                      | Live code |

### Cancel and Short Close

| No. | Rule                                                                                                                                                               | Source           | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- | --------------------- |
| 23  | Cancel needs a reason and an approval. The Edit right asks for it, the Approve right approves it.                                                                  | ADR-235          | **Owner, 16-10-2026** |
| 24  | A PO can be cancelled only when it has no live GRN or DC and nothing is received.                                                                                  | ADR-235          | Live code             |
| 25  | A cancelled PO gives its Qty back to the PR, and the OSP operation waits for a PO again.                                                                           | ADR-152, ADR-235 | Live code             |
| 26  | Short Close stops an Open PO. It needs the Approve right and a reason of at least 10 characters. It is refused while material sent on a DC is still at the vendor. | ADR-189          | Live code             |
| 27  | On Short Close the Qty not received goes back to the PR. If nothing was sent or received, the PO becomes Cancelled, otherwise Closed.                              | ADR-189          | Live code             |
| 28  | Only the Super Admin can delete a PO, and only if it has no live DC or GRN.                                                                                        | ADR-232          | **Owner, 15-10-2026** |

### Completion

| No. | Rule                                                                                                                                         | Source                            | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | --------- |
| 29  | A PO closes by itself only when QC has accepted the full Qty on every line. Pieces rejected and not replaced keep it Open until Short Close. | `goods-receipt-notes/cascades.ts` | Live code |

### Return to vendor

| No. | Rule                                                                                            | Source                    | Basis     |
| --- | ----------------------------------------------------------------------------------------------- | ------------------------- | --------- |
| 30  | A return to vendor raises no new PO. The return DC and the replacement GRN use the original PO. | `nc-register/cascades.ts` | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                                                                                                              | Source   | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | --------------------- |
| 32  | The person's own limit is used first, then the company limit, then 1,00,000.                                                                                                                                                                      | ADR-038  | Live code             |
| 33  | On a PO line, a matching Item Code fills the Item Name. If the code no longer matches, the name is cleared only when the ERP had filled it; a name typed by the user stays.                                                                       | ADR-124  | Live code             |
| 34  | The vendor of a PO is picked from Vendor Master. There is no box to type a vendor name. Only active vendors are offered.                                                                                                                          | ADR-126  | Live code             |
| 35  | A PO cannot be saved without a vendor. An old PO that holds only a typed vendor name can still be saved.                                                                                                                                          | ADR-126  | Live code             |
| 36  | On New PO the vendor is chosen first, then the PRs of that vendor, one PR per line.                                                                                                                                                               | ADR-138  | Live code             |
| 37  | A PO line takes the Delivery Date of the PO, and follows it when it changes. A date typed on the line, or taken from the PR, is not changed.                                                                                                      | ADR-156  | Live code             |
| 38  | PO Pending = PO Qty less accepted qty, and 0 once the PO is closed or cancelled.                                                                                                                                                                  | ADR-189  | Live code             |
| 39  | While it is ON, PO lines cannot be added or removed; a change on an existing line goes for approval.                                                                                                                                              | ADR-202b | Live code             |
| 40  | The tax and total of a saved PO change only when the GST %, the vendor or the lines change, and never once goods have moved.                                                                                                                      | ADR-246  | Live code             |
| 41  | A PO total is rounded to the nearest rupee. An old PO keeps its stored total.                                                                                                                                                                     | ADR-246  | Live code             |
| 42  | On a PO line bought for an SO without a Job Card, the Drawing Rev shows only when the bought item is the item on the SO line.                                                                                                                     | Owner    | **Owner, 01-01-2027** |
| 43  | On PO (Store Inventory, Reorder List, Projected Stock) leaves out own pieces sent to a vendor on a Job Work PO without a Job Card, because they are still in stock. Pieces of such a PO sent on a JW DC are counted until they are accepted back. | Owner    | **Owner, 01-01-2027** |

## 3. Revision history

| Rev | Live on main site (date, time, version) | What changed                                                                                                                                                                                                               | Replaced | Approved by          |
| --- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| R0  | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30                                                                                                                                                                                                 | -        | Release by the owner |
| R1  | 01-01-2027 10:17 AM (22b1d624)          | Rule 42 new. A PO line for a part bought for an SO no longer shows the Drawing Rev of the ordered item, on the PO list, PO page, PO print, Excel and the New GRN form.                                                     | -        | Release by the owner |
| R2  | 01-01-2027 02:32 PM (47ea70cd)          | Rule 43 new. Own pieces coming back from a vendor on a Service PO, or on a Job Work PO without a Job Card, no longer add to store stock, and the Procurement Tracker shows the Drawing Rev only on the item it belongs to. | -        | Release by the owner |
| R3  | 01-01-2027 03:01 PM (956dc33d)          | No rule changed. On New PO from a Job Card's PR, Save no longer stays greyed with "Needs a name on line 1" when the name is filled.                                                                                        | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 31; corrected 9, 20. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                         | Replaced by | Replaced on                    |
| ---------------------------------------------------------------- | ----------- | ------------------------------ |
| A return to vendor raises a separate zero-value Job Work PO.     | Rule 30     | Date not recorded. Was ADR-217 |
| A PO can be made without a PR.                                   | Rule 1      | 02-09-2026, ADR-139            |
| The buyer picks the PO type when making a PO directly from a PR. | Rule 9      | 30-07-2026, ADR-086            |
| A PO needs no approval and starts as Open.                       | Rule 14     | 26-09-2026, ADR-189            |
| Nobody can approve a PO they raised.                             | Rule 17     | 01-10-2026, ADR-198            |
| One PO can mix PRs of several SOs if the vendor is the same.     | Rule 5      | 24-11-2026, ADR-316            |
| The buyer picks CGST + SGST or IGST on the PO.                   | Rule 13     | 21-10-2026, ADR-246            |
