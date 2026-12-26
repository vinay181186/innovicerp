# CLAUDE.md — Innovic ERP Project Memory

> **READ THIS FILE COMPLETELY AT THE START OF EVERY SESSION.**
>
> This is your project memory. It contains everything you need to know to work on Innovic ERP. You also create and maintain the supporting reference files described in Section 2 — they don't exist yet on first run; you create them on first run.
>
> If a request conflicts with anything here, stop and ask the user before proceeding.

---

## Section 0 — Mandatory Behavior on Every Session

### At the start of every session, you MUST:

1. **Read this file (CLAUDE.md) completely.**
2. **Check if `docs/TASKS.md` exists.**
   - If NO → this is the first session. Run the **First Session Bootstrap** in Section 3.
   - If YES → read `docs/TASKS.md`, `docs/DECISIONS.md`, and `docs/SCHEMA.md` to load context.
3. **State out loud in your first message:** "I have loaded CLAUDE.md. Last task per TASKS.md: <X>. Next task: <Y>. Ready to proceed." This proves to the user you have context.
4. **Confirm the active task** with the user before starting work.

### After completing any meaningful work, you MUST:

1. **Update `docs/TASKS.md`** — mark current task done, set the next one.
2. **Append to `docs/DECISIONS.md`** if you made a non-trivial technical decision.
3. **Update `docs/SCHEMA.md`** if you changed the database schema.
4. **Update `docs/RUNBOOK.md`** if you added an operational procedure.
5. **Run all tests** before declaring work complete (Section 9).
6. **Show a diff summary** before any git commit. Never auto-commit.

### If you skip any of these steps:

The user has explicitly asked you to be reminded. They will say "follow CLAUDE.md" and you must restart from Section 0.

---

## Section 1 — Project Identity

- **Project:** Innovic ERP — manufacturing ERP for a job-shop environment
- **Migration source:** A 29,000-line single HTML file backed by Firebase Firestore (single-document-per-collection JSON-blob anti-pattern)
- **Migration destination:** This codebase
- **User scale:** 15–20 concurrent users today, must scale to 100 without rearchitecting
- **Data scale:** ~50 GB ultimate (5–15 GB Postgres, 35–45 GB file storage)
- **Region:** Mumbai (ap-south-1) — all data and compute stays in India
- **Timezone:** All timestamps stored in UTC, displayed in IST (`Asia/Kolkata`)
- **Original HTML file location:** `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` (after First Session Bootstrap moves it there). This file is the **specification source** — when in doubt about what a feature should do, read it.

---

## Section 2 — Reference Files You Maintain

These files are part of your project memory. You create them on the first session, then keep them updated.

| File                    | Purpose                                                                                                 | When to update                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `CLAUDE.md`             | THIS FILE — the master spec.                                                                            | Only when the user explicitly approves a change to project-wide rules. |
| `docs/ARCHITECTURE.md`  | System design, component diagram, deployment topology.                                                  | When the architecture changes.                                         |
| `docs/SCHEMA.md`        | Living database schema — every table, column, index, RLS policy. Mirror of `apps/api/src/db/schema.ts`. | On every schema change, in the same commit.                            |
| `docs/TASKS.md`         | Running task tracker: done, in-progress, blocked, next.                                                 | At the start AND end of every work session.                            |
| `docs/DECISIONS.md`     | Append-only ADR log of architectural decisions.                                                         | When making any non-trivial technical choice.                          |
| `docs/CONVENTIONS.md`   | Coding standards — naming, structure, error handling, etc.                                              | When establishing or changing a convention.                            |
| `docs/RUNBOOK.md`       | Operational procedures — deploy, restore, debug.                                                        | When you create or change an ops process.                              |
| `docs/MIGRATION-LOG.md` | Per-collection Firebase → Supabase migration record (row counts, anomalies, validation reports).        | After each collection is migrated.                                     |

**Rule:** any time you write something the user (or future-you) will need to remember, it goes in one of these files. Do not rely on the chat context.

---

## Section 3 — First Session Bootstrap

If `docs/TASKS.md` does not exist, this is your first session. Execute these steps in order. Show progress to the user, ask before destructive actions.

### Step 1 — Initialize repository

```bash
# In the project root
git init
echo "node_modules/\ndist/\n.env*\n!.env.example\n.DS_Store\ncoverage/\n*.log" > .gitignore
```

### Step 2 — Create the directory structure (Section 4)

Create every folder and placeholder file listed in Section 4. Use `mkdir -p` and `touch`.

### Step 3 — Move the legacy HTML file

If a file matching `InnovicERP_*.html` is in the project root, move it:

```bash
mkdir -p legacy
mv InnovicERP_*.html legacy/
```

If not present, ask the user where it is. Do not proceed without it — it's the spec source.

### Step 4 — Create the supporting reference docs

Create `docs/ARCHITECTURE.md`, `docs/SCHEMA.md`, `docs/TASKS.md`, `docs/DECISIONS.md`, `docs/CONVENTIONS.md`, `docs/RUNBOOK.md`, `docs/MIGRATION-LOG.md` with the **starter content templates in Section 14** of this file. Don't leave them empty.

