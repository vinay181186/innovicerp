# Build guide: how to build and test in this ERP

This file says **how** to build. **What** the rules are is in `docs/DECISIONS.md` and `docs/features/`; if this file and a rule there disagree, the rule there wins.

The section numbers are the ones the code comments and the agents use ("§20"). Sections 0-3, 7, 9, 10, 14 and 15 of the old CLAUDE.md were first-setup text, or are now rules in `docs/DECISIONS.md` (Working and testing). The old text is in git: `git show a66f5c52:CLAUDE.md`.

When you change the database, update `docs/SCHEMA.md`; when you add a running procedure, update `docs/RUNBOOK.md`; keep `docs/TASKS.md` current.

---

## Section 4 — Repository Structure (Hard Rule)

Every new module follows this structure.

```
innovic-erp/
├── apps/
│   ├── api/                    # Fastify backend
│   │   ├── src/
│   │   │   ├── modules/        # ONE FOLDER PER ERP MODULE
│   │   │   │   └── <module>/
│   │   │   │       ├── routes.ts       # Fastify route declarations only
│   │   │   │       ├── service.ts      # Business logic (only place it lives)
│   │   │   │       ├── schema.ts       # Zod schemas (or re-export from shared)
│   │   │   │       ├── service.test.ts # Unit tests
│   │   │   │       └── routes.test.ts  # Integration tests
│   │   │   ├── db/
│   │   │   │   ├── schema.ts   # Drizzle table definitions (entire DB)
│   │   │   │   ├── client.ts   # Drizzle client setup
│   │   │   │   └── migrations/ # Hand-written SQL (see migrations/README.md)
│   │   │   ├── lib/            # auth, errors, logger, helpers, permissions
│   │   │   ├── plugins/        # Fastify plugins (auth, error handler, etc.)
│   │   │   └── server.ts       # App entry point
│   │   ├── tsconfig.json
│   │   └── package.json
│   │
│   └── web/                    # React frontend
│       ├── src/
│       │   ├── modules/        # MIRRORS apps/api/src/modules/ exactly
│       │   │   └── <module>/
│       │   │       ├── api.ts          # TanStack Query hooks
│       │   │       ├── components/     # Module-specific components
│       │   │       ├── routes/         # Route components
│       │   │       └── schemas.ts      # Re-exports from shared
│       │   ├── ui/             # In-house UI kit (DataTable, ListHeader, ClusterGrid, SearchableSelect…) — use this
│       │   ├── components/ui/  # Old shadcn copies (login/reset/error page only) — do not extend
│       │   ├── components/shared/ # Shared app components (live SearchableSelect logic, history, pickers)
│       │   ├── lib/            # API client, auth helpers, utils
│       │   └── main.tsx
│       ├── index.html
│       ├── vite.config.ts
│       ├── tsconfig.json
│       └── package.json
│
├── packages/
│   └── shared/                 # Types + Zod schemas shared between api and web
│       ├── src/
│       │   ├── schemas/        # Zod schemas — single source of truth
│       │   ├── types/          # Inferred TypeScript types
│       │   └── enums/          # Shared enums (statuses, roles, etc.)
│       ├── tsconfig.json
│       └── package.json
│
├── migration/                  # ONE-TIME Firebase → Supabase migration scripts
│   ├── export-firestore.ts
│   ├── transform.ts
│   ├── load.ts
│   └── README.md
│
├── legacy/
│   └── InnovicERP_v82_12_3_DataLossFix_29-04-2026.html  # history only — DO NOT MODIFY
│
├── docs/
│   ├── DECISIONS.md            # Latest common rules
│   ├── features/               # Rules of each document, with Rev; map.json = code folder → file
│   ├── decisions/              # History, one file per decision
│   ├── changes/                # Change notes waiting for the next release
│   ├── BUILD-GUIDE.md          # THIS FILE
│   ├── NAMING.md · SCHEMA.md · TASKS.md · RUNBOOK.md
│
├── .github/workflows/          # CI/CD
│   ├── ci.yml
│   └── backup.yml
│
├── CLAUDE.md                   # Loads docs/DECISIONS.md
├── README.md
├── package.json                # Workspace root
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── eslint.config.mjs
├── .prettierrc
├── .gitignore
└── .env.example
```

A module normally has `routes.ts` + `service.ts` in the api and `api.ts` + `routes/` + `components/` in the web. Zod schemas live in `packages/shared`. A few modules have no twin on the other side.

---

## Section 5 — The Stack (Locked Choices)

These choices are NOT up for debate. Do not suggest alternatives. Do not "improve" them mid-project. If something seems wrong, ask first.

### Backend

- **Language:** TypeScript (strict mode, no `any` without comment justification)
- **Runtime:** Node.js 24 (current). (ADR-008)
- **Framework:** Fastify 5 (ADR-009)
- **ORM:** Drizzle ORM (NOT Prisma, NOT TypeORM, NOT Knex)
- **Validation:** Zod (every route input; outputs are typed by TypeScript)
- **Logging:** Pino (structured JSON, never `console.log`)
- **Auth:** Supabase Auth (JWT-based, validated server-side)
- **Job queue:** BullMQ + Redis (only when async jobs are actually needed; not premature)
- **Testing:** Vitest

### Frontend

- **Framework:** React 18 + Vite 5 + TypeScript
- **Routing:** TanStack Router (NOT React Router)
- **Data fetching:** TanStack Query v5 (NOT SWR, NOT raw fetch)
- **State:** Zustand (NOT Redux, NOT Context for high-frequency updates)
- **Forms:** shared Zod schemas; react-hook-form + Zod resolver on the older master/document forms, component state on newer screens — match the module you copy
- **Styling:** design tokens (`apps/web/src/styles/tokens.css`, `innovic-theme.css`) + the in-house UI kit `apps/web/src/ui/`. Tailwind is loaded but used in only a handful of files; shadcn copies survive only on login/reset/error pages (NOT Material UI, NOT Chakra)
- **Tables:** in-house `DataTable` (`apps/web/src/ui/data`, FIT table ADR-199, server sort/filter 25 rows/page ADR-200/201). TanStack Table is installed but unused
- **HTTP:** `apiFetch` (`apps/web/src/lib/api.ts`) — no axios / ky
- **Testing:** Vitest + React Testing Library + Playwright (e2e on critical flows only)

