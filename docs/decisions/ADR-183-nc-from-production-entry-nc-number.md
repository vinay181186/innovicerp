---
id: ADR-183
topic: 'Quality'
subject: 'NC from production entry, NC number'
rev: R1
status: Latest
decided: 25-09-2026
replaces:
partly_replaces: ADR-154
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/op-entry/service.ts:1115-1123, 1215-1240; apps/api/src/lib/nc-code.ts:17-43; apps/api/src/modules/nc-register/reinject-log-type.ts:25-36'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-183: A reject entered on the production form raises an NC, and the NC series is `NC-#####`

**Date:** 2026-09-25
**Status:** Accepted

### Context

The floor does not always have a separate QC operation: the machine runs, QC looks at
what came off it, and the person at the terminal types "1 good, 9 rejected" on the
production form. That 9 went into `op_log.reject_qty` on the 'complete' row and stopped
there — no NC, no screen, no gate read it. `v_jc_op_status` subtracted only good output,
so the op still offered the 9 as work (TEST: IN-JC-26-00018 Op10 read 9 available after
"1 good, 9 rejected"), and a later "9 good" entry could close the op and its Job Card
with 19 pieces counted from 10. Auto-NC codes were also unreadable
(`NC-AUTO-IN-JC-26-00018-Op10-143052123`).

### Decision

1. A production entry (Log Production or Stop) with rejects raises an NC exactly as a QC
   reject does, reason "Auto-created from production entry", `qc_log_id` = the production
   row. "0 good, N rejected" is a valid entry.
2. Good + rejected is capped at the op's available qty (was good only).
3. Migration 0144: `available` / `pending_qty` also subtract production rejects not yet
   put back; an op whose only entry is all-rejected reads `in_progress`.
4. Use-as-is and rework/repair recovery put pieces back as a `LOG-NC-…` **'complete'**
   row when the NC came from a production entry (`nc-register/reinject-log-type.ts`),
   a 'qc' row otherwise (unchanged). 0144 nets those rows back out, so recovered pieces
   count once as output and are never charged twice against input.
5. Auto-NC codes are the per-company series `NC-00001` (max strict `NC-<digits>` + 1,
   `lib/nc-code.ts`), picked under a per-company transaction advisory lock so two
   entries committing at once cannot take the same number. Old codes are left as they are.
6. The JC op card shows Rej qty and the raised NC (linked) on each log line; the ⚠ NC
   strip links to the NC Register filtered to the Job Card.

### Alternatives Considered

- Subtract open NC qty instead of reject_qty — rejected: use-as-is would re-open the
  pieces as work to be logged again instead of returning them as output.
- Keep re-injection as 'qc' rows and count them on plain ops — rejected: on a
  qc_required op they would cut `qc_pending` and hide pieces still waiting for QC.

### Consequences

- Positive: rejected pieces are accounted for once; the op, JC and PO close gates see them.
- Negative: re-injected production pieces appear as a production row (machine blank,
  remarks name the NC). Old 'complete' rows with rejects and no NC (entered before this)
  now reduce `available` — correct, but visible on TEST's IN-JC-26-00018.
- Open: api tests / e2e specs clean up NCs by the `NC-AUTO-` prefix and will no longer
  catch the ones they create (the suite hits PROD — do not run it until the cleanup keys
  on the test Job Cards instead).
