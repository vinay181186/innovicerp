# Production Order (PRO)

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R2                                                            |
| **Live on main site** | 31-12-2026 07:43 PM, version 60d28f46                         |
| **Basis**             | 2 rules from the owner, 32 from the live code or live records |

## 1. Scope

- **Covers:** Making a PRO, part close, Finish Short, Short Close, reversing a close, cancel, ready to close.
- **Does not cover:** Work on the Job Card (Job Card file). Plan Pending (Plan file). Dispatch and stock booking pages.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.

**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making a PRO

| No. | Rule                                                                                                                  | Source                                         | Basis                 |
| --- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | --------------------- |
| 1   | One click makes the PRO and its Job Card together. One PRO has one Job Card.                                          | ADR-170                                        | **Owner, 28-12-2026** |
| 2   | A PRO needs a Planned Plan and an Approved Route Card for the same item and Drawing Rev, with at least one operation. | ADR-170, 253                                   | Live code             |
| 3   | One Plan can have several PROs. PRO Qty cannot be more than Plan Pending.                                             | ADR-182, 184                                   | Live code             |
| 4   | Raw Material Available must be ticked to make a PRO.                                                                  | ADR-182                                        | Live code             |
| 5   | The Plan must have a raw material grade or size. Not needed for a JWSO Plan or a Multi-Level assembly Plan.           | ADR-218, 225                                   | Live code             |
| 6   | No PRO if the SO line was closed short, the JWSO line is not open, or the Drawing Rev is Obsolete.                    | ADR-196, 235, 323                              | Live code             |
| 7   | A Full Outsource Route Card needs at least one OSP operation to make a PRO.                                           | `production-orders/service.ts`                 | Live code             |
| 8   | A PR is raised automatically for each OSP operation, for the PRO Qty.                                                 | ADR-085, 182                                   | Live code             |
| 30  | The PRO and its Job Card copy the raw material saved on the Plan. They do not read the Route Card again.              | `production-orders/service.ts`, `CLAUDE.md` 17 | Live code             |

### Changing a PRO

| No. | Rule                                                                                                                                                                                           | Source                                  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------- |
| 9   | Only Remarks, PRO Target Date, Actual Size and Raw Material Available can be edited, while the PRO is Open or Partly Closed. When Document Edit Approval is ON, the change waits for approval. | `production-orders/service.ts`          | Live code |
| 29  | The Job Card Due Date is taken from the PRO Target Date when the card is made. Changing one later does not change the other.                                                                   | ADR-170, `production-orders/service.ts` | Live code |
| 10  | PRO Qty cannot be edited. Only an Engineering Change can move not-started pieces to a new PRO.                                                                                                 | ADR-291                                 | Live code |

### Close (stock received)

| No. | Rule                                                                                                                                                              | Source       | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------- |
| 11  | Pieces go into stock only when the PRO is closed, not at the last QC. The Qty cannot be more than Available to Close.                                             | ADR-170, 342 | Live code |
| 12  | A PRO can be closed in parts as pieces are finished. Its status is then Partly Closed.                                                                            | ADR-179      | Live code |
| 13  | The PRO is Closed when Stock Received reaches PRO Qty, or by Finish Short. The Job Card closes with it.                                                           | ADR-179      | Live code |
| 14  | Closed pieces are booked automatically to the SO line of the Plan, up to what the line still needs. Not done for a JWSO or for BOM parts.                         | ADR-180      | Live code |
| 15  | Finish Short takes all finished pieces into stock and ends the PRO. It needs a reason and a Completed Job Card, or one where the missing pieces are already lost. | ADR-179      | Live code |
| 16  | Pieces on QC Hold stop the final close, Finish Short and Short Close.                                                                                             | ADR-340      | Live code |

### Short Close (stop the PRO)

