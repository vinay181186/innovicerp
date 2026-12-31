---
features: incoming-qc, goods-receipt-note, in-process-qc, other-screens
adr: ADR-372
what: One GRN line can hold several Incoming QC reports, and a later inspection adds to them
---

- incoming-qc add: One inspection of a GRN line can carry several QC reports, up to 50 in one save. The report is optional.
- incoming-qc add: A later inspection of the same GRN line adds its reports. The earlier reports stay.
- goods-receipt-note add: The GRN page shows every Incoming QC report of a line.
- other-screens add: SO Status in QC Documents shows every Incoming QC report of a GRN line.
