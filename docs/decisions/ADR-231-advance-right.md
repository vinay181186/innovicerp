---
id: ADR-231
topic: 'Access rights'
subject: 'Advance right'
rev: R4
status: Latest
decided: 14-10-2026
replaces:
partly_replaces: ADR-031, ADR-134, ADR-194, ADR-196
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/access-control.ts:306; apps/api/src/modules/production-orders/service.ts:1868; apps/api/src/modules/nc-register/service.ts:2016'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-231: Advance — the right to move a saved record to its next step

**Date:** 2026-10-14
**Status:** Accepted (owner approved the plan 2026-10-14; TEST first, PROD on "push to main")

### Context

Access had four rights: View, Entry, Edit, Approve. Every step that finishes a
job — Close / Short Close Production Order, Dispose NC, Close Rework, Mark
Planned, Create Job Card from a Plan, SO Close, JWSO Line Short Close, Assign
QC, move a queued op, record a tool return — was gated on **Edit**, because it
changes a saved record. L2 is "create, never change after saving", and L4
Approver has no Edit at all. So the tier where the company keeps its working
people (L2 is used 35 times on PROD, L3 only 4) could start a job and never
finish it. The owner hit it twice in two days: Kiran / Karan had Entry ticked
on NC Register and still no Dispose; Mitul (Production L2) got "Ask an admin"
on Close Production Order. The workaround was an Edit tick, which also let the
person rewrite saved records — Karan was carrying eight of them.

A second, hidden lock made it worse: several of these steps also checked the
stored account type (`requireWriteRole` = admin/manager, `requireOpEntryRole` =
admin/manager/operator) BEFORE the Access Control matrix. That type is derived
automatically from tiers, appears on no screen, and refused people the screen
said were allowed — QC-only staff could not dispose an NC at any tier, with the
message "You do not have permission to record Op Entry".

### Decision

1. **A fifth right, `advance`** — move a saved record to its next step.
   Tier table: L1 no; L2, L3, L4, L5 yes (owner: L4 too). Edit is unchanged.
2. **Cascade:** Edit ⇒ Advance ⇒ View; Entry ⇒ View. Entry does NOT imply
   Advance — raising a paper and finishing one are separate rights. Because
   Edit implies Advance, every Edit tick stored before this keeps granting
   Close / Dispose: **no migration, no backfill**.
3. **Per-page controls:** an `Advance` tick (grants it below the tier) and a
   `No advance` OFF switch (`advanceOff`). "No advance" removes only Advance;
   "No edit" does not touch it (an L3 who must not rewrite can still close);
   "Hide page" removes everything; Full Access ignores OFF switches as before.
4. **What moved to Advance (owner's rule: forward = Advance; correct, undo,
   delete = unchanged):** closeProductionOrder, shortCloseProductionOrder,
   disposeNcRegister (+ the source-challan read that feeds its dialog), closeNc
   (and its close-rework / close-return wrappers), finalizePlan, executePlan,
   SO close + SO line short close (still also Approve), JWSO line short close
   (still also Approve), assignQc, moveQueueOp, reorderMachineQueue,
   recordToolReturn, returnInstruments, submitDesignForReview, the design task
   and issue comments. Reverse Close, every Cancel, every update/OrStage path,
   requestDocumentEdit and every delete stay as they were. Thirteen mixed or
   unclear gates (CAPA save, design status saves, release reservation, stock
   adjust, reschedule drag, make default ML BOM, outsource balance, …) stay on
   Edit until the owner rules on each.
5. **One lock (owner, standard ERP practice):** on the steps that moved, the
   hidden role guard in front of the matrix is removed, so the Access Control
   screen alone decides. Role guards elsewhere are untouched.
6. **Screens ask what the server asks:** every button, ⋯ item and link for a
   moved step reads `.advance` on the same form key. The Access Control screen
   gains an Advance column. Name per NAMING.md — `Process` was rejected because
   it already names QC Process Master, OSP Process, an NC reason and a BOM field.

### Alternatives considered

- **Move workers from L2 to L3** — rejected: L3 also lets them rewrite saved
  records, which is what L2 exists to prevent.
- **Re-label individual steps from Edit to Entry** — rejected: piecemeal, every
  new screen reopens it, and L4 stays locked out.
- **Keep the managers-only role lock on the Plan steps** — offered; the owner
  chose one visible lock. To keep an operator off Mark Planned / Create Job Card,
  tick "No advance" on SO/JWSO Planning for that person.

### Consequences

- Positive: L2 / L4 people finish the work they start with no extra ticks; what
  the Access Control screen shows is what the person gets.
- Rights widened on PROD at release, by tier: Production L2/L4 (Chetansinh,
  Maheshbhai, Mitul, Hardik, Karan, Tejas) gain Close / Short Close PRO and
  queue moves; QC L2/L4 (incl. Kiran, Karan, Shivani, Jayrajsinh, Sachin) gain
  Dispose / Close NC and Assign QC; Planning L2/L4 operators and managers gain
  Mark Planned / Create Job Card; Store L4 gains tool returns; Design L2/L4 gain
  submit-for-review and comments. SO / JWSO close still need Approve.
- Shipped as ONE push (contract + server + screens). A two-push split was
  planned and dropped on review: the server push alone grants Advance by tier
  while the screen has no "No advance" box to take it back, and production gets
  everything in one release anyway. Residual: for the few minutes while the
  server and the web deploy, saving a person's access from a new screen through
  the old server drops the Advance boxes — do not edit Access Control during a
  release.
- An Access Control tab opened before the release can drop an Advance tick on
  "Paste Access" or a tier change; it can never grant one.
- Not in scope, listed for later: 16 links that ask a different right from the
  page they open (e.g. "Create Invoice" with no check); Report NC / edit NC
  still refuse QC-only staff through the same role guard; the SO screens and
  the top-menu link wait for the live-updates session's claim to clear.