### Database & Infrastructure

- **Database, login, files, live updates:** self-hosted Supabase on our own server in Mumbai (ADR-367); production and TEST have separate databases. Live updates: ADR-230, see §22
- **API and screens:** the same server (`innovicerp.com`, `api.innovicerp.com`; TEST `test.innovicerp.com`, `api-test.innovicerp.com`)
- **Email:** Resend if its key is set, otherwise SMTP
- **Error tracking:** Sentry
- **Backup:** every night on the server, tested, then copied to AWS Mumbai (ADR-367)

### Tooling

- **Monorepo:** pnpm workspaces (NOT npm workspaces, NOT Yarn)
- **Linting:** ESLint + Prettier
- **Type checking:** `tsc --noEmit` runs in CI
- **CI/CD:** GitHub Actions
- **Migrations:** hand-written SQL in `apps/api/src/db/migrations`, applied with `apps/api/src/db/apply-sql.ts` (`DB_TARGET=TEST|PROD`, see `migrations/README.md`); PROD only via `release/release-prod.sh` (§19). `drizzle-kit generate`/`migrate` is NOT the flow

---

## Section 6 — The Ten Non-Negotiable Engineering Rules

Violated only with explicit user approval. They override convenience.

1. **No business logic in the frontend.** The React app shows data and submits intents. Validation, calculations, authorization happen server-side. One exception (ADR-188): a report total added from rows already on screen; it is never saved or used to allow an action. The browser is hostile and inspectable.
2. **Every write goes through a service layer.** Routes call `service.doX()`, never the ORM directly. Services are independently testable.
3. **Every business table has `company_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, and an RLS policy.** Append-only logs and histories have no update/delete columns. The API is not stopped by RLS, so every query filters by company.
4. **Backup** runs every night on the server and is tested (ADR-367).
5. **All times stored as `timestamptz` in UTC, displayed in IST.** Use the helpers in `lib/date.ts`.
6. **No `SELECT *`. No N+1 queries.** Drizzle makes both visible — review them and reject in PRs.
7. **Structured JSON logs only (Pino).** Never `console.log` in committed code.
8. **No hard deletes — only soft deletes** (`deleted_at` timestamp). Known exception: editing a BOM or Route Card replaces its old rows after a copy is kept in the revision history.
9. **Schema changes via hand-written SQL migrations only** (`apply-sql.ts`, §5). Never modify production schema in Supabase Studio. All migrations PR-reviewed and version-controlled.
10. **Secrets in environment variables only.** Never in code, never in any file under git. Use `.env.local` for dev, platform env vars for prod.

---

## Section 8 — Module Creation Protocol

When asked to build a new ERP module, follow this exact sequence:

1. **Confirm the module's domain** with the user (what entity, what fields, what relationships).
2. **Read the rules:** `docs/DECISIONS.md` and the feature files of the documents it touches. A new document gets its own feature file and its folders in `docs/features/map.json`.
3. **Update `docs/SCHEMA.md`** with the new table(s), columns, indexes, RLS policies. Get user approval.
4. **Create Drizzle schema** in `apps/api/src/db/schema.ts`.
5. **Write the migration by hand:** `apps/api/src/db/migrations/NNNN_x.sql` (next free number — list the folder). Apply on TEST: `DB_TARGET=TEST … tsx src/db/apply-sql.ts …` (see `migrations/README.md`). PROD gets it only through `release/release-prod.sh` (§19). Never `drizzle-kit generate`/`migrate`.
6. **Create Zod schemas** in `packages/shared/src/schemas/<module>.ts`. Re-export inferred types.
7. **Create API module:**
   - `apps/api/src/modules/<module>/service.ts` — business logic
   - `apps/api/src/modules/<module>/routes.ts` — route declarations
   - `apps/api/src/modules/<module>/service.test.ts` — unit tests covering success, validation failure, authorization failure, edge cases
   - `apps/api/src/modules/<module>/routes.test.ts` — integration tests
8. **Run tests** (`pnpm --filter api test:unit`; the database tests run on TEST, §30). Tests pass before continuing.
9. **Create Web module:**
   - `apps/web/src/modules/<module>/api.ts` — TanStack Query hooks + key factory; follow **§22** (refresh mode, live table, invalidation, ui/ components)
   - `apps/web/src/modules/<module>/components/` — forms, tables, etc.
   - `apps/web/src/modules/<module>/routes/` — list view, detail view, create/edit
10. **Run frontend tests** (`pnpm --filter web test` — includes the refresh-coverage test, §22).
11. **Update `docs/TASKS.md`** — mark the task done, propose next.
12. **Show user the diff. Wait for approval before committing.**

---

## Section 11 — When You Are Stuck

In order:

1. The feature file of the document (`docs/features/`), then `docs/DECISIONS.md`.
2. The decision behind the rule (`docs/decisions/ADR-nnn-*.md`). Never one marked Replaced.
3. The live code (`main`), to see how it works today. Code shows what is built, not what the business wants.
4. The user's earlier messages in this session.
5. **Ask the user.** If the code and the feature file disagree, ask. Do not invent. Do not "leave a TODO" silently. The old HTML ERP is never proof of a rule.

---

## Section 12 — Anti-Patterns — Do Not Do These

Even if asked, push back before doing any of these:

- **Storing JSON-serialized arrays as a single column.** This is exactly the anti-pattern we're migrating AWAY from. Every record gets its own row.
- **A live table with private rows.** One channel listens to every table in `LIVE_TABLES`; Realtime sends the whole row (ADR-254).
- **A new screen with no refresh plan.** Every key root is declared live / poll / on-open (§22).
- **Trusting the screen for rights.** Access Control ticks decide every save, checked in the service with `requireFormAccess`. A role check on a save fails a test (ADR-232). The screen only hides.
- **Cross-module imports without going through a defined interface.** If module A needs data from module B, call B's service function.
- **Adding a library "just to try it."** Every dependency has a maintenance cost. Ask the owner first.
- **`any` types.** If you must, leave a `// any: <reason>` comment.
- **Magic numbers in code.** Use named constants in a `constants.ts` file per module.
- **Very long new files.** Aim for under 400 lines in a new file.
- **`console.log` in committed code.** Use Pino on the API, a debug helper on the web.
- **Hard deletes from app code.** Soft delete only.

