---
id: ADR-232
topic: 'Access rights'
subject: 'Ticks alone decide writes'
rev: R4
status: Partly replaced
decided: 15-10-2026
replaces: ADR-035, ADR-040
partly_replaces: ADR-005, ADR-024, ADR-028, ADR-031, ADR-034, ADR-036, ADR-037, ADR-039, ADR-043, ADR-047, ADR-051, ADR-127b, ADR-130, ADR-133, ADR-134, ADR-136, ADR-137, ADR-190
replaced_by:
partly_replaced_by: ADR-335
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/no-role-gates.test.ts:12; apps/api/src/lib/access.ts:193'
---

> **Partly replaced.** Some of the text below is old. Delete on Item, Customer and Vendor Master can now be given to a user by a tick; every other delete is still L6 only.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-232: Access Control ticks alone decide every write; delete is Super Admin only

**Date:** 2026-10-15
**Status:** Accepted (owner). The "delete = Super Admin only" part is replaced for Item /
Customer / Vendor Master by ADR-335 (2026-12-12); every other delete stays L6 only.

### Context

Users with the right still got "Ask an admin": Shivani (Quality-only) could not Inspect
or save QC, Mitul (Planning L2) could not save a Route Card. Cause: two gates. `users.role`
is derived from Access Control (`roleForAccess`: qc-only writers → `qc`, top L2 →
`operator`), and ~80 API writes still called `requireWriteRole` / `requireOpEntryRole` /
`requireQcRole` before `requireFormAccess`; ~30 web buttons mirrored them. Some role checks
also granted more than the ticks (OSP PR, saved reports, SO documents, dashboard).

### Decision

- The Access Control matrix alone decides every write and button:
  View / Entry / Edit / Approve / Advance on the page. The role never refuses a write.
- L7 Auditor never writes: `effectiveFormPerms` zeroes entry/advance/edit/approve.
  An all-L1 user with an explicit per-page tick gets that action.
- Deleting any record, master or uploaded file needs L6 Super Admin
  (`requireDeleteRight` / `canDeleteRecords`). Cancel, short close, reverse, close and
  line removal inside an edit are not deletes. A user may delete their own saved report.
- `requireAdminRole` stays only for system screens: users, access control, company,
  backup, approval setup, trash, alerts on/off, OSP process master, machine-code repair.
- Owner decisions D1–D11: SO edit by the SO Edit tick; new page key `assembly_create`
  (Planning, "Assembly Tracker"); print templates on `printtpl_edit`; Task Board work for
  everyone but the Auditor; time-correction approval and QC reversal on the row's own
  page (QC Call Register for QC rows, Op Entry otherwise); Operator with the Incoming QC
  tick may do GRN QC; managers lose the role extras; QC saves reuse one Idempotency-Key.
- `apps/api/src/lib/no-role-gates.test.ts` fails the build if a role gate returns.

### Consequences

- Positive: the Access Control screen is the truth; no "has the right, still refused".
- Negative: L5 department heads lose Delete; managers lose OSP PR without the PR tick,
  other people's private saved reports, all-department dashboard tiles, alerts on/off.
- Open: daily-report "see all" and the manager home layout still read the role (reads,
  allow-listed in the guard test); Assign Task is gated on Advance only in the browser.
