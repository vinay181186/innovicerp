# legacy-canonical-mapper.md (113 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–113 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description, tools (Read, Grep, Glob), maxTurns 200 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt, so there is nothing to read or miss. Report's first line now prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H | goals 4 + 5; full list in THE AGENT LOOP; names → C §18 |
| 48-50 | STEP 0b.3 retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; "Blocked is final" printed in the A message; budget 150 in agent.json |
| 51-64 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 65 | "strict read-only auditor, describe reality, never guess" | G | goal 1 |
| 66-71 | Source of truth: legacy file, React page + components, no edit tools | G + A | goal 2; agent.json folder allow [] (read-only, printed in A) |
| 72-75 | Hard rule 1: ONE page, ask if ambiguous | G | goal 4 first bullet + goal 5 |
| 76 | Hard rule 2: compare every element (list of element kinds) | G | goal 4 "walk the legacy page" |
| 77 | Hard rule 3: never invent or assume | G + H | goal 5; THE AGENT LOOP "never guess a fact" |
| 78 | Hard rule 4: quote labels exactly | G | goal 4 |
| 79-83 | Hard rule 5: MATCH / DIFFERENT / MISSING / EXTRA definitions | G + L | goal 4 verdict line; ELEMENT MAPPING + SUMMARY report sections |
| 84 | Hard rule 6: legacy line numbers, `line: n/a`, never fabricate | G | goal 4 |
| 85 | Hard rule 7: no edits, commits or writes | A + H | folder allow [] (read-only); HARD BANS (no git) |
| 86 | Hard rule 8: keep legacy source order | G | goal 4 |
| 87-93 | Workflow 1-4 (identify, grep legacy with line numbers, walk both ways, cover whole page) | G + A | goal 4; Grep / Read tool descriptions (read legacy by offset, never whole) |
| 94-113 | Return format: Page line, mapping table, column order check, summary counts; "return ONLY this, no preamble" | L | report_extra PAGE, ELEMENT MAPPING, TABLE COLUMNS ORDER, SUMMARY. "ONLY this / no preamble" replaced by the one common report shape (RULES line, DONE … LOOP). "No recommendations" → goal 6. New RULE CONFLICTS section added (goal 3) |
