---
features: plan, bom-assembly, sales-order, job-work-sales-order
adr: ADR-369
what: All pending lines of one SO or JWSO can be planned in one save from the Planning page
---

- plan add: Plan All Pending on the Planning page of an order makes one Plan for each line that still has qty to plan. All are saved or none, and every refused line is named with its reason.
- plan add: In Plan All Pending each line is filled with its full To Plan qty. Stock is shown and not taken off. The qty can be changed and a line can be left out.
- plan add: In Plan All Pending the Customer Dispatch Date typed once fills every line and can be changed on a line. If it is blank, each line keeps its own Due Date. Planned End Date has to be typed.
