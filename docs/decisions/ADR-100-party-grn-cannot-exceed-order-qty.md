---
id: ADR-100
topic: 'Delivery Challan and GRN'
subject: 'Party GRN cannot exceed order qty'
rev: R0
status: Partly replaced
decided: 04-08-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-194, ADR-247
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/party-grn/service.ts:496-543,663-682'
---

> **Partly replaced.** Some of the text below is old. The limit still holds, but it is tied to the JWSO line itself and no longer counts deviated pieces once their NC is decided.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-100: Party GRN over-receipt block — cannot receive more than the line's order qty

**Date:** 2026-08-04
**Status:** Accepted

### Context

Party Material GRN had no ceiling: cumulative received for a JW line could exceed
the order qty (e.g. IN-JW-00002 line 1 ordered 100, received 60 then 100 = 160).
Nothing stopped it.

### Decision

`party-grn/service.ts createPartyGrn`: before inserting each line, sum existing
received for that JW line (matched by `jw_line_no_text` = line_no, across all
non-deleted GRNs for the order) plus earlier lines in the same receipt; reject
when it would exceed the line's `order_qty`. Friendly message names the part and
the remaining receivable qty. Lines with no line number are not attributable to
a part and are not capped (data-quality gap, flagged).

### Consequences

- Positive: hard stop on receiving more material than ordered, per part.
- Existing over-received rows are NOT retroactively corrected (Party GRN has no
  edit/delete path); the block applies to new receipts only.
- Verified: `pnpm --filter api typecheck` + `lint` clean.
