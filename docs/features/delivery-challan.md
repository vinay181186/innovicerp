# Delivery Challan (DC, to vendor)

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R0                                                            |
| **Live on main site** | 28-12-2026 04:10 PM, version 28f13d72                         |
| **Basis**             | 4 rules from the owner, 32 from the live code or live records |

## 1. Scope

- **Covers:** sending material to a vendor on an OSP DC, receiving it back, sending deviated pieces back to the vendor (return DC), edit, cancel, vendor balance, and the older JW DC.
- **Does not cover:** customer dispatch challans, PR / PO entry, GRN entry, Incoming QC entry, NC decisions. Only their effect on the DC is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and the live code does it.

### Making a DC

| No. | Rule                                                                                                     | Source                         | Basis     |
| --- | -------------------------------------------------------------------------------------------------------- | ------------------------------ | --------- |
| 1   | A DC is made against a PO. The PO must be approved and open: a draft, closed or cancelled PO is refused. | ADR-189                        | Live code |
| 2   | The vendor must be filled in and active.                                                                 | `delivery-challans/service.ts` | Live code |
| 3   | A saved DC is issued at once. There is no draft and no approval step.                                    | `delivery-challans/service.ts` | Live code |
| 4   | Making a DC needs the Entry right on the OSP Outward DC page.                                            | ADR-232                        | Live code |
| 5   | A DC is refused if the operation is on hold, or if its PRO is Short Closed.                              | ADR-291, ADR-182               | Live code |
| 6   | A DC does not change store stock.                                                                        | ADR-067                        | Live code |

### How much can be sent

| No. | Rule                                                                                                                                                                           | Source                         | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | --------------------- |
| 7   | All DCs on a PO line together can never be more than the PO Qty. Cancelled DCs and return DCs are not counted.                                                                 | ADR-166                        | Live code             |
| 8   | Never more than Available: cleared by the operation before it, less finished in-house on this operation, less already sent. For the first operation, the Job Card qty is used. | ADR-078, ADR-081               | Live code             |
| 9   | JWSO Job Card, first operation: never more than the customer material issued to that Job Card.                                                                                 | ADR-103                        | Live code             |
| 10  | Job Card pieces are sent in whole numbers only.                                                                                                                                | `delivery-challans/service.ts` | Live code             |
| 11  | If deviated pieces of the same PO line are waiting to go back to the vendor, a normal DC is refused until the store confirms that these are new pieces.                        | ADR-211                        | **Owner, 03-10-2026** |

### Editing a DC

| No. | Rule                                                                                                                                                        | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 12  | A DC can be edited only while nothing has been received on it. A return DC cannot be edited.                                                                | ADR-202 | Live code |
| 13  | Only Challan Qty, Material, Remarks, DC Date, Transport and Vehicle No. can change. Lines cannot be added or removed. The sending limits are checked again. | ADR-202 | Live code |
| 14  | Each edit raises the DC number by one revision, for example R1 to R2. With Document Edit Approval ON, the edit waits for approval first.                    | ADR-202 | Live code |

### Receiving back

| No. | Rule                                                                                                                                                       | Source                         | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------- |
| 15  | Receiving in parts is allowed. The total received can never be more than the qty sent.                                                                     | ADR-080                        | Live code |
| 16  | Each receipt makes its GRN automatically, waiting for QC. Deviated qty is never entered while receiving.                                                   | ADR-080, ADR-082               | Live code |
| 17  | Receiving needs the Entry right on OSP Outward DC or on GRN.                                                                                               | `delivery-challans/service.ts` | Live code |
| 18  | The DC becomes Received when every line is fully back. The operation becomes Received only when no piece is left at the vendor, including returned pieces. | ADR-166                        | Live code |

### Return to vendor

