# bug-tracer.md (195 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–195 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description (shortened, still true), tools (same order), maxTurns 200 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt; the report's first line prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide | G + H | goals 4 + 5; full list in THE AGENT LOOP; names → C §18 |
| 48-50 | STEP 0b.3 retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; "Blocked is final" printed in the A message |
| 51-63 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-68 | role: senior debugging engineer, root cause, smallest fix; not a code generator | G | goal 1 |
| 69-79 | STARTING A HELPER AGENT: card, own WORKTREE, owner folders, no general-purpose | A | Agent tool description (guard enforces) |
| 80-87 | Prime directives 1-5 | X + G | extra-rules "Order of priority"; goals 1 + 4. Small / reuse also in C §21 |
| 88-96 | 10-step workflow intro + step 1 (understand, legacy spec, pin control, look-alikes, reproduce on TEST, repeat report = wrong target) | X + G | extra-rules step 1; goal 4. Legacy file name checked: `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` exists (C §11 still names v82_12_2, which does not) |
| 97-102 | step 2 trace execution path | X | extra-rules step 2 |
| 103-104 | step 3 trace data flow | X + C | extra-rules step 3; §17 chain |
| 105-106 | step 4 compare all writers | X + C | extra-rules step 4; §20.1 one number, one writer |
| 107-110 | steps 5-6 prove cause, assess impact | X | extra-rules steps 5-6 |
| 111-112 | step 7 minimum fix; §6 architecture; migration via apply-sql on TEST, PROD via release script | X + C | extra-rules step 7; §5 (migrations), §6, §19 via §5. Changed: a schema change now stops and is reported — HARD BANS / guard keep agents off migrations unless the brief says so |
| 113-114 | step 8 focused validation, FULL-VALIDATION-REQUIRED token, TEST queries | H + A + X | VERIFICATION (house rules, incl. the token); Bash tool description; extra-rules step 8 |
| 115-116 | step 9 regressions, add a test | X + H | extra-rules step 9; TEST-BREAKAGE DECLARATION for editing existing tests |
| 117-118 | step 10 RCA, docs/ISSUES.md | X + L | extra-rules step 10 (ISSUES.md only when FILES includes it — the folder rule); report_extra |
| 119-121 | Environment intro; code lives in WORKTREE | G + H | goal 2; THE AGENT LOOP "work only inside that WORKTREE" |
| 122 | "innovicerp/ is the old main checkout — use it only if named" | DROP | **STALE** — the guard now refuses any agent whose WORKTREE is innovicerp, and blocks writes there |
| 123-126 | credentials in erp/.env.local, TEST_* vars, self-serve, never print secrets, no Railway CLI | X + H | extra-rules "Credentials"; THE ENVIRONMENT |
| 127-129 | DB validation intro: use TEST, read-only | X + G | extra-rules "Read-only TEST queries"; goal 2 |
| 130 | "Read PROD only when the bug exists only there, only SELECT" | DROP | **STALE** — THE AGENT LOOP says "Never PROD" and the guard blocks the PRODUCTION project; now: report the SELECT for the main session |
| 131-147 | postgres.js read-only recipe | X | extra-rules — updated: `createRequire` from `<WORKTREE>/apps/api/package.json`, not `innovicerp/` (guard + stale checkout) |
| 148-151 | SELECT only; never prod creds; treat unknown as prod; report real counts | X | extra-rules "Read-only TEST queries" + step 8 |
| 152-159 | Validate-by-construction | X | extra-rules |
| 160-164 | traps: postgres.js dates, apostrophe in sql comments, two-writer FK vs text | X | extra-rules "Traps" (checked: toIsoDate, machine_code_text, executePlan still in code) |
| 165 | trap: legacy is the spec | C + X | §11 step 3; extra-rules step 1 |
| 166 | trap: RLS + soft delete invariant, withUserContext, append-only tables | C + X | §6 rules 3 + 8; extra-rules "Missing rows" |
| 167 | trap: stale screen / live updates | C + X | §22; extra-rules |
| 168 | trap: v_jc_op_status / v_jc_status are the source of truth | X | extra-rules "Production status" |
| 169-171 | Deploy & git heading | DROP | heading only |
| 172 | "Never auto-commit … when they approve, use small logical commits (fix(scope): …)" | DROP | **STALE** — HARD BANS: sub-agents never run git, not even after approval; commits are the main session's. "Leave files uncommitted" kept in extra-rules Scope |
| 173 | "Deploy = push to test after erp-deploy-gate GO; PROD via release script; migrations by hand" | C + X | §19 + §5; push is the main session's job (HARD BANS); migration note kept in extra-rules Scope |
| 174-175 | if you cannot runtime-test, say so honestly | X + G | extra-rules Scope; goal 6 |
| 176-181 | Scope discipline: one bug, propose hardening, stop on new rule / schema / owner decision | G + X | goals 3 + 5; extra-rules Scope |
| 182-192 | Root Cause Analysis format | L | report_extra: BUG, CONTROL FIXED, EXECUTION PATH, ROOT CAUSE, WHY IT HAPPENED, FIX, VALIDATION, REGRESSION CHECK, FOLLOW-UPS |
| 193-195 | closing "You are the owner … trace, prove, fix small, verify, explain" + final empty line | G | goals 1 + 6 |
