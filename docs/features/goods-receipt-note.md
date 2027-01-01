# Goods Receipt Note (GRN)

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R4                                                            |
| **Live on main site** | 01-01-2027 02:32 PM, version 47ea70cd                         |
| **Basis**             | 5 rules from the owner, 25 from the live code or live records |

## 1. Scope

- **Covers:** receiving bought material against a PO, receiving OSP pieces back, replacements against an NC, what goes for QC, stock effect, edit and cancel.
- **Does not cover:** Party GRN (customer material), PO entry, Delivery Challan sending, NC decisions, PRO close. Only their effect on the GRN is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and the live code does it.

### Making a GRN

| No. | Rule                                                                                                                    | Source                           | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------- |
| 1   | A GRN is always made from its source: Direct Purchase (a purchase PO), Against JW PO / DC, or Against NC.               | ADR-162, ADR-163                 | Live code             |
| 2   | A Job Work or Service PO cannot be received directly. It is received through its DC, and the GRN is made automatically. | ADR-162, ADR-080                 | Live code             |
| 3   | The PO must be approved and open. A draft, closed or cancelled PO, or a PO with a cancel waiting, is refused.           | ADR-189, ADR-235                 | Live code             |
| 4   | The vendor must be filled in and active.                                                                                | `goods-receipt-notes/service.ts` | Live code             |
| 5   | The GRN date cannot be before the PO date.                                                                              | ADR-320                          | **Owner, 24-11-2026** |
| 6   | Making a GRN needs the Entry right on the GRN page; editing needs the Edit right.                                       | ADR-232                          | Live code             |

### How much can be received

| No. | Rule                                                                                                              | Source                           | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------- |
| 7   | Received Qty can never be more than Pending on the PO line. Pending = PO Qty - Received. No extra qty is allowed. | ADR-162                          | Live code |
| 8   | A PO line can be received in parts on several GRNs, but only once on the same GRN.                                | ADR-162                          | Live code |
| 9   | KGS and MTR allow up to 3 decimals. NOS and SET are whole numbers only.                                           | `goods-receipt-notes/service.ts` | Live code |

### QC and stock

| No. | Rule                                                                                                                                | Source                   | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------- |
| 10  | Every GRN line starts as QC Pending. Accepted and deviated qty are entered only at QC, never on the GRN.                            | ADR-189                  | Live code             |
| 11  | Direct Purchase GRNs are inspected on the Incoming QC page. OSP pieces and NC replacements are inspected from the QC Call Register. | ADR-251                  | **Owner, 23-10-2026** |
| 12  | QC can be done in parts. Accepted and deviated together can never be more than QC Pending.                                          | ADR-189                  | Live code             |
| 13  | Pieces can be put on QC Hold. They stay in QC Pending until released.                                                               | ADR-340                  | **Owner, 21-12-2026** |
| 14  | Entering this QC needs the Entry right on Incoming QC.                                                                              | `incoming-qc/service.ts` | Live code             |
| 15  | Deviated qty raises an NC.                                                                                                          | ADR-189                  | Live code             |
| 16  | For bought material, stock goes up at QC, by the accepted qty only. Receiving does not change stock.                                | ADR-189                  | Live code             |
| 17  | OSP pieces coming back in the middle of a Job Card do not go into store stock.                                                      | ADR-092                  | Live code             |
| 18  | For a Job Card made by a PRO, stock is added only when the PRO is closed.                                                           | ADR-170                  | Live code             |

### Effect on the PO

| No. | Rule                                                                                                                                                             | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 19  | PO Received Qty = pieces received, less pieces out for return to vendor. A replacement is not counted as a new receipt.                                          | ADR-165 | Live code |
| 20  | A PO closes only when the full qty of every line is accepted, at QC or later by an NC decision. Until then it stays Open. A short closed PO is not opened again. | ADR-222 | Live code |

### Edit, cancel and delete

