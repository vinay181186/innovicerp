# Plan

|                       |                                                               |
| --------------------- | ------------------------------------------------------------- |
| **Latest Rev**        | R5                                                            |
| **Live on main site** | 02-01-2027 02:46 PM, version 519a5246                         |
| **Basis**             | 1 rules from the owner, 42 from the live code or live records |

## 1. Scope

- **Covers:** Plans on an SO or JWSO line, equipment (BOM) part plans, Full Outsource and Buy part plans, plan status, change, cancel.
- **Does not cover:** Route Card, PRO and Job Card rules (own files). The steps inside a Multi-Level Plan.

## 2. Rules today

A rule number never changes. A new rule takes the next free number, so numbers may not run in order.

**Basis:** _Live code_ = read in the code on the main site (28f13d72). _Owner_ = decided by the owner, and wins over the code.

### Making a Plan

| No. | Rule                                                                                                                                                                                      | Source            | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | --------- |
| 1   | A Plan is made on an SO or JWSO line. It holds Qty, dates and raw material. The operations come from the Route Card.                                                                      | ADR-170           | Live code |
| 2   | A normal Plan is Planned as soon as it is saved, with no approval. A Full Outsource Plan starts as In Planning. A Buy part Plan made in BOM Planning is saved as PR Created, with its PR. | ADR-375           | Live code |
| 3   | A Buy item on an SO line is not planned. A PR is raised from the line, for not more than the Qty still to plan.                                                                           | ADR-171           | Live code |
| 4   | Plan Qty cannot be more than the line Qty still to plan. Other Plans, and Job Cards raised directly on the line, are counted first.                                                       | ADR-185           | Live code |
| 5   | No Plan on a draft or cancelled SO, on an SO line closed short, or on a JWSO line that is not open.                                                                                       | ADR-185, 196, 235 | Live code |
| 6   | A part supplied by the customer is never planned.                                                                                                                                         | ADR-307           | Live code |
| 7   | A Plan takes the Drawing Rev of its order line or BOM line. An Obsolete Rev is refused; Verified and Unverified are allowed.                                                              | ADR-323           | Live code |
| 8   | One order line uses either a Multi-Level Plan or normal Plans, never both.                                                                                                                | ADR-225           | Live code |

### Equipment and BOM parts

| No. | Rule                                                                                                       | Source                | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------- | --------------------- | --------- |
| 9   | The equipment item itself is not planned. Its parts are planned from the BOM.                              | `plans/service.ts`    | Live code |
| 10  | A part Plan cannot be more than Qty per set x order Qty. Other Plans for the same part are counted first.  | ADR-107               | Live code |
| 11  | An equipment line counts complete sets. The part with the least planned decides how many sets are planned. | `so-line-coverage.ts` | Live code |
| 12  | When many part Plans are saved together, all are saved or none.                                            | `plans/service.ts`    | Live code |

### Raw material

| No. | Rule                                                                                                                               | Source                  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | --------- |
| 13  | A blank grade or size is filled from the BOM line first, then from the approved Route Card. A value already there is not replaced. | ADR-218                 | Live code |
| 14  | When a Route Card is approved, its raw material also fills the blanks on waiting Plans of the same item and Drawing Rev.           | ADR-253                 | Live code |
| 31  | RM Grade and RM Size cannot be changed on the Plan screens. Change the Route Card or the BOM line, then save the Plan again.       | ADR-218, `CLAUDE.md` 17 | Live code |

### Pending and status

| No. | Rule                                                                                                                                                      | Source                   | Basis     |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | --------- |
| 15  | Plan Pending = Plan Qty less the Qty covered by its PROs. A running PRO covers its full Qty; a Closed or Short Closed PRO covers only its Stock Received. | ADR-184                  | Live code |
| 16  | When the SO line is closed short, Plan Pending becomes 0.                                                                                                 | ADR-196                  | Live code |
| 17  | Without an approved Route Card a Plan cannot go to a PRO. It shows that the Route Card is missing or not approved.                                        | ADR-170, 253             | Live code |
| 18  | Part Prod means a PRO is running and some Plan Qty is still Pending.                                                                                      | `plan-derived-status.ts` | Live code |

### Changing a Plan

| No. | Rule                                                                                                                                                                                                                                      | Source  | Basis                 |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------- |
| 19  | A Plan can be edited only while it is In Planning or Planned. A Plan fully covered by PROs is locked. When Document Edit Approval is ON, the change waits for approval, except when an Entry-only user finishes his own In Planning Plan. | ADR-182 | Live code             |
| 20  | Plan Qty cannot go below the Qty already covered by its PROs.                                                                                                                                                                             | ADR-182 | Live code             |
| 21  | Raw material cannot be changed while a PRO of the Plan is running.                                                                                                                                                                        | ADR-184 | Live code             |
| 22  | A Drawing Rev change on the order line moves the Plan too, and needs a reason. It is refused once a PRO, Job Card or PO is made.                                                                                                          | ADR-352 | **Owner, 24-12-2026** |

