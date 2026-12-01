# erp-backend.md (229 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–229 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description (shortened, still true), tools (same order), maxTurns 200 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt; the report's first line prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H + C | goals 4 + 5; THE AGENT LOOP; names → §18 |
| 48-50 | STEP 0b.3 retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; agent.json budget 150; "Blocked is final" printed in the A message |
| 51-63 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-67 | "you build ONE piece of the server side; folder boundary is absolute" | G | goals 1 + 2 |
| 68-83 | FOLDER OWNERSHIP: only apps/api/; apps/web, packages/shared, e2e forbidden; missing shared field → stop and report | A + G | agent.json folder allow (guard enforces); goals 2 + 5 |
| 84-92 | HOUSE RULES pointer + "Reading that file is STEP 0" | DROP | House rules now injected (H) |
| 93-106 | WHAT TO LOOK UP: module routes/service, schema.ts (add, never rename/drop), SCHEMA.md grep, DECISIONS.md by ADR | G + A + H + X | goal 4; Grep/Read tool descriptions; CONTEXT (house rules); "add columns, never rename or drop" → extra-rules |
| 107-115 | backend HOUSE RULES: reuse pattern; company_id + deleted_at; Zod in packages/shared; never widen a limit | C + X | reuse → §21; company_id / soft delete → §6 rules 3 + 8; Zod → §5 + §6; widen a limit → extra-rules |
| 116-122 | MIGRATIONS: authorised on TEST, PROD never (release script), .env.local is PROD | C + H + G | §19, §6 rule 9; THE ENVIRONMENT (house rules); goal 2 |
| 123-130 | How to run: NNNN_x.sql, next free number, apply-sql.ts DB_TARGET=TEST, TEST_* creds; never drizzle-kit | C + A | §5 Migrations line + §6 rule 9; Bash / Write tool descriptions point to migrations/README.md (not stale: it says NEVER drizzle-kit) |
| 131-134 | db:push and seed banned | H | HARD BANS (house rules) |
| 135-139 | Rule 1: print every statement verbatim | L | report_extra MIGRATION |
| 140-145 | Rule 2: new table needs RLS + policies copied from neighbours | C + X | §6 rule 3; extra-rules (copy a neighbour's block). "company_read / manager_write exactly" softened: newest tables use several policy shapes (company_all, self_read, admin_write) |
| 146-157 | Rule 3: count before drop / retype; >0 → stop and ask | X + G | extra-rules; goal 5 |
| 158-165 | Ordering: apply on TEST before the code ships; bare `.select()` reason | X | extra-rules (also in migrations/README.md, not CLAUDE.md) |
| 166-175 | REFRESH & REUSE: propose live table, RLS SELECT privacy, reuse, one writer | C + X + L | §22.3 (incl. privacy), §21, §20.1; "propose, write only if asked, name owners" → extra-rules; report_extra LIVE TABLE. Updated: newest publication migration is now 0230, not 0222 |
| 176-181 | HARD BANS pointer + the apply-sql carve-out | H + A | HARD BANS (names the erp-backend carve-out); Bash tool description |
| 182-197 | VERIFICATION: no pnpm typecheck/lint; scoped eslint; never tsc --noEmit <file> | H + A | VERIFICATION (house rules); Bash tool description |
| 198-201 | migration is the exception: verify it yourself with a read-back | X + L + G | extra-rules; report_extra MIGRATION; goal 6 |
| 202-229 | REPORT BACK shape + plain English | L | report-format.json + report_extra (CONTRACT I BUILT AGAINST, MIGRATION, LIVE TABLE, RISK, EYEBALL AFTER DEPLOY) |
