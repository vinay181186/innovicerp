# Change notes

Every job that changes the code of a feature adds **one small file** here, in the same push. After the release to the main site, `release-prod.sh` uses it to write the next Rev, date, time and version into the feature file by itself, and then removes the note. Nobody types a Rev.

File name: `dd-mm-yyyy-short-name.md`.

```
---
features: job-card, plan
adr: ADR-369
what: One plain sentence on what is different for the user
---

- job-card add: The new rule in one plain sentence.
- job-card change 7: The full new text of rule 7.
- plan remove 12: Why it is no longer a rule.
- common add ACC: A new rule for the whole ERP, under Access rights.
- common change ACC-3: The full new text of rule ACC-3.
```

- `features`: every feature file whose code changed. The names and their code folders are in `docs/features/map.json`. Use `common` for a rule in `docs/DECISIONS.md`.
- No rule changed? Write only the header, without rule lines. The Rev still says what changed.
- A rule line needs `adr:`, or `owner: dd-mm-yyyy` when the owner decided it in words.
- A new decision file has `status: Proposed` until the release. The release sets it to Latest and marks what it replaces.
- Check before you push: `node scripts/rules.mjs check --base origin/test`.
- No note at all? The Rev is still added, but only with the commit titles.
