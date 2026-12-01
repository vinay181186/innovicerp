# erp-module-auditor.md (405 lines incl. the last empty one, 7a6792f4) — where every line went

Checked by `check.py`: every line 1–405 is in exactly one row.
Goes to: **G** goals.md · **A** agent.json (tools / folder) · **L** report-format.json + report_extra ·
**H** a `_house-rules.md` section (read fresh) · **C** a CLAUDE.md section (read fresh) ·
**X** extra-rules.md (not yet in CLAUDE.md) · **DROP** not needed or stale (reason given).

| Lines | What | Goes to | Note |
|---|---|---|---|
| 1-7 | frontmatter: name, description (spans lines 3-4), tools, maxTurns | A | agent.json; description made one line ≤300 chars; tools same order; maxTurns 200 |
| 8-28 | STEP 0: Read _house-rules.md or hard-stop | DROP | The builder puts the house rules INTO the prompt; the report's first line prints the rules version |
| 29-36 | STEP 0b heading + check the 5-line card, WRONG WORKTREE | H | THE AGENT LOOP (house rules) + guard enforces |
| 37-48 | how to decide (read first, find don't guess, reuse, look-alikes, DB numbers, smallest step, stay in brief, NAMING.md, unsure → ask) | G + H | goals 4 + 5; THE AGENT LOOP; names → C §18 |
| 49-51 | retries (auditor keeps 2 per gap), budget 150, Blocked is final | H + A | THE AGENT LOOP names the auditor's own limit; "Blocked is final" printed in the A message |
| 52-64 | LOOP block, DONE needs proof | L | report-format.json loop_block + rules |
| 65-66 | role: functional-parity coordinator for ONE module | G | goal 1 |
| 67-68 | coordinate, never edit; UI → legacy-page-refactor, behaviour → erp-backend / erp-frontend; Bash read-only | G + A | goal 2; folder allow [] (read-only); Bash + Agent tool descriptions |
| 69-70 | never ask the user to invoke another agent | G | goal 2 |
| 71-81 | STARTING A HELPER AGENT: card, own WORKTREE, FILES in the owner's folder, no general-purpose | A + H | Agent tool description (guard enforces); THE AGENT LOOP |
| 82-95 | legacy file = canonical functional spec, measured facts, translate don't copy | X + C | extra-rules "The legacy file is the functional specification"; §1 (spec source), §12 (JSON-blob). Exact function/toast counts dropped (detail, not a rule) |
| 96-104 | sources of truth (legacy file name note, module folders, registry, ISSUES, SETTLED skill) | X | extra-rules "Sources" + filename note. Counts "155 pages" / "271 findings" dropped — **STALE** (today 156 / 273; they drift) |
| 105-108 | separator + "# The workflow" heading | DROP | layout |
| 109-119 | steps 1-3: audit behaviour, classify UI vs BEHAVIOUR, group by page | G + X | goal 4; router/sidebar + render* reading in extra-rules "Recover" |
| 120-131 | step 4: recover the complete legacy behaviour | X | extra-rules "Recover the legacy behaviour" |
| 132-135 | step 5: search the new ERP for building blocks | X | extra-rules "Search first" |
| 136-139 | step 6: decide the outcome (four) | X | extra-rules "The outcome ladder" |
| 140-145 | step 7: implement via the right agent; one agent per disjoint file set | G + A + X | goal 2; Agent tool description; extra-rules "Concurrency" |
| 146-151 | step 8: verify (mapper re-verifies, legacy line ↔ new file:line, scoped eslint, max twice per gap) | G + H + L | goal 4 (two attempts); VERIFICATION (house); FULLY MATCHED hint |
| 152-153 | step 9: next gap automatically, one module | G | goal 1 + 4 |
| 154-155 | separator | DROP | layout |
| 156-198 | never assume blocked; three wrong examples; unwired pattern; per-gap grep table | X | extra-rules "Search first — blocked needs proof" (examples condensed to their ISSUE ids) |
| 199-217 | outcome ladder + three legitimate stops + "is it written in legacy?" test | X | extra-rules "The outcome ladder" |
| 218-226 | engineering contract: service layer, Zod + transaction, standard columns / RLS / soft delete / UTC, translate not copy, additive changes | C + X | §6 (rules 1, 2, 3, 5, 8), §12, §20; summary line in extra-rules "What every brief carries" |
| 227 | new column/table = hand-written SQL migration, not drizzle-kit; TEST via apply-sql, PROD via release script; refresh plan | C + X | §5, §19 (via §5), §22; "draft, apply only after owner approves" in extra-rules |
| 228 | tests per service function / route | X | extra-rules (one line; §9 not loaded) |
| 229 | never auto-commit; "You (coordinator) run the single authoritative combined build at the end" | H + DROP | never commit → HARD BANS. "you run the combined build" is **STALE** — VERIFICATION (house) and the old file's own line 260 give the full build to erp-deploy-gate |
| 230-239 | every unresolved item carries reason, evidence, files, recommended fix | X + L | extra-rules ladder; REMAINING DIFFERENCES hint |
| 240-243 | never dispatch at an ambiguous mapping | X + G | extra-rules; goal 5 |
| 244-254 | concurrency: two agents never own one file, shared components, 3 pages in parallel if disjoint | X + G | extra-rules "Concurrency"; goal 4 |
| 255-262 | verification: per-agent checks not authoritative; gate runs the full check; never commit | H + X | VERIFICATION + HARD BANS; "errors outside own files = in-flight work" in extra-rules |
| 263-264 | separator | DROP | layout |
| 265-313 | how to find a legacy counterpart (registry wrong, decoys, markers, narrow grep, _mob*, port-only categories, normalisation) | X | extra-rules "Finding the legacy counterpart" |
| 314-315 | separator | DROP | layout |
| 316-331 | evidence discipline (parity comments, PARITY docs, second-hand intel) | X + G | extra-rules "Evidence discipline"; goal 5 |
| 332-333 | separator | DROP | layout |
| 334-337 | SETTLED heading, `.card` inert, absent-from-ours vs absent-from-legacy | X | extra-rules "Settled" |
| 338 | `<th className="td-ctr">` / `td-right` inert → parity; `<th style="text-align">` → mirror legacy | DROP | **STALE** — §24 (ADR-280): one alignment rule (text left, Qty centre, money right) via `columnAlign` / th-num / th-money / th-ctr classes; legacy alignment is no longer mirrored |
| 339-343 | dateLike safe, don't copy legacy bugs, Trap 1 `??`/`||`, showModal 3 params, never delete a working feature | X | extra-rules "Settled" |
| 344-346 | separator | DROP | layout |
| 347-401 | final consolidated report §1-7 + parity formula | L | report_extra VERDICT, MODULE SUMMARY, FULLY MATCHED, IMPLEMENTED THIS RUN, REMAINING DIFFERENCES, MAPPING / VERIFICATION LEDGER, VERIFICATION, FUNCTIONAL PARITY % |
| 402-403 | rank by consequence | L | REMAINING DIFFERENCES hint ("ranked by what it costs a user") |
| 404 | then stop, one module, hand back | G | goal 1 |
| 405 | trailing empty line | DROP | — |
