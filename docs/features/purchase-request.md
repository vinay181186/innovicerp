# Purchase Request (PR)

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R1                                                            |
| **Live on main site** | 02-01-2027 10:53 AM, version 8c504127                         |
| **Basis**             | 5 rules from the owner, 26 from the live code or live records |

## 1. Scope

- **Covers:** every way a PR is raised, kinds of PR, edit, cancel, short close and balance.
- **Does not cover:** PO entry, Plan, Job Card operations, BOM entry, Store reorder levels. Each gets its own file; only their effect on the PR is here.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.
**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Raising a PR

| No. | Rule                                                                                                                                                                                                                        | Source                           | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------- |
| 1   | One PR is for one item and one Qty. A PR raised by hand needs a vendor, an item and a Qty above 0.                                                                                                                          | `purchase-request.ts`            | Live code |
| 2   | Raising a PR by hand needs the Entry right on Purchase Requests.                                                                                                                                                            | `purchase-requests/service.ts`   | Live code |
| 3   | A PR raised by hand can point to an SO line, but not if that SO is a draft or cancelled.                                                                                                                                    | ADR-235                          | Live code |
| 4   | From Planning, "+ PR" works only on an SO line whose item Source is Buy. The Qty cannot be more than what is left to plan on the line. It needs the Entry right on Planning.                                                | ADR-171, ADR-185                 | Live code |
| 5   | A Direct Purchase plan raises one PR for the Plan Qty, and its Required Date is the Planned End Date of the Plan. From BOM Planning the PR is made in the same save, with no vendor. A JWSO plan cannot be Direct Purchase. | ADR-375                          | Live code |
| 6   | A Full Outsource plan raises one Job Work PR for the Plan Qty and no material PR.                                                                                                                                           | ADR-095                          | Live code |
| 7   | When a Job Card is made, each OSP operation gets its own Job Work PR for the full Job Card Qty. Changing an operation to OSP later does the same.                                                                           | ADR-085, ADR-182                 | Live code |
| 8   | The balance of an in-house operation can be sent out on its own PR, up to the pending Qty not already covered by a PR. It needs Edit on Job Card and Entry on Purchase Requests.                                            | `outsource-balance.ts`           | Live code |
| 9   | A Buy or Outsource part of an SO line BOM gets its own PR, Qty = order Qty x Qty per set. The SO form has no BOM box on the line, so this does not happen from the screen.                                                  | `bom-master/cascade.ts`, ADR-110 | Live code |
| 10  | A Buy row on a Multi-Level Plan raises a PR for that row, never above its To Raise Qty.                                                                                                                                     | ADR-225                          | Live code |
| 11  | From the Store Reorder List, a PR is raised only when Available + On PO is below the Reorder Level and the item has no open PR.                                                                                             | ADR-193                          | Live code |
| 12  | Customer's material can never be on a PR.                                                                                                                                                                                   | ADR-203                          | Live code |
| 13  | A decimal Qty is allowed only for KGS and MTR items.                                                                                                                                                                        | `purchase-requests/service.ts`   | Live code |

### Kinds of PR

| No. | Rule                                                                                                            | Source  | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 14  | A Standard PR is for buying. A Job Work PR is for one OSP operation and is made only by the ERP, never by hand. | ADR-189 | Live code |

### Approval

| No. | Rule                                                                | Source  | Basis                 |
| --- | ------------------------------------------------------------------- | ------- | --------------------- |
| 15  | A PR has no approval. It is ready for a PO as soon as it is raised. | ADR-262 | **Owner, 31-10-2026** |

### Balance

| No. | Rule                                                                                                                                          | Source           | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | --------- |
| 16  | Pending Qty = PR Qty less the Qty on its live POs. A Draft PO also counts.                                                                    | ADR-152          | Live code |
| 17  | One PR can be ordered on several POs, until Pending Qty is 0.                                                                                 | ADR-152          | Live code |
| 18  | A cancelled PO gives its full Qty back to the PR. A short closed PO gives back the Qty not received.                                          | ADR-152, ADR-189 | Live code |
| 19  | PR status "PO Created" means ordering has started, not that the full Qty is ordered. It goes back to Open when its last live PO is cancelled. | ADR-152          | Live code |