---

## Section 13 — Glossary (Domain Terms)

Use these consistently across code and docs.

- **SO** — Sales Order. Customer order header.
- **JWSO** — Job Work Sales Order. A customer's order to machine the customer's own material; not under an SO. The table is `job_work_orders`.
- **PRO** — Production Order. Never called PO.
- **JC** — Job Card. Production batch on the shop floor for a specific item and quantity.
- **JC Op** — Job Card Operation. A single step in the routing of a Job Card (turning, milling, QC, etc.).
- **Op Log** — Operation Log. Time-stamped entries of work done against a JC Op by an operator.
- **PO** — Purchase Order to a vendor.
- **GRN** — Goods Receipt Note. Goods received from a vendor against a PO, a DC or an NC return. Customer material is received on a **Party GRN**.
- **DC** — Delivery Challan. Document accompanying material movement (in or out).
- **NC** — Non-Conformance. Rejected or deviated qty against a Job Card operation, a GRN line or a Party GRN line.
- **CAPA** — Corrective and Preventive Action. Follow-up record on an NC.
- **BOM** — Bill of Materials.
- **Route Card** — The operations for an item at one Drawing Rev, with its own Route Card Rev and approval.
- **Operator** — Shop floor worker (may or may not have a login).
- **OSP** — Outside Processing. External vendor work on a JC Op.

When in doubt about a term, check `docs/NAMING.md`.

---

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
6. Run /code-review (S job: `low`), fix findings, re-verify.
7. Report: what changed, why, what was left unchanged, assumptions, risks.

---

## Section 16 — Number Inputs — No Wheel Edit

- Mouse-wheel scrolling must never change a number/qty input's value.
- One page-wide guard covers every number field: `installNumberWheelGuard` in
  `lib/number-wheel-guard.ts`, started in `main.tsx`. No per-field code is needed.
- Typing and arrow keys still work; only wheel editing is disabled.
- Applies to all new and existing number/qty fields.

---

## Section 17 — Upstream + Downstream Propagation Rule

For any new or existing business field, trace the **complete document chain in both
directions**: **Upstream → Source of Truth → Downstream.**

First determine the canonical source of truth. Then inspect:

**Upstream documents**

- Where does the value originate?
- Should it be inherited / auto-fetched into the current document?
- Is it required for creating the current document?
- Does changing it affect the source document or only the current document?

**Downstream documents**

- Which generated / related documents require the value?
- Should it be automatically carried forward?
- Should it be editable or read-only?

Do not assume that only downstream propagation is required. Propagate through the real
chain (source-of-truth → API/service → DB → downstream document), never a browser-only
copy. Do not duplicate manual data entry, do not blindly propagate to every screen, and
do not overwrite the canonical source of truth. **Verify the complete chain after
implementation.**

Worked example — Raw Material (grade + size), RAW-1 to RAW-4 in `docs/DECISIONS.md`:
entered only on the Route Card, and on the BOM line for a BOM part → Plan (shown only; the
server fills a blank value, BOM line first, then the approved Route Card of the same item and
Drawing Rev) → Production Order → Job Card → rework / repair Job Card (copied from the parent)
→ header, status page and print (shown only).

---

## Section 18 — Names — One Fact, One Name

`docs/NAMING.md` is the register of every name this system uses. It is not
documentation; it is the lookup you perform BEFORE inventing a name.

**Before creating any new name** — a screen label, a column header, a Zod field, a
database column, a document code prefix, an Excel header, a print heading:

1. Look the fact up in `docs/NAMING.md` section A (facts) or B (documents). If it is
   there, use that name. There is no second name for it, and no shortened variant.
2. If it is not there, add the row to `docs/NAMING.md` in the SAME commit as the code.
   A name that exists only in code is a name nobody else can find.
3. If the fact already has a name and you believe it is wrong, change the register and
   every use of it together. Never add a second name and leave both alive.

**The two faults this prevents**, both found in the 2026-09-23 audit:

- **One fact under many names.** The customer's PO line number was `CPO`, `CPO Ln`,
  `Client PO Ln` and `PO Line#`. The sales-order number had seventeen labels. The
  job-card number had eleven.
- **One name over many facts.** `Rev` labelled four different revisions. A bare `Date`
  header meant seventeen different dates, `Qty` twelve, `Type` eleven, `Status` sixty-one
  tables' worth of unrelated states.

**The rules that follow from that:**

- A column header names the FACT, not the row's subject. `Date`, `Status`, `Type`, `Qty`
  and `By` are not facts. Write `GRN Date`, `PO Status`, `Issue Qty`, `Closed By`. A bare
  one is allowed only where the table has exactly one such fact.
- A short form is allowed only if it is unique across the whole app. `POL` qualified;
  `Rev` did not.
- One field name carries one fact. When a fact is joined in from another table it takes
  the qualified name — the SO line owns `revision`, everyone downstream calls it
  `itemRevision`.
- `xxxText` means a SNAPSHOT of a value whose live row may be gone. It is only ever a
  fallback: read `xxx ?? xxxText`. A `xxxText` with no live `xxx` behind it is a defect.
- A field named `date`, `qty`, `status`, `type` or `code` with no qualifier is banned in
  a shared schema unless the object it sits on makes it unambiguous by itself.
