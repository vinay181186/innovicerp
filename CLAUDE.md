# Innovic ERP

The rules of today: @docs/DECISIONS.md

Before you change code, also read `docs/features/<document>.md` of every document you touch (which one: `docs/features/map.json`), and `docs/BUILD-GUIDE.md` for how to build and test ("§20" in the code means a section there). Never work from memory or take old code as a rule: if a job goes against a rule, or no rule covers it, ask the owner. Changes on TEST that are not live yet are in `docs/changes/`. Every feature change leaves a note there: `docs/changes/README.md`.

Before you search the code, ask the code map: `node scripts/code-map.mjs "job card edit"` (screen words, page address, function, file, or a figure as `job_cards.due_date`). It is made from the code each time, and gives the files, lines, tables, database rules and other screens. Read those lines, not whole files. For a quantity, status, date or money figure, also grep its name.

Tell the owner in plain words when a plan goes against a rule; do not list rule numbers. In a code review, also check the change against `docs/DECISIONS.md` and the feature files of the documents it touches: a broken rule is a finding.