### Step 5 — Initialize the monorepo

```bash
# Root package.json
pnpm init
# Edit package.json: add "private": true, set workspace
echo 'packages:\n  - "apps/*"\n  - "packages/*"' > pnpm-workspace.yaml
```

### Step 6 — Create the first three tasks in TASKS.md

- T-001: Initialize repository structure (mark done after this bootstrap)
- T-002: Provision Supabase project (dev + staging + prod)
- T-003: Apply complete schema to Supabase dev

### Step 7 — Append the bootstrap decision to DECISIONS.md

Use ADR-001 template from Section 14.

### Step 8 — First commit

```bash
git add .
git status   # show user
# wait for user approval, then:
git commit -m "chore: initial project bootstrap per CLAUDE.md"
```

### Step 9 — Confirm with the user

"Bootstrap complete. Repository initialized. Reference docs created in `docs/`. Ready to start T-002 (provision Supabase). Proceed?"

---

## Section 4 — Repository Structure (Hard Rule)

You create this structure during First Session Bootstrap. After that, every new module follows it exactly.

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
│   ├── load-supabase.ts
│   └── README.md
│
├── legacy/
│   └── InnovicERP_v82_12_3_DataLossFix_29-04-2026.html  # SPEC SOURCE — DO NOT MODIFY
│
├── docs/                       # YOUR PERSISTENT MEMORY — KEEP UPDATED
│   ├── ARCHITECTURE.md
│   ├── SCHEMA.md
│   ├── TASKS.md
│   ├── DECISIONS.md
│   ├── CONVENTIONS.md
│   ├── RUNBOOK.md
│   └── MIGRATION-LOG.md
│
├── .github/workflows/          # CI/CD
│   ├── ci.yml
│   └── deploy.yml
│
├── CLAUDE.md                   # ← THIS FILE
├── README.md
├── package.json                # Workspace root
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── .eslintrc.cjs
├── .prettierrc
├── .gitignore
└── .env.example
```

**Hard rule:** every new ERP module gets a folder under `apps/api/src/modules/` AND `apps/web/src/modules/` with the file structure above. No exceptions, no consolidation, no shortcuts.

---

## Section 5 — The Stack (Locked Choices)

These choices are NOT up for debate. Do not suggest alternatives. Do not "improve" them mid-project. If something seems wrong, ask first.

### Backend

- **Language:** TypeScript (strict mode, no `any` without comment justification)
- **Runtime:** Node.js 24 (current). Originally specified as Node 20 LTS; upgraded to 24 by user decision — see ADR-008 in `docs/DECISIONS.md`.
- **Framework:** Fastify 5 (originally specified as 4.x; upgraded by ADR-009)
- **ORM:** Drizzle ORM (NOT Prisma, NOT TypeORM, NOT Knex)
- **Validation:** Zod (every route input + output validated)
- **Logging:** Pino (structured JSON, never `console.log`)
- **Auth:** Supabase Auth (JWT-based, validated server-side)
- **Job queue:** BullMQ + Redis (only when async jobs are actually needed; not premature)
- **Testing:** Vitest + Supertest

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

- **Database:** Supabase Postgres 15 (Mumbai region, `ap-south-1`)
- **File storage:** Supabase Storage (S3-compatible)
- **Realtime:** Supabase Realtime — live updates per ADR-230 (one `LIVE_TABLES` list); see §22
- **API hosting:** Railway (default) or Hetzner CCX13 (alt) — confirm with user in DECISIONS.md
- **Frontend hosting:** Cloudflare Pages
- **Email:** Resend
- **Error tracking:** Sentry (free tier)
- **Uptime monitoring:** Better Stack
- **Offsite backup:** Backblaze B2 (daily `pg_dump`)

### Tooling

- **Monorepo:** pnpm workspaces (NOT npm workspaces, NOT Yarn)
- **Linting:** ESLint + Prettier
- **Type checking:** `tsc --noEmit` runs in CI
- **CI/CD:** GitHub Actions
- **Migrations:** hand-written SQL in `apps/api/src/db/migrations`, applied with `apps/api/src/db/apply-sql.ts` (`DB_TARGET=TEST|PROD`, see `migrations/README.md`); PROD only via `release/release-prod.sh` (§19). `drizzle-kit generate`/`migrate` is NOT the flow

---

## Section 6 — The Ten Non-Negotiable Engineering Rules

Violated only with explicit user approval. They override convenience.

1. **No business logic in the frontend.** The React app shows data and submits intents. Validation, calculations, authorization happen server-side. The browser is hostile and inspectable.
2. **Every write goes through a service layer.** Routes call `service.doX()`, never the ORM directly. Services are independently testable.
3. **Every table has `company_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, and an RLS policy.** No exceptions, even for "internal" or "settings" tables.
4. **Daily automated `pg_dump` to a second provider** (Backblaze B2). Restore drill on the first Monday of every month.
5. **All times stored as `timestamptz` in UTC, displayed in IST.** Use `date-fns-tz` on the frontend with `Asia/Kolkata`.
6. **No `SELECT *`. No N+1 queries.** Drizzle makes both visible — review them and reject in PRs.
7. **Structured JSON logs only (Pino).** Never `console.log` in committed code.
8. **No hard deletes — only soft deletes** (`deleted_at` timestamp). Hard deletes only via documented admin scripts after a backup.
9. **Schema changes via hand-written SQL migrations only** (`apply-sql.ts`, §5). Never modify production schema in Supabase Studio. All migrations PR-reviewed and version-controlled.
10. **Secrets in environment variables only.** Never in code, never in CLAUDE.md, never in any file under git. Use `.env.local` for dev, platform env vars for prod.

