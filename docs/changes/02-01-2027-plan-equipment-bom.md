---
features: plan, purchase-request, sales-order, bom-assembly
adr: ADR-375
what: All parts of an equipment BOM can be planned in one save, Buy parts with their PR, and Edit SO attaches a BOM made later
---

- plan change 2: A normal Plan is Planned as soon as it is saved, with no approval. A Full Outsource Plan starts as In Planning. A Buy part Plan made in BOM Planning is saved as PR Created, with its PR.
- plan change 24: A Buy part Plan makes one PR. In BOM Planning the Plan and the PR are made in the same save with no vendor; Purchase picks the vendor on the PO. It is not allowed on a JWSO.
- plan change 30: On the SO/JWSO Planning page: Entry makes a Plan or PR, also the PR of a Buy part in BOM Planning. Edit changes a Plan, Advance marks it Planned and makes the Job Card or PR of a saved Full Outsource or Buy part Plan, Approve approves a cancel.
- plan add: BOM Planning fills every part with its full qty still to plan. Free stock is shown and not taken off. A part planned for some of its qty can be planned again for the balance.
- plan add: BOM Planning has one tick for all parts, All Make and All Buy. One save takes at most 500 Plans. All are saved or none, and every refused part is named with its reason.
- plan add: In BOM Planning the planned dates, Customer Dispatch Date and Remarks are typed once for all parts. Planned End Date has to be typed.
- purchase-request change 5: A Direct Purchase plan raises one PR for the Plan Qty, and its Required Date is the Planned End Date of the Plan. From BOM Planning the PR is made in the same save, with no vendor. A JWSO plan cannot be Direct Purchase.
- sales-order add: Editing an Equipment SO that has no BOM attaches the BOM of its parent item. A BOM already saved on the SO is not replaced.
