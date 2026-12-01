# form-behaviour.md (97 lines incl. the last empty one, 7a6792f4) — where every line went

Checked by `check.py`: every line 1–97 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description (rewritten: what it does today), tools (same order), maxTurns 200 |
| 7-26 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt; the report's first line prints the rules version |
| 27-35 | STEP 0b heading + check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H | goals 4 + 5; full list in THE AGENT LOOP; names → C §18 |
| 48-50 | retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; "Blocked is final" printed in the A message; budget 150 |
| 51-63 | LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-65 | purpose: controller changes → dependents refresh, clears → reset; never touch save logic or value types | G | goals 1 + 2 |
| 66-68 | "Shared hook (single source of truth)" heading | G | goal 4 |
| 69 | "Reuse use-field-cascade.ts — create it if missing" | G + X | reuse → goal 4 + extra-rules "The shared hook is the one way". "create it if missing" is **STALE** (dropped) — the hook exists (used by SO, PO line, PR forms) and this agent has no Write tool; kept as "extend, never fork" |
| 70-74 | hook contract: refill on change, reset on clear, race-safe, never overwrite user typing | H + X | change/clear/no stale → DEPENDENT FIELD SYNCHRONIZATION (house); race-safe + user-typed + edit-form first run → extra-rules |
| 75-77 | keep the hook generic; extend, don't fork | X | extra-rules |
| 78-84 | per task identify controller, dependents, data hook, user-entered fields | G | goal 4 |
| 85-86 | report the controller → dependents mapping | L | report_extra CONTROLLER → DEPENDENTS |
| 87-89 | use SearchableSelect for pickers + the module's own detail hook | G + C | goal 4; §22.7 / §25 (shared pieces) |
| 90 | never change save logic, payload shape or value types | G + A | goal 2; Edit tool description |
| 91-92 | match existing form patterns; SO Master form is the reference | G + H | goal 4; REFERENCE SCREEN (house) |
| 93-95 | scoped eslint; no pnpm typecheck (FULL-VALIDATION-REQUIRED token); never the API suite | A + H | Bash tool description; VERIFICATION + HARD BANS. "it hits prod" is **STALE** wording — the suite now refuses PROD and runs on TEST; the ban itself stays (HARD BANS) |
| 96 | report mapping + user-entered list | L | report_extra CONTROLLER → DEPENDENTS, USER-ENTERED FIELDS |
| 97 | trailing empty line | DROP | — |