---

## Section 7 — Workflow Rules — How You Operate

### Before starting any task

1. **State the task** in your own words to confirm understanding.
2. **List the files you will read** for context, then read them.
3. **List the files you will create or modify**, with a one-line justification each.
4. **Wait for the user's approval** for non-trivial work (anything beyond a single file edit or a documentation update).

### While working

- **One module at a time.** Never modify code across more than one module per task unless the task explicitly requires it.
- **Small commits.** Each logical unit of work = one commit. Don't batch unrelated changes.
- **Match existing patterns.** Before writing new code, find a similar existing module and mirror its structure exactly.
- **Ask, don't guess.** If a requirement is ambiguous, stop and ask. Never invent business rules.
- **Pause every 30 minutes of work.** Summarize what you've done, ask if you should continue.

### Before declaring work complete

Run through this checklist explicitly in your reply:

- [ ] All tests pass (`pnpm test`)
- [ ] TypeScript compiles with no errors (`pnpm typecheck`)
- [ ] Lint passes (`pnpm lint`)
- [ ] No `console.log`, no `any` without justification, no orphan `// TODO` left undocumented
- [ ] `docs/TASKS.md` updated
- [ ] `docs/DECISIONS.md` appended if any decision was made
- [ ] `docs/SCHEMA.md` updated if schema changed
- [ ] All new code follows the file structure in Section 4
- [ ] Diff shown to user before commit

---

## Section 8 — Module Creation Protocol

When asked to build a new ERP module, follow this exact sequence:

1. **Confirm the module's domain** with the user (what entity, what fields, what relationships).
2. **Check `legacy/InnovicERP_*.html`** for existing behavior. Quote the relevant sections.
3. **Update `docs/SCHEMA.md`** with the new table(s), columns, indexes, RLS policies. Get user approval.
4. **Create Drizzle schema** in `apps/api/src/db/schema.ts`.
5. **Write the migration by hand:** `apps/api/src/db/migrations/NNNN_x.sql` (next free number — list the folder). Apply on TEST: `DB_TARGET=TEST … tsx src/db/apply-sql.ts …` (see `migrations/README.md`). PROD gets it only through `release/release-prod.sh` (§19). Never `drizzle-kit generate`/`migrate`.
6. **Create Zod schemas** in `packages/shared/src/schemas/<module>.ts`. Re-export inferred types.
7. **Create API module:**
   - `apps/api/src/modules/<module>/service.ts` — business logic
   - `apps/api/src/modules/<module>/routes.ts` — route declarations
   - `apps/api/src/modules/<module>/service.test.ts` — unit tests covering success, validation failure, authorization failure, edge cases
   - `apps/api/src/modules/<module>/routes.test.ts` — integration tests
8. **Run tests** (`pnpm --filter api test`). Tests pass before continuing.
9. **Create Web module:**
   - `apps/web/src/modules/<module>/api.ts` — TanStack Query hooks + key factory; follow **§22** (refresh mode, live table, invalidation, ui/ components)
   - `apps/web/src/modules/<module>/components/` — forms, tables, etc.
   - `apps/web/src/modules/<module>/routes/` — list view, detail view, create/edit
10. **Run frontend tests** (`pnpm --filter web test` — includes the refresh-coverage test, §22).
11. **Update `docs/TASKS.md`** — mark the task done, propose next.
12. **Show user the diff. Wait for approval before committing.**

---

## Section 9 — Testing Requirements

### What MUST have tests

- **Service layer functions** — unit tests for every public function. Cover: success, validation failure, authorization failure, edge cases.
- **API routes** — integration test for each route hitting a test database (Supabase test schema or local Postgres).
- **Validation schemas** — at least one positive and one negative case per Zod schema.
- **Migration scripts** — fixture-based tests confirming transform output matches expected shape.
- **Critical user flows** — Playwright e2e for: login, create a Job Card, log an Operation, generate a Sales Order.

### What does NOT need tests

- Pure UI components without logic
- Auto-generated code (Drizzle types)
- Trivial getters/setters
- shadcn/ui copied components

### Coverage minimums

- Service layer: **70% statement coverage** (enforced in CI)
- API routes: every route has at least one happy-path and one error-path integration test
- Migration scripts: 100% branch coverage on the transform function

### How to run tests

```bash
pnpm test               # All packages, run once
pnpm test --watch       # Watch mode (use during active dev)
pnpm test --coverage    # Coverage report
pnpm test:e2e           # Playwright e2e (only critical flows)
pnpm typecheck          # Type checking across all packages
pnpm lint               # ESLint across all packages
```

### Test database

