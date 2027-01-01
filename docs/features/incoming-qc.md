# Incoming QC

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R3                                                            |
| **Live on main site** | 01-01-2027 02:32 PM, version 47ea70cd                         |
| **Basis**             | 3 rules from the owner, 28 from the live code or live records |

## 1. Scope

- **Covers:** inspection of material received on a GRN (bought material, OSP return, vendor replacement) and on a Party GRN (customer material): accept, deviated, hold, correction, and what happens to stock, PO and Job Card.
- **Does not cover:** making the GRN or Party GRN, PR / PO entry, NC decisions, QC on Job Card operations. Each gets its own file; only their effect on Incoming QC is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Inspecting

| No. | Rule                                                                                                                                         | Source                   | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------- |
| 1   | Every GRN line starts as QC Pending. Qty is accepted or deviated only at Incoming QC, never on the GRN form.                                 | ADR-189                  | Live code             |
| 2   | The Incoming QC page lists Direct Purchase GRNs and Party GRNs. OSP returns and vendor replacements are inspected from the QC Call Register. | ADR-251                  | **Owner, 23-10-2026** |
| 3   | Inspecting any GRN line needs the Entry right on the Incoming QC page.                                                                       | ADR-203, ADR-232         | Live code             |
| 4   | A line can be inspected in parts. QC Pending = Received - Accepted - Deviated.                                                               | ADR-260                  | Live code             |
| 5   | Accepted + Deviated can never be more than QC Pending less the pieces on QC Hold.                                                            | ADR-340                  | Live code             |
| 6   | On a vendor GRN the inspector name must be filled.                                                                                           | ADR-147                  | Live code             |
| 7   | Customer material, OSP returns and items counted in NOS or SET are inspected in whole pieces. Items by weight or length can have decimals.   | `incoming-qc/service.ts` | Live code             |
| 8   | On a Party GRN a Deviation Reason must be filled when any piece is deviated.                                                                 | ADR-203                  | Live code             |
| 9   | No inspection while a Cancel Request is waiting on the GRN, on its Party GRN line, or on the DC receipt that made it.                        | ADR-235, ADR-324         | Live code             |
| 10  | No inspection of an OSP return when its PRO is Short Closed or its operation is on hold.                                                     | ADR-182, ADR-291         | Live code             |

### QC Hold

| No. | Rule                                                                                                      | Source  | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 11  | QC can put pieces on Hold with a reason. They stay in QC Pending: no stock, no NC, no next operation.     | ADR-340 | **Owner, 21-12-2026** |
| 12  | Releasing a Hold needs a note and the Entry right on Incoming QC. The pieces are then inspected as usual. | ADR-340 | **Owner, 21-12-2026** |

### Accepted pieces

| No. | Rule                                                                                                                          | Source           | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 13  | Bought material goes into stock only when accepted, and only the accepted qty.                                                | ADR-189          | Live code |
| 14  | Accepted customer material goes to the customer material register, not into own stock.                                        | ADR-203          | Live code |
| 15  | An OSP return in the middle of the route adds no stock. On a PRO's Job Card, stock is added only when the PRO is closed.      | ADR-092, ADR-170 | Live code |
| 16  | Accepted OSP pieces count as completed on the OSP operation, and the next operation can use them.                             | ADR-073, ADR-161 | Live code |
| 17  | On an old Job Card with a normal QC straight after OSP, that QC is filled from Incoming QC. TPI is always entered separately. | ADR-161, ADR-179 | Live code |
| 18  | Total accepted on a JWSO line cannot be more than its Order Qty.                                                              | ADR-203, ADR-247 | Live code |
| 19  | A PO closes by itself only when accepted qty covers the full qty on every line.                                               | ADR-222          | Live code |

### Deviated pieces

| No. | Rule                                                                                                                                                             | Source                    | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------- |
| 20  | Deviated pieces raise an NC by themselves in the same save, for vendor material and for customer material.                                                       | ADR-161, ADR-189, ADR-247 | Live code |
| 21  | Bought material with no Item Master record raises no NC when deviated.                                                                                           | `incoming-qc/service.ts`  | Live code |
| 22  | On a vendor replacement, accepted pieces settle the old NC. Pieces deviated again raise a new NC linked to it.                                                   | ADR-161, ADR-165          | Live code |
| 23  | Deviated customer pieces do not count against the JWSO Order Qty once their NC is decided as Return to Customer or Scrap, so the customer can send replacements. | ADR-247, ADR-260          | Live code |

### Change and cancel

