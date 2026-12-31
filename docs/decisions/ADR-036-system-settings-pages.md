---
id: ADR-036
topic: 'Access rights'
subject: 'System Settings pages'
rev: R0
status: Partly replaced
decided: 31-05-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-173, ADR-188, ADR-232, ADR-262, ADR-367
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/trash/routes.ts:19; apps/api/src/modules/osp-processes/service.ts:77; apps/api/src/modules/backup/service.ts:105; apps/api/src/modules/approval-config/service.ts:72'
---

> **Partly replaced.** Some of the text below is old. Permanent delete was removed from Trash, managers can no longer change OSP Processes, and the PR approval switch is no longer used.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-036: System Settings sidebar — full legacy parity in one slice

**Date:** 2026-05-31
**Status:** Accepted

### Context

User goal 2026-05-31: build out the entire System Settings sidebar to match legacy 1:1, including all logic. Audit found six gaps vs legacy renderX functions: Approval Configuration (whole module missing), Operation Log (no dedicated viewer), Trash (deferred per ADR-023), Backup & Export (deferred — Supabase handled), OSP Process Configuration (not built), Data Integrity Check (not built). Plus sidebar mislabel ("Reports" section was actually System).

### Decision

Ship all six items in one session as a layered build:

1. **Approval Configuration** — new `approval_config` table (one row per company, admin-only RLS) + `users.approval_limit` column. Editor surfaces PO/PR/Invoice toggles, manager amount limit, approvers picker, flow diagram, recent activity (`activity_log` filtered to `APPROVE`/`REJECT`/`PAYMENT`). Backend storage + UI only; actual draft/approve PO flow is a deferred audit task.
2. **Operation Log** — read-only viewer of existing `op_log` table joined with jc_ops/job_cards/items/machines/users. Paginated + filtered. **No delete** — legacy `delLog` violates CLAUDE.md Rule #8 + breaks qty-done recalc.
3. **Trash** — UNION ALL across 17 soft-deletable entity tables. Restore clears `deleted_at`; Permanent Delete is the documented admin hard-delete path per Rule #8 (typed confirmation, audit emitted before row vanishes).
4. **OSP Process Configuration** — new `osp_processes` table (process name + vendor FK + auto-PO + lead-time). Manager/admin RLS write. Case-insensitive unique. Settings page panel CRUD. The op-name → auto-PR/PO trigger on op-entry start is deferred.
5. **Data Integrity Check** — single `GET /data-integrity` endpoint runs 8 read-only SQL checks (orphan JCs, JC ops without machine, negative stock, stale Draft POs, stale Pending NCs, stale unconverted PRs, overdue JCs, zero-qty SO lines). Each result has severity + sample identifiers. Settings page panel renders coloured cards.
6. **Backup & Export** — simplified. Stats endpoint + JSON download endpoint (cap 5,000 rows/table). Restore + Factory Reset are runbook ops, not in-app. Hash-verified backup deferred. The real backup discipline is unchanged (daily pg_dump → B2).

Sidebar split out of the misnamed "Reports" section into two: Reports (ungated) + ⚙ System Settings (gated on `system` dept). Eight items under System Settings match legacy L516-524.

### Alternatives Considered

- **Multi-session, one item per slice** — rejected: user explicitly directed "build entirely, will test once module built". One session reduces context churn.
- **Defer Approval Config + Trash** — rejected: both are real legacy parity items, not nice-to-haves.
- **Port legacy `delLog` for op_log** — rejected: violates CLAUDE.md Rule #8 + breaks downstream calc.
- **Hash-verified backup format** — rejected for now: requires backup-restore parity tooling we don't have. Daily pg_dump + B2 already covers integrity at a higher level.

### Consequences

- Positive: full System Settings module ships as one unit; user can test end-to-end. Sidebar finally semantic. New tables follow existing RLS patterns (admin-write, company-read). All deferred items have a clear "audit pass picks this up" trail.
- Negative: Approval Config UI shows a flow diagram that doesn't yet wire to PO creation — the editor is honest but partial. Trash permanent-delete is irreversible (mitigated by typed-confirmation UX + audit log emit before delete).
- Risks: Data Integrity Check sample queries are read-only but inspect-everything; on a 50 GB database they may be slow. Mitigated by `LIMIT 5` per check.

---
