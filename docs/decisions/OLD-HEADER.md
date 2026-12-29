# Old top part of DECISIONS.md

Kept so that no text is lost. Not in use.

````
# DECISIONS.md — Architectural Decision Log

> Append-only. Never edit or delete past entries. Supersede via a new ADR.

## Template

```
## ADR-NNN: <Title>
**Date:** YYYY-MM-DD
**Status:** Proposed / Accepted / Superseded by ADR-XXX / Deprecated

### Context
What is the problem? Why does this need a decision?

### Decision
What did we decide?

### Alternatives Considered
- Option A — rejected because <reason>
- Option B — rejected because <reason>

### Known follow-up: the order roll-up still uses the old rule

Level 1 classifies an ORDER by coverage percentage (`classifyPlanningPct`), and that
counts a draft plan as covered. Level 2 now says a draft plan has not been let out. So an
order covered entirely by draft plans reads "Fully Planned" in the list and "In Planning"
on its lines. That mismatch is not new — the screen has always shown "In Planning" there
— but it is the same one-fact-two-rules fault one level up, and ADR-185's audit had driven
cross-page mismatches to zero. Making the order badge a roll-up of its lines' states is the
fix; it is a different shape of change and needs its own design.

### Consequences
- Positive: <what we gain>
- Negative: <what we give up>
- Risks: <what could go wrong>
```

---
````

## Old list of pending decisions

- **ADR-020 (pending):** Domain name and transactional email-from address.
- **ADR-021 (pending):** How to handle Seclore FileSecure DLP tagging on legacy spec source and migration scripts (egress policy).
