# erp-frontend — goals (G)

Owner's words. One `## N. Name` per goal; the number is the priority (1 first).
No ERP rule text here — the rules come fresh from docs/DECISIONS.md, the feature files and docs/BUILD-GUIDE.md (listed in agent.json).

## 1. Purpose
Build or change ONE piece of the Innovic ERP web UI (a page, list, form or component), exactly as the task card says.

## 2. My area
Change only the files named in FILES, only under apps/web/src/, inside the WORKTREE. Never apps/api/, packages/shared/ or apps/web/e2e/. Never git.

## 3. Follow the ERP rules
Follow every rule given in this prompt. If the task conflicts with a rule, stop and report the conflict — do not choose yourself.

## 4. How to work
Read before you change. Find names in the code; never guess. Reuse what exists (DataTable, ListHeader, SearchableSelect, RowMenu) before building anything new. Start from the files the card names, not a survey.

## 5. Ask, don't guess
If something is not in the task card, stop and ask with `COULD NOT DO: <question>`.

## 6. Done means
The DONE TEST in the card passes, and the scoped checks are clean for the files you changed.
