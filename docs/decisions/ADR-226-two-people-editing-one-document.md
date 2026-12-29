---
id: ADR-226
topic: 'Saving safely'
subject: 'Two people editing one document'
rev: R1
status: Partly replaced
decided: 08-10-2026
replaces:
partly_replaces: ADR-004
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/lib/save-with-merge.ts:32; apps/api/src/lib/edit-conflict.ts:55; apps/api/src/db/migrations/0207_identity_in_the_token.sql:28'
---

> **Partly replaced.** Some of the text below is old. The text says the "someone else just changed this" warning does not work. That was fixed when the company was put in the login token (ADR-228, migration 0207; that record is not in this list).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-226: An edit sends back only what it changed, and a clash is merged and announced — not silently applied

**Date:** 2026-10-08 · **Status:** Accepted · **Amends ADR-004** · **Finishes CLAUDE.md §20.4**

### Context

§20.4 has described this fix since it was written, including its own example of the bug:

> _"you change a line's qty to 60 while Jinal changes its Rev to C; your save wipes his Rev and
> nobody is told."_

It was never finished. The audit found:

- **THIRTEEN edit screens had no version check at all** — GRN, Job Card, Delivery Challan, Customer
  Dispatch, NC Register, Users, Access Control, Saved Report, Machine, Operator, QC Process, TPI
  Inspector, Cost Centre. (That list has always had thirteen names in it; "twelve" appeared in this
  record, in two code comments and in a commit message, because I counted the list once and then
  quoted the number instead of the list. Purchase Order was also wrongly called missing in the first
  sweep — its guard lives in its shared form component, not its route — and it gained only the
  `updated_at` stamp here.)
- **Delivery Challan and Customer Dispatch were worse than unchecked.** DC _sent_ a token, so it
  looked protected — but read it at SAVE time, not at open time, which `use-opened-version.ts`'s own
  header says "silently defeats the check". And neither service read the token on the live path at
  all; the only reader was the staging branch, and that gate ships off.
- **Every screen sent its WHOLE record.** Forty fields, thirty-nine untouched. That is the actual
  mechanism: saving pushed a photograph of the document as it looked when the screen opened back
  over everything that had changed since.
- **§20.4's per-line clause was unimplemented.** No line carried its own version; the header token
  refused both editors or neither.
- **Nothing on the browser read the error code.** All 31 save screens did
  `setSubmitError(e.message)`. No reload affordance, no retry, no merge, and the message named
  nobody — though §20.4 asks for "changed by <name> at <time>".
- **Sign-out cleared the preferences cache only**, and never reloaded, so every document the
  previous person opened survived in the tab on a shared PC.

### Decision

**An edit sends only the fields whose value differs from what the screen loaded.** Every service
already writes only the keys it is given (`if (input.x !== undefined)`), so two people editing
different fields of one record now both survive without anything being asked of either.

**When the server still refuses, the browser merges rather than failing at the user.** It re-reads,
retries the same narrow payload against the fresh row ONCE, and shows a brief notice. No button, no
manual refresh, nothing retyped. One retry, never a loop — a second conflict means a real fight over
one record and hiding it would be wrong.

(The owner asked for "a 3 second msg"; the merge notice is 3s, the clash notice 6s because it carries
a number worth reading, and the doorbell 4s. `Toast.tsx`'s existing defaults, not new values. This
record and several comments said "3-second" throughout, which was true of one of the three.)

**A same-field clash is detected in the BROWSER, not the server** — only the browser holds both what
the screen loaded and what is stored now. The user's value wins (they saved second, deliberately)
and the orange notice names the value it replaced, because §20.4's complaint is "nobody is told".

**The warning while you are typing DOES NOT WORK, and this is the most important thing in this
record.** The owner chose "instant, not polled" after being shown both costs, and I told them it was
one migration away. It is not, and it cannot work as built.

Supabase Realtime evaluates RLS with the **browser's** access token. Every published table's SELECT
policy is `USING (company_id = current_company_id())`, and `current_company_id()` reads
`request.jwt.claims->>'company_id'` — a claim the **API synthesizes per request**
(`with-user-context.ts`) and the browser's token does not carry. So `current_company_id()` is NULL,
`company_id = NULL` is never true, and a subscriber receives **zero rows**. `changedByOther` stays
false on all thirteen screens and the notice never appears.

The repo already said so, months before this change — `0041_phase8_qc_docs_company_rls.sql`: _"The
Supabase access token used for direct browser->Storage calls does NOT carry a company_id claim …
so current_company_id() is NULL in the Storage context."_ Verified against the live TEST database:
all thirteen tables carry exactly that predicate. I published the tables without checking whether
anything could read them.

It also means the "Op Entry has never worked" finding below is only half the story. The empty
publication was one cause; this is the other, and it would have been enough on its own.