| No. | Rule                                                                                                                                                                     | Source            | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | --------- |
| 17  | A PRO can be Short Closed at any stage, with a reason of at least 10 characters. It is refused if finished pieces are not yet in stock, or if the PRO is fully received. | ADR-182, 184, 233 | Live code |
| 18  | After Short Close no more work is allowed, and no DC, GRN or QC entry. The Job Card and its rework cards are closed, and it cannot be undone.                            | ADR-182, 184      | Live code |
| 19  | Stock already received stays. The Qty not received goes back to Plan Pending.                                                                                            | ADR-184           | Live code |
| 20  | Short Closed Qty = PRO Qty - Stock Received.                                                                                                                             | ADR-233           | Live code |

### Reversing a close

| No. | Rule                                                                                                                              | Source       | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------- |
| 21  | A close can be reversed with a reason. The pieces leave stock, their booking is released, and the PRO and Job Card open again.    | ADR-179, 180 | Live code |
| 22  | Reversal is refused if the pieces are no longer in stock, the PRO is Short Closed, or its lost pieces are already on another PRO. | ADR-179, 184 | Live code |

### Cancel

| No. | Rule                                                                                                                                                                       | Source  | Basis     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 23  | Only an Open PRO can be cancelled, with nothing received into stock and nothing done on its Job Card. A live OSP PR must be cancelled first.                               | ADR-235 | Live code |
| 24  | Cancel also cancels the Job Card and gives the Qty back to the Plan.                                                                                                       | ADR-235 | Live code |
| 25  | Cancel needs a reason and an approval. The person who asked may approve it if he has the Approve right. Until it is decided, the PRO cannot be edited, closed or reversed. | ADR-235 | Live code |

### Ready to close and rights

| No. | Rule                                                                                                                       | Source       | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------------ | --------------------- |
| 26  | People who can close a PRO get a message when finished pieces are ready to close. The system never closes a PRO by itself. | ADR-344      | **Owner, 21-12-2026** |
| 27  | On the Production Orders page: Entry makes a PRO. Advance does Close, Finish Short and Short Close.                        | ADR-231      | Live code             |
| 28  | Edit changes a PRO, reverses a close and asks for a cancel. Approve approves the cancel.                                   | ADR-231, 235 | Live code             |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                  | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------------- | ------- | --------- |
| 31  | PRO Target Date starts from the Customer Dispatch Date of the Plan, or its Planned End Date if blank. | ADR-174 | Live code |
| 32  | Screens say Stock Received, never Credited.                                                           | ADR-233 | Live code |
| 33  | JC Finish Status goes by qty only: Not, Partly or Fully Finished. It is not the JC Status.            | ADR-342 | Live code |
| 34  | On a PRO the words are JC Finished Qty and Pending to Close.                                          | ADR-342 | Live code |
| 35  | No PRO can be made from a Plan while the cancel of that Plan waits for approval.                      | ADR-373 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                     | Replaced | Approved by          |
| ------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 28.                                                                                                                                                      | -        | Release by the owner |
| R1     | 31-12-2026 06:46 PM (37be34c9)          | No rule changed. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370.                                                               | -        | Release by the owner |
| R2     | 31-12-2026 07:43 PM (60d28f46)          | Rule 35 new. Many Plans of one SO or JWSO can be cancelled in one save from the Planning page, and no PRO can be made from a Plan whose cancel is waiting for approval. ADR-373. | -        | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 29, 30; corrected 18. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                              | Replaced by | Replaced on         |
| ------------------------------------------------------------------------------------- | ----------- | ------------------- |
| Stock was added at the last QC or OSP receipt.                                        | Rule 11     | 17-09-2026, ADR-170 |
| A PRO could be closed only once, for the full Qty.                                    | Rule 12     | 22-09-2026, ADR-179 |
| One Plan could have only one PRO, for the whole Plan Qty.                             | Rule 3      | 24-09-2026, ADR-182 |
| A Short Closed PRO gave its whole Qty back to the Plan, even pieces already in stock. | Rule 19     | 26-09-2026, ADR-184 |
| Close and Short Close needed the Edit right.                                          | Rule 27     | 14-10-2026, ADR-231 |
| A PRO had no Cancel.                                                                  | Rule 23     | 24-10-2026, ADR-235 |
