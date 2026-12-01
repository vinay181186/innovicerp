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
| `check.py` | — | Checks: 4 parts, no copied rule text, line map complete, refusals |

```
python build_prompt.py erp-frontend [--card card.txt] [--out prompt.md]
python check.py
```

**Status (step 1):** structure built for erp-frontend only. The agent still RUNS from
`.claude/agents/erp-frontend.md` — switching it is step 4, after the lock test.
Tracker: `agentic ai/Agent fixes - plan and progress.pdf`.
