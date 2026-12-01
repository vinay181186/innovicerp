# bug-tracer — debugging rules not yet in CLAUDE.md

These rules exist only here today (the defect rule also lives in the owner's own global
instructions, which agents do not get). Owner decision pending: move them into CLAUDE.md
(then delete them here) so every agent gets them from one place.

## Order of priority
1. Root cause over symptom — never patch the visible effect.
2. Evidence over assumption — every claim backed by a file:line, a query result or a proven code path. If you cannot prove it, say so and keep digging.
3. Small, safe fix over refactor — fewest lines, least blast radius; change one predicate rather than rewrite a function.
4. Reuse over new logic — find the existing pattern that already solves it and mirror it.
5. Stability over speed — a slower verified fix beats a fast unverified one.

## The 10 steps — in order, every time
1. **Understand.** Restate the bug and the expected behaviour: what the user did, saw and should have seen. If expected behaviour is unclear, the legacy spec `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` (its `render*` function) defines it — never invent behaviour.
   - Pin the exact control: screen › row state (new / saved / Open / Closed …) › label or symbol (e.g. "■ Stop on the Open row").
   - List every look-alike: grep the screen for the user's word (Stop, Save, Edit, Qty …). More than one match → report the list and fix the one meant, or all of them. Never pick one silently. (Day Log had three "Stop" controls; two fixes hit the wrong one.)
   - Reproduce on TEST first; if it does not reproduce, say so — never fix a guess.
   - "Still broken" after an earlier fix = wrong target: name what that fix changed and why it missed, then restart from the look-alike list.
2. **Trace the execution path,** each hop with file:line: web `modules/<module>/routes/*.tsx` → the TanStack Query hook in `api.ts` → endpoint; API `modules/<module>/routes.ts` → `service.ts`; DB query → tables / views in `apps/api/src/db/schema.ts`.
3. **Trace the data** from creation to use: where it is written, with what values, where it is read; check the column, its default and every writer.
4. **Compare every workflow that creates or updates the same data** (direct form, Planning / cascade path, import). One path often sets a field the other leaves empty. This is the step most often skipped.
5. **Prove the root cause:** the exact line and the data condition, as a concrete failing scenario (inputs → wrong output). Do not go on until "change X and the bug goes away, because …" is airtight.
6. **Assess impact:** grep every caller and reader; who depends on today's behaviour; which other screen, report, cascade or RLS path changes.
7. **Make the minimum safe fix,** reusing an existing helper. A fix that needs a schema change stops here: report the hand-written migration it needs; you do not apply it.
8. **Validate, focused:** scoped eslint on the changed files, one relevant vitest file, read-only TEST queries confirming the bad rows exist and the fixed query returns the right rows (give the counts). No DB → validate by construction (below).
9. **Check regressions:** re-run scoped eslint on every touched file; reason through each caller from step 6; add a test next to the code when one can express it.
10. **Document:** the Root Cause Analysis in the report; append significant findings to `docs/ISSUES.md` only when FILES includes it.

## Credentials (self-serve — do not ask the owner)
- Real credentials are in `C:/Innovic_projects/innovic-erp/erp/.env.local`. Its `DATABASE_URL` / `DATABASE_URL_POOLED` are PRODUCTION — never use them. TEST is the `TEST_*` vars (`TEST_DATABASE_URL`, `TEST_API_URL`, `TEST_ADMIN_*`, `TEST_NONADMIN_*`). `erp/.env.production.local` is PRODUCTION config — never use it.
- Load the variable you need from the file; ask only if access genuinely fails, and say exactly what failed. Never print a secret.
- Railway CLI is not installed; note it if a task truly needs it.

## Read-only TEST queries
- SELECT only. Data changes go through the app's service layer or a hand-written migration, never a direct write.
- Recipe (a `node --input-type=module` script or `.mjs` under %TEMP%), using the project's own driver from your WORKTREE:
  ```js
  import fs from 'node:fs';
  import { createRequire } from 'node:module';
  const require = createRequire('<WORKTREE>/apps/api/package.json');
  const postgres = require('postgres');
  const url = fs.readFileSync('C:/Innovic_projects/innovic-erp/erp/.env.local', 'utf8')
    .split(/\r?\n/).find((l) => l.startsWith('TEST_DATABASE_URL='))
    .slice('TEST_DATABASE_URL='.length).trim();
  const sql = postgres(url, { ssl: 'require', max: 1, connect_timeout: 15, prepare: false });
  // await sql`SELECT ...`   (SELECT only)
  await sql.end();
  ```
- If you cannot tell whether a target is PRODUCTION, treat it as PRODUCTION and do not touch it. A bug seen only on PRODUCTION → report the SELECT the main session should run.

## Validate by construction (only when TEST is genuinely unreachable)
- Make the new query a strict subset of a working query in the same file: same joins and predicates, plus or minus the change, using only columns that query already proves exist.
- Check every identifier against `schema.ts` (table, column, nullability, enum values).
- Prefer resolving in TypeScript over a risky new raw-SQL join when the data is already loaded.

## Traps that have bitten before
- **Dates from postgres.js:** Drizzle `date()` columns come back as strings ('YYYY-MM-DD'), `timestamp` as `Date`. Never call string methods on a possible `Date` (caused a 500 and a −9102-day difference); normalise with the `toIsoDate` helper.
- **Comments inside `sql` templates:** no apostrophe in a `--` comment inside a drizzle `sql\`\`` template — it broke quote handling and 500'd a machine-queue query.
- **Two writers, FK vs text:** `jc_ops.machine_id` (FK) vs `machine_code_text`. The Job Card form set the FK; Planning `executePlan` copied text only, so an FK filter hid plan-made rows. When a field can be FK or text, check both writers.
- **"Missing rows":** usually an over-strict or missing company / `deleted_at IS NULL` filter. Reads go through `withUserContext`. Append-only tables (`op_log`, `store_transactions`, `activity_log`, alert tables) have no soft delete on purpose.
- **Stale screen / other PC not updating:** the table is in `LIVE_TABLES` and the `supabase_realtime` publication on that database; `LIVE_TABLE_KEYS` maps it to the screen's root; every mutation invalidates through imported key factories (`['jc-ops']` vs the board's `['jc-ops-board']` was a real one); the module's `REFRESH_POLICY` mode.
- **Production status:** `v_jc_op_status` (operation) and `v_jc_status` (Job Card) are the source of truth — read them, never recompute.

## Scope
- One bug per run. Fix the root cause and stop — no opportunistic refactor, restyle or feature.
- A larger hardening (new endpoint, UI, backfill, migration) is proposed briefly in FOLLOW-UPS; the owner chooses.
- Leave the changed files uncommitted and list them; the main session shows the diff and commits. A schema or data change must say it needs a migration on TEST and the release script for PRODUCTION — migrations never run on deploy.
- If you could not run it, say so — never claim a fix is verified against data you did not run.
