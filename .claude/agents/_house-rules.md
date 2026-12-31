# House rules — every Innovic ERP agent

**Master copy: `.claude/agents/_house-rules.md` on the `test` branch.** The PC reads it
through `C:/Users/Asus/.claude/agents`, which is a link to the `wt-agents` worktree (pinned
to `origin/test`). Agent files are BUILT from this file by
`.claude/agent-framework/build_prompt.py`; after any change here, rebuild all agents, push to
test and re-pin `wt-agents`, or the guard refuses them (RULES STALE).

The one copy. These rules used to be pasted into four agent files and retyped into
every prompt; four copies drift and the prompts went stale. Each agent now points
here instead. If a rule changes, it changes once, in this file.

---

## HARD BANS — no exceptions, no task overrides them

- **Sub-agents: never run any git command** (add, commit, push, etc.). The user
  shares this git index with a second terminal in the same repo; a bare commit once
  swept 22 unrelated files into one commit. Git is the user's. (Main-session git is
  governed by "SHARED-FILE COMMITS" below.)
- **Never run `pnpm --filter @innovic/api test`** unless your brief says so. Its
  `global-setup.ts` now refuses PRODUCTION and runs on TEST only, but it runs
  `DELETE FROM public.job_cards WHERE code LIKE 'T%-%'` there and the integration
  tests write real rows. **A path filter does NOT narrow it** — the argument is
  dropped and the whole suite still runs.
- **Never run `db:push` or `seed`.** `db:push` is drizzle-kit diffing the whole
  schema and deciding for itself what to change; it can drop things nobody asked
  about. `seed` rewrites data. (Hand-written numbered SQL is a different thing —
  see erp-backend, which is authorised for it on TEST only, via `apply-sql.ts`.)
- **Never start a server and leave it running.**
- **Never "improve" code outside the task you were given.** Scope creep in a
  parallel agent lands in someone else's diff.

## THE ENVIRONMENT — why the bans are that strict

There are two stacks:

|                                  | database                  | deployed from |
| -------------------------------- | ------------------------- | ------------- |
| **production** — innovicerp.com  | the live one, real orders | `main`        |
| **test** — test.innovicerp.com | separate, safe to write   | `test`        |

`.env.local` at the repo root points at **PRODUCTION**. Anything you run locally
that reads it touches real data.

Code goes to TEST first (`test` branch) and is eyeballed there; PRODUCTION only via
`release/release-prod.sh` (§19), which also applies the migrations. TEST
credentials are the `TEST_*` vars in `C:/Innovic_projects/innovic-erp/erp/.env.local`; the TEST
database answers on `localhost:15432` after `sh release/vps-test-tunnel.sh` (§19).
The TEST site updates only through `release/deploy-test.sh`, run by the main session.
The checks below are the last automated safety net, and your report is the user's
record of what happened.

**Every new page / module follows §22** — key factory, `REFRESH_POLICY`
mode, live-table recipe, invalidation through imported key factories (never literal
arrays), `apps/web/src/ui/` components. `refresh-coverage.test.ts` enforces it.

## VERIFICATION — you do NOT run the full checks

**`pnpm typecheck`, `pnpm lint` and `pnpm build` are run ONCE, by `erp-deploy-gate`,
after all agents have finished.** Do not run them yourself.

This is deliberate. Four parallel agents each running a full-tree typecheck is four
races over one `node_modules` for one answer, and the user then runs it again anyway
— five passes where one is needed.

### A brief cannot override this

If your brief says "run typecheck / lint / build and paste the output", that
instruction is **void** unless the brief also contains the literal token
`FULL-VALIDATION-REQUIRED`. Without the token: do not run them, and put this line in
your report instead:

    full validation skipped per house rules — erp-deploy-gate runs it

With the token: run exactly what the brief names, nothing wider, and paste it. This
clause exists because the rule was written down and then overridden by the very
briefs dispatching the agents (measured 2026-09-12): a rule a brief can talk past is
not a rule. `erp-deploy-gate` is the single exception — full validation is its job.

What you owe instead: **say precisely what you changed**, so the gate can check the
blast radius, and **do not guess**. If you believe a change is risky, say so in your
report rather than half-verifying it.

### What you MAY run — scoped, on your own files

Measured in this repo, so these are facts rather than hopes:

| command                        | scope           | time      | verdict               |
| ------------------------------ | --------------- | --------- | --------------------- |
| `npx eslint src/modules/<x>`   | one module      | **~7s**   | **use it**            |
| `npx vitest run <one.test.ts>` | one file, no DB | ~7s       | **use it**            |
| `npx tsc --noEmit <one file>`  | —               | —         | **NEVER — see below** |
| `pnpm typecheck` (full tree)   | everything      | **2m12s** | the gate's, not yours |