- New document codes follow `IN-<ABBR>-#####`. A series is never renumbered without the owner's approval (SO is the one exception, ADR-306).
- Never write one fact into another fact's field. Our line number is `lineNo`; the
  customer's is `clientPoLineNo`; on live data our line 11 is their line 20.

**Verify before you finish.** Grep the label you added across `apps/web/src`. If the same
words already appear on another screen meaning something else, you have created the fault
this section exists to stop.

---

## Section 19 — Releasing to TEST and Production

### TEST (owner decision 2026-12-21, ADR-343)

TEST is **https://test.innovicerp.com** (API `api-test.innovicerp.com`), on the same server as
production with its own database. `innovic-erp.pages.dev` is the old TEST site: never test on it or
give its address.

A plain `git push … test` does NOT update the TEST site. From your own worktree, with everything
committed and `origin/test` merged, run:

`sh "C:/Innovic_projects/innovic-erp/release/deploy-test.sh" --push`

It pushes your branch to `test`, adds every migration the TEST database does not have yet, updates
the site and checks it (about 3 minutes). It also checks that changed feature code has a change
note (`docs/changes/README.md`). One update runs at a time; a failed build or migration
leaves the old version running. Typecheck, lint, format, the one-standard check (§25) and the unit
tests run on GitHub after the push; a release stops unless they passed on its exact version. Work is "on TEST" only after it prints `Ready:`. Without `--push` it
brings the site to `origin/test`.

`TEST_DATABASE_URL` in `erp/.env.local` is `localhost:15432`: open it first with
`sh "C:/Innovic_projects/innovic-erp/release/vps-test-tunnel.sh"`.

### Production (owner decision 2026-09-29)

"Push to main" means: push your work to `test`, then run
`sh "C:/Innovic_projects/innovic-erp/release/release-prod.sh"` yourself. One command (owner
2026-12-25, ADR-357): it locks the version at the start, runs every check, builds, applies the
migrations the production database does not have (in order, stops on the first error), waits for
a healthy production deploy, then pushes the merge to `main`. Work pushed to `test` after the lock
waits for the next release. A check that passed on the same version is not repeated. `--dry-run`
is optional: it runs the checks and stops. It is pre-approved in the owner's Claude Code settings. Never run migrations or
`git push … main` against production any other way, and never ask the owner to type
production commands.

After it is LIVE the script writes the next Rev, date, time and version into every changed feature
file and pushes the docs to `test`. Never type a Rev by hand.

---

## Section 20 — Writes That Must Not Double, Clash or Overshoot

Five rules, each from a bug that reached live use. They are one shape: a number or a
status written by two code paths, or by two people in the same second.

**20.1 One number, one writer.** A quantity the business counts — produced, accepted,
received, credited, stock — has exactly ONE function that writes it. A second screen
that affects it calls that function; it never writes the column itself. Before adding
a write, grep every existing writer (`grep -rn "completedQty" apps/api/src`), list them
in your plan, and name the one you are reusing.
_The bug:_ the operator logs 20 pieces on Turning, then presses Stop Operation and the
same 20 are counted again — 40 produced on a job of 20.

**20.2 A status change is a conditional UPDATE, never read-then-write.** Write
`UPDATE … SET status = 'approved' WHERE id = ? AND status = 'pending'` and check the row
count. Zero rows means someone got there first: re-read and answer 409 saying what
actually happened ("already rejected by Jinal at 14:32"). Applies to approve / reject,
close, short close, cancel, QC accept, dispatch. Most screens today answer "changed by someone
else - reload the page and try again"; naming the person is better.
_The bug:_ Jinal approves an Op Entry and Rakesh rejects it in the same second; both read
"pending", both write, the last one silently wins.

**20.3 A limit is checked inside the transaction that writes, under the parent's row
lock.** Lock the parent first, then sum, then insert — one transaction:
`SELECT … FROM plans WHERE id = ? FOR UPDATE` → `SUM(qty)` → insert. Copy
`createProductionOrderTx` (ADR-182), which caps the Covered Qty at `plans.plan_qty` inside the
plan's lock (a running PRO counts its full Order Qty, a closed one only its Stock Received).
Every cap ships with a test that fires two requests at once and asserts exactly one wins
and the stored total never exceeds the cap.
_The bug:_ plan PLN-0009 has 10 pending; two people press "+ PR 10" together, both read
"10 left", both save — 20 raised against a plan of 10.

**20.4 An edit sends back what it loaded.** Every edit of an existing document sends only the
fields the user changed, with `expectedUpdatedAt`, checked by `assertUnchangedSinceOpened` under
the row lock (ADR-226). On a clash the screen reads again and saves once more; if both changed
the same field, the later value stays and a notice shows the old one. Access Control, Job Card
operations and a Saved Report layout refuse instead. Without `expectedUpdatedAt` there is no
check, so never leave it out.
A resent save (same user, network retry) is a different problem, already solved by the
Idempotency-Key plugin (ADR-172) — do not re-solve it.
_The bug:_ you change a line's qty to 60 while Jinal changes its Rev to C; your save wipes
his Rev and nobody is told.

**20.5 A screen only offers an action whose data that screen already loads.** When you add
an action, add the fields its API needs to THAT screen's response in the same commit. If
they cannot be there, do not render the button. The server still validates — the screen is
never the rule.
_The bug:_ "Raise PR" on SO Status fails on click because that screen never loaded the
operation details the PR needs.

**Verify before you finish.** Grep every writer of the number you touched — there must be
one. Point at the line that locks the parent row and show the insert is in the same
transaction. Point at the `WHERE status = …` or `WHERE updated_at = …` on your UPDATE.
Name the test that runs two of your requests at the same time.

---

## Section 21 — Code Quality: the "Solution 1" Standard (owner rule 2026-10-15)

Applies to **every** code change — feature, fix or one-line tweak. It comes
from ADR-230, where the owner chose the live-updates build that was smallest,
reused what existed and added no new infrastructure (176 lines against 1,039).

