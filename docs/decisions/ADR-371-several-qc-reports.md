---
id: ADR-371
topic: 'QC'
subject: 'Several reports on one QC entry'
rev: R2
status: Latest
decided: 31-12-2026
replaces:
partly_replaces: ADR-252
replaced_by:
partly_replaced_by:
checked: 'Live since 31-12-2026 06:46 PM, version 37be34c9'
---

## ADR-371: One QC entry can hold several reports (owner 2026-12-31)

**Date:** 2026-12-31

### Context

A QC entry for 2 pieces could take only one report, but each piece has its own report.
A second file could be uploaded from the Dossier, but it was then read as a newer version of the first one, and the first one was marked "earlier" (ADR-252, D4).

### Decision

- A QC or TPI entry can hold several reports. They are attached with Submit QC, or added later from the Dossier with Add report.
- Where a report is compulsory, one is still enough. The ERP does not ask for one per piece (owner).
- Reports carry no piece or serial number (owner).
- Replace changes one report. Only the file that was replaced becomes an earlier version; the other reports stay current. This replaces D4 of ADR-252.
- If two people replace the same report, the second is refused and asked to refresh.
- The same stored file cannot be on one entry twice.
- One save carries up to 50 reports. More can be added from the Dossier.
- Only a Super Admin can delete a report, as before (owner).
- Reports of a cancelled QC entry are not shown or counted in the Dossier, and they no longer stop the Job Card from being cancelled.
- SO Documents shows every current report of the QC entries, also the ones attached at Submit QC.
- SO QC Status leaves out cancelled TPI entries.

### How it is kept

- The first report stays on the entry (`op_log.qc_report_path`). Every other file is a `qc_documents` row on the same entry.
- `qc_documents.report_slot_id` (0289) says which report of the entry a file is a version of. Blank = the first report, so every file saved before this change reads as it did.
- The newest file of each slot is the current one. One shared piece of code decides this for every screen.

### Consequences

- Incoming QC still takes one report per inspection. It is the next, separate job (owner).
- A browser tab opened before the change still works: its upload replaces the first report, as before.
