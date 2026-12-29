# Agent framework — ERP agents built the Coursera way (GAIL)

Owner rule (2026-12-01): keep what Claude Code does well, fix only its weak points with the
course, and test that nothing broke. This folder fixes weak point 4 (one structure for every
agent) and prepares weak point 1 (fresh rules).

| File | GAIL | What |
|---|---|---|
| `framework.py` | — | The course classes: Prompt, Goal, Action, ActionRegistry, Memory, AgentLanguage. One copy. |
| `agents/<agent>/goals.md` | G | The agent's own goals, owner's words, `## N. Name` (N = priority) |
| `agents/<agent>/agent.json` | A + rule list | Tools (with ERP usage notes), folder, docs/BUILD-GUIDE.md sections and house-rule sections it needs (names only) |
| `agents/<agent>/extra-rules.md` | G | Rules not yet in docs/BUILD-GUIDE.md (owner to move them there) |
| `agents/<agent>/line-map.md` | — | Where every line of the old `.claude/agents/<agent>.md` went |
| `common/report-format.json` | L | One report shape for all agents + the LOOP block |
| `build_prompt.py` | — | `AgentLanguage.construct_prompt()` — reads docs/BUILD-GUIDE.md and _house-rules.md from origin/test, refuses if a section is missing |
| `.claude/agents/<agent>.md` | G + A + L | The LIVE Claude Code agent file, written by `--install`. Never edit by hand. Lines 7-9: RULES-STAMP, BUILT note, REPORT-SECTIONS |
| `check.py` | — | Checks: 4 parts, no copied rule text, line map complete, built file fresh, guard refuses a stale stamp, refusals |

```
python build_prompt.py erp-frontend [--card card.txt] [--out prompt.md]
python build_prompt.py erp-frontend --install      # writes .claude/agents/erp-frontend.md (rebuild after any rule change)
python check.py
```

**Fresh rules (step 2):** a built `.claude/agents/<agent>.md` carries `RULES-STAMP: claude=<blob> house=<blob>` — the git
ids of docs/BUILD-GUIDE.md and `_house-rules.md` on origin/test it was built from. The guard
(`erp-agent-guard.mjs` card mode) compares the stamp in the LIVE agent file with origin/test and refuses
the agent ("RULES STALE") when they differ. Files without a stamp are not checked; any git error lets it start.

**Report check (step 3):** line 9 of a built agent file lists its REPORT-SECTIONS. The exit hook
(`check-loop-block.mjs`) parses a "Stopped: DONE" report into those sections (course `parse_response`) and
sends it back once if one is missing.

**Own ERP tools (step 5, course M4 `@register_tool`):** `erp_tools.py` defines 4 read-only tools that read
origin/test — `erp_rule`, `naming_lookup`, `page_lookup`, `find_writers`; `mcp_server.py` serves them over
stdio (standard library only); `common/mcp-tools.json` gives them to every built agent as `mcp__erp__<tool>`.
Registered once per machine:
`claude mcp add --scope user erp -- python C:/Innovic_projects/innovic-erp/wt-agents/.claude/agent-framework/mcp_server.py`

**Status (step 6, 01-Dec-2026):** all 11 ERP agents are built from `agents/<name>/` and RUN from the built
`.claude/agents/<name>.md`. After ANY change to docs/BUILD-GUIDE.md, `_house-rules.md` or an agent folder:
`for a in $(ls agents); do python build_prompt.py $a --install; done && python check.py`, commit, push to test,
re-pin wt-agents. The guard refuses an agent whose stamp is stale.

**Changing docs/BUILD-GUIDE.md or `_house-rules.md`** (the builder reads test, so build from your local commit):
1. commit the rule change; 2. `ERP_RULES_REF=HEAD` + rebuild all + `python check.py` (only "guard starts the
fresh built file" fails until the push); 3. commit the agents; 4. push both; 5. re-pin wt-agents; 6. `python check.py` = all pass.