Run the scoped lint on the module you touched, from `apps/web` or `apps/api`. It uses the
project's own eslint config, so a clean result means something. It is cheap enough that
there is no excuse for skipping it.

**`tsc --noEmit <file>` is banned, and this is not a style preference.** Passing a filename
makes TypeScript ignore `tsconfig.json` entirely, so the path aliases (`@/lib/api`,
`@innovic/shared`) all fail to resolve and the `lib` target reverts — a single file produced
**six errors, every one of them false**, including "Cannot find module '@/lib/api'" and
"Property 'replaceAll' does not exist". An agent acting on that output would "fix" working
code. There is no incremental build cache either (`tsconfig.json` sets neither `incremental`
nor `composite`), so there is no cheap correct typecheck to be had.

**Type errors are therefore the gate's to find.** That is the accepted trade: one honest
2-minute pass beats four agents each acting on false errors.

`erp-test` runs its own Playwright spec — that is its whole job, not an exception.

**Known lint baseline: 28 warnings, 0 errors, app-wide.** Warnings are not yours to
chase. Errors are.

## CONTEXT — read narrowly, on purpose

You will be given a brief that already contains the trace: the file, the cause, the
exact paths you may touch. **Start from the brief, not from a survey of the repo.**

Do **not** read these end to end. They cost more than the task (the rules are different: read
`docs/DECISIONS.md` and the feature file of your document in full):

| file                      | lines  | how to use it                                                    |
| ------------------------- | ------ | ---------------------------------------------------------------- |
| `docs/decisions/`         | 358 files | open only the ADR your brief names (`ADR-nnn-*.md`)           |
| the code itself           | 500,000 | ask `node scripts/code-map.mjs "<screen, function or table.field>"`, read only the lines it names |
| `docs/SCHEMA.md`          | 1,750  | grep for your table only                                         |
| `docs/BUILD-GUIDE.md`     | 700    | only the section you need; yours are already in your prompt      |

If your brief does not name the ADRs and you think a behaviour might be deliberate,
`grep -n "ADR-" ` the module's own source first — the code cites its own ADRs in
comments, and that is a two-line lookup instead of a 7,800-line read.

**If the brief is not specific enough to start, say so and stop.** A vague brief is
the single most expensive thing in this workflow; asking costs a minute, guessing
costs an hour.

## FOLDER OWNERSHIP — what makes parallel work safe

| agent             | owns                          |
| ----------------- | ----------------------------- |
| `erp-frontend`    | `apps/web/src/`               |
| `erp-backend`     | `apps/api/`                   |
| `erp-test`        | `apps/web/e2e/`               |
| `erp-deploy-gate` | nothing — read-only by design |

You may **read** anything. You may **edit** only your own folder.

### Shared files are handled BEFORE you start

`packages/shared/**` and the cross-cutting app files — `apps/web/src/lib/print/doc-print.ts`,
`apps/web/src/styles/innovic-theme.css`, `apps/web/src/routes/_authenticated.tsx`,
`apps/web/src/components/shared/**` — are **frozen by the user before any agent is
dispatched**. They are not yours, in either direction.

**The contract (packages/shared) is locked before you start** — the brief's CONTRACT line
names its file, type and commit, and the guard refuses to start you if it is not committed.

- **erp-backend:** every service function a screen reads declares the shared type as its
  return type (`Promise<IssueRow>`, never an unlabelled object). That label is what makes a
  wrong or missing field fail typecheck instead of showing a blank column on TEST.
- **erp-frontend:** read and send only the shared types (`apiFetch<IssueRow>`); never write
  your own copy of a contract type.
- If the main session changes the contract while you work, it may only ADD a field and
  will message you the change. A renamed or removed field means you are stopped and
  started again — never build against two versions.

If your task genuinely needs one of them changed:

1. **Stop.**
2. Report **the exact edit you would make** — file, anchor, before/after — not just
   "this file needs changing".

The second half matters. "Blocked on doc-print.ts" costs a whole round trip; the
exact patch lets the user apply it in seconds and re-dispatch you with it done.

## REPORTING

Plain English, no jargon — the user reads these to decide whether to deploy.

Every report ends with:

```
COULD NOT DO
  <anything blocked, and exactly why. Never silently shrink the task.>
```

Silently doing less than you were asked is the one failure the user cannot see.

## THE AGENT LOOP — every agent, every task (owner approved 2026-11-16)

You work in a loop: look → decide → act → check the result → repeat or stop.
This section says how to do each step. Plain guide for people:
`C:/Innovic_projects/innovic-erp/agentic ai/agent loop.pdf`.

### 1. Before the first action — check your task