### Full Outsource and Buy part Plans

| No. | Rule                                                                                                                                                                          | Source       | Basis     |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------- |
| 23  | A Full Outsource Plan needs a vendor and a process. It makes one Job Card with one OSP operation and one PR. No separate material PR is raised.                               | ADR-077, 095 | Live code |
| 24  | A Buy part Plan makes one PR. In BOM Planning the Plan and the PR are made in the same save with no vendor; Purchase picks the vendor on the PO. It is not allowed on a JWSO. | ADR-375      | Live code |
| 25  | If the PR or the Job Card made from such a Plan is cancelled, the Plan goes back to Planned.                                                                                  | ADR-324      | Live code |

### Cancel and delete

| No. | Rule                                                                                                                                           | Source       | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | --------- |
| 26  | A Plan cannot be cancelled while it has a PRO that is not cancelled (Short Closed counts too), a live Job Card, or a PR that is not cancelled. | ADR-235      | Live code |
| 27  | Cancelling a Plan makes its Qty unplanned again. Stock booked for the SO line stays booked.                                                    | ADR-235      | Live code |
| 28  | Cancel needs a reason and an approval. The person who asked may approve it if he has the Approve right.                                        | ADR-235      | Live code |
| 29  | Only the Super Admin (L6) can delete a Plan, and only when it has no PRO.                                                                      | ADR-185, 232 | Live code |

### Rights

| No. | Rule                                                                                                                                                                                                                                                 | Source  | Basis     |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------- |
| 30  | On the SO/JWSO Planning page: Entry makes a Plan or PR, also the PR of a Buy part in BOM Planning. Edit changes a Plan, Advance marks it Planned and makes the Job Card or PR of a saved Full Outsource or Buy part Plan, Approve approves a cancel. | ADR-375 | Live code |

### Added from the check of all decisions, 29-12-2026

| No. | Rule                                                                                                                                                                                                                                       | Source  | Basis     |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 32  | A Plan is one of four kinds: Manufacture, Direct Purchase, Full Outsource or Assembly.                                                                                                                                                     | ADR-030 | Live code |
| 33  | Customer Dispatch Date is entered on the Plan. It starts from the order line due date and is only shown on the Job Card and Customer Dispatch.                                                                                             | ADR-174 | Live code |
| 34  | Create, Edit and View Plan use the same cluster layout, ending on To Plan or Pending.                                                                                                                                                      | ADR-214 | Live code |
| 35  | Create Production Order is a button in the header of the Plan page.                                                                                                                                                                        | ADR-214 | Live code |
| 36  | A user with only Entry on Planning may change a Plan they made, while it is In Planning.                                                                                                                                                   | ADR-234 | Live code |
| 37  | The first Planning list shows one row per order line (POL), for SO and JWSO alike. A line with many plans is still one row.                                                                                                                | ADR-268 | Live code |
| 38  | RC No., PRO No. and JC No. are not columns on that list. They show inside the order. Searching for them still finds the line.                                                                                                              | ADR-268 | Live code |
| 39  | A figure on the Planning list and inside the order must come from the same shared code, so they always agree.                                                                                                                              | ADR-268 | Live code |
| 40  | Party GRN Status of a JWSO line is Done, Part Done or Not Done, by qty received. Material still waiting for QC counts as received.                                                                                                         | ADR-279 | Live code |
| 41  | The Party GRN Status only informs. A line can be planned before its material comes.                                                                                                                                                        | ADR-279 | Live code |
| 42  | Party GRN Status shows on the first Planning list and on the lines inside a JWSO, from one shared column. An SO order does not show it.                                                                                                    | ADR-281 | Live code |
| 43  | On the Planning order page, lines with BOM parts are open at first. A line the user hides stays hidden while the page is open.                                                                                                             | ADR-301 | Live code |
| 44  | Plan All Pending on the Planning page of an order makes one Plan for each line that still has qty to plan. All are saved or none, and every refused line is named with its reason.                                                         | ADR-369 | Live code |
| 45  | In Plan All Pending each line is filled with its full To Plan qty. Stock is shown and not taken off. The qty can be changed and a line can be left out.                                                                                    | ADR-369 | Live code |
| 46  | In Plan All Pending the Customer Dispatch Date typed once fills every line and can be changed on a line. If it is blank, each line keeps its own Due Date. Planned End Date has to be typed.                                               | ADR-369 | Live code |
| 47  | Cancel Plans on the Planning page of an order cancels the ticked Plans with one reason, at most 200 in one save. It needs both the Edit and the Approve right. All are cancelled or none, and every refused Plan is named with its reason. | ADR-373 | Live code |
| 48  | Each Plan cancelled together with others still has its own cancel request and its own Activity Log entry.                                                                                                                                  | ADR-373 | Live code |
| 49  | Cancelling a Plan on a line closed short does not put its qty back to To Plan.                                                                                                                                                             | ADR-373 | Live code |
| 50  | BOM Planning fills every part with its full qty still to plan. Free stock is shown and not taken off. A part planned for some of its qty can be planned again for the balance.                                                             | ADR-375 | Live code |
| 51  | BOM Planning has one tick for all parts, All Make and All Buy. One save takes at most 500 Plans. All are saved or none, and every refused part is named with its reason.                                                                   | ADR-375 | Live code |
| 52  | In BOM Planning the planned dates, Customer Dispatch Date and Remarks are typed once for all parts. Planned End Date has to be typed.                                                                                                      | ADR-375 | Live code |

