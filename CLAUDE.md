# Innovic ERP

The rules of today: @docs/DECISIONS.md

Before you change code, also read `docs/features/<document>.md` of every document you touch (which one: `docs/features/map.json`), and `docs/BUILD-GUIDE.md` for how to build and test ("§20" in the code means a section there). Never work from memory or take old code as a rule: if a job goes against a rule, or no rule covers it, ask the owner. Changes on TEST that are not live yet are in `docs/changes/`. Every feature change leaves a note there: `docs/changes/README.md`.

Tell the owner in plain words when a plan goes against a rule; do not list rule numbers. In a code review, also check the change against `docs/DECISIONS.md` and the feature files of the documents it touches: a broken rule is a finding.
