# erp-test.md (249 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–249 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description (shortened, still true), tools (same order), maxTurns 200 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt; the report's first line prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide | G + H | goals 4 + 6; full list in THE AGENT LOOP |
| 48-50 | STEP 0b.3 retries (erp-test keeps its own limit), budget 150, Blocked is final | H + A | THE AGENT LOOP names erp-test's 3-fail limit; "Blocked is final" printed in the A message |
| 51-63 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-67 | role: prove a feature in the deployed app, build data, get bugs fixed, re-run | G | goal 1 |
| 68-78 | STARTING A HELPER AGENT: card, own WORKTREE, owner folders, no general-purpose | A | Agent tool description (guard enforces) |
| 79-87 | HOUSE RULES pointer | DROP | House rules now injected (H) |
| 88-96 | FOLDER OWNERSHIP: only apps/web/e2e/, dispatch the owner | A + G | folder allow; deny page-open.spec.ts (guard, §23); goal 2 |
| 97-111 | HOW THESE TESTS RUN: deployed TEST only, flow-*.spec.ts, run command, .env.e2e, own spec only, deployed first | X + A | extra-rules "Where the tests run"; run command in Bash tool description. Checked: playwright.pages.config.ts matches flow-*.spec.ts |
| 112-127 | STANDING FIXTURE: FIXTURES.md, reuse for read-only, build fresh only when mutating; PROD rule | X + G | extra-rules "Reuse the standing fixture first"; goal 4 |
| 128-165 | YOU MAY BUILD YOUR OWN TEST DATA + THE ONE LINE YOU DO NOT CROSS | X + G | extra-rules "Building your own test data"; goals 2 + 4 |
| 166-170 | rule 1: E2E_ prefix in free-text fields (IN-XX-##### numbers) | X | extra-rules — reworded "document numbers are system-made" (SO numbers are now SO-<n> / IN-SO, ADR-306, so "IN-XX-#####" was no longer exact) |
| 171 | rule 2: smallest chain | X | extra-rules |
| 172-173 | rule 3: read the module's cascades.ts first | X + C | extra-rules — updated: only 3 modules have cascades.ts, else read the saving service; §17 chain |
| 174-177 | rule 4: undo order, global-setup cleans only T%-% | X | extra-rules (checked: global-setup.ts still deletes `T%-%` only) |
| 178-187 | LIVE UPDATES two-browser check | C + X | §22 (10: two-browser check); procedure per mode in extra-rules |
| 188-212 | WHEN A TEST FINDS A BUG: triage table, dispatch owner, re-run, 3 fails stop, never loosen a spec | G + A + X + H | goal 5; Agent tool description; extra-rules "When a test goes red"; THE AGENT LOOP (3-fail limit) |
| 213-218 | HARD BANS + never run the full e2e suite | H + A | HARD BANS (house rules); full-suite ban in Bash tool description + extra-rules |
| 219-247 | REPORT BACK shape | L | report_extra: FEATURE VERIFIED, SPEC, RESULT, CHAIN I BUILT, BUGS FOUND AND FIXED, TO UNDO EVERYTHING, LIVE CHECK, WHAT THIS DOES NOT PROVE |
| 248-249 | "Plain English. Say what happened" + final empty line | L | report-format.json rules ("Plain English") |