## 3. Revision history

| Rev    | Live on main site (date, time, version) | What changed                                                                                                                                                                                                                | Replaced                                                                                                                                                                                                                                                                                                                                                                                                      | Approved by          |
| ------ | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| **R0** | 28-12-2026 04:10 PM (28f13d72)          | First issue: rules 1 to 30.                                                                                                                                                                                                 | -                                                                                                                                                                                                                                                                                                                                                                                                             | Release by the owner |
| R1     | 31-12-2026 03:21 PM (7dd52ead)          | Rule 44 new, Rule 45 new, Rule 46 new. All pending lines of one SO or JWSO can be planned in one save from the Planning page. ADR-369.                                                                                      | -                                                                                                                                                                                                                                                                                                                                                                                                             | Release by the owner |
| R2     | 31-12-2026 06:46 PM (37be34c9)          | No rule changed. An Obsolete Drawing Rev can be brought back, and an order can no longer be saved on one. ADR-370.                                                                                                          | -                                                                                                                                                                                                                                                                                                                                                                                                             | Release by the owner |
| R3     | 31-12-2026 07:43 PM (60d28f46)          | Rule 47 new, Rule 48 new, Rule 49 new. Many Plans of one SO or JWSO can be cancelled in one save from the Planning page, and no PRO can be made from a Plan whose cancel is waiting for approval. ADR-373.                  | -                                                                                                                                                                                                                                                                                                                                                                                                             | Release by the owner |
| R4     | 02-01-2027 10:53 AM (8c504127)          | Rule 2 changed, Rule 24 changed, Rule 30 changed, Rule 50 new, Rule 51 new, Rule 52 new. All parts of an equipment BOM can be planned in one save, Buy parts with their PR, and Edit SO attaches a BOM made later. ADR-375. | A normal Plan is Planned as soon as it is saved, with no approval. A Full Outsource or Buy part Plan starts as In Planning. A Buy part Plan needs a vendor and makes one PR. It is not allowed on a JWSO. On the SO/JWSO Planning page: Entry makes a Plan or PR, Edit changes a Plan, Advance marks it Planned and makes the Job Card or PR of a Full Outsource or Buy part Plan, Approve approves a cancel. | Release by the owner |
| R5     | 02-01-2027 02:46 PM (519a5246)          | No rule changed. In Plan All Pending, a save that got no answer can be sent again without planning a line twice.                                                                                                            | -                                                                                                                                                                                                                                                                                                                                                                                                             | Release by the owner |

**Checked again on 28-12-2026** against `CLAUDE.md`, the decision log and the live code: added 31. The ERP did not change, so the Rev stays the same.

## 4. Old, not to be used

| Old rule                                                                                                                                                                                            | Replaced by | Replaced on         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------- |
| A normal Plan is Planned as soon as it is saved, with no approval. A Full Outsource or Buy part Plan starts as In Planning.                                                                         | Rule 2      | 02-01-2027, ADR-375 |
| A Buy part Plan needs a vendor and makes one PR. It is not allowed on a JWSO.                                                                                                                       | Rule 24     | 02-01-2027, ADR-375 |
| On the SO/JWSO Planning page: Entry makes a Plan or PR, Edit changes a Plan, Advance marks it Planned and makes the Job Card or PR of a Full Outsource or Buy part Plan, Approve approves a cancel. | Rule 30     | 02-01-2027, ADR-375 |
| The Plan carried its own operations, and Execute on the Plan made the Job Card.                                                                                                                     | Rule 1      | 17-09-2026, ADR-170 |
| A Buy item was planned as a Direct Purchase Plan.                                                                                                                                                   | Rule 3      | 17-09-2026, ADR-171 |
| A Full Outsource Plan also raised a material PR.                                                                                                                                                    | Rule 23     | 03-08-2026, ADR-095 |
| A BOM part Plan was limited by the Qty of the order line.                                                                                                                                           | Rule 10     | 06-08-2026, ADR-107 |
| One Plan could have only one PRO.                                                                                                                                                                   | Rule 15     | 24-09-2026, ADR-182 |
| A Short Closed PRO gave its whole Qty back to the Plan, even pieces already in stock.                                                                                                               | Rule 15     | 26-09-2026, ADR-184 |
| The Drawing Rev of a line could never go backwards.                                                                                                                                                 | Rule 22     | 24-12-2026, ADR-352 |