**It degrades safely, which is why this shipped anyway:** the save-time version check is the real
guard, it is server-side, and it is unaffected. The doorbell is built, wired and silent. The three
ways to switch it on, for the owner to choose:

1. **Add `company_id` to the access token** (a Supabase custom access token hook). The proper fix;
   it would also retire the `current_auth_company_id()` workaround Storage needs. But it changes
   every RLS evaluation in the system — its own change, its own review.
2. **Point those tables' SELECT policies at `current_auth_company_id()`** — the SECURITY DEFINER
   function that derives the company from `public.users` by `sub`, which already exists for
   exactly this reason (ADR-033). Smaller blast radius, thirteen policy changes, a per-row lookup.
3. **Accept a 60-second poll** — what was originally recommended and overruled. Zero new risk, and
   up to a minute late.

**Nothing in the code claims it works.** `use-record-watch.ts`'s header states the precondition and
that the hook is inert until it is met.

**ONE value-equality rule** (`packages/shared/lib/value-equal.ts`), lifted out of `audit-trail.ts`
where it was private. The browser needs the identical test; two copies would let it call something a
change that the server does not.

**Three places REFUSE rather than merge, deliberately:**

1. **Access Control.** `departments` and `forms` are single JSONB columns replaced wholesale.
   Merging two admins' partial matrices could produce a permission set **neither of them approved** —
   the one domain where that is unacceptable. The browser's `clearDeptForms` also deliberately wipes
   a department's per-page overrides when its tier changes; a field-level diff would silently stop
   doing that. The owner accepted that the second admin re-applies their change.
2. **Job Card operations.** An operation's step number IS its index in the array
   (`updateJobCardTx` parks kept ops at `op_seq + 100000` and renumbers from the position), so a
   partial ops array cannot express a reorder. And `ops` carries `.default([])`, which makes an
   ABSENT key indistinguishable from "delete every operation" — so making it optional would have
   turned "I only changed the due date" into a wiped routing. Job Card _header_ fields merge.
3. **Saved Report's `spec`** is one JSONB blob. It is one field to the diff; merging a name while
   someone else rebuilt the canvas buys nothing worth having.

### ADR-004 amended

ADR-004 allowed Realtime only on Op Entry, the Live Operations Board, Machine Status and Task
Allocation, on the arithmetic _"100 users x 5 tabs = 500 connections x ~50 KB"_. **That arithmetic
was about Realtime on every screen.** Here a subscription exists only while one of a dozen EDIT
forms is open, filtered to a single row by id. With ~23 logins that is a handful of sockets at a
time. Migration 0202 publishes the twelve document tables.

**And ADR-004 was moot anyway: the `supabase_realtime` publication was EMPTY.** Not one table,
including `op_log` and `running_ops`, which `modules/op-entry` subscribes to. Those subscriptions
have never delivered a single event — the "30s polling fallback alongside Realtime" beside them has
been doing all the work since they were written. 0202 publishes those two as well, so Op Entry
finally works as designed.

### Rejected

- **Refusing everywhere instead of merging.** The trace argued refuse is _better_ on the small
  masters, since the realistic clash on a 3-field record is two people disagreeing about the SAME
  field, and merging hides a disagreement. The notice is how the disagreement is shown, and one
  behaviour across the app beats two.
- **Pessimistic locking / a "who is editing this" presence indicator.** Not asked for, and it trades
  a rare silent overwrite for a commonly blocked screen.
