---
id: ADR-147
topic: 'Quality'
subject: 'QC By list from Access Control'
rev: R1
status: Latest
decided: 06-09-2026
replaces:
partly_replaces: ADR-076
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/access-control/service.ts:314-450; apps/api/src/modules/incoming-qc/service.ts:481-490; apps/web/src/modules/qc-call-register/components/qc-call-inspect-form.tsx:162-169'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-147: "QC By" comes from Access Control, and an inspection links to the person — not just their name

**Date:** 2026-09-06
**Status:** Accepted

### Context

Two QC screens ask who did the inspection, and both got it wrong in a different way.

**Incoming QC** (`qc-call-rows.tsx`) took the inspector as free text. The service then wrote `goods_receipt_note_lines.qc_inspected_by = user.id` — **whoever pressed Submit** — alongside the typed name in `qc_inspected_by_text`. So the FK recorded the typist and the text recorded the inspector, and on a shop floor where a supervisor enters results for an inspector those are routinely two different people. The one column that could have linked an inspection to a person was pointing at someone else.

**QC Call Register** offered a `<datalist>` of **operator** names (legacy `db.operators`, HTML L4164). Operators are shop-floor machinists. It was the wrong list, and being a datalist it was advisory anyway — anything typed was accepted.

Meanwhile the user has already configured exactly who the QC people are, in Access Control, and said so: _"in access control qc entries to do. i already defined user. based on that."_

Three facts from the live database decided the shape:

- The API connects as `postgres` with `rolbypassrls = true`, so `user_access`'s admin-only read policy is documentation, not an obstacle (consistent with ADR-035). The **service-level gate** is the real control, so it had to be chosen deliberately rather than inherited.
- 24 active users, of whom **18** carry some QC grant — but 5 of those are **L1** people whose main department is Production, Design or Purchase.
- `users.role` cannot be the filter even though it has a `'qc'` value. It is derived as "the narrowest role covering everything they were given" (`roleForAccess`), so `kiran` at QC **L4** derives `manager` and would vanish from the list, while a QC L1 derives `viewer`.

### Decision

A new `GET /access-control/qc-users` returns the QC people as `{ id, name, email, tier, isQcDept, fullAccess }`, and every "QC By" field becomes the shared `<SearchableSelect>` over it.

**Who qualifies:** Quality tier **L2 or above**, plus Full Access accounts. **L1 is excluded on purpose** — L1 is view-only, so an L1 grant means "may look at Quality screens", not "may sign off an inspection". Offering an L1 account would name someone who cannot do the job. The legacy `true` tier value counts as L1 and is excluded with them. Ordering puts people whose MAIN department is Quality first, so the actual QC team is at the top and not buried under admins.

**The endpoint is readable by any authenticated user in the company, not admin-only.** A QC clerk doing an incoming inspection has to open this list; `requireAdminRole` would break the exact screen it exists for. It returns names and emails — which task assignment already exposes for every user — and deliberately never returns the permission maps.

**The inspection now links to the inspector.** `submitIncomingQcInputSchema` gains an optional `qcInspectedByUserId`, and the service writes `qc_inspected_by: input.qcInspectedByUserId ?? user.id`. The submitter stays traceable through `updated_by`, which is where that fact belonged all along.

**The NAME is still stored, and still stored as text.** `qc_inspected_by_text` keeps the snapshot taken on the day. A completed inspection is a record of who signed it off; it must not change when that person is renamed, moved between departments or removed. The FK says who it was; the text says what we recorded at the time, and they are allowed to diverge.

### Alternatives Considered

- **Filter on `users.role = 'qc'`** — rejected, and it is the tempting wrong answer. The role is derived narrowest-first, so it silently drops Quality leads who also write another department and silently includes nobody at L1. Verified against live rows before rejecting it.
- **Offer everyone with any QC tick, L1 included** — rejected: 18 of 24 accounts, most of them Production and Design people with read-only Quality access. A dropdown that lists three-quarters of the company is not a dropdown.
- **Make `qcInspectedByUserId` required** — rejected: an inspector who is not a system account, or an import, would then be unable to record a name at all. Optional keeps the old fallback and loses nothing, because the UI always sends it.
- **Replace `qc_inspected_by_text` with a join to `users`** — rejected for the same reason ADR-146 refused to FK `op_log.tpi_inspector`: a signed-off inspection must not be rewritten by a later edit to the person record.
- **Relax the RLS policy on `user_access` so the join is "legitimate"** — rejected: it would expose the whole permission matrix to every account to solve a problem that does not exist, since the connection bypasses RLS anyway. The narrow endpoint returning only names is the smaller surface.
- **Keep the operator list on QC Call Register** — rejected: operators are machinists. That list was wrong before this change and would still be wrong after it.