When there is more than one way to build something, pick the one that:

1. **Is the smallest.** Fewer lines and fewer files. No extra code "just in case".
2. **Reuses what already exists.** Use the ERP's existing parts (shared rules in
   `packages/shared`, existing helpers and components, the database's own
   features) before writing new ones.
3. **Adds no new infrastructure without the owner's yes.** No new servers,
   services, background workers, caches or paid tools unless the owner approves
   it in the plan.
4. **Has one place to change.** Logic lives in one spot and every screen uses
   it; never copy the same rule into several files.
5. **Misses nothing.** It works for every way the data can change, not only the
   main screen — no silent gaps.

How to apply:

- Every plan (point 1 and point 5 of the six-point plan) states how the change
  meets these five points. If a point cannot be met, say why and wait for the
  owner's yes.
- When the plan offers choices, show the code-quality score **separately** from
  the trade-offs (speed, cost, risk).
- The code review before each release checks the change against these five
  points.

---

## Section 22 — New Page / New Module Checklist (mandatory)

Every new page, list, detail screen or module — and every new table that backs a
screen — goes through this list. Why: the old text (ADR-004, "Realtime on 4 screens,
polling elsewhere") was out of date, so new pages shipped with no auto-refresh.
ADR-230 is the design; this section is how to apply it.

### 22.1 How a screen stays fresh

| Layer            | What happens                                                                                                                                                                                                                                                                   | Where                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| Same PC          | The mutation's `onSuccess` invalidates the key roots of every screen showing that data                                                                                                                                                                                         | the module's `api.ts`                                                      |
| Other PCs (live) | Supabase Realtime: a change to a table in `LIVE_TABLES` invalidates the roots mapped in `LIVE_TABLE_KEYS`; batched 750 ms quiet / 2 s max; on reconnect every screen on display re-reads; top bar shows "Live updates paused" while down                                       | `packages/shared/src/lib/live-tables.ts`, `apps/web/src/lib/live-updates/` |
| Safety net       | `apps/web/src/main.tsx`: staleTime 30 s, refetch on window focus, retry 1. **There is no default polling** — a screen that is not live refreshes only on open/focus unless its hook sets `refetchInterval` (60 s `LIVE_FALLBACK_POLL_MS`, as on the JC/SO/PO/GRN/PR/PRO lists) | the module's hooks                                                         |

### 22.2 The checklist

1. **Key factory.** `modules/<module>/api.ts` exports `xxxKeys` with a unique root
   `all: ['<module>'] as const`; every queryKey of the module is built from it.
2. **Declare the refresh mode** in `REFRESH_POLICY`
   (`apps/web/src/lib/live-updates/refresh-policy.ts`) with a one-line reason:
   `'live'` (root is in `LIVE_TABLE_KEYS`), `'poll'` (the module's hooks set
   `refetchInterval`) or `'on-open'` (reference/master data; say why open/focus is
   enough). Anything people watch while others change it — documents, queues,
   approvals, shop floor — is `'live'`.
3. **Make a table live** — all three steps in one change:
   a. add it to `LIVE_TABLES` (`packages/shared/src/lib/live-tables.ts`);
   b. hand-written migration adding it to the `supabase_realtime` publication with the
   guarded `DO $$ … $$` block from `0217_cancel_requests.sql` (for the newest, grep
   `supabase_realtime` in the migrations folder); `deploy-test.sh --push` applies it on TEST; PROD only via the release
   script (§19);
   c. map it in `LIVE_TABLE_KEYS` (`apps/web/src/lib/live-updates/table-keys.ts`) to every
   root whose screen shows that table (typed Record — a missing mapping fails the build).
   **Privacy:** Realtime sends the changed ROW to every subscriber that passes the table's
   RLS SELECT policy. Publish only tables whose company-wide read is acceptable. Private
   data (personal to-dos, pay, tokens) is never live: Realtime sends the whole row and ignores a
   column list (ADR-254).
4. **Same-PC invalidation.** `onSuccess` invalidates the module's own root(s) **and** every
   other module's root whose screen shows the same data (parent document, Approvals,
   home `dashboardKeys.home()`, the JC board). Import the other module's factory
   (`jcOpsBoardKeys.all`) — **never type a literal array**. _The bug:_ cancel-requests and
   party-material-issues invalidated `['jc-ops']`; the board's key is `['jc-ops-board']`,
   so it never refreshed.
5. **Saves:** one `useSaveKey()` per form (Idempotency-Key, ADR-172); status changes,
   limits and edits follow §20.
6. **Permissions:** page via `canOpenPage` (`packages/shared/src/lib/page-access.ts`),
   buttons via `effectiveFormPerms` (`packages/shared/src/schemas/access-control.ts`) —
   ADR-232/234. The server enforces; the screen only hides. Delete: L6 only, except the 🗑
   Delete tick on Item / Customer / Vendor Master (`canDeleteForm`, ADR-335; in use = refused).
7. **Components from `apps/web/src/ui/`** — never hand-roll a dropdown, table, file input
   or `window.confirm()`:

   | Need                   | Use                                                                                                                                                                                                                                      |
   | ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | List                   | `DataTable` (FIT table, ADR-199; register its `tableKey` in `ui/data/table-keys.ts`) + `ListHeader` (search and filter row = `ListFilterBar`, reports too, ADR-365); sort/filter ADR-200/201, 25 rows/page from the server — masters too |
   | Picker                 | `SearchableSelect` (`@/ui/forms`)                                                                                                                                                                                                        |
   | Create / edit layout   | `ClusterGrid`, `FormField`                                                                                                                                                                                                               |
   | File                   | `FileField`                                                                                                                                                                                                                              |
   | Confirm                | `ConfirmDialog`                                                                                                                                                                                                                          |
   | Counts for a list      | Status ▾ filter or `ListFooter` summary, no tile row (owner 2026-11-03); `StatStrip` on dashboards/reports                                                                                                                               |
   | Loading / empty / sync | `Skeleton`, `EmptyState`, `PageState`, `SyncDot`                                                                                                                                                                                         |
   | HTTP                   | `apiFetch` (`apps/web/src/lib/api.ts`) inside TanStack Query hooks                                                                                                                                                                       |

