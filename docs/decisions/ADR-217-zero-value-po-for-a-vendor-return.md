---
id: ADR-217
topic: 'Outsourcing (OSP)'
subject: 'Zero-value PO for a vendor return'
rev: R4
status: Partly replaced
decided: 06-10-2026
replaces:
partly_replaces: ADR-138, ADR-139, ADR-161, ADR-162, ADR-163, ADR-211
replaced_by:
partly_replaced_by: ADR-368
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/nc-register/cascades.ts:775-812, 1050-1082; apps/api/src/modules/nc-register/create-nc-dc.ts:62-76; apps/api/src/modules/jw-dc/service.ts:1024; apps/web/src/modules/goods-receipt-notes/components/grn-against-dc-form.tsx:18, 86; packages/shared/src/schemas/purchase-order.ts:371'
---

> **Partly replaced.** Some of the text below is old. The main rule, a new zero-value job work PO for each vendor return, was withdrawn. The other parts stay.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-217: A return to vendor is an ordinary job-work order that happens to cost nothing

**Date:** 2026-10-06
**Status:** Accepted (owner: "in case of return to vendor nc generated. create 0 value jwpo by
default … then follow regular osp procedure with nc reference … when grn user select any
nc/jwpo/jwdc show relative document auto", then "covers its fixed")

### Context

A return to vendor runs on a private track beside normal outsourcing, and the cost of that shows in
the data. Traced on live production rows:

| Document                          | Purchase Order     | its `po_code_text` holds |
| --------------------------------- | ------------------ | ------------------------ |
| `IN-DC-00001/R1` (normal OSP)     | `IN-JWPO-00002/R1` | `IN-JWPO-00002/R1`       |
| `IN-DC-00003/R1` (normal OSP)     | `IN-JWPO-00001/R1` | `IN-JWPO-00001/R1`       |
| **`IN-DC-00002/R1` (the return)** | **none**           | **`NC-00001`**           |
| **`IN-GRN-00002` (the return)**   | **none**           | **`NC-00001`**           |

The return is the only material movement in the system with no purchase order, and two documents
compensate by writing the non-conformance number into a column named "PO code". `createNcDc` says so
in its own comment: _"There is no purchase order behind this challan: po_code_text carries the NC
code."_ Any report that totals by PO, or reads that column as a PO number, is wrong for every return.

Three further findings from the trace:

- **Dispositioning an NC `return_to_vendor` creates nothing at all.** It writes four columns and
  returns. A person must remember to raise the challan.
- **The GRN screen already has the three sources the owner asked for** — Against PO / Against JW PO
  / DC / Against NC — but they hide each other on purpose
  (`grn-against-dc-form.tsx` drops every `ncId !== null` row; the NC tab shows no PO number), so no
  user can start from the number they happen to know.
- **A zero value is already legal everywhere.** `purchase_order_lines.rate` is `NOT NULL DEFAULT 0`,
  no CHECK forbids it, and the normal OSP path already produces zero-value job-work POs from an
  auto-raised PR with `estCost: 0`.

### Decision

**1. The return gets a real order.** Choosing `return_to_vendor` creates, in the same transaction, a
**zero-value job-work purchase order** to the source vendor for the rejected quantity, marked against
the NC. The challan and the replacement GRN then hang off that order like every other OSP movement,
and `po_code_text` carries a PO code again.

**2. A PO line may be raised against a non-conformance as well as a purchase request.** ADR-138 says
a PO is always raised against a PR; `createPurchaseOrderInputSchema` enforces it
(`lines.some(l => l.sourcePrId)`). That rule exists so no purchase order appears without a documented
reason behind it, and **an NC is a stronger document than a system-raised PR nobody reviewed** — it
has an inspector, a quantity, a reason and a vendor. The rule's intent stands; its list of acceptable
reasons grows by one.

_Rejected:_ auto-raising a zero-value PR alongside the order to satisfy the rule literally. It was
the first proposal and it is wrong: it files a purchase request for something nobody is buying into
the buyer's queue, once per rejection, and the buyer spends the day rejecting paperwork for returns.

**3. The source challan is asked for, never guessed.** An NC raised at the machine can be traced to
the PO line but not to the challan the pieces left on. **There is no piece, lot or batch tracking in
this system** (`lot_no` is `so_milestones`, i.e. SO delivery lots), so which challan a specific
rejected piece came back on is not merely unexposed — it was never recorded, and no query can
recover it. The only honest source is the person who packed it: when the PO line has more than one
outward challan, the disposition screen asks which one; with exactly one candidate it fills itself;
with none it stays blank.

**4. The receiving screen reveals the chain from whichever end.** The GRN tabs stop hiding each
other: a return challan is listed on the JW PO / DC tab under its own label and is findable by its
NC number, its challan number or the words "return to vendor", and the Against NC tab states the
`Source PO No.` and `Source GRN No.` behind the rejection.

_The shipped `jwpo-dc-rtv-picker.tsx` is NOT reused here, and it cannot be._ It is fed by
`queryRtvCandidates`, whose predicate requires `nc.delivery_challan_id IS NULL`
(`lib/rtv-predicates.ts`) — NCs still WAITING for a challan. The receiving screen handles the exact
complement: NCs whose challan already exists and is issued. The two populations are disjoint, so
reusing that picker would have listed NCs with nothing to receive behind a Select button that could
not work. This was planned as a reuse and the plan was wrong.

For the same reason **`Sent on DC No.` is not shown yet**: no endpoint carries it for an NC that
already has its challan. `Source GRN No.` is the nearest true fact and one hop short of it. The real
field needs `sourceDeliveryChallanId` / `sourceDeliveryChallanCode` on `ncRegisterSchema` and a join
in `resolveNcSource` — phase 2, not smuggled into phase 1.

**5. The second outward route gets the same guard.** `createJwDcOutward` (the store's own JW DC
screen) never calls `assertNoRtvPending`, which ADR-211 recorded as "not covered". It is covered now.

**6. History is NOT rewritten — reversed after looking at the actual row.** The plan said
`NC-00001` and its two documents would be backfilled onto the new shape. On inspection that is the
wrong call:

- The deviation is **closed**. The replacement came back on `IN-GRN-00002`, passed inspection, and
  the chain settled. Backfilling means **creating a purchase order that never existed**, then
  immediately closing it, and repointing two settled documents at it. Dated today it is a lie about
  when it happened; dated back it is a fabricated document in a closed chain. Neither is a record.
- Nothing is broken by leaving it. The gap was never in the DATA — it was in the code's ability to
  read both shapes, and that is what phases 1 and 2 fixed. `IN-DC-00002/R1` and `IN-GRN-00002` now
  render correctly on every screen: the GRN list resolves `NC-00001` from `nc_id`, the list search
  and the column filter both reach it, the JW PO / DC tab lists the challan and explains the missing
  order, and the DC list already showed `COALESCE(nc.code, po_code_text)`.
- A pre-ADR-217 return genuinely HAD no purchase order. The documents are a faithful record of what
  the process was at the time. Making them pretend otherwise destroys the only evidence that the
  process changed.

So: one historical return reads differently from every future one, **because it was different**.
The code reads both shapes and will for a long time — phases 1 and 2 both carry that path
deliberately, and it is covered by the regression tests, not by an edit to closed documents.

### Migration 0200 — three nullable columns, nothing rewritten

_(Renumbered from 0199, which a parallel session took for the store-issue change on the same
day. Check `git ls-tree origin/test apps/api/src/db/migrations/` before claiming a number.)_
| Column | References | Why |
|---|---|---|
| `nc_register.replacement_po_id` | `purchase_orders` | the order this return raised |
| `nc_register.source_delivery_challan_id` | `delivery_challans` | which challan the pieces went out on |
| `purchase_order_lines.source_nc_id` | `nc_register` | "I exist because of this rejection" |

Named for the existing `source_*` convention (`source_pr_id`, `source_jc_op_id`,
`source_so_line_id`). A partial unique index on `replacement_po_id` makes the auto-create idempotent.

### Consequences

- **The special case disappears.** Once a return has an order behind it, the receiving tabs no longer
  need to hide each other, reports that total by purchase order stop having a blind spot, and a
  field named "PO code" stops holding something that is not one.
- **§20 is now in scope**, because this adds a write path. The replacement PO is created only inside
  `disposeNcCascade`, inside the `FOR UPDATE` lock that function already takes on the NC row (§20.1
  one writer, §20.3 limit checked inside the writing transaction). `replacement_po_id` must be null
  before one is created. The guard is that lock plus `setPendingNc`'s `WHERE status = 'pending'`;
  the partial unique index only stops two deviations naming ONE order, a different mistake, and
  cannot catch a second order for one deviation.
- **No approval step on the replacement order.** There is no money in it, so an approval gate is
  ceremony. Stated as a decision rather than an omission.
- The rate stays editable: a vendor who charges for the rework can be priced without a second
  document.
- Shipped in five phases, safest first, each verified on TEST on its own: (1) the receiving-screen
  cross-reveal, which needs no migration at all; (2) the migration, the PO-rule change and the
  auto-order; (3) the source-challan capture; (4) the second route's guard; (5) the backfill.

- **Known limit, and the first explanation of it was wrong.** `nc_register.source_delivery_challan_id`
  is a foreign key to `delivery_challans`, so pieces that left on a **JW DC Outward** (a different
  table) cannot be recorded as a source challan — the picker simply finds nothing and the field does
  not appear. The first write-up said this "does not bite because that screen refuses job-card
  lines". That is backwards: the population reachable through the GRN hop is exactly the
  no-job-card bought-material population the JW DC screen serves, so it bites precisely there. It
  costs no data and blocks nothing — the field is absent rather than wrong — but the reason stands
  corrected, and widening it means a second column or a polymorphic link, which is its own decision.
