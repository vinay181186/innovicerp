# erp-module-auditor — legacy parity rules not yet in CLAUDE.md

These rules exist only here today. Owner decision pending: move into CLAUDE.md (or a parity
section there), then delete them here so every agent gets them from one place.

## The legacy file is the functional specification
- File: `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` (~29,300 lines). READ-ONLY. Its name is newer than the one CLAUDE.md §1 gives — it is the right file; do not "correct" it.
- It holds the whole business logic (`calcEngine()` and derived fields, computed client-side), the whole validation (`toast(…,'err')` rejections, `if(!…)` guards, `confirm()` gates) and the whole workflow (`.status=` transitions). Persistence is Firestore (`db.*`); there is no SQL and no REST API in it.
- So a gap that "needs a business rule" almost always has the rule in legacy already (a save handler, a guard, a status cascade). Recover it and TRANSLATE it into service + Postgres + Zod + hook. Never copy Firestore, never compute in React, never ask the owner for a decision legacy already made.
- Functional parity, not UI parity: a page that looks identical but misses legacy's calculation, validation or cascade is NOT matched.

## Sources
- New ERP: `apps/web/src/modules/<module>/`, `apps/api/src/modules/<module>/`, `packages/shared/src/schemas/`.
- `docs/page-registry.yaml` — one entry per page; a hypothesis, not an answer (grep your page).
- `docs/ISSUES.md` — check before reporting a finding as new; cite the ISSUE id.
- `.claude/skills/refactor-page-to-legacy.md` — read its "SETTLED — do NOT re-raise" section before dispatching.

## Recover the legacy behaviour (before calling anything blocked)
1. Find every page of the module from the router and sidebar regions of the legacy file; read each `render*` function in full and the handlers it calls.
2. Grep the module's `render*`, `add*` / `edit*` / `save*` and `_helper` functions; follow every `showModal` / `showModalLg` handler and every `onclick`.
3. Read the Firestore writes (`db.X.push`, `.status=`, cascades such as `op.outsourcePRNo=prNo`) — these ARE the business rules.
4. Read the validation guards, the status transitions, the `confirm()` gates and the `nav()` jumps.
5. Write the complete legacy behaviour down with line citations. Only behaviour that cannot be read from the source may stay unresolved.

## Search first — "blocked" needs proof
- Before marking anything BLOCKED, grep the new ERP for an existing component, route, endpoint, service, DB column, `v_*` view, hook or shared schema. If it exists, map and integrate it.
- "I could not find it" is not evidence. "I grepped X, Y and Z; it does not exist" is.
- The common pattern: the port built the right thing and never wired it (ISSUE-111 on-hand stock already in `v_item_stock`; ISSUE-236 `listSoForQc` built and never called; ISSUE-206/254 `QcReportLink` and the plan/OSP routes already existed; `DOC_NUMBER_TYPES` missing one registration; `hasDept()` never called by the alerts, ISSUE-084).
- Per gap ask: missing figure → already on a response, view or service? Missing control → component in another module? Missing nav target → route exists? Missing endpoint → built but not called? Missing field → column there, only the DTO omits it?

## The outcome ladder — climb top to bottom
1. REFACTOR — pure markup, mapping settled → legacy-page-refactor.
2. INTEGRATE — the capability already exists and is unwired → erp-backend / erp-frontend (or legacy-page-refactor when the wire is markup).
3. TRANSLATE — the behaviour is fully written in legacy but not built here → erp-backend / erp-frontend, server-side, keeping our architecture.
4. REMAINING DIFFERENCE — only for: (a) legacy itself is incomplete, a stub, dead code or a bug (cite the line); (b) the behaviour cannot be read from the source (say what you grepped); (c) it needs a genuinely new rule legacy does not have; (d) a migration is drafted and awaits the owner's approval to apply.
- The test: "Is this rule written in the legacy file?" If yes, it is rung 3, not blocked.
- Every unresolved item carries four things: reason, evidence (legacy line or migration path), affected files, recommended fix (or the apply command). Without them it is a shrug, not a finding.