8. **Loading, empty and error states on every screen** — a failed load never looks like
   "no rows".
9. **Before "done":** `pnpm --filter web test` (includes `refresh-coverage.test.ts`, also in
   CI: fails on an undeclared root, a `'live'` root missing from `LIVE_TABLE_KEYS`, a
   `'poll'` module without `refetchInterval`, or a literal queryKey naming a root no
   factory defines) and `pnpm typecheck`.
10. **Two-browser check on TEST:** two logins, same screen; save in one — the other updates
    within ~3 s without reload (`'poll'`: within its interval). Report the result.

Copy these: **production-orders** (`modules/production-orders/api.ts` + migration 0209 +
`PRODUCTION_ORDER_VIEWS` in table-keys), **day-logs** (`modules/day-logs/api.ts` + 0222,
newest end to end), **purchase-requests** (`modules/purchase-requests/api.ts`: key factory,
60 s fallback, refreshes Approvals + home).

### 22.3 Mockup vs production page

- A mockup is static — no API calls, no writes. It lives only in `/__ui-kit` (dev or
  `VITE_ENABLE_UI_KIT`), `design-ref/`, `design-system-package/` or a scratch HTML file.
- It copies the real ERP component's **behaviour**, not just its look (owner rule
  2026-10-29): open/close, outside click, ↑ ↓ Enter Esc, empty and loading states.
- It never ships in a module route.
- Promoting a mockup = building the page through 22.2 from step 1, not wiring data into
  the mockup.

---

## Section 23 — A Screen Must Never Crash on Opening (owner rule 2026-11-05)

