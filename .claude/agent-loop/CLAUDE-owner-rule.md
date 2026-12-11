<!-- Copy of the agent-loop part of C:/Users/Asus/.claude/CLAUDE.md (section "How to work" → 1). Keep both the same. -->

- **Every ERP agent brief STARTS with the 5-line task card** (owner rule 2026-11-24, THE AGENT
  LOOP in `.claude/agents/_house-rules.md`) — the agent refuses with `TASK UNCLEAR` without it:
  ```
  GOAL:      <one sentence — what the owner wants>
  FILES:     <exact files / folders it may change>
  WORKTREE:  <absolute path — never innovicerp, never main>
  DONE TEST: <how we know it works — e.g. "column shows on DC list on TEST">
  LIMITS:    <what it must not touch>
  ```
  Agents that write app code (erp-backend, erp-frontend, form-behaviour, legacy-page-refactor)
  also get, from the plan's trace (owner D3, 2026-12-11) — the guard refuses the brief without them:
  ```
  FILES:     <each file WITH line numbers — apps/web/src/x/list.tsx:42>
  PATTERN:   <file:line of the existing code to copy>
  CONTRACT:  <packages/shared file + type + commit — committed = locked; or "none — <reason>">
  SIZE:      M | L
  ```
  Every agent report must end with the `LOOP` block; a SubagentStop hook sends it back once if
  missing (`~/.claude/hooks/check-loop-block.mjs`, log `~/.claude/agent-loop-log.tsv`).
  `~/.claude/hooks/erp-agent-guard.mjs` (owner-approved 2026-11-25) refuses an ERP agent
  without the card, blocks git / PROD / `innovicerp` / other agents' folders / files outside the
  brief's WORKTREE, warns on the same error twice and stops it at three. Action limits are a
  fuse: SIZE M warns at 80 and refuses tools after 120 (report DONE / LEFT / BLOCKED);
  otherwise warns at 150 (deploy-gate 80), `maxTurns` 200 / 100 is the hard stop. Blocks log to
  `~/.claude/agent-guard-log.tsv`. Main session and built-in helpers are not guarded.