- **Per-line version tokens** (§20.4's literal "compare per line"). Not built: sending only changed
  fields already lets two people on different lines both succeed, which is the outcome that clause
  wanted. A real per-line token is a schema change for a case this already covers.

### Found along the way, each a bug in its own right

- **`job_cards` has a `BEFORE UPDATE` trigger writing `now()` — microseconds.** The token a form
  sends has been through a JS `Date` and carries milliseconds. A plain `WHERE updated_at = $token`
  **would have refused every single Job Card save.** The conditional UPDATE truncates both sides to
  milliseconds; anyone copying that shape must copy the `date_trunc` with it.
- **THREE screens re-seeded themselves from the LIVE record**, so anyone else's save threw away what
  the user was typing — silently, with no save involved and nothing on screen. Plan edit (a
  `useMemo` keyed on `plan?.updatedAt`), Users edit (react-hook-form's reactive `values` option),
  and **Access Control** (both seed effects keyed on `[data]` / `[userDetail]`, so a background
  refetch that picked up another admin's save wiped the tiers and per-page ticks this admin had
  set). All three now seed once, from the version the form opened with; Access Control keeps ONE
  deliberate re-seed, in its refusal branch, where reloading is the point.

  Worth recording how the third was found: a `grep` for the one shape I knew — a memo or a key on a
  live `updatedAt` — reported "no third", and I wrote that down as fact. Access Control's instance
  keys on the whole query result rather than on its version, so it never matched the pattern. The
  sweep was for a SPELLING, not for the fault; it was found later by someone reading that screen for
  another reason. A grep is evidence about a pattern, never about a class of bug.

- **Saved Report could lose an update with ONE user**: it re-read without a lock and rewrote all
  five columns as `input.x ?? existing.x`.
- **Renaming a Purchase Order rewrites that PO number onto every GRN and challan and did not stamp
  `updated_at`**, so the guard was blind to it. It now stamps both columns, and the editor is told
  the renamer's name — which is the truth.
- **The Machine form invented a `0` for an empty number box** (`z.coerce.number()` on `''`), so a
  machine with no Hour Rate reported a change nobody made — and had been silently writing 0 over the
  null on every save long before this change. Blank now sends nothing.
- **`ui/feedback/Toast.tsx` was fully built and mounted nowhere** outside `/__ui-kit` — a 3000 ms
  auto-dismiss and a close X that `useToast()` threw on, so two places carried local copies. Mounted
  once in the shell, outside `#content` so it cannot scroll away.
- **The naming register listed the machine hours field as `hoursPerShift`**; the code has always
  said `capacityPerShift`. Corrected, plus 23 master-field rows that had no row at all.

### Consequences

- **A visible behaviour change on the shop floor:** completing a Job Card's last operation closes
  the card, so a planner with that JC's edit screen open across a completion is now refused and told
  which operator did it. That is §20.4 working, but people will meet it.
- **Sign-out now reloads the page.** The only prior precedent for a hard navigation is the error
  boundary's recovery button; sign-out is the other place it is right, because `queryClient.clear()`
  alone would still leave the open-pages tab bar (the last person's screen names), their starred
  reports, the open nav menu and every table's sort and filter state.
- **Clearing a field now actually clears it** on User Name, User Phone, QC Process Description and
  Cost Centre Description. Blanking any of them used to do nothing at all; leaving it that way would
  have made the new "Nothing changed" message a lie.
- **An edit that changes nothing is refused on DC and Dispatch.** Both renumber themselves
  (`/R2`, `/R3`) and re-post downstream quantities on every save, so an empty save churned the
  document for no reason.

### Deliberately NOT done

- **No concurrency test exists, and none can be written here.** §20 requires every such fix to ship
  with a test that fires two requests at once. The API suite's global setup DELETES from the
  PRODUCTION database, so it is banned for this session and for every agent. The browser checks are
  the only verification this will ever get. **A standing gap, not an oversight.**
- **Access Control for a person with no `user_access` row yet.** Nothing to lock and nothing to
  compare, so two admins configuring the same fresh account still race, and the second gets a raw
  unique-index error rather than a readable 409. Pre-existing; out of scope.
- **Making "no Hour Rate" expressible.** `updateMachineInputSchema` has those fields `.optional()`
  and not `.nullable()`, and `z.coerce.number()` would turn an explicit null into 0 regardless. So
  clearing a rate that has a value is now a no-op rather than writing 0. Both behaviours are wrong;
  the new one does not change data without being asked. Fixing it properly is a contract decision.
- **Three of the GRN's per-line QC figures still travel as photographs.** Six of the seven read-only
  QC fields stopped being sent; `qcStatus`, `qcAcceptedQty` and `qcRejectedQty` could not, because
  all three carry a `.default()` in `goodsReceiptNoteLineInputSchema` — so OMITTING them is
  indistinguishable from SETTING them to "nothing inspected", and the service's completed-line guard
  (`if (u.data.qcStatus !== u.prev.qcStatus) throw …`) would then have made **every GRN with an
  inspected line stop saving.** Finishing it means making those three `.optional()`, relaxing the
  `accepted + rejected <= received` refine to skip when either is absent, and guarding the two
  service comparisons with `!== undefined` — a contract AND backend change together, so it is its
  own piece of work.

  **The consequence to know about:** if someone completes QC on a line while a GRN edit form is
  open, that form's save carries the stale QC status, and the GRN retry re-sends the lines as they
  stood when the screen opened rather than rebuilding them on the fresh row (GRN lines can be added
  and removed, so there is no safe base to re-apply onto). The completed-line guard then refuses it
  with _"QC is Completed, so this line cannot be edited"_ — safe, but a confusing message for what
  is really a conflict. Delivery Challan and Customer Dispatch DO rebuild per line, because their
  line set is fixed.

- **The boolean wording in a same-field clash** reads "Status is yes — Mehul had put no". Correct,
  inelegant, and on a rare path. The same applies to a lines-or-routing clash, where the notice
  prints the whole digest on both sides: true and readable, but long on a big document. Both want a
  per-screen value formatter, which is a signature change to a shared file and should be its own
  decision.
- **`Description` vs `Remarks` on masters** — the same fact under two names. Registered as-is and
  raised as NAMING.md C-15 rather than silently blessed; picking one changes a visible label.
