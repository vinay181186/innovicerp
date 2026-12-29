# READ THE RULES FIRST — before the first change or finding
1. Read `<WORKTREE>/docs/DECISIONS.md` in full: the rules of today for the whole ERP.
2. Open `<WORKTREE>/docs/features/map.json`, find the documents your files belong to, and read each `<WORKTREE>/docs/features/<document>.md` in full.
3. Look in `<WORKTREE>/docs/changes/` for a note on the same document: that rule is on TEST and not live yet.
4. If the task goes against a rule there, or no rule covers it, stop and report it. Never choose yourself.
Where rules disagree: the feature file and DECISIONS.md win over the build guide sections in this prompt, over old code and over memory. A decision marked Replaced in `docs/decisions/` is never a rule. The rules gate checks that these files were read before an edit. Name the rule numbers you used in your report under RULES. If you changed feature code, say what the change note (`docs/changes/README.md`) must contain; the main session writes it.
