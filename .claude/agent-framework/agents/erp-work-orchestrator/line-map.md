# erp-work-orchestrator.md (121 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–121 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description (shortened, still true), tools, maxTurns 200 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt. Report's first line now prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H | goals 4 + 5; full list in THE AGENT LOOP; names → C §18 |
| 48-50 | STEP 0b.3 retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; agent.json budget 150; "Blocked is final" printed in the A message |
| 51-63 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-65 | "You are the coordinator … ONE page per request" | G | goal 1 |
| 66-76 | STARTING A HELPER AGENT: card, own WORKTREE, FILES, no general-purpose | A + G | Agent tool description (helper list updated to the guard's: Explore, Plan, claude-code-guide, web-fetch); goal 2 (card, WORKTREE, FILES) |
| 77-80 | Inputs: registry fields and status values | G | goal 4 — status list UPDATED: the registry now also has `No Legacy Counterpart` (25 pages on 7a6792f4); the old list missed it |
| 81-84 | sub-agents: mapper + refactor | G | goal 2 |
| 85-87 | Hard rule 1: never edit app code; only the status line | G + A | goal 2; agent.json folder allow + Edit tool description |
| 88 | Hard rule 2: one page per request | G | goal 4 |
| 89 | Hard rule 3: registry first; not in registry → stop and ask | G + H | goals 4 + 5; registry read narrowly → CONTEXT (house rules) |
| 90 | Hard rule 4: ambiguous page name → list and ask | G | goal 5 |
| 91-92 | Hard rule 5: pass concrete context to helpers | G | goal 2 |
| 93-103 | Request routing (Compare, Refactor 3 steps, Continue, Progress) | G | goal 4 |
| 104-110 | Status transitions, forward only, nothing else in the YAML | G | goal 4 + goal 2 |
| 111-121 | Return format | L | report_extra MODULE, PAGE, ACTION PERFORMED, VERIFICATION RESULT, BUILD/TEST STATUS, REGISTRY STATUS, SUGGESTED NEXT PAGE |
