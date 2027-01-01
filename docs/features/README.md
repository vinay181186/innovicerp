# Feature files

The rules of today for each document. Read the file of a document before you plan or change anything in it. Rules common to the whole ERP are in `docs/DECISIONS.md`.

## How a feature file works

1. The latest Rev (section "Rules today") is the rule in force. Old Revs are history only.
2. How a rule is written: (a) find the latest decision, (b) check the live code on the main site, which wins if they disagree, (c) write one plain line with its source. No test run is needed.
3. Each rule shows its source: owner + date, decision number (ADR), or live record.
4. Basis is Live code, or Owner when the owner decided it. An owner decision wins over the code.
5. If the code and the file disagree, stop and ask the owner.
6. The history follows the main site (`main` branch) only. R0 = the rules live on the day the file was made. Each release that changes the feature adds the next Rev (R1, R2, R3) with live date, version, what changed, what it replaced and who approved it. Work that is only on TEST gets no Rev. The release script writes it from the change notes (`docs/changes/`); nobody types it.

## Standard structure of every feature file

1. Name, latest Rev, live date, time and version
2. Scope: covers / does not cover
3. Rules today: rule, source, basis. Rule numbers never change.
4. Revision history: R0, R1, R2, main site only
5. Old, not to be used: old rule, replaced by, when

Open questions go in `Open-Questions.xlsx`, not in the file. Copy `job-card.md` as the pattern.

## Features

| Feature                          | File                      | Rev | Rules | From the owner |
| -------------------------------- | ------------------------- | --- | ----- | -------------- |
| Sales Order (SO)                 | `sales-order.md`          | R2  | 47    | 10             |
| Job Work Sales Order (JWSO)      | `job-work-sales-order.md` | R2  | 36    | 8              |
| Item Master                      | `item-master.md`          | R1  | 31    | 6              |
| Drawing and Rev                  | `drawing-revision.md`     | R1  | 39    | 9              |
| BOM and Assembly                 | `bom-assembly.md`         | R2  | 38    | 6              |
| Plan                             | `plan.md`                 | R3  | 49    | 1              |
| Route Card                       | `route-card.md`           | R1  | 40    | 8              |
| Production Order (PRO)           | `production-order.md`     | R2  | 35    | 2              |
| Job Card                         | `job-card.md`             | R2  | 63    | 3              |
| Purchase Request (PR)            | `purchase-request.md`     | R0  | 31    | 5              |
| Purchase Order (PO)              | `purchase-order.md`       | R3  | 43    | 8              |
| Delivery Challan (DC, to vendor) | `delivery-challan.md`     | R0  | 36    | 4              |
| Goods Receipt Note (GRN)         | `goods-receipt-note.md`   | R4  | 33    | 7              |
| Party GRN and Customer Material  | `party-grn.md`            | R2  | 33    | 9              |
| Incoming QC                      | `incoming-qc.md`          | R3  | 34    | 5              |
| In-process QC and TPI            | `in-process-qc.md`        | R4  | 37    | 5              |
| Non-Conformance (NC)             | `non-conformance.md`      | R1  | 37    | 4              |
| Store Issue and Stock            | `store-issue.md`          | R1  | 36    | 6              |
| Customer Dispatch                | `customer-dispatch.md`    | R1  | 33    | 2              |
| Invoice                          | `invoice.md`              | R2  | 34    | 4              |