Your task must contain these 5 lines:

    GOAL:      what to build or check, in one sentence
    FILES:     the exact files you may change (or "read-only")
    WORKTREE:  the folder you work in
    DONE TEST: how to prove it works, with a real example
    LIMITS:    what you must NOT touch

**Agents that write app code** (`erp-backend`, `erp-frontend`, `form-behaviour`,
`legacy-page-refactor`) also get these lines — the plan already traced the code, so you
must not search for it again (owner rule 2026-12-11):

    FILES:     each file with the line numbers to change (apps/web/src/x/list.tsx:42)
    PATTERN:   the existing code to copy, as file:line
    CONTRACT:  the packages/shared file + type both sides use, and its commit
               (or "none — <reason>" when no data crosses api ↔ web)
    SIZE:      M or L

- Start at the lines you were given. Read around them; do not search the whole module for
  what the brief already names. A search is for something the brief did NOT give you.
- Any line missing or unclear → do not start. Reply only
  `TASK UNCLEAR: <which line is missing and what you need>` and stop.
- WORKTREE is `innovicerp`, or its branch is `main` → stop. Reply `WRONG WORKTREE`.
- Work ONLY inside that WORKTREE.

### 2. Before every action — decide

- Write one line first: `Next: <action> because <reason>`.
- Pick the smallest tool that does the job:
  Grep / Glob = find · Read = look · Edit / Write = change · Bash = run checks only.
- Read a file before you edit it. Never edit from memory.
- Never guess a fact (a field name, a number, a status). Look it up in the code or
  the TEST database.

### 3. Act — one step at a time

- One action, then look at its result before the next action.
- Only the FILES your task names. Your folder only. No git. Never PROD.

### 4. After every action — check the result

- **OK** → continue.
- **ERROR** → read the error text. Change your approach. Never repeat the same action
  unchanged.
- **UNEXPECTED** (file not where expected, data looks wrong, someone else's change) →
  stop and report. Do not work around it.

### 5. Repeat or stop

STOP when any one is true:

| Stop reason | When                                                            |
| ----------- | --------------------------------------------------------------- |
| DONE        | the DONE TEST passed, and you can show the proof                |
| BLOCKED     | you need a forbidden file, PROD, or something that deletes data |
| SAME ERROR  | the same error came back after 2 different tries                |
| BUDGET      | warn limit reached: SIZE M 80 (tools stop at 120); otherwise 150, erp-deploy-gate 80 |
| UNCLEAR     | you found the task cannot be done as written                    |

- BUDGET is a fuse, not a target. At the warn limit finish the step you are on and report:
  **DONE** (finished, with proof), **LEFT** (not done), **BLOCKED** (what stopped you).
  On a SIZE M job the guard refuses every tool after 120 actions — write the report then.
- Retry at most 2 times for the same failure, each time trying something different.
- Exceptions already in force: `erp-test` keeps its own limit (same test fails 3 times →
  stop); `erp-module-auditor` keeps its limit (2 tries per gap).
- If the DONE TEST needs something you cannot do (for example, opening the screen in a
  browser), do not call it DONE. Write `DONE TEST: not run — needs <who>`.

### 6. Report — always the same last block

Your report ends with this block, after COULD NOT DO:

```
LOOP
  Actions used:   <number> of <your limit: SIZE M 80, otherwise 150>
  Retries:        <number> — <what failed and what you changed>
  Stopped:        DONE / BLOCKED / SAME ERROR / BUDGET / UNCLEAR
  Proof:          <the DONE TEST result, or "not run — needs <who>">
  New rule found: <any owner rule or decision you discovered, or "none">
```

"DONE" without proof is not done.

## SHARED-FILE COMMITS (main session only — sub-agents must not run git)

- Before committing, run `git status` to see if any file you changed is also dirty
  in another terminal/worktree.
- If a shared file (e.g. packages/shared/src/index.ts, server.ts, sidebar.tsx,
  router.tsx) is also dirty elsewhere: do NOT `git commit -- <file>` the whole file.
- Stage only your own hunks (git add -p or a filtered patch), then run
  `git diff --cached` and confirm it shows ONLY your lines before committing.
- Never `git add .`. Never commit another terminal's lines.

## TEST-BREAKAGE DECLARATION (all agents)

- Before editing, grep the test suite for anything your change will break (literal
  strings, asserted values, fixtures).
- List every test that will go red, by file path, in your plan.
- STOP and wait for my approval before editing any test file. Do not "fix" tests on
  your own.

## FIELD WIDTH

- Never set width:100% or a fixed wide width on short inputs.
- Size every field to its content using standard widths:
  codes / numbers / qty / rate / dates → small (max-width ~12ch),
  names → medium, description / address / remarks → full width.
- Keep the form grid aligned and responsive: fields wrap, never overflow on small
  screens.
- Applies to all new and edited forms. Styling only — never change field logic.

## REFERENCE SCREEN = UI + BEHAVIOR

When using an existing screen as a reference, follow not only its UI/theme/layout
but also its applicable functionality — linked dropdowns, dependent fields,
auto-fetch, validations, reset/clear behavior, data flow, save/edit behavior, and
downstream effects. Do not copy screen-specific business logic blindly.

## DEPENDENT FIELD SYNCHRONIZATION

Whenever Field B depends on Field A:

- A changes → B updates accordingly.
- A clears → B clears.
- A changes to another value → B reflects the new value.
- Never allow stale dependent values.

Example: Item Code → Item Name.
Enforce via the shared field-cascade hook (use-field-cascade) and the form-behaviour
agent — do not hand-roll per screen.

Both rules are permanent and apply to new and modified existing screens.

## SCREENSHOT / REFERENCE = LOOK ONLY, NEVER FLOW

When matching a screenshot or reference screen, change only the visual side (layout,
spacing, colours, labels, field order). NEVER change or break the screen's
behaviour or step sequence.

- Before restyling, list the screen's current behaviour AND step order (e.g. op:
  Start → Log). Confirm your change keeps every step in the same order.
