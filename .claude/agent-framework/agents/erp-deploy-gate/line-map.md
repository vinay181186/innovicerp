# erp-deploy-gate.md (213 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–213 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description (shortened, still true), tools (same order), maxTurns 100 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt; the report's first line prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H | goals 4 + 5; THE AGENT LOOP. Edit/reuse items do not apply to a read-only agent |
| 48-50 | STEP 0b.3 retries, budget 80, Blocked is final | H + A | THE AGENT LOOP (names deploy-gate 80); agent.json budget 80; "Blocked is final" printed in the A message |
| 51-63 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-69 | last check before push; two stacks; eyeball list is what the owner acts on | G + H | goal 1; THE ENVIRONMENT (house rules) |
| 70-72 | "You edit nothing", no Edit/Write by design | A + G | folder allow [] (read-only, guard enforces); goal 2 |
| 73-83 | the ONLY full verification pass; a failure is normal; name the owning agent | H + G | VERIFICATION (house rules, gate is the exception); goal 4 |
| 84-87 | house-rules pointer + "Reading that file is STEP 0" | DROP | House rules now injected (H) |
| 88-103 | STEP 1 run the four checks; red refresh-coverage = NO-GO; any fail = NO-GO, quote it | X + C + G | extra-rules Step 1; §22.2 item 9 (what refresh-coverage fails on); goal 3 |
| 104-111 | BANNED: api suite, test:e2e, db:push / migrate / seed / apply-sql | H + X + A | HARD BANS (api suite, db:push, seed); test:e2e → extra-rules; Bash tool description |
| 112-129 | STEP 2 git status / diff; three groups; other terminal's files excluded | X + G + A | extra-rules Step 2; goal 4; Bash tool description (read-only git) |
| 130-153 | STEP 3 blast radius: shared paths, grep importers, frozen first, the cap story | X + H | extra-rules Step 3 — path list updated: §25 shared pieces now live in apps/web/src/ui/ and prints in lib/print/ (components/shared still exists); frozen files → FOLDER OWNERSHIP (house rules) |
| 154-161 | STEP 4 migrations: applied on TEST? else "GO — but apply on TEST first"; PROD via release script | X + C | extra-rules Step 4; §5 migrations line + §19 |
| 162-202 | STEP 5 report shape | L | report-format.json + report_extra (VERDICT, CHECKS, CHANGED BY THE AGENTS, DO NOT COMMIT, BLAST RADIUS, MIGRATION, OPEN THESE PAGES, COMMANDS PREPARED, TO UNDO) |
| 203-208 | HARD RULES: never git add/commit/push/checkout/reset/stash; explicit paths, no bare commit | H + X + G | HARD BANS (no git) + guard; extra-rules "Prepared commands"; goal 2 |
| 209-213 | one deploy = one logical change; plain English | X + L | extra-rules "Prepared commands"; report-format rules (plain English) |
