# Route Card

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R1                                                            |
| **Live on main site** | 31-12-2026 06:46 PM, version 37be34c9                         |
| **Basis**             | 8 rules from the owner, 32 from the live code or live records |

## 1. Scope

- **Covers:** Making a Route Card, Draft / Pending Approval / Approved / Returned, Route Card Rev, changes coming from a Job Card, raw material, delete, rights.
- **Does not cover:** Operations on a running Job Card (Job Card file). Drawing Register and Engineering Change (ECR).

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.

**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making a Route Card

| No. | Rule                                                                                                               | Source                   | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------ | ------------------------ | --------------------- |
| 1   | One Route Card for one item and Drawing Rev. A second card for the same pair is refused.                           | `route-cards/service.ts` | Live code             |
| 2   | A new card for a Make item needs its Drawing Rev in the Drawing Register with the PDF. An Obsolete Rev is refused. | ADR-323                  | **Owner, 26-11-2026** |
| 3   | No Route Card for the customer raw material item (-RM code).                                                       | `route-cards/service.ts` | Live code             |
| 4   | A QC operation cannot come straight after an OSP operation. Only TPI can.                                          | ADR-179                  | Live code             |
| 5   | If a Job Card is saved for an item and Drawing Rev with no Route Card, a card is made from it, Pending Approval.   | ADR-253                  | Live code             |
| 6   | The Route Card decides if the item is Manufacture or Full Outsource. The PRO follows the card.                     | ADR-170, 171             | Live code             |

### Approval

| No. | Rule                                                                                                             | Source                    | Basis                 |
| --- | ---------------------------------------------------------------------------------------------------------------- | ------------------------- | --------------------- |
| 7   | Every new Route Card must be approved before use. There is no switch to turn this off.                           | ADR-253                   | **Owner, 24-10-2026** |
| 8   | Save keeps the card as Draft with the creator. Save & Submit sends it for approval.                              | ADR-277                   | **Owner, 06-11-2026** |
| 9   | Only an Approved card can make a PRO or give raw material to Plans.                                              | ADR-253                   | Live code             |
| 10  | A Pending Approval card is locked. Only a person with both Edit and Approve rights can change it.                | ADR-329                   | **Owner, 03-12-2026** |
| 11  | The approver can Save Changes (card stays Pending) or Save & Approve. He cannot change the item.                 | ADR-329                   | **Owner, 03-12-2026** |
| 12  | The creator may approve his own card if he has the Approve right.                                                | ADR-253                   | Live code             |
| 13  | Return to Creator needs a reason. The creator corrects the card and sends it again.                              | ADR-253, 277              | Live code             |
| 14  | A card cannot be sent for approval if its item, raw material item, machine or vendor is no longer in the master. | `route-cards/approval.ts` | Live code             |

### Route Card Rev

| No. | Rule                                                                                                                                                                                         | Source                   | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------------------- |
| 15  | A new card is Rev 0. It stays Rev 0 while it is a Draft and while the approver corrects it.                                                                                                  | ADR-277, 329             | Live code             |
| 16  | Each saved change to an Approved or Returned card adds one Rev. Saving with no change adds none.                                                                                             | ADR-282                  | Live code             |
| 17  | Once a card has a Drawing Rev, its item and Drawing Rev cannot be changed. Make a new card for the new Rev. An old card with no Drawing Rev can be given one.                                | `route-cards/service.ts` | Live code             |
| 18  | A Job Card keeps its own Route Card Rev when the card later moves to a new Rev.                                                                                                              | ADR-282                  | **Owner, 07-11-2026** |
| 19  | When Document Edit Approval is ON, a change to an Approved card waits for approval and the old version stays in use. When it is OFF, the change applies at once and the card stays Approved. | ADR-249, 253             | Live code             |

### Changes coming from a Job Card

| No. | Rule                                                                                                                                   | Source       | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------- |
| 20  | An operation change on a Job Card also goes to the Route Card: for approval when Document Edit Approval is ON, at once when it is OFF. | ADR-249, 282 | Live code             |
| 21  | Changing an operation to OSP on one Job Card does not change the Route Card. Use Send to Route Card to pass it on.                     | ADR-362      | **Owner, 26-12-2026** |
| 22  | If the card is a Draft, Pending or Returned, or already has a change waiting, the Job Card change is held back. It can be sent later.  | ADR-282      | Live code             |