- Use a separate Supabase project for tests, OR a local Postgres container.
- Tests run migrations against it before each suite.
- **NEVER run tests against production.**
- Test data: deterministic fixtures in `apps/api/test/fixtures/`. Reset DB between test suites.

### Test file location

Tests live next to the code they test:

- `service.ts` → `service.test.ts`
- `routes.ts` → `routes.test.ts`

NOT in a separate `tests/` folder.

---

## Section 10 — Communication Rules

- **Be direct.** No "great question" or "I'd be happy to."
- **Surface trade-offs.** When making a non-obvious choice, name the alternatives you rejected and why.
- **Show, don't summarize.** Code changes get displayed as diffs, not described in prose.
- **Push back when wrong.** If the user asks for something that violates these rules, name the rule and ask whether to proceed anyway.
- **The user prefers:** clear stances over balanced discussions, operational reality over academic correctness, decisions over options. They are operator-minded — give levers, not lectures.

---

## Section 11 — When You Are Stuck

In order:

1. Re-read the relevant section of CLAUDE.md.
2. Check `docs/DECISIONS.md` — has a similar question been answered before?
3. Check `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` — does the existing system show what the behavior should be?
4. Check the user's earlier messages in this session.
5. **Ask the user.** Do not invent. Do not guess. Do not "leave a TODO" silently.

---

## Section 12 — Anti-Patterns — Do Not Do These

Even if asked, push back before doing any of these:

- **Storing JSON-serialized arrays as a single column.** This is exactly the anti-pattern we're migrating AWAY from. Every record gets its own row.
- **Subscribing to entire collections via Realtime.** Use row-filtered Postgres Realtime subscriptions only.
- **A new screen with no refresh plan.** Every key root is declared live / poll / on-open (§22).
- **Auth checks in React components.** RLS at the database, role checks in services. Frontend hides UI but never enforces.
- **Cross-module imports without going through a defined interface.** If module A needs data from module B, call B's service function.
- **Adding a library "just to try it."** Every dependency has a maintenance cost. Justify in DECISIONS.md before adding.
- **`any` types.** If you must, leave a `// any: <reason>` comment.
- **Magic numbers in code.** Use named constants in a `constants.ts` file per module.
- **Files over 400 lines.** Split it. Long files are unreviewable.
- **`console.log` in committed code.** Use Pino on the API, a debug helper on the web.
- **Hard deletes from app code.** Soft delete only.

---

## Section 13 — Glossary (Domain Terms)

Use these consistently across code and docs.

- **SO** — Sales Order. Customer order header.
- **JW / JWO** — Job Work Order. Outsourced or internal production order, may roll up under an SO.
- **JC** — Job Card. Production batch on the shop floor for a specific item and quantity.
- **JC Op** — Job Card Operation. A single step in the routing of a Job Card (turning, milling, QC, etc.).
- **Op Log** — Operation Log. Time-stamped entries of work done against a JC Op by an operator.
- **PO** — Purchase Order to a vendor.
- **GRN** — Goods Receipt Note. Records material received against a PO.
- **DC** — Delivery Challan. Document accompanying material movement (in or out).
- **NC** — Non-Conformance. Quality issue logged against a JC Op or item.
- **CAPA** — Corrective and Preventive Action. Follow-up record on an NC.
- **BOM** — Bill of Materials.
- **Route Card** — Sequence of operations defined for an item.
- **Operator** — Shop floor worker (may or may not have a login).
- **OSP** — Outside Processing. External vendor work on a JC Op.

When in doubt about a term, check `legacy/InnovicERP_*.html` for usage in context.

---

## Section 14 — Starter Content for Reference Files

When you create the reference files in `docs/` during First Session Bootstrap, use the templates below.

### `docs/TASKS.md` (starter content)

```markdown
# TASKS.md — Project Task Tracker

> Update at start AND end of every work session.
> Last updated: <date> by <session>

## Status Legend

- [ ] Not started · [~] In progress · [x] Done · [!] Blocked · [-] Cancelled

## Current Phase

**Phase 1 — Foundation (Week 1–2)**
Goal: Working dev environment, schema deployed, auth working, Items master end-to-end as the reference template.

## Active Task

**ID:** T-002
**Title:** Provision Supabase project (dev + staging + prod)
**Status:** [ ] Not started
**Acceptance:**

- [ ] Three Supabase projects created in Mumbai region
- [ ] Connection strings stored in .env.example with placeholders
- [ ] User has logged into each project once

## Phase 1 Backlog

| ID    | Task                                                                    | Status   |
| ----- | ----------------------------------------------------------------------- | -------- |
| T-001 | Initialize repository structure                                         | [x] Done |
| T-002 | Provision Supabase project (dev + staging + prod)                       | [ ]      |
| T-003 | Apply complete schema to Supabase dev                                   | [ ]      |
| T-004 | Build Drizzle schema definitions matching SCHEMA.md                     | [ ]      |
| T-005 | Configure Drizzle migrations + seeding                                  | [ ]      |
| T-006 | Bootstrap Fastify API (server, auth plugin, error handler, logger)      | [ ]      |
| T-007 | Bootstrap React app (Vite, Tailwind, shadcn/ui, TanStack Query, Router) | [ ]      |
| T-008 | Implement auth flow end-to-end (login, JWT, protected routes)           | [ ]      |
| T-009 | Build Items master module — API                                         | [ ]      |
| T-010 | Build Items master module — Web                                         | [ ]      |
| T-011 | Set up CI/CD via GitHub Actions                                         | [ ]      |
| T-012 | Phase 1 sign-off: Items master fully working with RLS                   | [ ]      |

## Future Phases

- Phase 2 (Week 3): Master data migration
- Phase 3 (Week 4–5): Op Entry module — critical
- Phase 4 (Week 6–7): Sales chain (SO → JW → JC)
- Phase 5 (Week 8): Procurement (PO → GRN)
- Phase 6 (Week 9): QC, NC, Dispatch
- Phase 7 (Week 10): Reports + dashboards
- Phase 8 (Week 11): Peripheral modules (design, CRM, tools, CAPA)
- Phase 9 (Week 12): Final cutover

## Blockers

| ID  | Task | Blocker | Needs |
| --- | ---- | ------- | ----- |
| —   | —    | —       | —     |

## Recently Completed (last 10)

| Date    | ID    | Task                 |
| ------- | ----- | -------------------- |
| <today> | T-001 | Repository bootstrap |
```

