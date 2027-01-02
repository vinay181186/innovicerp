# In-process QC and TPI

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R6                                                            |
| **Live on main site** | 02-01-2027 02:39 PM, version f90b2eb6                         |
| **Basis**             | 5 rules from the owner, 30 from the live code or live records |

## 1. Scope

- **Covers:** QC on Job Card operations, Final Inspection, TPI, QC reports that are compulsory, QC Hold, and Cancel entry on production and QC entries.
- **Does not cover:** inspection of received material (Incoming QC), NC decisions, making the Job Card and its operations, PRO close. Each gets its own file; only their effect on QC is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Where QC happens

| No. | Rule                                                                                                          | Source                | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------- | --------------------- | --------- |
| 1   | QC is entered only on a QC operation, or on an operation marked QC Required, and only when it has QC Pending. | `op-entry/service.ts` | Live code |
| 2   | If the last operation is in-house machining, Final Inspection is added at the end by itself.                  | ADR-168, ADR-179      | Live code |
| 3   | A rework or repair card always ends with a QC operation, even when its last step is OSP.                      | ADR-161               | Live code |
| 4   | Straight after an OSP operation only TPI is allowed. Other QC is done at Incoming QC.                         | ADR-168, ADR-179      | Live code |
| 5   | The Final Inspection process cannot be deleted from the QC Process Master.                                    | ADR-168               | Live code |

### QC entry

| No. | Rule                                                                                                                                                                | Source                         | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------- |
| 6   | QC entry needs the Entry right on the QC Call Register. The TPI form also needs the Entry right on TPI, but a TPI operation can also be entered with plain Inspect. | ADR-232, `op-entry/service.ts` | Live code |
| 7   | Accepted + Deviated can never be more than QC Pending less the pieces on QC Hold.                                                                                   | ADR-340                        | Live code |
| 8   | QC can be done in parts, in whole pieces. The inspection date cannot be in the future.                                                                              | `op-entry/service.ts`          | Live code |
| 9   | No QC entry when the PRO is Short Closed, the Job Card is cancelled or waiting for cancel approval, or the operation is on hold.                                    | ADR-182, ADR-235, ADR-291      | Live code |
| 10  | Only accepted pieces go to the next operation. An operation is not complete until its QC is done.                                                                   | `v_jc_op_status`               | Live code |
| 11  | Deviated pieces raise an NC by themselves in the same save.                                                                                                         | ADR-161, ADR-183               | Live code |
| 12  | Deviated pieces typed on a production entry also raise an NC. Good + Deviated cannot be more than Available.                                                        | ADR-183                        | Live code |
| 13  | Anyone with Entry on the QC Call Register can pick up a QC call. Giving it to another person needs the Advance right.                                               | ADR-231, ADR-298               | Live code |

### QC reports

| No. | Rule                                                                                                                                              | Source  | Basis                 |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 14  | If the report type of a QC step is compulsory, pieces cannot be accepted without attaching the report.                                            | ADR-252 | **Owner, 23-10-2026** |
| 15  | A report type marked Last Stage Only is compulsory only when the QC is the last operation of the card. In the middle, the entry saves without it. | ADR-263 | **Owner, 31-10-2026** |

### QC Hold

| No. | Rule                                                                                           | Source  | Basis                 |
| --- | ---------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 16  | QC can put pieces on Hold with a reason. They stay in QC Pending: no NC and no next operation. | ADR-340 | **Owner, 21-12-2026** |
| 17  | Releasing a Hold needs a note and the Entry right on the QC Call Register.                     | ADR-340 | **Owner, 21-12-2026** |

### Last QC and stock

| No. | Rule                                                                                                                      | Source           | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 18  | The last QC adds stock only on an old Job Card without a PRO. On a PRO's Job Card, stock is added when the PRO is closed. | ADR-170          | Live code |
| 19  | Pieces accepted at the last QC of a rework or repair card go back to the operation they came from on the parent card.     | ADR-161, ADR-175 | Live code |

### Cancel entry