### Edit

| No. | Rule                                                                                    | Source  | Basis                 |
| --- | --------------------------------------------------------------------------------------- | ------- | --------------------- |
| 20  | An edit saves directly, without approval. It needs the Edit right on Purchase Requests. | ADR-262 | **Owner, 31-10-2026** |
| 21  | A PR cannot be edited while any Qty is on a live PO. Cancelling that PO opens it again. | ADR-152 | Live code             |
| 22  | The item of a PR from a Multi-Level Plan cannot be changed.                             | ADR-225 | Live code             |

### Cancel and Short Close

| No. | Rule                                                                                                                             | Source  | Basis                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 23  | Cancel is one step with a reason and needs the Edit right. There is no approval.                                                 | ADR-262 | **Owner, 31-10-2026** |
| 24  | A PR can be cancelled only when nothing is on a live PO and it is not short closed.                                              | ADR-235 | Live code             |
| 25  | Cancelling a Job Work PR frees its Job Card operation, so a new PR can be raised for it.                                         | ADR-101 | Live code             |
| 26  | Cancelling the PR of a Direct Purchase or Full Outsource plan puts the plan back to Planned.                                     | ADR-324 | Live code             |
| 27  | Short Close drops the Pending Qty of a part ordered PR. It needs a reason and the Edit right. If nothing is ordered, use Cancel. | ADR-262 | **Owner, 31-10-2026** |
| 28  | Only the Super Admin can delete a PR, with a reason, and only if no PO is linked to it.                                          | ADR-232 | **Owner, 15-10-2026** |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                              | Source  | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 29  | Job Work PRs are listed on the Outsource Jobs view of the Purchase Requests page, where several can go on one PO. | ADR-037 | Live code |
| 30  | A PR shows the name of the vendor picked on it, even if it first said "vendor TBD".                               | ADR-059 | Live code |
| 31  | The PR list and PR page show the SO or JWSO the PR belongs to.                                                    | ADR-061 | Live code |

## 3. Revision history

| Rev | Live on main site (date, time, version) | What changed                                                                                                                                       | Replaced                                                                                      | Approved by          |
| --- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------- |
| R0  | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 28                                                                                                                         | -                                                                                             | Release by the owner |
| R1  | 02-01-2027 10:53 AM (8c504127)          | Rule 5 changed. All parts of an equipment BOM can be planned in one save, Buy parts with their PR, and Edit SO attaches a BOM made later. ADR-375. | A Direct Purchase plan raises one PR for the Plan Qty. A JWSO plan cannot be Direct Purchase. | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: corrected 9. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                                      | Replaced by | Replaced on         |
| --------------------------------------------------------------------------------------------- | ----------- | ------------------- |
| A Direct Purchase plan raises one PR for the Plan Qty. A JWSO plan cannot be Direct Purchase. | Rule 5      | 02-01-2027, ADR-375 |
| A PR must be approved before a PO is made.                                                    | Rule 15     | 31-10-2026, ADR-262 |
| The person who raised a PR may approve it.                                                    | Rule 15     | 31-10-2026, ADR-262 |
| Cancelling a PR needs approval.                                                               | Rule 23     | 31-10-2026, ADR-262 |
| Short Close of a PR needs the Approve right.                                                  | Rule 27     | 31-10-2026, ADR-262 |
| One PR goes on one PO only, whatever Qty the PO takes.                                        | Rule 17     | 07-09-2026, ADR-152 |
| Cancelling a PR leaves its Job Card operation blocked.                                        | Rule 25     | 04-08-2026, ADR-101 |
| A Full Outsource plan also raises a PR for the material.                                      | Rule 6      | 03-08-2026, ADR-095 |
| A Job Work PR takes the Plan Qty, even when the Job Card is for less.                         | Rule 7      | 24-09-2026, ADR-182 |