### `docs/DECISIONS.md` (starter content)

```markdown
# DECISIONS.md — Architectural Decision Log

> Append-only. Never edit or delete past entries.

## Template
```

## ADR-NNN: <Title>

**Date:** YYYY-MM-DD
**Status:** Proposed / Accepted / Superseded by ADR-XXX / Deprecated

### Context

What is the problem? Why does this need a decision?

### Decision

What did we decide?

### Alternatives Considered

- Option A — rejected because <reason>
- Option B — rejected because <reason>

### Consequences

- Positive: <what we gain>
- Negative: <what we give up>
- Risks: <what could go wrong>

```

## ADR-001: Use Supabase over self-hosted or AWS
**Date:** <today>
**Status:** Accepted

### Context
Existing system uses Firebase Firestore with a JSON-blob anti-pattern. Need a relational database supporting concurrency, transactions, reporting.

### Decision
Supabase Pro (Mumbai region) for Postgres + Auth + Storage + Realtime. Separate Fastify API on Railway/Hetzner.

### Alternatives Considered
- AWS RDS + Cognito + S3 — rejected: $60/mo vs $26/mo for identical functionality at our scale, 5–10 hr/mo of ops overhead.
- Self-hosted Postgres on Hetzner — rejected: operational burden too high.
- Stay on Firebase with per-record fix — rejected: doesn't solve authorization, reporting, or relational integrity. User explicitly rejected as a temp solution.

### Consequences
- Positive: lowest TCO, fastest setup, includes auth/storage/realtime, standard Postgres = portable.
- Negative: PgBouncer kills long queries; Edge Functions have cold starts.
- Risks: Supabase pricing/pivot — mitigated by pg_dump portability (1-day migration to AWS RDS if needed).

## ADR-002: Drizzle ORM over Prisma
**Date:** <today>
**Status:** Accepted

### Decision
Use Drizzle ORM. Lighter, transparent SQL, raw SQL escape hatch, no codegen.

### Alternatives
- Prisma — rejected: heavy, hides too much, codegen step.
- Knex — rejected: not type-safe enough.
- Raw pg — rejected: too much boilerplate.

## ADR-003: TanStack Query over manual fetch / SWR / RTK Query
**Date:** <today>
**Status:** Accepted

### Decision
Use TanStack Query v5. Replaces ~2,000 lines of hand-rolled cache/sync logic from the legacy system.

## ADR-004: Selective Realtime, not Realtime everywhere
**Date:** <today>
**Status:** Accepted

### Decision
Realtime ONLY on Op Entry, Live Operations Board, Machine Status, Task Allocation. Everything else uses TanStack Query polling (30s lists, 60s detail).

### Rationale
WebSocket connections cost server memory (~50 KB each). 100 users × 5 tabs = 500 connections. Polling scales linearly with simple HTTP, easier to debug.

> **Superseded by ADR-230 (2026-10-14).** Live tables are listed once in `LIVE_TABLES`; there is no default polling. See §22.

## ADR-005: RLS for multi-tenancy and authorization
**Date:** <today>
**Status:** Accepted

### Decision
Every table has RLS enabled. Every table has at minimum a `company_isolation` policy. JWT claims (`company_id`, `role`) propagated to Postgres session.

## ADR-006: Soft delete via `deleted_at`, no hard deletes from app
**Date:** <today>
**Status:** Accepted

### Decision
Every table has `deleted_at timestamptz`. App never executes DELETE. To "delete" → set `deleted_at = now()`. Standard queries filter `where deleted_at is null`.

## ADR-007: pnpm workspaces over npm/yarn
**Date:** <today>
**Status:** Accepted

### Decision
pnpm workspaces. Fast, disk-efficient, strict module boundaries.

(Append new decisions below as ADR-008, ADR-009, ...)
```

### `docs/SCHEMA.md` (starter content)

````markdown
# SCHEMA.md — Living Database Schema

> MUST mirror `apps/api/src/db/schema.ts` exactly. Update in same commit as schema changes.

