---
id: ADR-144
topic: 'Delivery Challan and GRN'
subject: 'Challan shows Can send now'
rev: R0
status: Latest
decided: 06-09-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/delivery-challans/routes.ts:59; apps/api/src/modules/delivery-challans/service.ts:842-894; apps/api/src/modules/delivery-challans/cascades.ts:120-291; apps/web/src/modules/delivery-challans/routes/create.tsx:333-369'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-144: The OSP challan says how many pieces may go out while the qty is being typed, not after Save

**Date:** 2026-09-06
**Status:** Accepted

### Context

Raising an outward OSP challan (`/delivery-challans/new`) capped its "Send Now"
box at the PO line quantity. That is not the number that governs. What may
actually leave the factory is what ADR-078 / ADR-081 enforce at write time:

    sendable = upstream cleared − finished in-house here − already with the vendor

…further capped, on a gated JWSO job card, by the client material issued
(ADR-103), and separately by what earlier challans already shipped on the line.

So the form accepted 5 pcs against a PO line of 71, the user pressed Save, and
met a red banner: "Cannot outsource 5 pcs — only 1 available on this operation
(upstream cleared 11, done in-house 0, already sent 10)." Correct, and useless
at that moment — the form had invited the number it then refused. Live data at
the time of writing: IN-PO-00005 / ITM-001, PO qty 71, of which exactly 1 pc
could go out.

### Decision

Ask the same question before the first keystroke.

1. `applyOutwardToJcOp`'s arithmetic moved into `loadOutwardSendable(tx,
companyId, poLineId)` in `delivery-challans/cascades.ts`, plus
   `outwardCapRefusal` / `jobWorkUnlinkedRefusal` for the wording. The guard
   now calls the helper instead of computing inline — the behaviour at Save is
   byte-for-byte what it was.
2. New read-only endpoint `GET /delivery-challans/sendable/:poId`
   (`service.getSendableForPo`, gated on `ospdc_create` **view**) returns, per
   PO line, `maxSendNow` + a plain-English `limitReason` + `limitKind`
   (`po_qty` | `po_balance` | `operation` | `material` | `not_linked`).
3. The create form shows "Can send now: N" under every qty box — amber when the
   shop floor allows less than the PO line — and, the moment a larger number is
   typed, a full-width sentence under that row saying what will be taken and
   why. Save stays disabled while any such warning is showing.
4. The unrelated over-ship refusal on the same screen ("PO line
   `<uuid>` has N pcs remaining") now names the line number and item code.

The cap is computed server-side and phrased server-side. The form renders a
sentence it did not write, so the two can never disagree about the same limit.

### Alternatives Considered

- **Client-side check against `v_osp_wip.ready_to_send_qty`** (ADR-141) —
  rejected: that view deliberately omits the client-material gate and covers
  only `op_type='outsource'` rows, so it can offer a quantity the challan then
  refuses. It is a planning indicator; the write path is the authority.
- **Just soften the save-time message** — rejected: the complaint is the
  timing, not the words. Being told after the fact that the form misled you is
  not an improvement on being told politely.
- **Clamp the input to the maximum** (what the older JW-DC outward modal does)
  — rejected: silently rewriting a typed number teaches nothing. The user asked
  for 5 because they believed 5 were there; they need to know where the other 4
  went, not watch the digit change.

### Consequences

- Positive: the impossible quantity is now unreachable from the form, and the
  reason arrives with the allowance rather than after a round trip.
- Positive: one arithmetic, two callers. A future change to the sending rules
  updates the form's warning automatically.
- Negative: one extra request when the form opens, and it is never cached
  (`staleTime: 0`) — a stale allowance would green-light a qty that has since
  gone to someone else, which is worse than showing none.
- Negative: the preview cannot be authoritative. Between the read and the Save
  another challan may consume the balance, so the server guard stays exactly
  where it was and can still refuse.
- Not changed here, deliberately: the older JW-DC outward modal
  (`jw-dc/routes/list.tsx` → `POST /jw-dc/outward`) computes `available` as
  PO qty − already sent and **never calls the ADR-078 guard at all**, so it can
  still send more than the shop floor has cleared. That is a write-path hole,
  not a message problem, and needs its own decision.
- Verification: `pnpm -r typecheck` + eslint + prettier. The api suite is not
  runnable here (it seeds and deletes on the shared prod DB).