| No. | Rule                                                                                                                         | Source           | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 21  | Once any qty of a line is inspected or on QC Hold, its qty, item and PO line cannot change, and the line cannot be removed.  | ADR-189, ADR-340 | Live code             |
| 22  | With Document Edit Approval ON, only the GRN header can be edited, and the edit goes for approval. Line changes are refused. | ADR-202, ADR-249 | Live code             |
| 23  | Cancelling a GRN needs a reason and an approval. The Edit right on GRN asks for it, the Approve right approves it.           | ADR-235          | **Owner, 24-10-2026** |
| 24  | A GRN can be cancelled only if no line is inspected, nothing is on QC Hold and there is no live NC on it.                    | ADR-235          | Live code             |
| 25  | A GRN made from a DC receipt is not cancelled on its own. Cancel the DC receipt and the GRN goes with it.                    | ADR-235          | Live code             |
| 26  | After cancel, the qty is Pending on the PO again. The GRN number is not used again.                                          | ADR-235          | Live code             |
| 27  | Only L6 Super Admin can delete a GRN, and only before any QC.                                                                | ADR-232          | **Owner, 15-10-2026** |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                                                                                                                                                                                                                                     | Source  | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------------------- |
| 28  | The GRN No. is never typed. The create page has no GRN No. box and the server gives the number.                                                                                                                                                                                                                                                                          | ADR-163 | Live code             |
| 29  | A return DC can be found on the GRN screen from the JW PO / DC side or the NC side.                                                                                                                                                                                                                                                                                      | ADR-217 | Live code             |
| 30  | GRN and Party GRN lists show one QC Status per document: Pending, Partly done or Done.                                                                                                                                                                                                                                                                                   | ADR-303 | Live code             |
| 31  | The GRN page shows every Incoming QC report of a line.                                                                                                                                                                                                                                                                                                                   | ADR-372 | Live code             |
| 32  | On a GRN line bought for an SO without a Job Card, the Drawing Rev shows only when the bought item is the item on the SO line.                                                                                                                                                                                                                                           | Owner   | **Owner, 31-12-2026** |
| 33  | Pieces coming back on a DC of a Service PO or a Job Work PO without a Job Card do not change store stock, because the DC did not take them out. A JW DC takes them out, so its accepted pieces, and their replacements, go back in. Parts a vendor makes from his own material (a Full Outsource Plan, or an Outsource part of a BOM) are new goods and go in as before. | Owner   | **Owner, 01-01-2027** |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                                                                                                                     | Replaced | Approved by          |
| ------ | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 27                                                                                                                                                                                                                                                                                       | -        | Release by the owner |
| R1     | 31-12-2026 07:43 PM (60d28f46)          | Rule 31 new. One GRN line can hold several Incoming QC reports, and a later inspection adds to them. ADR-372.                                                                                                                                                                                                    | -        | Release by the owner |
| R2     | 01-01-2027 09:50 AM (cabb24fb)          | Rule 32 new. Incoming QC and the QC Call Register show the POL, Client PO No. and Drawing Rev of an item bought straight for an SO, an item can be searched by its code with the Rev there and on the GRN list, the Completed list shows the Report column, and Customer Material shows who recorded it by name. | -        | Release by the owner |
| R3     | 01-01-2027 10:17 AM (22b1d624)          | No rule changed. A PO line for a part bought for an SO no longer shows the Drawing Rev of the ordered item, on the PO list, PO page, PO print, Excel and the New GRN form.                                                                                                                                       | -        | Release by the owner |
| R4     | 01-01-2027 02:32 PM (47ea70cd)          | Rule 33 new. Own pieces coming back from a vendor on a Service PO, or on a Job Work PO without a Job Card, no longer add to store stock, and the Procurement Tracker shows the Drawing Rev only on the item it belongs to.                                                                                       | -        | Release by the owner |

## 4. Old, not to be used

| Old rule                                                      | Replaced by | Replaced on         |
| ------------------------------------------------------------- | ----------- | ------------------- |
| Up to 10% more than the PO Qty can be received.               | Rule 7      | 14-09-2026, ADR-162 |
| A Job Work PO can be received directly on the GRN screen.     | Rule 2      | 14-09-2026, ADR-162 |
| Accepted and deviated qty are typed on the GRN form.          | Rule 10     | 26-09-2026, ADR-189 |
| A PO shows Partial or QC Pending while material is coming in. | Rule 20     | 07-10-2026, ADR-222 |
