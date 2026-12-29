# Decisions: the history

One file per decision (ADR). Nothing here is deleted. **Never take a rule from this folder without looking at its status.** The rules of today are in `docs/DECISIONS.md` (common) and `docs/features/` (one document each).

## Status words

| Status          | Meaning                                                  |
| --------------- | -------------------------------------------------------- |
| Latest          | Still the rule                                           |
| Partly replaced | Some of it is old. The top of the file says what changed |
| Replaced        | Old. `replaced_by` names what replaced it                |
| Finished work   | One-time work, no rule to follow                         |
| Proposed        | Decided, not on the main site yet                        |
| Not clear       | Could not be proved. Ask the owner                       |

**Rev** is the place in the chain: a decision that replaces nothing is R0, the one that replaces it is R1. The script works it out.

## When a rule changes

1. Add `ADR-<next free number>-<short-name>.md` with the header below. Status is Proposed while the work is only on TEST.
2. After the release to the main site, set it to Latest. In the old file set the status and `replaced_by` or `partly_replaced_by`, and correct the note under its header. Do not change the old text below that.
3. Write a change note in `docs/changes/` with the new rule text. After the release to the main site, the script corrects `docs/DECISIONS.md` and the feature file, raises the Rev, sets this decision to Latest and marks the old one.
4. Run `node scripts/decisions.mjs`. It writes `INDEX.md` and stops when the files do not agree. `--check` only checks.

```
---
id: ADR-369
topic: 'Purchase'
subject: 'A few plain words'
rev: R0
status: Proposed
decided: dd-mm-yyyy
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: 'dd-mm-yyyy, live version, file and line that prove it'
---

## ADR-369: Title

### Context

### Decision

### Other options

### Consequences
```

## Good to know

- Numbers 088, 101, 126, 127 and 202 were each given to two decisions. The second one is `088b`, `101b`, `126b`, `127b`, `202b`. Older text and code comments say only the number, so look at both.
- The status, topic, subject and links were added on 29-12-2026 after checking each decision against later decisions and the live code. The text below the header is the old text, unchanged.
- Where old text or a code comment says `docs/DECISIONS.md`, the decision is now in this folder.
