# erp-frontend.md (352 lines incl. the last empty one, origin/test 42401c17) — where every line went

Checked by `check.py`: every line 1–351 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-6 | frontmatter: name, description, tools, maxTurns | A | agent.json name, description, tools, maxTurns |
| 7-27 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt, so there is nothing to read or miss. Report's first line now prints the rules version |
| 28-35 | STEP 0b.1 check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 36-47 | STEP 0b.2 how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H | goals 4 + 5; full list in THE AGENT LOOP (house rules); names → C §18 |
| 48-50 | STEP 0b.3 retries, budget 150, Blocked is final | H + A | THE AGENT LOOP; "Blocked is final" printed in the A message |
| 51-63 | STEP 0b.4 LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 64-67 | "you build ONE piece; folder boundary is absolute" | G | goals 1 + 2 |
| 68-87 | FOLDER OWNERSHIP: only apps/web/src/, forbidden list, stop and report | A | agent.json folder allow / deny (guard enforces apps/api, packages/shared, e2e) |
| 88-111 | SOLE-AGENT shared-surface exception + "report the exact edit" | A | agent.json folder deny_note |
| 112-120 | HOUSE RULES pointer | DROP | House rules now injected (H) |
| 121-130 | WHAT TO LOOK UP narrowly (page-registry grep, styling skill, DECISIONS grep) | G + A + H | goal 4 "start from the card's files"; grep hints in the Grep tool description; CONTEXT (house rules). Styling skill loads itself when relevant |
| 131-134 | HOUSE STYLE: SO pages are the reference | X | extra-rules.md "Audit as you go" |
| 135-136 | reuse existing components / classes / variables | G + C | goal 4; §22.7, §25 |
| 137-138 | no hard-coded hex colours | C | §25 rule 4 (typed colour = bypass) |
| 139-140 | DataTable + tableKey | C | §22.7 |
| 141 | ONE StatStrip row for counts | DROP | **STALE** — owner 3-Nov: no tile row on lists; §22.7 now says Status ▾ filter or ListFooter |
| 142-143 | rows are clickable to the detail page | DROP | **STALE** — ADR-296: only the document number opens the row |
| 144-145 | lists page from the server, 25 rows | C | §22.7 |
| 146-148 | long text ellipsis, short values never wrap | DROP | Already in the styling skill (loads on list work) |
| 149-165 | REFRESH & REUSE — a summary of §22 | C | §22 (full text, fresh) |
| 166-171 | GLOBAL STANDARDS intro | X | extra-rules.md |
| 172-196 | 1. Universal search | X | extra-rules.md — updated: the shared search is ListHeader / SearchInput in ui/, not components/shared |
| 197-217 | 2. Header chrome | X | extra-rules.md |
| 218-278 | 3. Table alignment: "centred text, RIGHT-aligned numbers" | DROP | **STALE** — replaced by §24 (ADR-280: text left, Qty centre, money right) |
| 279-291 | 4. Audit and migrate, change nothing else | X | extra-rules.md |
| 292-296 | HARD BANS pointer | H | HARD BANS (house rules) |
| 297-301 | do not run pnpm typecheck / lint | A + H | Bash tool description; VERIFICATION (house rules) |
| 302-309 | do run scoped eslint / vitest | A | Bash tool description |
| 310-316 | never `npx tsc --noEmit <file>`; give an exact account | A + H | Bash tool description; VERIFICATION |
| 317-352 | REPORT BACK shape | L | report-format.json + agent.json report_extra (READ FROM THE CONTRACT, GLOBAL STANDARDS, REFRESH, RISK, EYEBALL) |

## Copies found in `_house-rules.md` (not used for erp-frontend; fix when house rules are split)

| Section | Copy of | Builder uses instead |
|---|---|---|
| NEW FIELD — STANDARD FLOW | CLAUDE.md "NEW FIELD — STANDARD FLOW" | (not listed for erp-frontend) |
| NAMES — LOOK IT UP | CLAUDE.md §18 | §18 |
| WRITES — the five rules | CLAUDE.md §20 | §20 |
| FOLDER OWNERSHIP | the guard + agent.json folder | agent.json folder |
| REPORTING | report-format.json | report-format.json |
| SHARED-FILE COMMITS | main session only | not given to agents |
