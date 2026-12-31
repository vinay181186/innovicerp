---
id: ADR-137
topic: 'Access rights'
subject: 'Role hidden, admin change confirmed'
rev: R3
status: Partly replaced
decided: 20-08-2026
replaces:
partly_replaces: ADR-135, ADR-136
replaced_by:
partly_replaced_by: ADR-232
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/access-control/service.ts:668-694; apps/web/src/modules/access-control/components/access-list-columns.tsx:20-35,185-190; apps/api/src/lib/access.ts:9-14'
---

> **Partly replaced.** Some of the text below is old. The warning "still enforced as <role>" has lost its meaning, because since ADR-232 the role refuses no save.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-137: The derived role leaves the list rows; demoting an admin needs saying so

**Date:** 2026-08-20
**Status:** Accepted

### Context

ADR-136 derived `users.role` from the access and printed it on every list row as _"saved as manager"_, so a refusal would stay explainable. Reading it back on the real screens, two problems:

**It was confusing.** A row showing **Department: Design** and **saved as manager** reads as two answers to one question. The label also said the wrong thing — "saved as" sounds like the outcome of a save; it means "this is the word the server checks".

**It could be silently stale.** The label reads `users.role`, which only changes when someone presses Save Access. Of seven production users, two had never been saved: `haresh.innovic@gmail.com` showed no departments while the server still enforced `manager`, and `it.innovic@gmail.com` showed no departments while still enforcing `admin`. Nothing said so.

Auditing that turned up a worse thing. An admin with **no access row** loads an EMPTY Configure box. Pressing Save without touching anything derives them to `viewer` and locks them out, with no undo. The ADR-136 guard only fired for `userId === user.id`, so one admin could do this to another in one click, unwarned.

### Decision

**1. The derived role comes off both list rows.** It lives in the Configure box, relabelled **"System role"**, and on the user Edit page — the two screens where you are deciding or investigating. The lists answer "who is in which department?" and nothing else.

**2. Silent when right, loud when wrong.** `userAccessListItem` now carries `derivedRole` beside the stored `role`. When they disagree the row shows an amber line — _"still enforced as manager — open Configure and Save to apply"_. Suppressed for admins, who bypass the matrix so the comparison is meaningless.

**3. Demoting an admin requires explicit intent.** `saveUserAccessInput` gains `confirmAdminChange`. Demoting _yourself_ stays refused outright — if it is wrong there is nobody left to reverse it. Demoting _someone else_ is refused **once**, with the reason and the resulting role named; the modal turns that refusal into a question and resends with the flag if the admin confirms.

**4. The "can see nothing" line is corrected for admins** — they bypass the matrix, so an admin with no departments is told exactly that instead of being described as locked out.

### Alternatives Considered

- **Keep the role on the rows under a better name ("System role", "Enforced as")** — rejected. Any second word next to Department competes with it. It is only needed when configuring or debugging, and both happen elsewhere.
- **Auto-correct stale roles on read** — rejected. A read path that silently rewrites `users.role` would change what people can do without anyone pressing anything, and would hide the very drift the amber line makes visible.
- **Refuse admin demotion outright** — rejected. It would leave no way to demote an admin at all.
- **Send `confirmAdminChange: true` whenever the modal notices the case** — rejected. Pre-confirming is not confirming; the server refuses first and the human answers.

### Consequences

- **Positive:** the lists read as one idea per column; the technical word appears only where it is being decided.
- **Positive:** the two stale accounts are now visibly stale rather than quietly wrong.
- **Positive:** the three-admins-to-two accident is closed in both directions.
- **Negative:** the stale warning only clears when an admin opens the box and saves — the drift is surfaced, not repaired.
- **No migration.** `derivedRole` is computed per request; `confirmAdminChange` is input-only.
