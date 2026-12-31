---
id: ADR-110
topic: 'Job work orders'
subject: 'BOM on a JWSO line'
rev: R1
status: Latest
decided: 07-08-2026
replaces:
partly_replaces: ADR-056
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/bom-master/cascade.ts:390-440,442-550; apps/api/src/modules/jw-returns/produced-sql.ts:28-88; apps/api/src/modules/jw-returns/service.ts:424-440; apps/web/src/modules/job-work-orders/components/job-work-order-form.tsx:1683'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-110: Job work can assemble — a JW line may name a BOM, but never a bought part

**Date:** 2026-08-07
**Status:** Accepted

### Context

ADR-109 fixed BOM assembly on the SALES side. An audit of the job-work side
then found BOM support was not broken there — it was **absent at every layer**:
no column on `job_work_order_lines`, no field on the create form, no cascade,
no readiness branch, no "where used" reporting, and no trace of it in the
legacy HTML either. `so-planning/service.ts` even documents the assumption in
a comment: _"JW lines carry no BOM master, so the Equipment and assembly-BOM
branches are always off here."_

That is defensible for classic job work — the client sends raw material, you
machine it, you send it back. It is wrong for **assembly** job work, which the
user confirmed they do: the client ships components and wants a finished unit
back. Without a BOM, such a JWSO has no way to say what it builds, and its
return challan counts only what its own job cards produced.

### Decision

`job_work_order_lines.source_bom_master_id` (migration 0086), and with it the
same three-part treatment ADR-109 gave sales orders:

1. **Cascade** — `cascadeBomToJwLine` spawns one child Job Card per component,
   carrying `source_jw_line_id`. Idempotent on re-save.
2. **Readiness** — `jw-returns.producedForLine` becomes
   `MIN over components of FLOOR(componentProduced / qtyPerSet)` for a BOM
   line, keeping the existing own-output SUM for every ordinary line.
3. **Stock** — a return debits each COMPONENT at `qty x qtyPerSet`. Cancel
   replays the ledger rows the return actually wrote rather than re-exploding
   the BOM, so a BOM edited in between cannot unbalance it.

**Component types are gated by CONTEXT** (the user's rule, 2026-08-07:
_"jwso bom type - purchase disable. jwso fulloutsource, manf valid. in case of
invalid type show friendly err. block for that type."_):

- `manufacture` — allowed, spawns a child JC.
- `outsource` — allowed, spawns a child JC **carrying an OUTSOURCE op**.
- `purchase` — **rejected**, with an error naming the offending parts.

### Alternatives Considered

- **Spawn a `purchase_request` for outsource components, as the SO cascade
  does** — rejected. `purchase_requests` has `source_so_line_id` but no
  job-work equivalent, so the PR would lose its link home. Adding that column
  was the alternative; seeding a JC + OSP op instead needs no new column, is
  exactly what `executePlan(full_outsource)` already does (ADR-095), and makes
  readiness work with no new code because an outsource final op is already
  scored from its GRN.
- **A CHECK constraint for the purchase rule** — rejected. The BOM is not
  invalid; it is invalid _here_. The same BOM is legitimate on a sales order,
  where buying the material is the whole point. A DB constraint would have to
  live on the BOM and would break sales.
- **Silently ignoring purchase components on a JW BOM** — rejected outright.
  It would quietly under-build the assembly and leave the user with no signal.

### Consequences

- Positive: an assembly JWSO can now be created, cascaded, produced, returned
  and invoiced end to end.
- Positive: the gate runs BEFORE any insert, so a bad BOM leaves no half-built
  JWSO behind.
- Negative: re-pointing an existing line at a different BOM updates the field
  but deliberately does NOT re-cascade (the cascade is idempotent on existing
  child JCs). Same behaviour as the sales-order update path. Changing the BOM
  of a line that has already spawned work is therefore a record-only change.
- Risk: the outsource child JC is seeded with **no vendor** — procurement picks
  it later through the existing OSP flow. A JC sitting with an unassigned
  OUTSOURCE op is now a state the shop floor can see.

### Open

- Multi-level BOMs still are not recursed, on either side (ADR-109 carries the
  same limitation).
- The BOM "where used" report reads `sales_order_lines` only, so an assembly
  JWSO does not yet show up as a consumer of its BOM.
- **No UI sets `source_bom_master_id` on the SALES side.** A picker was added
  to the JWSO line form here; the sales-order form still has none, so ADR-109's
  chain remains API-only until that is closed.
