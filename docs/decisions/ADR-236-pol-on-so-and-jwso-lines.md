---
id: ADR-236
topic: 'Sales orders'
subject: 'POL on SO and JWSO lines'
rev: R0
status: Latest
decided: 16-10-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/job-work-order.ts:260; packages/shared/src/schemas/sales-order.ts:357; apps/api/src/lib/pol.ts:22'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-236: POL compulsory on SO and JWSO lines; JWSO lines carry their own POL; optional line Remarks

**Date:** 2026-10-16
**Status:** Accepted (owner, 2026-10-16)

### Context

POL (the customer's PO line number) lived only on `sales_order_lines`. The
2026-09-23 POL rule assumed "a job-work line has no customer PO line", so every
document raised from a Job Work Sales Order showed POL "—" and the JWSO create
screen had no POL column. The owner asked for POL on JWSO creation like SO, made
it compulsory on both, and asked for an optional free-text Remarks per line.

### Decision

1. `job_work_order_lines.client_po_line_no` (0210), same name/type as the SO column.
2. POL is COMPULSORY on input for SO and JWSO lines — one rule,
   `packages/shared/src/lib/pol.ts` (trim, 1–64 chars), used by the form and the API.
   Not unique within an order. Blank is refused, which also ends the old SO bug
   where emptying POL on edit silently kept the old value.
3. Every document downstream of an order line reads POL as SO line's, else JWSO
   line's — one helper, `apps/api/src/lib/pol.ts` (`polSql` / `polOf`). SO-sourced
   rows are unchanged. JW-only documents (JW return challan, IN-CMR, Party GRN,
   JW invoice) now show it; prints pick it up through sheet-print's `pol`.
4. Optional line `remarks` on SO and JWSO lines (0211), max 500
   (`packages/shared/src/lib/line-remarks.ts`). Shown on SO/JWSO only — not
   carried downstream (§17: no blind propagation).
5. The header notes are relabelled `SO Remarks` / `JWSO Remarks` so the line's
   note can be bare `Remarks` (the GRN Remarks split, NAMING.md).

### Alternatives Considered

- POL optional — rejected by the owner.
- DB CHECK / NOT NULL on POL now — deferred: the 3 PROD (2 TEST) JWSO lines
  saved before 0210 are blank and a CHECK would block their counter updates
  (returned / invoiced / short close); ~18 API test files insert SO lines directly
  without POL. Add once old lines are filled.
- Hand-written `COALESCE` at each of ~40 read sites — rejected (Section 21: one
  place to change).

### Consequences

- Positive: one POL rule on both order types; JW paperwork finally carries the
  customer's line number.
- Negative: editing an old JWSO now asks for POL on its blank lines.
- Risks: a downstream read missed → shows "—" for a JW row (cosmetic, no data loss).