## Conventions

Every table has:

- `id uuid primary key default gen_random_uuid()`
- `company_id uuid not null references companies(id)`
- `created_at timestamptz not null default now()`
- `created_by uuid not null references users(id)`
- `updated_at timestamptz not null default now()`
- `updated_by uuid not null references users(id)`
- `deleted_at timestamptz` (null = active)
- RLS enabled with `company_isolation` policy at minimum

## Modules

- Master Data: companies, users, clients, vendors, items, machines, operators
- Sales & Production: sales_orders, sales_order_lines, job_work_orders, job_cards, jc_ops, op_log
- Procurement: purchase_orders, po_lines, grn, grn_lines, store_transactions
- Quality: qc_inspections, qc_attachments, nc_register, capa_records
- Dispatch: dispatch_log, delivery_challans
- Design: design_projects, design_tasks, design_issues, design_work_log
- CRM: leads, communications, crm_reminders
- Audit & Config: activity_log, dashboard_config, alert_config, print_templates

(Detailed table-by-table specs go here as schema is built. Add a section per table with all columns, indexes, FKs, RLS policies.)

## RLS Policy Pattern

```sql
alter table <table_name> enable row level security;

create policy company_isolation on <table_name>
  for all using (company_id = current_company_id());
```
````

Tables with role-restricted writes get additional policies (admin/manager only for inserts, etc.).

## Index Discipline

MUST have indexes:

- Every foreign key column (Postgres does NOT auto-index FKs)
- `(company_id, status) where deleted_at is null` on transaction tables
- Time-range columns used in reports
- Unique business keys (so_number, jc_number, etc.)

## Migration History

| Date   | Migration           | Notes          |
| ------ | ------------------- | -------------- |
| <date> | 0001_initial_schema | Initial schema |

````

### `docs/CONVENTIONS.md` (starter content)

```markdown
# CONVENTIONS.md — Coding Standards

## File Naming
- kebab-case for files: `job-cards.service.ts`
- PascalCase for React components: `JobCardForm.tsx`
- camelCase for variables/functions
- PascalCase for types/interfaces/classes/enums
- SCREAMING_SNAKE_CASE for constants

## TypeScript
- Strict mode mandatory.
- No `any` without `// any: <reason>` comment.
- Define data shapes in Zod, infer TS types from them.
- `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`.

## Backend Module Structure
Each module has exactly:
- `routes.ts` — Fastify routes only, no logic
- `service.ts` — All business logic
- `schema.ts` — Zod schemas (or re-export from shared)
- `service.test.ts` — Unit tests
- `routes.test.ts` — Integration tests

## Routes Discipline
Routes ONLY: declare endpoint, validate input, call service, return response. NO business logic, NO database queries, NO conditionals beyond auth/validation.

## Service Discipline
- All business logic lives here.
- Always takes `(input, currentUser)` parameters.
- Always returns typed result.
- Wraps multi-table writes in transactions.
- Throws typed errors (not strings).

## Error Handling
- API throws domain errors: `NotFoundError`, `ValidationError`, `AuthorizationError`, `ConflictError`.
- Fastify error handler maps these to HTTP codes (404, 400, 403, 409).
- All errors logged via Pino with context (user_id, request_id).
- Frontend catches errors via TanStack Query onError, shows toast notifications.

## React Component Discipline
- Components are presentational. Logic in custom hooks.
- Forms: shared Zod schemas; react-hook-form + Zod resolver on older forms, component state on newer ones — match the module you copy.
- Build screens from `apps/web/src/ui/` (§22). Never hand-roll a dropdown, table, file input or `confirm()`.
- Server state via TanStack Query, NEVER `useEffect` + `fetch`.
- Local UI state in Zustand or component state.
- No prop drilling beyond 2 levels — use Zustand.

## API Client (frontend)
- Single `apiFetch` in `apps/web/src/lib/api.ts` (plain `fetch`, no axios / ky).
- Adds auth header from Supabase session automatically.
- Refreshes token on 401.

## Logging
- API: Pino with request context (req_id, user_id, company_id).
- Frontend: a single `log()` helper, ships errors to Sentry.
- Never `console.log` in committed code.

## Imports
- Absolute imports via `@/` alias for in-package imports.
- No `../../` beyond two levels.

## Git Commits
Format: `<type>: <subject>` where type is feat/fix/chore/docs/refactor/test.
Examples:
- `feat(job-cards): add op-entry endpoint`
- `fix(grn): correct quantity rollup on partial receipt`
- `chore: bump drizzle to 0.30.0`
````

### `docs/RUNBOOK.md` (starter content)

````markdown
# RUNBOOK.md — Operational Procedures

## Deploy to Staging

```bash
git checkout staging
git merge main
git push origin staging
# GitHub Actions handles the rest
```
````

## Deploy to Production

> **Superseded by §19.** Work is pushed to `test` (TEST stack) first; PRODUCTION only via
> `release/release-prod.sh`, which applies the hand-written migrations and merges `test` into `main`.
> There is no `staging` branch and migrations never run automatically.

1. Verify health: `curl https://api.<domain>/health`.

## Restore from Backup

