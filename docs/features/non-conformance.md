# Non-Conformance (NC)

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R2                                                            |
| **Live on main site** | 02-01-2027 02:39 PM, version f90b2eb6                         |
| **Basis**             | 4 rules from the owner, 33 from the live code or live records |

## 1. Scope

- **Covers:** how an NC is raised, its decisions (Rework, Repair, Use As Is, Scrap, Return to Vendor, Return to Customer, Make Fresh), rework cards, closing, Cancel decision and Cancel NC.
- **Does not cover:** QC entry, Incoming QC entry, Delivery Challan entry, Customer Material Return entry, PRO close. Each gets its own file; only their link to the NC is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Raising an NC

| No. | Rule                                                                                                                  | Source                             | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | --------- |
| 1   | Deviated pieces raise an NC by themselves: at QC, on a production entry, at Incoming QC and on a Party GRN.           | ADR-161, ADR-183, ADR-189, ADR-247 | Live code |
| 2   | An NC raised by hand needs the Entry right on the NC page, a Job Card, an operation and a defect description.         | ADR-232, ADR-346                   | Live code |
| 3   | An NC raised by hand takes its pieces off that operation. It cannot be more than the qty waiting there.               | ADR-346                            | Live code |
| 4   | An NC cannot be raised by hand on an OSP operation. It is raised at Incoming QC.                                      | ADR-346                            | Live code |
| 5   | Only an NC with no decision can be edited, with the Edit right. When edit approval is ON, the edit goes for approval. | ADR-202                            | Live code |

### Decision

| No. | Rule                                                                                                                               | Source           | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------------------- |
| 6   | A decision needs the Advance right on the NC page. Scrap also needs the Approve right.                                             | ADR-161, ADR-231 | Live code             |
| 7   | A decision can cover part of the qty. The rest becomes a new NC with /2, /3 after the number, still waiting for a decision.        | ADR-161          | Live code             |
| 8   | No decision while a Cancel Request is waiting on the NC, or while its operation is on hold.                                        | ADR-291, ADR-346 | Live code             |
| 9   | Pieces made in-house: Rework, Repair, Use As Is, Scrap or Make Fresh. Return to Vendor is refused.                                 | ADR-161          | Live code             |
| 10  | Pieces from an OSP vendor: Return to Vendor, Use As Is, Scrap or Make Fresh. Rework and Repair are refused.                        | ADR-161          | Live code             |
| 11  | Bought material with no Job Card: only Return to Vendor or Scrap.                                                                  | ADR-189          | Live code             |
| 12  | Customer material: only Use As Is, Return to Customer or Scrap. No rework. Scrap needs the customer's approval written in Remarks. | ADR-247          | **Owner, 21-10-2026** |

### What each decision does

| No. | Rule                                                                                                                                                  | Source                                       | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | --------------------- |
| 13  | Rework or Repair makes a new card for the decided qty, e.g. IN-JC-26-00156-RW1 for rework and -RP1 for repair. It ends with a QC operation.           | ADR-161                                      | Live code             |
| 14  | Pieces accepted at the last QC of the rework card go back to the parent card, through every level above it. The operation is not complete until then. | ADR-113, ADR-161, ADR-175                    | Live code             |
| 15  | Pieces deviated again on a rework card raise a new NC linked to the first one.                                                                        | ADR-175                                      | Live code             |
| 16  | Use As Is counts the pieces as accepted on the operation and closes the NC. For customer material the total cannot go above the JWSO Order Qty.       | ADR-175, ADR-247                             | Live code             |
| 17  | Scrap writes the pieces off and closes the NC.                                                                                                        | ADR-161, ADR-175                             | Live code             |
| 18  | Make Fresh is refused on a PRO's Job Card. Use Scrap, then make a new PRO from the plan.                                                              | ADR-184                                      | Live code             |
| 19  | Return to Vendor uses the original PO. No new PO is made.                                                                                             | ADR-217 withdrawn, `nc-register/cascades.ts` | Live code             |
| 20  | The return DC is made separately, for the full NC qty. An NC can have only one live DC.                                                               | ADR-161, ADR-211                             | Live code             |
| 21  | One return DC can carry several NCs of the same SO going to the same vendor.                                                                          | `nc-register/nc-dc-guards.ts`                | **Owner, 01-11-2026** |
| 22  | Pieces out on a return DC come off the PO Received Qty until the replacement is accepted.                                                             | ADR-161, ADR-165                             | Live code             |

### Closing