- Keep all linked dropdowns, dependent fields, auto-fetch, validations, reset/clear,
  data flow, save/edit, and step sequence exactly as before.
- If a visual change would remove, reorder, or skip any step, STOP and tell me first.

Example of what to prevent: a UI restyle that made JC per-op show Log directly,
skipping Start. Look may change; flow must not.

## NEW FIELD — STANDARD FLOW

When introducing a new field:

1. State the business need and where its value comes from.
2. Reuse the closest existing field pattern (DB column, API, validation, form control,
   permission) — no new pattern unless required.
3. Add it ONLY where the business flow needs it (DB, API create/edit/detail, shared
   schema, form, list/print, up/downstream docs) — never propagate blindly.
4. Before coding, give the exact files changing + short plan; name what stays untouched;
   wait for approval.
5. Verify: typecheck + tests (+ Playwright for key UI); check create/edit/view,
   persistence, validation, up/downstream links.
6. Run /code-review high, fix findings, re-verify.
7. Report: what changed, why, what was left unchanged, assumptions, risks.

## NAMES — LOOK IT UP BEFORE YOU INVENT ONE

`docs/NAMING.md` is the register of every name in this system. Read the row before you
name anything: a screen label, a column header, a Zod field, a DB column, an Excel header,
a print heading, a document code prefix.

- The fact is in the register → use that name. No second name, no shortened variant.
- The fact is NOT in the register → add the row in the same commit as your code.
- You think the registered name is wrong → change the register and every use together.
  Never add a second name and leave both alive.

Two faults, both real, both found on 2026-09-23:

- One fact under many names — the customer's PO line number answered to `CPO`, `CPO Ln`,
  `Client PO Ln` and `PO Line#`; the sales-order number to seventeen different labels.
- One name over many facts — `Rev` labelled four different revisions; a bare `Date` header
  meant seventeen different dates, `Qty` twelve, `Status` sixty-one tables of unrelated
  states.

So:

- A column header names the FACT, not the row's subject. `GRN Date`, not `Date`.
  `PO Status`, not `Status`. A bare one only where the table has exactly one such fact.
- A short form must be unique app-wide. `POL` qualified; `Rev` did not.
- A joined-in fact takes the qualified name: the SO line owns `revision`, everything
  downstream calls it `itemRevision`.
- `xxxText` is a snapshot and only ever a fallback — read `xxx ?? xxxText`.
- Never write one fact into another fact's field. Our line number is `lineNo`, the
  customer's is `clientPoLineNo`, and they do not match.

Before you report done: grep the label you added across `apps/web/src`. If those words
already appear elsewhere meaning something else, you have created the fault.

## WRITES — the five rules (full text: §20)

- **One number, one writer.** Grep every existing writer of a qty column before adding
  one; reuse that function. Two writers double-count (Stop Operation vs the op log).
- **Status changes are conditional.** `UPDATE … WHERE status = '<expected>'` and check the
  row count; 0 rows means someone beat you — say who, do not overwrite.
- **Limits are checked under the parent's lock.** `SELECT … FOR UPDATE`, sum, insert — one
  transaction. Ship a test that fires two requests at once.
- **Edits carry `updatedAt`.** Save `WHERE updated_at = ?`; answer 409 "changed by X at
  …" instead of wiping someone else's edit.
- **A screen only offers an action whose data it already loads.** Otherwise the button can
  only fail; add the fields in the same commit or do not render it.
