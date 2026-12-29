---
id: ADR-076
topic: 'Quality'
subject: 'QC Call Register look and QC By'
rev: R0
status: Partly replaced
decided: 23-07-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-147, ADR-169, ADR-251, ADR-286
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/qc-call-register/components/qc-call-pending-columns.tsx:193,272-316; apps/web/src/modules/qc-call-register/components/qc-call-inspect-form.tsx:160,254,432; packages/shared/src/schemas/incoming-qc.ts:176'
---

> **Partly replaced.** Some of the text below is old. The page is now one table with Stage and Days Waiting columns instead of tagged cards, and QC By is picked from QC people, not typed.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-076: QC Call Register — two tagged QC types, uniform display, mandatory "QC By"

**Date:** 2026-07-23
**Status:** Accepted

### Context

The QC Call Register mixes two QC types (incoming material QC + in-process JC-op QC) with
inconsistent presentation: only incoming rows were tagged, both showed a "days waiting" pill, MFG
rows showed a produced/order qty bifurcation, incoming led with GRN, and the inspector was optional
(process) or implicit-login (incoming).

### Decision

Make both QC types uniform and canonical:

- **Tags:** every row carries a type badge — "INCOMING" (existing) and new "IN-PROCESS" (cyan).
- **Drop:** the waiting-days pill (both), and the produced/order bifurcation on MFG rows
  (removed the now-dead waitColor/waitBg helpers).
- **Show:** Vendor + SO on both. Incoming leads with 🏭 vendor · SO, keeping GRN as a small muted
  reference. In-process shows 🏭 In-house · SO. Added `soCode` to the incoming pending payload,
  resolved via PO line → jc_op → JC → SO (null for raw-material GRNs).
- **Mandatory "QC By":** a required typed inspector field on both forms, prefilled with the logged-in
  user (session email), editable. Process → op_log.operator_name (now required); incoming → new
  `goods_receipt_note_lines.qc_inspected_by_text` (migration 0072; `qc_inspected_by` stays as the
  user FK for audit). New shared field `submitIncomingQcInput.qcInspectedByName` (min 1).

### Consequences

- Positive: consistent, minimal QC rows keyed on Vendor/SO/tag; QC attribution is captured on every
  entry. Verified SO resolution on GRN-00012 → SO IN-SO-00517. Workspace typecheck + web/api lint
  green; migration 0072 applied to prod before the code deploy (API writes the new column).
- Note: completed-log rows don't yet surface the QC-By name (entry-only for now). Raw-material GRNs
  show vendor + GRN with SO blank.