| No. | Rule                                                                                                                                                                                                                   | Source           | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 24  | Once any qty is inspected, the received qty of that line cannot be changed and the line cannot be removed.                                                                                                             | ADR-189, ADR-260 | Live code |
| 25  | QC on a vendor GRN cannot be taken back. A vendor GRN with any qty inspected or on Hold cannot be cancelled.                                                                                                           | ADR-235, ADR-340 | Live code |
| 26  | QC on a JWSO Party GRN line can be taken back with Cancel QC. It needs a reason: the Edit right on Incoming QC requests, the Approve right approves. It is not available for a Party GRN made against an Equipment SO. | ADR-324, ADR-353 | Live code |
| 27  | Cancel QC takes back all QC of that line: the qty is QC Pending again, accepted pieces leave the register, and its undecided NCs are closed.                                                                           | ADR-324          | Live code |
| 28  | Cancel QC is refused if an NC of the line has a decision, pieces are on Hold, deviated pieces were returned to the customer, or accepted pieces were already issued or returned.                                       | ADR-324, ADR-340 | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                                                                                                                                                                             | Source  | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 29  | When a GRN line under inspection is not linked to a Job Card, the inspect box says "Stock only - not linked to a JC op. Wrong GRN?". For own pieces back from a vendor that do not change stock, it says "No stock change - our own pieces, back from the vendor." It is only a note and does not stop the save. | Owner   | **Owner, 01-01-2027** |
| 30  | When the GRN line belongs to a Job Card, the inspect box shows the Job Card No. and operation.                                                                                                                                                                                                                   | ADR-123 | Live code             |
| 31  | The GRN Type is worked out when read and never stored: NC replacement first, then OSP return, otherwise Direct Purchase.                                                                                                                                                                                         | ADR-251 | Live code             |
| 32  | One inspection of a GRN line can carry several QC reports, up to 50 in one save. The report is optional.                                                                                                                                                                                                         | ADR-372 | Live code             |
| 33  | A later inspection of the same GRN line adds its reports. The earlier reports stay.                                                                                                                                                                                                                              | ADR-372 | Live code             |
| 34  | A GRN line bought for an SO without a Job Card shows the SO's POL. It shows the Drawing Rev only when the bought item is the item on the SO line.                                                                                                                                                                | Owner   | **Owner, 31-12-2026** |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                        | Replaced                                                                                                                                                                              | Approved by          |
| ------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 28                                                                                                                                                                                                                                                                                                                                                                                                                          | -                                                                                                                                                                                     | Release by the owner |
| R1     | 31-12-2026 07:43 PM (60d28f46)          | Rule 32 new, Rule 33 new. One GRN line can hold several Incoming QC reports, and a later inspection adds to them. ADR-372.                                                                                                                                                                                                                                                                                                                          | -                                                                                                                                                                                     | Release by the owner |
| R2     | 01-01-2027 09:50 AM (cabb24fb)          | Rule 34 new. Incoming QC and the QC Call Register show the POL, Client PO No. and Drawing Rev of an item bought straight for an SO, an item can be searched by its code with the Rev there and on the GRN list, the Completed list shows the Report column, and Customer Material shows who recorded it by name.                                                                                                                                    | -                                                                                                                                                                                     | Release by the owner |
| R3     | 01-01-2027 02:32 PM (47ea70cd)          | Rule 29 changed. On the QC Call Register and Incoming QC, Days Waiting, Stage, QC Result and Response Days can be sorted and filtered from the column name, and the waiting days of received material follow the India date. ADR-200. Own pieces coming back from a vendor on a Service PO, or on a Job Work PO without a Job Card, no longer add to store stock, and the Procurement Tracker shows the Drawing Rev only on the item it belongs to. | When a GRN line under inspection is not linked to a Job Card, the inspect box says "Stock only - not linked to a JC op. Wrong GRN?". It is only a warning and does not stop the save. | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: corrected 26. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                                                                                                                              | Replaced by | Replaced on         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------- |
| When a GRN line under inspection is not linked to a Job Card, the inspect box says "Stock only - not linked to a JC op. Wrong GRN?". It is only a warning and does not stop the save. | Rule 29     | 01-01-2027, Owner   |
| QC qty can be typed on the GRN form.                                                                                                                                                  | Rule 1      | 26-09-2026, ADR-189 |
| Deviated bought material raises no NC.                                                                                                                                                | Rule 20     | 26-09-2026, ADR-189 |
| Incoming QC lists vendor GRNs only, including OSP returns and vendor replacements.                                                                                                    | Rule 2      | 23-10-2026, ADR-251 |
| Deviated customer material raises no NC.                                                                                                                                              | Rule 20     | 21-10-2026, ADR-247 |
| Party GRN QC must be done for the full qty in one entry.                                                                                                                              | Rule 4      | 31-10-2026, ADR-260 |
| QC can only accept or deviate; pieces waiting for a certificate have no record.                                                                                                       | Rule 11     | 21-12-2026, ADR-340 |
| The action is named Reverse QC.                                                                                                                                                       | Rule 26     | 24-12-2026, ADR-353 |
