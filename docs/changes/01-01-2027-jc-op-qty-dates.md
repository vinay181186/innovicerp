---
features: other-screens, common
owner: 01-01-2027
what: JC Operation Qty Status shows the SO Date, Planned End Date, PRO Target Date, Month and Week No., can be filtered by PRO Target Month and Week, and scrolls sideways so every column can be seen
---

- other-screens add: On JC Operation Qty Status, PRO Target Date and Planned End Date are those of the Job Card's own PRO and its Plan; a rework Job Card uses the PRO of the original card. Month and Week No. come from the PRO Target Date, as on the Sales Reports. The Sales Report shows the latest PRO date of the whole order line, so the two can differ when a line has more than one PRO.
- other-screens add: On JC Operation Qty Status, the Operation Sequence lines start closed; Show opens one and Show all opens them all. Print and files always hold the complete route.
- common change LST-1: Every list uses the shared DataTable with a tableKey: white rows, one line per row, no sideways scroll. Exception: JC Operation Qty Status scrolls sideways, with the pinned columns staying on the left.
