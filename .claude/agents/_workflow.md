# The workflow — requirement to deploy

Not an agent. This is the order the human (or, later, an orchestrator) runs things in.
Agents read `_house-rules.md`; this file is why they get what they get.

---

## The measured problem this order exists to fix

Twelve agent runs in one session: **~1.1M tokens, ~2h40m of agent wall-clock.**

| brief                                    | tokens    |
| ---------------------------------------- | --------- |
| exact file list + the cause, handed over | 24k – 53k |
| "find and fix every print button"        | **180k**  |
| "verify the print format end to end"     | **214k**  |

Same repo, same tools. The cost tracked **how precise the brief was**, not how big the task
was. Everything below follows from that one fact.

---

## 1. TRACE FIRST — before any brief is written

**Find the cause yourself. Do not dispatch an agent to find out why.**

Produce, in your own words:

- the **file and line** where the behaviour lives
- **why** it happens — the actual mechanism, not a guess
- the **exact list of files** that must change
- the **ADR numbers** that govern it, if any (`grep -n "ADR-" ` the module's source — the code
  cites its own decisions)
- what is **already true** and must not be re-derived (specificity rules, existing helpers,
  a fallback the agent will otherwise rediscover)

An hour of tracing has repeatedly saved three to four hours of agent time. Skipping it is the
single most expensive habit available.

**A brief with no trace in it is not ready to send.**

## 2. SHARED-FILE PRE-PASS — before fanning out

Agents own folders. These files belong to nobody and are needed by everybody:

- `packages/shared/**` — the contract both sides read
- `apps/web/src/lib/print/doc-print.ts` — five documents render through it
- `apps/web/src/styles/innovic-theme.css` — every page
- `apps/web/src/routes/_authenticated.tsx` — the shell every page sits in
- `apps/web/src/components/shared/**` — used across pages
- `apps/api/src/db/schema.ts` — read by services app-wide (erp-backend may add columns;
  never rename or drop)

**Make every change these need YOURSELF, first, and freeze them.** Then dispatch.

Freezing `packages/shared` was already being done and produced zero contract collisions across
twelve agents. The other files were _not_ frozen, and every stall of the session was in them —
three separate round trips where an agent hit a forbidden file, stopped, and waited.

Same discipline, wider list. That is the whole change.

## 3. FAN OUT — one message, parallel

`erp-frontend` (`apps/web/src/`) and `erp-backend` (`apps/api/`) in a single message so they
run at once. Exclusive folder ownership is what makes that safe.

Each brief carries: the trace, the exact files, the named ADRs, the contract fields quoted from
`packages/shared`, and a pointer to `_house-rules.md` — **not** a paste of the rules.

Every brief starts with the 5-line task card from `_house-rules.md` → THE AGENT LOOP
(`GOAL` · `FILES` · `WORKTREE` · `DONE TEST` · `LIMITS`). An agent given a brief without
all five replies `TASK UNCLEAR` and does nothing.

For multi-page frontend work, fan out one agent per `modules/<x>/` folder rather than splitting
frontend from backend.

**Job size decides the path (owner decisions D1–D3, 2026-12-11)** — written as the first line
of plan point 1: `Size: S | M | L — because <rule>`. Any doubt → the bigger size.

| Size | When | Path |
| ---- | ---- | ---- |
| S | ≤ 3 files, one layer (web OR api), no migration, no qty / money / status change | Main session edits. No agents, no gate, no erp-test. Typecheck the WHOLE affected package (web and/or api), lint the changed files, `/code-review low` on the diff, push to test, open the screen. Plan = 6 points, one line each. |
| M | web + api, no migration, no qty / money / status change | Lock the contract, ONE round of erp-backend + erp-frontend (`SIZE: M`, warn 80 / stop 120), erp-deploy-gate once, `/code-review`, erp-test only if a qty or status is shown. |
| L | migration, qty / money moves, a status machine, or crosses modules | Today's full path (`SIZE: L`). |

An S job that turns out bigger: stop, write "Re-sized S→M because …", plan at the new size.
Never finish it as S.

Every builder brief carries FILES with file:line, PATTERN (file:line to copy) and CONTRACT
(the locked packages/shared type) — the guard refuses a brief without them.

## 4. ONE VERIFICATION PASS — `erp-deploy-gate`

Agents no longer run `typecheck` / `lint` / `build`. The gate runs them once, for everybody,
after all agents finish.

It also separates **your** files from the parallel terminal's, which is the thing that has
actually gone wrong here before — a bare commit once swept 22 unrelated files.

A failure at the gate is normal. It is the first time the combined work has been compiled.

## 5. FIX → RETEST

```
gate or test fails
   → the report names the file, the cause and the owning agent
   → re-brief THAT agent with the failure text (a trace, again — not "it's broken")
   → gate re-runs
   → push to test
   → erp-test re-runs the SAME spec against the deployed test site
```

The push is the step an agent cannot do. `erp-test` runs against a deployed site, so a fix it
dispatches cannot be re-verified until someone deploys. Keep that step visible rather than
letting the loop quietly stall.

## 6. DEPLOY

`test` branch → `https://test.innovicerp.com`, by `release/deploy-test.sh --push` (CLAUDE.md §19). Production (`main`) only on an explicit
instruction, and say what else rides along — the other terminal's commits usually do.

---

## Not yet: an orchestrator agent

An orchestrator would sit exactly here, doing steps 1, 2, 3, 4 and handing back for 6.

**Do not build it until steps 1–5 are habit.** It cannot rescue a vague brief; it would just
produce vague briefs faster, and it would need the whole codebase in context to trace properly —
rebuilding the very problem this order exists to avoid, one level up.

---

## STEP 0 — cross-session coordination (do this before step 2 fan-out)

3–10 sessions run at once in separate worktrees. They cannot see each other's
uncommitted work, so before you claim scope, consult the shared **advisory** registry.
It is NOT a lock — the real safety net is still worktree isolation + explicit-path
commits + `erp-deploy-gate`. Full docs: `C:/Innovic_projects/innovic-erp/.ai-coord/README.md`.

`sid` = your Claude session id (the uuid in your scratchpad path).

```sh
C=C:/Innovic_projects/innovic-erp/.ai-coord/ai-coord.mjs
```

1. **Register** when you START substantial work (multi-file / fan-out / a migration) —
   not for a read-only trace or a one-line fix:
   `node "$C" register --sid <uuid> --task "<short>" --branch <b> --worktree <abs> --paths "<narrowest module folders>"`
2. **Check before you fan out or edit** a shared/cross-cutting area:
   `node "$C" check --sid <uuid> --paths "<proposed>"` → exit 1 = overlap.
   - No overlap → proceed.
   - Overlap with an active session → do NOT edit the contested path. Work the
     non-overlapping parts; if the tasks are truly incompatible, ask the owner. Never
     overwrite another session's work.
   - Overlap flagged `[POSSIBLY STALE >6h]` → still do not auto-steal; confirm with the owner.
3. **Update** when your scope grows: `node "$C" update --sid <uuid> --add-paths "<more>"`.
4. **Done** when finished (keeps a history record, releases the claim):
   `node "$C" done --sid <uuid>`.

Claim the narrowest real scope (module folders, not `apps/`). This complements — does
not replace — the SHARED-FILE PRE-PASS: you still freeze `packages/shared` etc. yourself.