### Raw material

| No. | Rule                                                                                                                                             | Source  | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------------------- |
| 23  | A Job Card can only fill a blank grade or size on an existing Route Card, never replace one. The user needs the Edit right on Route Card Master. | ADR-218 | **Owner, 06-10-2026** |

### Delete and rights

| No. | Rule                                                                                                                                                              | Source       | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------- |
| 24  | Only the Super Admin (L6) can delete a card, and not while it is Pending Approval.                                                                                | ADR-232, 277 | Live code |
| 25  | On the Route Card Master page: Entry makes a card and finishes own Draft or Returned card, Edit changes any card that is not locked, Approve approves or returns. | ADR-253, 277 | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                        | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 26  | An OSP operation on a Route Card needs a vendor. An in-house operation needs a machine.                                                     | ADR-029 | Live code |
| 27  | Cycle time is in minutes per piece.                                                                                                         | ADR-029 | Live code |
| 28  | A Route Card shows the Machine Group of each in-house operation, taken live from the Machine Master. The Route Card saves only the machine. | ADR-151 | Live code |
| 29  | Buy is not offered as the plan type on a new Route Card. An old card keeps it.                                                              | ADR-171 | Live code |
| 30  | TPI is known by the letters TPI in the operation name.                                                                                      | ADR-179 | Live code |
| 31  | Plan Type is a dropdown on the Route Card form.                                                                                             | ADR-204 | Live code |
| 32  | Each operation has its own remark under More. It opens by itself when a remark is saved.                                                    | ADR-204 | Live code |
| 33  | Tool No. and Tool Details are not shown on the form, and saved values are kept.                                                             | ADR-204 | Live code |
| 34  | RM Item and RM Qty per piece stay on the Route Card.                                                                                        | ADR-204 | Live code |
| 35  | Route Card Master is only in Planning > Master, and the Planning access level decides who can use it.                                       | ADR-205 | Live code |
| 36  | Saving a Route Card fills blank material on waiting plans of the same item and Rev. It never changes a value already there.                 | ADR-215 | Live code |
| 37  | A saved Route Card or BOM can still be renumbered on its edit screen. A number already used is refused.                                     | ADR-224 | Live code |
| 38  | A Route Card shows Last Updated By with date and time, and its Revision History shows the time of each Rev.                                 | ADR-275 | Live code |
| 39  | In a Route Card's operation table, Tool Details and Remarks sit under their row with Show / Hide.                                           | ADR-280 | Live code |
| 40  | An operation can be added between any two lines of a Route Card. The numbers stay 10, 20, 30.                                               | ADR-282 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                       | Replaced | Approved by          |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 25.                                                                                        | -        | Release by the owner |
| R1     | 31-12-2026 06:46 PM (37be34c9)          | No rule changed. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370. | -        | Release by the owner |

## 4. Old, not to be used

| Old rule                                                                             | Replaced by     | Replaced on         |
| ------------------------------------------------------------------------------------ | --------------- | ------------------- |
| A Route Card could be used as soon as it was saved.                                  | Rule 7          | 24-10-2026, ADR-253 |
| Saving a card always sent it for approval, and a Pending card could still be edited. | Rules 8 and 10  | 06-11-2026, ADR-277 |
| Nobody, not even the approver, could edit a Pending card.                            | Rules 10 and 11 | 03-12-2026, ADR-329 |
| The Drawing Rev had to be Released before use.                                       | Rule 2          | 26-11-2026, ADR-323 |
| Every save added a Rev, even with no change.                                         | Rule 16         | 07-11-2026, ADR-282 |
| Saving a Job Card replaced the raw material on the Route Card.                       | Rule 23         | 06-10-2026, ADR-218 |
| No QC of any kind after OSP.                                                         | Rule 4          | 22-09-2026, ADR-179 |
| An operation changed to OSP on a Job Card also changed the Route Card.               | Rule 21         | 26-12-2026, ADR-362 |