_The bug:_ UI standard batch 5 put a `useState` below an early `return` in
`day-log-tab.tsx`. My Day Log crashed on PROD with "Something went wrong!" (React #310).
Typecheck, lint and build all passed. ADR-270.

1. **Hooks go at the top of the component,** above every `return`, and never inside an `if`,
   a loop or a callback. This means `useState`, `useEffect`, `useQuery` and any `useX`.
   Replacing `window.confirm()` with `ConfirmDialog` adds a `useState`: put it at the top too.
   For a list of queries use `useQueries`.
2. **`react-hooks/rules-of-hooks` is an error.** Never switch it off, for a file or a line.
3. **Passing typecheck, lint or build does not prove a screen opens.** Done = the screen was
   opened on TEST.
4. **A change across many screens:** open every changed screen on TEST, or run the page-open
   check (below), before calling it done.
5. **The release stops on either check, before any migration or merge:**
   - lint: `pnpm exec eslint src --quiet` in `apps/web` (runs on GitHub after every push to `test`)
   - page-open: `pnpm exec playwright test -c playwright.page-open.config.ts` in `apps/web`
     (always TEST, read-only, needs `E2E_EMAIL` / `E2E_PASSWORD`)

   Fix what they find. Never work around them. The page-open check does not open pages with
   an id in the address, so open those by hand when you change them.

---

## Section 24 — One Alignment Across the ERP (owner rule 2026-11-06, ADR-280)

Every table, entry grid, print and report Excel follows one rule (the shared list Export writes no
alignment, a known gap of ADR-310). The heading aligns with
its values.

| What the column holds | Alignment | Examples                                        |
| --------------------- | --------- | ----------------------------------------------- |
| Text and codes        | Left      | Item Name, Item Code, SO No., Client, Remarks   |
| Qty and other counts  | Centre    | Order Qty, Pending, Lead Days, Hours, %         |
| Money                 | Right     | Rate, Amount, Order Value, Total Cost           |
| Short fixed values    | Centre    | Dates, Status, UOM, Sr No, POL, Op, Rev, Action |

1. **A list column does not choose.** `DataTable` asks `columnAlign`
   (`packages/shared/src/lib/column-align.ts`) from the column's kind and heading. Excel asks
   the same rule. `align` on a column does not set the alignment. Money under a heading that
   does not say so ("Total") sets `money: true`.
2. **A hand-built table uses classes:** nothing for text; `th-num` / `td-num` for Qty;
   `th-money` / `td-money` for money; `th-ctr` / `td-ctr` for short fixed values. Never an
   inline `textAlign` on a cell.
3. **Entry boxes follow their column.** A Qty box is centred, a money box right, text left.
4. **Prints:** `lib/print/sheet-print.ts` holds the classes (`.qty` and `.ctr` centre,
   `.money` and `.rgt` right). A new column set follows the table above.
5. **A test holds it:** `apps/web/src/ui/standard.guard.test.ts` fails CI and names the file. A
   real exception goes on its list with its reason.

---

## Section 25 — Everything Is Built From Shared Pieces (owner rule 2026-11-07, ADR-284)

_The fault:_ the one standard was finished on 5-Nov, and new code kept adding hand-made
tables and typed spacing, because only a few bypasses were checked and the check did not stop
a release. Claude Design also fell behind and nobody was told.

1. **A new feature uses what exists.** Look in `apps/web/src/ui/` first (§22.7). Never make a
   screen's own copy of a table, dropdown, pop-up, button or layout.
2. **A completely new kind of thing becomes a shared piece first.** Build it in `ui/`, use it
   from the screen, then add it to `componentSrcMap` in `.design-sync/config.json` with a
   preview card in `.design-sync/previews/`. Say so in the plan.
3. **A new rule for how screens look** also goes in `.design-sync/conventions.md`, so Claude
   Design follows it too.
4. **The release stops on a new bypass.** `apps/web/src/ui/standard.guard.test.ts` names the
   file. Old screens keep their counts in `ui/standard-frozen.json`, and no file may add more:

   | Bypass                       | Use instead                                                                  |
   | ---------------------------- | ---------------------------------------------------------------------------- |
   | `<table>`                    | `DataTable` or `FitRows`                                                     |
   | `<select>`                   | `Select` for a short fixed list, `SearchableSelect` for a master or document |
   | A typed colour               | A colour from the theme                                                      |
   | Typed padding, margin or gap | A spacing size from the theme                                                |

   Fix the code. Never raise a count to get past the check unless the owner approved it. A
   printed sheet may have its own table and colours, and the kit in `ui/` builds the real table
   and dropdown. After a clean-up, lower the counts:
   `UPDATE_STANDARD_FREEZE=1 pnpm exec vitest run src/ui/standard.guard.test.ts` in `apps/web`.

5. **Claude Design stays current.** `sh .design-sync/check-behind.sh` says whether it is behind,
   and the release prints the same line. When it says BEHIND, tell the owner to type
   `/design-sync`; only the owner can start it. Do the rest as `.design-sync/NOTES.md` says.
   Never raise the Claude Design login unless a sync actually refuses for that reason.

The check reads patterns only. It cannot judge a screen, and it cannot tell a master list
passed to `Select`. Rules 1 to 3 and the code review cover those.

---

## Section 26 — Numbers That Are Read (owner rule 2026-11-24, ADR-320)

_The bug:_ SO Status showed PO Raised 170 / 34 on a 34-piece line. It added one PO line per
outsourced operation, plus a cancelled PO and its draft replacements. The same page said GRN
34 / 170, QC 7 / 7 on one line and 0 / 34 on the next, a blank Due Date, and ✓ on the ops that
were NOT done. Section 20 protects numbers that are written; this section protects numbers
that are shown.

1. **Count only live documents.** A sum or count over a line table joins its header and leaves
   out cancelled, rejected and deleted documents, and drafts unless the screen says "draft".
   Check the GRN / DC header's own `deleted_at`, not only the line's. One exception: PR Pending Qty
   takes off Draft POs too, so a PR cannot be ordered twice (ADR-152).
2. **Every figure names its level and its cap.** Say whether it is per SO line, per Job Card
   or per operation, and cap it at the parent's qty. One SO line through four vendors is still
   34 pieces, never 136. A piece is covered only when every step it needs is covered.
3. **One number, one reader.** A figure shown on two screens (a chip and an op tick, a list and
   a print) comes from one function. Two queries for one fact will disagree.
4. **No "x or y" totals.** Never `recvQty || orderQty` as a denominator. Show the right total,
   or "Not required" when the step does not apply.
5. **No hard-coded blanks.** A field in a response is filled or removed from the contract —
   never `dueDate: null` "for later".
6. **Names come from the master.** A vendor, client or item name is joined from its master;
   `xxxText` is only the fallback (§18).
7. **One meaning per symbol.** ✓ = done, everywhere. A symbol that means something else on one
   screen is a defect (`docs/NAMING.md`).
8. **Dates follow the chain.** A document is never dated before the document it comes from
   (PR → PO → GRN, SO → Job Card). The server refuses it on save.

**Verify before you finish.** For every figure you touch: name the documents counted, the
statuses left out, the level and the cap; then check one real document on TEST (read-only)
and say the figure you expect and the figure the screen shows.

---

## Section 27 — Every List and Page: Search, Header, Audit As You Go (owner rule 2026-12-01)

Moved here from the erp-frontend agent so every agent and session follows the same UI standards.

### Universal search on every list

- Search covers every column the user can see, including joined text (customer, vendor, item code, part name, machine). Case-insensitive and partial.
- Existing filters keep working; search narrows within them.
- Use the shared `ListFilterBar` (`@/ui/layout`; inside `ListHeader`, and on every report, ADR-365); a list with its own server search passes `searchSlot`. Never hand-roll another debounce block.
- Reference: `apps/web/src/modules/sales-orders/routes/list.tsx` — term in the `search` URL param, debounced with `replace: true`, page reset to 1.
- If a list searches server-side, missing columns are erp-backend's job: report them, never filter a partial page in the browser.
- The placeholder names the columns ("Search code, customer, client PO…").

### Header chrome — fix it in the shell, never on the page

- `#topbar`, `#breadcrumbs`, `#pagetabs` (innovic-theme.css, rendered by routes/\_authenticated.tsx) read as one surface: no gap, no double border, the existing header background edge to edge.
- Breadcrumbs, tabs, title and actions line up with `#content` padding on every page.
- Never a page-local fix (negative margin, painted div, sticky hack). The shared files are SOLE-AGENT only — otherwise report the exact edit.
- A header change touches every screen: name the pages to eyeball, including one narrow-width page.

### Audit as you go — and change nothing else

- On a page you touch, check search, header and alignment against the standards. Bring it up to standard and say so.
- Preserve everything else exactly: design, behaviour, every permission gate, every filter and its default. A migration that drops a filter or a permission check is a failed migration — revert and report.
- Never leave a page half-migrated; if it needs a contract or backend change, leave it working and report under COULD NOT DO.
- Reference implementation for look and behaviour: the SO list, detail and create pages.

---

## Section 28 — Database Changes: schema.ts and Migrations (owner rule 2026-12-01)

Moved here from the erp-backend agent. §5 and §6 rule 9 say HOW migrations are applied; this section says what every change must carry.

### schema.ts and limits

- `apps/api/src/db/schema.ts` is read by services all over the app: add columns, never rename or drop one.
- Never widen a limit or cap on your own — that is a contract change. Report it instead.

### Every migration you write

- A new table ships with RLS in the same file: enable row level security and add policies copied from a comparable neighbouring table (grep the newest migrations that create a table). Never a table without them.
- Before you drop or retype a column, run `select count(*) from public.<table> where <column> is not null;` on TEST. 0 rows → go ahead. More than 0 → STOP, report the count and ask. The same for anything that rewrites or deletes rows.
- Apply the migration on TEST while you write the code that needs it. Code that reaches a database without its column takes the whole module down, even paths that never name the new field (a bare drizzle `.select()` asks for every column in schema.ts).
- You ran it on TEST, so you verify it yourself: a read-back query, and both the statements and the result go in your report. The same file runs on PROD at release.

### A table that should be live (§22)

- Propose it in your report; write the publication migration (§22.3 b) only if the brief asks. For the newest example grep `supabase_realtime` in the migrations folder.
- Name the owners of `LIVE_TABLES` (packages/shared) and `LIVE_TABLE_KEYS` (web) — never edit them.

---

## Section 29 — Dependent Fields: One Cascade Hook (owner rule 2026-12-01)

Moved here from the form-behaviour agent. Any form where one field fills others (Item Code → Part Name, UOM, Rate) follows this.

### The shared hook is the one way to do it

- Use `useFieldCascade` / `cascadeField` from `apps/web/src/lib/use-field-cascade.ts`. Never hand-roll the refill inside an `onChange`.
- If the hook is missing a feature the form needs, extend it in a generic way (controller value, resolve function, source → dependent mapping, fields to skip). Never fork a second copy.
- The hook never fetches by itself: pass `resolve` backed by the module's own list/detail hook (a cached master map or a lookup).

### What the cascade must do

- Controller changes → every dependent is refilled from the new source record, replacing the old value.
- Controller cleared or no match → every dependent the match would fill is reset (no half reset).
- Race-safe: a slower, older lookup must never land after a newer selection. Keep the request-id / abort guard; drop stale replies.
- Never overwrite what the user typed: fields the user owns (Qty, manual Rate, remarks) are not dependents. A field that is both auto-filled and typed uses `userEditable` / `keepUserEdits`.
- Edit forms open with saved data: the first run only records the controller value; nothing cascades until the user changes it.

---

## Section 30 — End-to-End Tests and Test Data on TEST (owner rule 2026-12-01)

Moved here from the erp-test agent. Applies to every session and agent that tests on TEST or creates test data there.

### Where the tests run

- Only against the deployed TEST site (https://test.innovicerp.com, `test` branch, its own database; updated by `deploy-test.sh`, §19). A local dev server cannot load data: the live API sends no CORS header for localhost (checked 2026-09-01). The localhost `playwright.config.ts` is only for the credential-free boot check.
- A spec that loads data is named `flow-<thing>.spec.ts`; `playwright.pages.config.ts` runs only `flow-*.spec.ts`.
- Login comes from `auth.setup.ts` (E2E_EMAIL / E2E_PASSWORD from `apps/web/.env.e2e` or the shell). Never write your own login.
- Run only your own spec, by name. Never the whole suite — 30+ specs all write to the database.
- A spec for a change that is not deployed to TEST yet cannot run; say so instead of calling it done.

### Reuse the standing fixture first

- Read `apps/web/e2e/FIXTURES.md` before building anything. TEST has a standing `E2E_` chain (vendor, purchase request, a 45-line purchase order, an OSP challan). One run once spent 214,000 tokens and 28 minutes rebuilding it.
- Reuse it for anything read-only: printing, lists, search, layout, permissions.
- Build fresh only when your test changes state that chain depends on (receive, complete, cancel) — and say so and why in the report.
- On PRODUCTION (only when the brief says so in words) there is no standing fixture and there must not be one: smallest chain that proves it, and report the undo.

### Building your own test data (owner: "to test any new feature you have right to create test SO, test JC and check new feature")

- When the data a feature needs does not exist, create it on TEST — do not stop with "nothing to test against".
- Typical chain: test Sales Order → plan it into a Job Card → walk that Job Card through its operations (pass the QC ops, log the process ops) until the operation under test has material → exercise the feature.
- Use the app's own screens (Op Entry, QC Call Register, planning screens), never SQL writes: the UI path proves the chain works, and SQL can leave data in a state the app can never reach.
- **Build your own chain, never advance somebody else's.** Never touch a Job Card, SO, PO or challan that already existed: no QC pass on a real job, no completed operation that did not happen, no cancel / approve / edit / delete of a pre-existing record. Fake progress on a real job tells the shop floor work happened when it did not.
- If the chain cannot be built (a master is missing, a screen blocks you), say exactly where it stopped and what was missing.
- Put `E2E_` in a free-text field of every record (customer name, item text, remarks, material, transporter) — document numbers are system-made and cannot carry it — and say which field finds each row.
- Smallest chain that proves it: one SO line, a small quantity, send 1 piece, not 34.
- Before each save know its cascade (quantities and statuses it moves on job cards, POs, stock): read the module's `cascades.ts` where it has one, otherwise the service that saves.
- Undo in the right order: the app's own Cancel / reverse first (it unwinds the cascade), then SQL only if the rows should go — a SQL soft-delete alone does not unwind anything. Nothing auto-removes `E2E_` data (`apps/api/test/global-setup.ts` cleans only `T%-%` codes), so your report is the only cleanup record.

### Live-update check (two browsers)

- Find the screen's mode in `apps/web/src/lib/live-updates/refresh-policy.ts`.
- `'live'`: two browser contexts, two logins (the `E2E_*` admin and `TEST_NONADMIN_*`, today the same admin user, so this proves live refresh and not access), same screen; save in one and assert the other shows the change within about 3 s without reload. Report the delay seen.
- `'poll'`: the same, within its `refetchInterval`. `'on-open'`: assert the change shows on reopen / window focus.

### When a test goes red

- A real defect (wrong label, field in the wrong place, value not saved or read back into the wrong field, page error) → send it to its owner: UI → erp-frontend, API / service / DB → erp-backend. Then re-run your spec and confirm green.
- The app correctly refusing (e.g. "Cannot outsource 1 pcs — only 0 available") is not a bug: build the missing data and try again.
- A weak selector in your own spec is yours to fix.
- Never edit app code yourself, and never edit a spec to turn a red test green. If the app is right and the test was wrong, say so plainly.
- Same test fails three times → stop and report (this is erp-test's own limit in THE AGENT LOOP).