### Consequences

- Positive: `qc_inspected_by` finally means what its name says, so "everything Shivani passed this month" becomes answerable.
- Positive: one endpoint feeds both QC screens, so the two can no longer drift apart the way free text and a datalist did.
- Positive: the user maintains the list where they already maintain it — granting someone Quality L2 in Access Control puts them in the dropdown, with nothing else to configure.
- Negative: inspections recorded before this keep `qc_inspected_by` pointing at whoever submitted them. They are not retro-corrected; there is no honest way to work out who was meant.
- Negative: Full Access accounts appear in the list because they genuinely may do the work. They are flagged rather than hidden, but a company with several admins will see them among the QC staff.
- Negative: an inspector who is not a system account can no longer be typed in freely on these two screens. If that turns out to be a real case, the fix is a master like TPI Master (ADR-146), not a return to free text.
- Not changed here: the GRN screen's own QC path (`goods-receipt-notes/service.ts`) still stamps `qcInspectedBy: user.id` on its completed transition. It is a different screen with a different flow and was not in the user's ask; it is the natural next adopter.
- Verification: typecheck + lint (the api suite hits the shared prod DB, so it is not runnable here). No migration — both columns already existed.

## ADR-147a (amendment, 2026-09-06): the QC By list is "who was GRANTED QC entry", and Full Access counts

ADR-147 shipped with the rule "Quality tier L2 or above, plus Full Access accounts". The user's correction was that the dropdown still read as everybody: _"currently qc by filed dropdown shows all qc person. show names who has qc rights to entry."_

**The rule is now: was this person GRANTED `entry` on a QC entry form** — `qc_submit` (QC Call Register) or `qc_incoming` (Incoming QC) — asked through the app's own `effectiveFormPerms` rather than re-derived from tiers. Deliberately not every qc-department form: entry on QC Process Master or TPI Master means "may maintain a lookup list", not "may inspect".

Asking the real permission function fixes three things the tier comparison got wrong, and two of them were silent:

- a **per-form grant** counts — someone given explicit entry on QC Call Register with no Quality tier was invisible before, and is a QC user;
- a **per-page "No create"** switch now takes someone back off the list — before, an admin who had explicitly removed a person's QC entry rights was still offering them as an inspector;
- **L1 falls out on its own**, because the L1 tier grants no entry. The old min-tier constant is subsumed rather than removed.

**Full Access accounts stay on the list.** An intermediate version excluded them — of the 13 names offered, four were Super Admins (`dummy`, `japan`, `Jinal`, `Vinay N Makwana`), three with no QC tier at all and one at L1, present only because Full Access short-circuits every permission check. The user rejected that exclusion directly: _"but they have full access. they can do any entries."_ That is correct, and it is the deciding argument — those accounts genuinely may record a QC entry, so a list of who may do it that omits them would be describing something untrue. Refusing them would also have meant an admin could not be recorded as the inspector on work they really did.

**Ordering carries the distinction instead of the filter.** Three bands, then by name inside each:

1. the QC team — Quality is their MAIN department;
2. granted QC entry — a Quality tier or a per-form grant says so;
3. everyone else — Full Access accounts who merely may.

So the dropdown opens on the people whose job this is, and the admins are present but last. The UI already labels a Full Access account as such in its row, so nobody reads one as QC staff.

**The tiers are not a ladder, and that is why the old rule was wrong.** `ACCESS_TIERS` reads:

| Tier | Label             | view | entry | edit | approve |
| ---- | ----------------- | ---- | ----- | ---- | ------- |
| L1   | Viewer            | ✓    | ✗     | ✗    | ✗       |
| L2   | Data Entry        | ✓    | **✓** | ✗    | ✗       |
| L3   | Editor / Executor | ✓    | **✓** | ✓    | ✗       |
| L4   | **Approver**      | ✓    | **✗** | ✗    | ✓       |
| L5   | Department Admin  | ✓    | **✓** | ✓    | ✓       |

**L4 ranks above L3 but grants less** — it is a sign-off role with no data entry at all. Any rule of the form "tier index ≥ L2" therefore lets an Approver through, which is exactly what shipped in `1bfcaed`. `kiran` (Quality L4) is in the live dropdown today and should never have been: they may approve an inspection, not record one. The user caught it — _"this person has qc right to approve only. what about entry. does he have?"_ — and they were right.

Net effect on live data: **13 names become 12**, the one removed being the L4 Approver. All four Full Access accounts stay, sorted last. This is the case that makes the amendment worth shipping: the reordering is cosmetic, but asking the real permission table instead of comparing tier numbers is a correctness fix, and it will keep being one every time a new tier is added with a non-monotonic permission set.
