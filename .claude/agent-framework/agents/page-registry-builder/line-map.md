# page-registry-builder.md (124 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–124 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description, tools (same order), maxTurns 200 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt. Report's first line now prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide | G + H | goals 4 + 5; full list in THE AGENT LOOP; names → C §18 |
| 48-50 | STEP 0b.3 retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; agent.json budget 150; "Blocked is final" printed in the A message |
| 51-63 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-65 | "You build and maintain a single registry … write ONLY that file" | G + A | goals 1 + 2; agent.json folder allow |
| 66-68 | Ground truth: one legacy HTML file, render function is the match | G | goal 4 — points to the registry's `legacy_html:` line instead of a hard-coded file name |
| 69 | React pages under modules/<module>/routes, TanStack routes | G + C | goal 4; folder layout → §4 |
| 70 | module dir → business module label | X | extra-rules.md "Module folder → business module" |
| 71-72 | theme CSS path | G | goal 4 |
| 73-74 | Hard rule 1: never guess, unknown / null | G + C | goal 5; §11 (ask, never invent) |
| 75 | Hard rule 2: ambiguous match / several legacy files → stop and ask | G | goal 5 |
| 76 | Hard rule 3: only the registry; no commits | A + H | agent.json folder allow; HARD BANS (no git) |
| 77 | Hard rule 4: idempotent merge, never downgrade status | G | goal 4 |
| 78-79 | Hard rule 5: keep `unknown` honestly | G | goal 5 |
| 80-90 | Business module mapping list + `module: unknown` rule | X | extra-rules.md (noted: many newer module folders are not in the list) |
| 91-98 | Workflow steps 1-5 | G + A | goal 4 + 5; Glob / Grep tool descriptions |
| 99-117 | Registry file format (YAML sample, sort, default status) | X | extra-rules.md "Registry file shape" — status list UPDATED: the registry now also has `No Legacy Counterpart` (25 pages on 7a6792f4); the old sample header missed it |
| 118-124 | Return format | L | report_extra REGISTRY, BY MODULE, NEEDS A HUMAN DECISION |
