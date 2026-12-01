# Agent framework — ERP agents built the Coursera way (GAIL)

Owner rule (2026-12-01): keep what Claude Code does well, fix only its weak points with the
course, and test that nothing broke. This folder fixes weak point 4 (one structure for every
agent) and prepares weak point 1 (fresh rules).

| File | GAIL | What |
|---|---|---|
| `framework.py` | — | The course classes: Prompt, Goal, Action, ActionRegistry, Memory, AgentLanguage. One copy. |
| `agents/<agent>/goals.md` | G | The agent's own goals, owner's words, `## N. Name` (N = priority) |
| `agents/<agent>/agent.json` | A + rule list | Tools (with ERP usage notes), folder, CLAUDE.md sections and house-rule sections it needs (names only) |
| `agents/<agent>/extra-rules.md` | G | Rules not yet in CLAUDE.md (owner to move them there) |
| `agents/<agent>/line-map.md` | — | Where every line of the old `.claude/agents/<agent>.md` went |
| `common/report-format.json` | L | One report shape for all agents + the LOOP block |
| `build_prompt.py` | — | `AgentLanguage.construct_prompt()` — reads CLAUDE.md and _house-rules.md from origin/test, refuses if a section is missing |
| `.claude/agents/<agent>.md` | G + A + L | The LIVE Claude Code agent file, written by `--install`. Never edit by hand. Lines 7-9: RULES-STAMP, BUILT note, REPORT-SECTIONS |
| `check.py` | — | Checks: 4 parts, no copied rule text, line map complete, built file fresh, guard refuses a stale stamp, refusals |

```
python build_prompt.py erp-frontend [--card card.txt] [--out prompt.md]
python build_prompt.py erp-frontend --install      # writes .claude/agents/erp-frontend.md (rebuild after any rule change)
python check.py
```

**Fresh rules (step 2):** a built `.claude/agents/<agent>.md` carries `RULES-STAMP: claude=<blob> house=<blob>` — the git
ids of CLAUDE.md and `_house-rules.md` on origin/test it was built from. The guard
(`erp-agent-guard.mjs` card mode) compares the stamp in the LIVE agent file with origin/test and refuses
the agent ("RULES STALE") when they differ. Files without a stamp are not checked; any git error lets it start.

**Status (step 2):** erp-frontend is built and stamped. It still RUNS from the hand-written
`.claude/agents/erp-frontend.md` (no stamp, so nothing changed) — switching it is step 4, after the lock test.
Tracker: `agentic ai/Agent fixes - plan and progress.pdf`.