| No. | Rule                                                                                                                                               | Source                       | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | --------------------- |
| 20  | The qty of a saved entry cannot be edited. A wrong entry is cancelled and entered again.                                                           | ADR-127, ADR-197             | Live code             |
| 21  | Cancel entry needs a reason and both Edit and Approve rights: on the QC Call Register for QC, on Op Entry for production. It takes effect at once. | ADR-197, ADR-353             | Live code             |
| 22  | The original entry stays on record and an opposite entry is added. An entry can be cancelled only once.                                            | ADR-197                      | Live code             |
| 23  | An entry with a live NC cannot be cancelled. Cancel the NC first, then the entry.                                                                  | ADR-353                      | **Owner, 24-12-2026** |
| 24  | An entry cannot be cancelled if the next operation has already used the pieces, or QC has already inspected them.                                  | ADR-197                      | Live code             |
| 25  | An entry cannot be cancelled once the Job Card is complete, or its PRO is closed, partly closed or Short Closed.                                   | ADR-197                      | Live code             |
| 26  | A QC entry with accepted pieces on the last operation cannot be cancelled.                                                                         | ADR-197                      | Live code             |
| 27  | A QC entry filled by Incoming QC, or pieces put back by an NC decision, cannot be cancelled in the Operation Log.                                  | ADR-197, `reverse-op-log.ts` | Live code             |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                          | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 28  | A QC entry fills the inspection date, and the call date if it is blank.                                                                                       | ADR-025 | Live code |
| 29  | A QC operation has no customer material limit of its own.                                                                                                     | ADR-103 | Live code |
| 30  | For a QC operation, deviated pieces are already inspected, so they are not Pending.                                                                           | ADR-111 | Live code |
| 31  | Every QC entry on a Job Card is linked to a login: the QC person picked, or else the user who saved it. The name typed on the day is kept beside it.          | ADR-149 | Live code |
| 32  | The QC Call Register shows two stages: Incoming and In-Process. Every Job Card call is In-Process, the last operation too.                                    | ADR-286 | Live code |
| 33  | Operation shows the short name (DIR). For material received it shows the GRN Type.                                                                            | ADR-286 | Live code |
| 34  | Assigning a QC call to an inspector, or picking it up, raises a task for that person. Giving the call to someone else moves the same task.                    | ADR-298 | Live code |
| 35  | The task closes by itself when nothing is left to inspect on the call.                                                                                        | ADR-298 | Live code |
| 36  | One QC or TPI entry can hold several reports, up to 50 in one save. More can be added later from the QC Dossier. Where a report is compulsory, one is enough. | ADR-371 | Live code |
| 37  | Replacing a report changes only that report. The other reports of the entry stay current.                                                                     | ADR-371 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                                                                                                                                                                                                                                                        | Replaced | Approved by          |
| ------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 27                                                                                                                                                                                                                                                                                                                                                                                                                          | -        | Release by the owner |
| R1     | 31-12-2026 06:46 PM (37be34c9)          | Rule 36 new, Rule 37 new. One QC entry can hold several reports, for example one for each piece. ADR-371.                                                                                                                                                                                                                                                                                                                                           | -        | Release by the owner |
| R2     | 31-12-2026 07:43 PM (60d28f46)          | No rule changed. One GRN line can hold several Incoming QC reports, and a later inspection adds to them. ADR-372.                                                                                                                                                                                                                                                                                                                                   | -        | Release by the owner |
| R3     | 01-01-2027 09:50 AM (cabb24fb)          | No rule changed. Incoming QC and the QC Call Register show the POL, Client PO No. and Drawing Rev of an item bought straight for an SO, an item can be searched by its code with the Rev there and on the GRN list, the Completed list shows the Report column, and Customer Material shows who recorded it by name.                                                                                                                                | -        | Release by the owner |
| R4     | 01-01-2027 02:32 PM (47ea70cd)          | No rule changed. On the QC Call Register and Incoming QC, Days Waiting, Stage, QC Result and Response Days can be sorted and filtered from the column name, and the waiting days of received material follow the India date. ADR-200. Own pieces coming back from a vendor on a Service PO, or on a Job Work PO without a Job Card, no longer add to store stock, and the Procurement Tracker shows the Drawing Rev only on the item it belongs to. | -        | Release by the owner |
| R5     | 01-01-2027 04:52 PM (f4f3ad1b)          | No rule changed. On Home › Quality, pieces waiting for TPI show under TPI pending only, no longer under Final Inspection pending or In-process QC calls pending.                                                                                                                                                                                                                                                                                    | -        | Release by the owner |
| R6     | 02-01-2027 02:39 PM (f90b2eb6)          | No rule changed. The Input, Available, Pending and vendor figures on a Job Card refresh by themselves after every save, and an operation put on a DC during an edit can be moved back to its saved place.                                                                                                                                                                                                                                           | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: corrected 6. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                          | Replaced by | Replaced on         |
| ----------------------------------------------------------------- | ----------- | ------------------- |
| DIR is the default last QC.                                       | Rule 2      | 17-09-2026, ADR-168 |
| No QC of any kind, TPI included, straight after OSP.              | Rule 4      | 22-09-2026, ADR-179 |
| No Final Inspection is added when the card has any OSP operation. | Rule 2      | 22-09-2026, ADR-179 |
| Deviated pieces on a production entry raise no NC.                | Rule 12     | 25-09-2026, ADR-183 |
| The DIR report is compulsory at every DIR stage.                  | Rule 15     | 31-10-2026, ADR-263 |
| An entry stays locked even after its NC is cancelled.             | Rule 23     | 24-12-2026, ADR-353 |
| The action is named Reverse.                                      | Rule 21     | 24-12-2026, ADR-353 |