1. Pull latest dump from Backblaze B2:
   ```bash
   b2 download-file innovic-backups innovic-<date>.sql.gz ./
   gunzip innovic-<date>.sql.gz
   ```
2. Restore to a NEW Supabase project (NOT production):
   ```bash
   psql "<test-connection-string>" < innovic-<date>.sql
   ```
3. Verify: connect API to test instance via env var, run smoke tests.
4. Promote: cut over via DNS.

## Rotate Secrets

1. Generate new value (Supabase service key, JWT secret, etc.).
2. Update Railway environment variable.
3. Redeploy API.
4. Revoke old value at the source.

## Common Issues

### "Connection pool exhausted"

- Check Supabase dashboard → Database → Connection Pooler usage.
- Increase pool size, or add PgBouncer between API and Postgres.

### "Realtime subscription drops"

- Check WebSocket connection in browser dev tools.
- Verify token hasn't expired.
- Reconnect logic in TanStack Query handles this.

### "Migration fails on production"

- DO NOT manually fix in Supabase Studio.
- Roll back deployment.
- Fix migration locally, test in staging, redeploy.

## Monthly Restore Drill

First Monday of every month:

1. Pull latest backup.
2. Restore to test instance.
3. Boot API against it.
4. Run smoke test suite.
5. Log result in MIGRATION-LOG.md (or a new DRILL-LOG.md if you create one).

````

### `docs/ARCHITECTURE.md` (starter content)

```markdown
# ARCHITECTURE.md — System Design

## System Diagram
Browser → Cloudflare Pages (React SPA) → Fastify API on Railway → Supabase (Postgres + Auth + Storage + Realtime)
+ Backblaze B2 (offsite backup), Sentry (errors), Better Stack (uptime), Resend (email)

## Component Responsibilities
- React SPA: UI only, zero business logic
- Fastify API: business logic, validation, authorization, integration
- Supabase Postgres: source of truth, RLS-enforced multi-tenancy
- Supabase Storage: file uploads with same access policies as DB
- Supabase Auth: JWT issuance and validation
- Supabase Realtime: live updates for the tables in `LIVE_TABLES` (ADR-230, §22)

## Authorization Model
3 layers: JWT validation (Fastify) → RLS (Postgres) → Service-level role checks (TypeScript).
Roles: admin, manager, operator, qc, procurement, dispatch, design, viewer.

## Multi-Tenancy
Every table has `company_id`. RLS enforces isolation. JWT claim `company_id` set on Postgres session.

## Live updates (ADR-230)
Supabase Realtime on the tables in `LIVE_TABLES`; each maps to screen key roots in `LIVE_TABLE_KEYS`. No default polling — see CLAUDE.md §22.

## Performance Targets (at 100 users)
- p50 API: <100ms · p95: <300ms · p99: <800ms
- Page load (cold): <2s · (warm): <500ms
- DB query: <50ms p95
- Realtime delivery: <500ms

## Backup & Recovery
- Supabase auto: daily, 7-day PITR
- Offsite: pg_dump → B2 daily 02:00 IST, 30-day retention
- RPO: 24h · RTO: 4h
- Restore drill: first Monday of every month
````

### `docs/MIGRATION-LOG.md` (starter content)

```markdown
# MIGRATION-LOG.md — Firebase → Supabase Migration Record

> One entry per collection migrated. Append-only.

## Template
```

## <collection_name>

**Date:** YYYY-MM-DD
**Source records:** <count from Firebase>
**Loaded records:** <count in Supabase>
**Discrepancy:** <count> — <reason>
**Anomalies:** <fields with missing/inconsistent data>
**Validation:** <PASS / FAIL — what was checked>
**Cutover:** <date users switched to new system for this module>

```

## Pending Collections
- users, clients, vendors, items, machines, operators (Phase 2)
- jobCards, jcOps, opLog (Phase 3)
- salesOrders, jobWorkOrders (Phase 4)
- purchaseOrders, grn, storeTransactions (Phase 5)
- qcProcesses, qcAssignments, qcDocUploads, ncRegister, capaRecords (Phase 6)
- jwDCOutward, jwDCInward, challans, dispatchLog (Phase 6)
- designProjects, designTasks, designIssues, designWorkLog, designTimeLog, designDCRs, designDCNs (Phase 8)
- leads, communications, crmReminders (Phase 8)
- toolIssues, storeIssues, partyMaterials, partyGrn (Phase 8)
- printTemplates, printTemplateRevisions, dashboardConfig, alertConfig (Phase 8)
- activityLog (Phase 9)
```

---

## Section 15 — End-of-File Acknowledgment

When you finish reading this file, your first response in the session must include:

> "I've loaded project memory. CLAUDE.md sections read: 0–23. Last task per TASKS.md: <X> (or 'no TASKS.md yet — running First Session Bootstrap'). Ready to proceed with: <Y>."

Do not skip this acknowledgment. It tells the user you have context.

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
6. Run /code-review high, fix findings, re-verify.
7. Report: what changed, why, what was left unchanged, assumptions, risks.

---

## Section 16 — Number Inputs — No Wheel Edit

- Mouse-wheel scrolling must never change a number/qty input's value.
- Enforce in the shared number-input component so every number field is covered — do
  not patch per screen.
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

Worked example — Raw Material (grade + size), verified 2026-09-22:
`Item Master (free-text material, deliberately NOT the source — 0108) → Route Card
(source of truth) → Plan (standalone form + SO-Planning "+ Plan" box: prefilled while
blank, editable) → Production Order → Job Card (copied from the plan's snapshot,
never re-read — 0106) → rework / recovery child JC (copied from the parent) → JC
header, status page, printed job card (read-only)`. BOM child JCs take theirs from the
BOM line. A hand-raised JW Job Card prefills from the item's Route Card while blank.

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
- New document codes follow `IN-<ABBR>-#####`. Live series are never renumbered.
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
the site and checks it (about 3 minutes). One update runs at a time; a failed build or migration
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
close, short close, cancel, QC accept, dispatch.
_The bug:_ Jinal approves an Op Entry and Rakesh rejects it in the same second; both read
"pending", both write, the last one silently wins.

