---
id: ADR-372
topic: 'QC'
subject: 'Several reports on one GRN line at Incoming QC'
rev: R0
status: Latest
decided: 31-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: 'Live since 31-12-2026 07:43 PM, version 60d28f46'
---

## ADR-372: A GRN line can hold several Incoming QC reports (owner 2026-12-31)

**Date:** 2026-12-31

### Context

ADR-371 let a QC or TPI entry on a Job Card hold several reports. Incoming QC still took one file per inspection.
A GRN line can be inspected in parts, and the report of the second part replaced the link to the first one.

### Decision

- An inspection of a GRN line can carry several reports, up to 50 in one save.
- A later inspection of the same line adds its reports. It never replaces an earlier one.
- The report stays optional at Incoming QC.
- Party GRN QC has no report box. That stays so (owner).
- A report cannot be added after the inspection is saved. That stays so (owner).
- These reports are not in the QC Dossier, as before.

### How it is kept

- The first report stays on the line (`goods_receipt_note_lines.qc_report_path`), so every line inspected before this change reads as it did.
- Every other file is a `grn_line_qc_reports` row (0290), saved in the same transaction as the inspection.
- The same stored file cannot be on one line twice.

### Consequences

- A browser tab opened before the change still works. Its report is added, not put in place of the first one.
- Completed, the GRN page and SO Status in QC Documents show every report of the line.
