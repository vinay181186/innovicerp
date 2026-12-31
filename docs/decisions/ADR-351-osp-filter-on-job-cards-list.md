---
id: ADR-351
topic: 'Job Card'
subject: 'OSP filter on Job Cards list'
rev: R0
status: Latest
decided: 24-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/job-cards/list-filters.ts:80; apps/api/src/modules/job-cards/list-filters.ts:240'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-351: Job Cards list — OSP filter: Off / Immediate OSP / Available OSP (owner 2026-12-24)

**Decision.** One dropdown on the Job Cards list, `OSP: Off` by default, with counts.

- **Immediate OSP** — the operation the card is on now is OSP: its first operation
  (lowest `op_seq`) whose computed status is not `complete` has `op_type = 'outsource'`,
  and the card is not Complete / Closed. It stays Immediate until that operation is
  complete, so a card at the vendor or in QC for it still shows.
- **Available OSP** — OSP is defined on any operation of the card, reached or not,
  finished or not.

A card with two OSP operations is one row, counted once. Cancelled cards never match.
No PR / PO / DC steps and no new column (owner: "only two filter").

**How.** `osp=immediate|available` on `GET /job-cards`; `GET /job-cards/osp-counts` counts
over every card the other filters match. The rule is one SQL helper, `jcOspSql`, read from
`v_jc_op_status`. No migration.