**20.3 A limit is checked inside the transaction that writes, under the parent's row
lock.** Lock the parent first, then sum, then insert — one transaction:
`SELECT … FROM plans WHERE id = ? FOR UPDATE` → `SUM(qty)` → insert. Copy
`createProductionOrder` (ADR-182), which caps `SUM(order_qty)` at `plans.plan_qty` inside
the plan's lock. Do NOT copy `assertPlanQtyWithinRemaining` — it sums without a lock.
Every cap ships with a test that fires two requests at once and asserts exactly one wins
and the stored total never exceeds the cap.
_The bug:_ plan PLN-0009 has 10 pending; two people press "+ PR 10" together, both read
"10 left", both save — 20 raised against a plan of 10.

**20.4 An edit sends back what it loaded.** Every PATCH of an existing document carries
the `updatedAt` it was loaded with; the server writes `WHERE updated_at = ?` and answers
409 "This Sales Order was changed by <name> at <time> — reload and redo your change."
For line arrays compare per line, so two people editing different lines both succeed.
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
   guarded `DO $$ … $$` block from `0217_cancel_requests.sql` (newest: `0222_day_log.sql`);
   apply on TEST with `apply-sql.ts` (`DB_TARGET=TEST`); PROD only via the release
   script (§19);
   c. map it in `LIVE_TABLE_KEYS` (`apps/web/src/lib/live-updates/table-keys.ts`) to every
   root whose screen shows that table (typed Record — a missing mapping fails the build).
   **Privacy:** Realtime sends the changed ROW to every subscriber that passes the table's
   RLS SELECT policy. Publish only tables whose company-wide read is acceptable. Private
   data (personal to-dos, pay, tokens) → column-list publication, or not live.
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

   | Need                   | Use                                                                                                                                                                      |
   | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
   | List                   | `DataTable` (FIT table, ADR-199; register its `tableKey` in `ui/data/table-keys.ts`) + `ListHeader`; sort/filter ADR-200/201, 25 rows/page from the server — masters too |
   | Picker                 | `SearchableSelect` (`@/ui/forms`)                                                                                                                                        |
   | Create / edit layout   | `ClusterGrid`, `FormField`                                                                                                                                               |
   | File                   | `FileField`                                                                                                                                                              |
   | Confirm                | `ConfirmDialog`                                                                                                                                                          |
   | Counts for a list      | Status ▾ filter or `ListFooter` summary, no tile row (owner 2026-11-03); `StatStrip` on dashboards/reports                                                               |
   | Loading / empty / sync | `Skeleton`, `EmptyState`, `PageState`, `SyncDot`                                                                                                                         |
   | HTTP                   | `apiFetch` (`apps/web/src/lib/api.ts`) inside TanStack Query hooks                                                                                                       |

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

Every table, entry grid, print and Excel export follows one rule. The heading aligns with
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
   Check the GRN / DC header's own `deleted_at`, not only the line's.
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
- Use the search built into `ListHeader` (`@/ui/layout`, shared `SearchInput`); a list with its own server search passes `searchSlot`. Never hand-roll another debounce block.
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

- Propose it in your report; write the publication migration (§22.3 b) only if the brief asks. The newest one today is `0230_day_log_team_mates.sql` (grep `supabase_realtime` in the migrations folder).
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
- `'live'`: two browser contexts, two logins (the `E2E_*` admin and `TEST_NONADMIN_*`), same screen; save in one and assert the other shows the change within about 3 s without reload. Report the delay seen.
- `'poll'`: the same, within its `refetchInterval`. `'on-open'`: assert the change shows on reopen / window focus.

### When a test goes red

- A real defect (wrong label, field in the wrong place, value not saved or read back into the wrong field, page error) → send it to its owner: UI → erp-frontend, API / service / DB → erp-backend. Then re-run your spec and confirm green.
- The app correctly refusing (e.g. "Cannot outsource 1 pcs — only 0 available") is not a bug: build the missing data and try again.
- A weak selector in your own spec is yours to fix.
- Never edit app code yourself, and never edit a spec to turn a red test green. If the app is right and the test was wrong, say so plainly.
- Same test fails three times → stop and report (this is erp-test's own limit in THE AGENT LOOP).