| No. | Rule                                                                                                                                         | Source  | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 23  | An NC cannot be closed while any qty is still under rework or repair, not yet sent to the vendor, at the vendor, or waiting for Incoming QC. | ADR-161 | Live code |
| 24  | A Return to Customer NC closes when all its pieces have gone back on a Customer Material Return.                                             | ADR-247 | Live code |

### Cancel and delete

| No. | Rule                                                                                                                                                                                                                                                              | Source                    | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------- |
| 25  | Cancel NC is only for an NC with no decision, raised at QC, production or by hand. Its pieces go back to the operation. NCs from Incoming QC and Party GRN cannot be cancelled this way.                                                                          | ADR-346                   | Live code             |
| 26  | Cancel NC and Cancel decision need a reason. The Edit right on the NC page requests, the Approve right approves.                                                                                                                                                  | ADR-235, ADR-346, ADR-353 | Live code             |
| 27  | Cancel decision puts the NC back to NC Raised. On a Job Card NC it works for Scrap, Use As Is, Rework and Repair, not for Return to Vendor or Make Fresh. JWSO customer material decisions can be cancelled too, unless the pieces were already used or returned. | ADR-353                   | **Owner, 24-12-2026** |
| 31  | Cancel decision is not available for an NC raised on a rework or repair card.                                                                                                                                                                                     | ADR-353                   | Live code             |
| 28  | A Rework or Repair decision can be cancelled only while its rework card has no entry. The card is cancelled with it.                                                                                                                                              | ADR-353                   | **Owner, 24-12-2026** |
| 29  | A Job Card NC cannot be cancelled, nor its decision, once the Job Card is closed or its PRO is no longer open.                                                                                                                                                    | ADR-346, ADR-353          | Live code             |
| 30  | Customer material NCs, and NCs that hold pieces taken off an operation, cannot be deleted.                                                                                                                                                                        | ADR-247, ADR-346          | Live code             |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                              | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 32  | An NC reason is one of seven: Dimensional, Surface, Material, Process, Operator Error, Machine Fault or Other.                                    | ADR-017 | Live code |
| 33  | Returned pieces show in At Vendor from the return DC until the replacement is received.                                                           | ADR-117 | Live code |
| 34  | Cancelling a return challan puts the NC back to waiting for a challan.                                                                            | ADR-166 | Live code |
| 35  | NC numbers run NC-00001, NC-00002 and so on, per company.                                                                                         | ADR-183 | Live code |
| 36  | When pieces could have gone out on more than one DC, the user is asked which one. The ERP never guesses.                                          | ADR-217 | Live code |
| 37  | Many NCs can be set to Return to Vendor together from the NC list. It needs the Advance right on NC Dispose, and the DC is still made separately. | ADR-276 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                              | Replaced | Approved by          |
| ------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30                                                                                                                                                                                | -        | Release by the owner |
| R1     | 31-12-2026 06:46 PM (37be34c9)          | No rule changed. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370.                                                                                        | -        | Release by the owner |
| R2     | 02-01-2027 02:39 PM (f90b2eb6)          | No rule changed. The Input, Available, Pending and vendor figures on a Job Card refresh by themselves after every save, and an operation put on a DC during an edit can be moved back to its saved place. | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 31. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                                         | Replaced by     | Replaced on                                           |
| ------------------------------------------------------------------------------------------------ | --------------- | ----------------------------------------------------- |
| Rework is done inside the same Job Card.                                                         | Rule 13         | 12-09-2026, ADR-161                                   |
| One decision must cover the whole NC qty.                                                        | Rule 7          | 12-09-2026, ADR-161                                   |
| A returned piece is settled by a Replacement Received button.                                    | Rules 20 and 23 | 12-09-2026, ADR-161                                   |
| Deviated pieces on a production entry raise no NC.                                               | Rule 1          | 25-09-2026, ADR-183                                   |
| Make Fresh is allowed on any Job Card.                                                           | Rule 18         | 26-09-2026, ADR-184                                   |
| Deviated customer material raises no NC.                                                         | Rule 1          | 21-10-2026, ADR-247                                   |
| Return to Vendor makes a new zero-value PO.                                                      | Rule 19         | Date not recorded, ADR-217 withdrawn in the live code |
| An NC raised by hand does not take pieces off the operation.                                     | Rule 3          | 23-12-2026, ADR-346                                   |
| A decision on a Job Card NC cannot be taken back (Undo decision was for customer material only). | Rule 27         | 24-12-2026, ADR-353                                   |
