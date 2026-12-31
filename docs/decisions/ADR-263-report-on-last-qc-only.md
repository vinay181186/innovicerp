---
id: ADR-263
topic: 'Quality'
subject: 'Report on last QC only'
rev: R2
status: Latest
decided: 31-10-2026
replaces:
partly_replaces: ADR-252
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: main/packages/shared/src/lib/qc-report.ts:53; apps/api/src/modules/op-entry/service.ts:218; apps/api/src/lib/jc-last-op-sql.ts:10'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-263: Report Type "Last Stage Only" — middle DIR optional, last QC stage compulsory

**Date:** 2026-10-31
**Status:** Accepted (owner D1=c, D4)

### Decision

- `report_types.last_stage_only` (0235). A Mandatory report with it set is compulsory only when the QC op is the card's last live op (highest op_seq — `lib/jc-last-op-sql.ts isLastLiveOpSql`, the stock-credit rule). DIR and Final Inspection set to Mandatory + Last Stage Only; TPI / MIR / MCR stay compulsory everywhere.
- Shared rule `qcReportMandatory(operation, qty, processes, isLastOp)`; the server decides `isLastOp` inside submitQcLog after the jc_ops row lock (routing edits rewrite every kept op row, so they serialise). A DIR before a terminal OSP is not last → optional; a rework child's last QC is last → compulsory.
- A middle DIR saved without its report: note on Op Entry / QC Call ("report not uploaded" + Upload report), Home "Reports to upload" (report_required still stamped), Dossier "not uploaded (optional)" in orange.
- Known gap: deleting the op after a middle DIR makes that DIR the last stage with no report; it still shows as owed (Home, Dossier) — the routing edit is not blocked.
