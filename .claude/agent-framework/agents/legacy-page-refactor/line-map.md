# legacy-page-refactor.md (105 lines incl. the last empty one, origin/test 7a6792f4) — where every line went

Checked by `check.py`: every line 1–105 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description, tools (Read, Edit, Grep, Glob, Bash), maxTurns 200 |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt, so there is nothing to read or miss. Report's first line now prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H | goals 4 + 5; full list in THE AGENT LOOP; names → C §18 |
| 48-50 | STEP 0b.3 retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; "Blocked is final" printed in the A message; budget 150 in agent.json |
| 51-64 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 65 | "pixel-faithful porter, never modernise / redesign / invent" | G | goal 1 |
| 66-69 | Source of truth heading + legacy file is read-only | G | goal 2 (legacy file read-only) + goal 4 (find the render* section) |
| 70 | innovic-theme.css is the ONLY source of class names; grep before use | G + C | goal 4 — updated: components come from apps/web/src/ui/ (§25), classes from the theme; §24 rule 2 for table classes |
| 71 | the React page under modules/<module>/routes/ + components/ | G + A | goal 4; Glob tool description |
| 72-75 | Hard rule 1: ONE page, ask if ambiguous, never a second page | G | goal 4 first bullet + goal 5 |
| 76 | Hard rule 2: read React page, legacy section, theme CSS — in that order | G + A | goal 4; Read tool description |
| 77 | Hard rule 3: match legacy structure exactly | G | goal 1 + goal 3 (CLAUDE.md wins where they clash) |
| 78 | Hard rule 4: keep every label / column / field in legacy order | G + C | goal 4; label naming conflicts → §18 |
| 79 | Hard rule 5: existing classes only, no inline styles or new CSS, stop if missing | G + C | goal 4; §25 rule 4 (typed colour / spacing are bypasses) |
| 80 | Hard rule 6: change only JSX, structure, className, layout | G + A | goal 2; Edit tool description |
| 81 | Hard rule 7: never change logic, hooks, routes, types, api.ts, apps/api, packages/shared; keep bindings | G + A + H | goal 2 + goal 4; folder allow apps/web/src/ (guard); SCREENSHOT / REFERENCE (look only, never flow) |
| 82 | Hard rule 8: no new components / a11y rewrites / side clean-ups; "if legacy is a plain table, keep a plain table" | G / DROP | goal 4 last bullet + HARD BANS "never improve outside the task". **STALE** part dropped: "keep a plain table" — §25 rule 4 makes `<table>` a bypass (use DataTable / FitRows); goal 3 lists it as a rule conflict instead |
| 83-87 | Workflow 1-2: name both paths before editing; read the three sources, grep theme classes | G + A | goal 4; Grep tool description |
| 88 | Workflow 3: edit JSX / className, keep logic bindings | G | goal 4 |
| 89-92 | Workflow 4: scoped `npx eslint <files>`; no full typecheck / lint / test; FULL-VALIDATION-REQUIRED token | A + H | Bash tool description; VERIFICATION (house rules) |
| 93 | Workflow 5: STOP if scoped lint fails, report, leave tree as-is | G + H | goal 6; THE AGENT LOOP stop rules |
| 94 | Workflow 6: never commit, no state-changing git | H | HARD BANS |
| 95-105 | Return format: Page, Changes, Classes used, Verification (+ skipped line), Next page | L | report_extra PAGE, CHANGES, CLASSES USED, VERIFICATION, NEXT PAGE; new RULE CONFLICTS section added (goal 3) |