| No. | Rule                                                                                                                  | Source                                 | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | --------------------- |
| 19  | A return DC is made only from an NC decided as Return to Vendor. It always carries the full deviated qty of that NC.  | ADR-211, `nc-register/create-nc-dc.ts` | Live code             |
| 20  | One return DC can carry several NCs, only of the same SO and the same vendor. An NC with no SO goes alone.            | `nc-register/nc-dc-guards.ts`          | Live code             |
| 21  | A return DC needs only the Entry right on OSP Outward DC.                                                             | ADR-211                                | **Owner, 03-10-2026** |
| 22  | A return DC is allowed on a closed PO, but not on a cancelled one. The returned qty is taken off the PO Received Qty. | ADR-165, `nc-register/create-nc-dc.ts` | Live code             |

### Cancel and vendor balance

| No. | Rule                                                                                                                                                                  | Source  | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 23  | Cancelling a DC needs a reason and an approval. The Edit right on OSP Outward DC asks for it, the Approve right approves it.                                          | ADR-235 | **Owner, 24-10-2026** |
| 24  | A DC with any receipt cannot be cancelled. Cancel the receipt first.                                                                                                  | ADR-235 | Live code             |
| 25  | After cancel, the qty can be sent again. For a return DC, the NC goes back to waiting for its DC.                                                                     | ADR-235 | Live code             |
| 26  | A DC receipt can be cancelled only before any QC on its GRN. Its GRN is cancelled with it. A receipt of pieces that came back on a return DC cannot be cancelled yet. | ADR-235 | Live code             |
| 27  | At Vendor = Sent to Vendor - Received + Returned to Vendor - Re-received.                                                                                             | ADR-276 | **Owner, 06-11-2026** |

### JW DC (older document)

| No. | Rule                                                                                                                                           | Source             | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | --------- |
| 28  | A JW DC can still be made from the JWSO page, against a Job Work or Service PO that is not for a Job Card. Job Card work must go on an OSP DC. | `jw-dc/service.ts` | Live code |
| 29  | A JW DC takes our own stock out when it is sent. Accepted qty comes back into stock after Incoming QC.                                         | ADR-193            | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                               | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 30  | The JW DC list and page show the order number found through its PO.                                                                | ADR-062 | Live code |
| 31  | An OSP DC shows its own SO first; if it has none, the SO found through its PO.                                                     | ADR-065 | Live code |
| 32  | While making an OSP DC, each line shows how many pieces can go now and why. Save stays off while a typed qty is more than that.    | ADR-144 | Live code |
| 33  | On +New DC, Against PO sends fresh pieces only. Pieces going back to the vendor are never added to that qty.                       | ADR-219 | Live code |
| 34  | A PO stays in the +New DC list while it has fresh qty to send or pieces waiting to go back. Return Challan Pending shows how many. | ADR-219 | Live code |
| 35  | Against NC takes the PO, vendor and qty from the NC; the user does not type them.                                                  | ADR-219 | Live code |
| 36  | A DC and an Invoice keep the Drawing Rev that was sent. A later Rev change on the order does not change them.                      | ADR-289 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed               | Replaced | Approved by          |
| ------ | --------------------------------------- | -------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 29 | -        | Release by the owner |

## 4. Old, not to be used

| Old rule                                                                                  | Replaced by | Replaced on                                             |
| ----------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------------- |
| Sending to a vendor reduces finished stock.                                               | Rule 6      | 21-07-2026, ADR-067                                     |
| Any qty up to the PO Qty can be sent, even if the operation before it has not cleared it. | Rule 8      | 25-07-2026, ADR-078                                     |
| Deviated qty is entered while receiving from the vendor.                                  | Rule 16     | 27-07-2026, ADR-082                                     |
| Pieces returned to the vendor are counted as sent a second time.                          | Rule 7, 22  | 16-09-2026, ADR-165, ADR-166                            |
| A return DC needs the edit right on NC Register.                                          | Rule 21     | 03-10-2026, ADR-211                                     |
| A return to vendor raises a new zero-value job work PO.                                   | Rule 22     | Date not recorded. The old rule was ADR-217, 06-10-2026 |
| One return DC carries one NC only.                                                        | Rule 20     | 01-11-2026, `nc-register/create-nc-dc.ts`               |
| A DC is cancelled directly, without approval.                                             | Rule 23     | 24-10-2026, ADR-235                                     |