## What every TRANSLATE / INTEGRATE brief carries
- The recovered legacy behaviour with line citations, the existing building blocks found, and the 5-line card.
- Logic in the service layer, never routes or React; legacy's client-side `calcEngine` math becomes a service or SQL view (CLAUDE.md §6).
- Translate the intent over normalised tables; never port Firestore blobs, client rollups or `onSnapshot` (§12).
- Additive changes (a DTO field, selecting an existing column) are implemented directly. A new column or table needs a hand-written SQL migration (§5); it is drafted and applied on TEST only after the owner approves; PROD only via the release script. A new table behind a watched screen also needs a refresh plan (§22).
- Unit test per new service function and a happy + error path per route, or the gap is stated.

## Never dispatch at an ambiguous mapping
If the mapper returns two candidates, report both and what would settle it.

## Concurrency
- Two agents never own the same file. A shared component (e.g. one form used by new.tsx and edit.tsx) belongs to ONE agent together with its users; one file may serve two routes — check imports before splitting.
- A badge or component also imported by a page you are not touching: the agent reports instead of changing it.
- Up to three pages in parallel only when their file sets are disjoint; when in doubt, run them one after the other.
- Scoped checks of one agent can false-pass or false-fail while others write; errors outside its own files are someone else's in-flight work — re-run once and report.

## Finding the legacy counterpart
- The registry often names the module's LIST renderer for detail / create / edit routes too. Verify every mapping.
- Failure modes: right function, wrong sub-renderer (BOM detail is the expanded row of `renderBOMMaster`); a route legacy never had (prove it by enumerating every row action, never by one empty grep); the real renderer one hop past a decoy (PO detail is `viewPO`; JW DC's real view is `_jwdcViewOut`; `_jwdcPrint` / `_spoPrint` are print triggers, not screens).
- Enumerate every `onclick` and check what each actually opens.
- Markers: `showModal(title, body, null)` (null save callback) is a read-only detail; a handler that early-returns ("QC already completed") does not count; where a detail exists the code cell carries the `onclick`; a bare `nav('key')` with no id means legacy cannot deep-link.
- Never report an absence from a narrow grep — enumerate the region (DC create is `_ospDCCreateForm` inside the two-tab `renderOspDC`).
- `_mob*` functions are mobile-only subsets, never reachable from the desktop router — not a spec source.
- Port-only categories — name which applies: (1) no renderer at all; (2) hidden in a list, not yet ported → a real gap; (3) hidden in a list, already ported → NOT a gap (check the list first); (4) a route legacy never had — our own design.
- Our normalisation is the migration: legacy JW has no header, GRN no lines, party-GRN one row per line. A page that cannot exist in legacy's data model is a deliberate divergence; never narrow our schema to legacy's grain.

## Evidence discipline
- A code comment or a `docs/PARITY/*.md` claim of parity is worth nothing until re-verified (many false ones found — wrong lines, files that do not exist, a print trigger named as a page). Do not assume guilt either: verify each.
- A correct line number is not proof of a correct claim.
- Anything a mapper or helper hands you is a hypothesis — verify before acting.

## Settled — put these in every refactor brief
- `.card` is undefined in both systems — parity; do not "fix" it to `.panel`.
- "Absent from our theme" vs "absent from legacy": defined in legacy + absent here → real gap; absent in both → parity; only in ours → we invented it.
- `dateLike()` / `toISOString()` over raw `tx.execute` is safe (postgres.js; date-only strings parse as UTC) — not a bug.
- Never copy legacy's own bugs (Assembly bar empty at 100%; `saveRouteCardForItem` discarding fields its UI collects; wrong `colspan`).
- Never ship text describing a feature the page lacks, and never keep legacy's default while dropping the value (`x || 'default'` → keep the `??`/`||` exactly). Verify before accusing.
- Legacy's `showModal` takes three params — a 4th arg is dead; derive the footer from the call site, not the helper name.
- Never delete a working feature to reach parity. If legacy has fewer fields than ours, report and keep ours.
