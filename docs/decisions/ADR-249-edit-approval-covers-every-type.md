---
id: ADR-249
topic: 'Approvals'
subject: 'Edit approval covers every type'
rev: R1
status: Partly replaced
decided: 22-10-2026
replaces:
partly_replaces: ADR-202b
replaced_by:
partly_replaced_by: ADR-262, ADR-265
checked: '29-12-2026, live version 28f13d72: main/packages/shared/src/enums/document-edit-entity.ts:81; apps/api/src/modules/document-edits/service.ts:169; apps/api/src/modules/document-edits/service.ts:316; apps/api/src/modules/purchase-requests/service.ts:1248'
---

> **Partly replaced.** Some of the text below is old. The tabs per document type and the Masters picker became one Approvals list (265), and Purchase Request edits no longer go for approval (262).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-249: Edit-approval gaps, Step A — every staged type decidable, nothing dropped

**Date:** 2026-10-22
**Status:** Accepted (owner "approve", 2026-10-22)

### Context

Owner: "some documents do not come for approval — user edits, changes directly
applied." The gate (`approval_config.doc_edit_approval`) is ON on production.
Audit found four causes: (1) 17 of the 25 enrolled types were staged but had no
tab in Settings → Approvals, so nobody could see or decide them; (2) documents
past their "live" state (fully QC'd GRN / Party GRN, complete JC) save directly;
(3) screens with no approval at all (Route Card, Multi-level BOM, master Excel
"update", Reorder Level, CAPA, Design, Party Material, OSP Process); (4) fields
the form edits but the registry did not diff were silently discarded. Also the
a JWSO staged save lost a newly picked file.

### Decision (Step A — no business-rule change)

- Approvals tabs are built from the shared `DOCUMENT_EDIT_ENTITIES` +
  `DOCUMENT_EDIT_LABEL` (full Record — a new entity without a label fails the
  typecheck); the 12 masters share one "Masters" tab with a picker.
- Every field an edit form can change is an approvable box or is refused with a
  message — never dropped (PO line Due Date / remarks / Item Name, JC raw
  material, Plan DP/FO cost + vendor, BOM revision note; Production Order qty
  refused at staging as it is directly).
- Each `update<Doc>OrStage` reads its registry's live rule — one rule, no copy.
- No migration. The audit's "RLS limits approval to admin/manager" finding was
  wrong: the API connects as `postgres` with BYPASSRLS (ADR-035), so the 0191
  role policies never block the API; the Approve tick (`requireFormAccess`)
  already decides. The policies stay strict as the backstop for direct REST.
- Price boxes (Plan cost/rate, PO line rate, Machine hour rate) are masked in
  the Approvals list for a viewer who cannot see that page's prices.
- JWSO edit uploads a picked file on a staged save, like the SO edit.
- ONE locked load decides: `requestDocumentEdit` reads the gate, runs the
  registry's `loadForDiff` (writer lock order) and returns null when the document
  is not live, so the caller saves directly; the module's refusal checks run as a
  precheck under that same lock, after the version check. JC machine-change
  gates share `jobCardIsLive`.
- Prices (`document-edits/price-field.ts`: rate, dpCost, foRate, hourRate,
  estCost, outsourceCost; plus a JC added op with a cost) are blanked in the
  Approvals list for a viewer who cannot see that page's prices, and such an
  approver may reject but not approve them (the writers keep the stored price
  for a price-blind caller, so an approval would write nothing). History's own
  rule is unchanged.
- Fixed on the way: a price-blind user's direct Plan save no longer wipes Unit
  Cost / Rate.

### Step B (owner "start step b", 2026-10-23)

- Live = not deleted / not cancelled for GRN, Party GRN and Job Card, so header
  edits of a fully QC'd GRN / Party GRN and any edit of a Completed / Closed JC
  go for approval; staging prechecks refuse what the writer would (JC routing
  freeze + header guards moved into shared helpers). A machine change on a
  finished JC is refused while the gate is on.
- New entities RouteCard and MlBom (no migration — entity is text). Each stages
  header boxes plus ONE whole-routing / whole-lines box ("Operations",
  "BOM Lines") whose readable text is also the freshness check; ML-BOM
  "Default" is its own box. Approval replays through the real writers.
- A JC create / Plan execute bringing a different routing for an existing card
  proposes a Route Card edit (`requestDocumentEditInTx`, savepoint, no Edit
  tick needed — `proposedBySourceDoc`) and never fails the JC / Plan; the card
  stays until approved (`routeCardWriteBack.sentForApproval`).
- Excel "Update existing" (Item / Customer / Vendor / Operator, ML-BOM revise
  rows) stages one request per changed record (`Sent for approval`); the
  screen sends update sheets in chunks of 200 rows to stay inside the timeout.
- Store Reorder Level / Qty is an Item edit (one shared reorder check).
- Still direct by decision: Plan own-draft; CAPA, Design, Party Material, OSP
  Process (later).

Step B (owner decisions 1–2 as recommended: finished GRN / Party GRN / JC go for
approval; Route Card, Multi-level BOM, master Excel update and Reorder Level get
approval) follows separately. Plan own-draft direct save is kept (decision 3).

### Consequences

- Edits already staged with no tab become visible; any whose document changed
  since show as superseded on approval.
- SO edit still uploads a picked file at once while the field edit waits (a file
  is its own record); holding it until approval needs a held-files store — not built.
