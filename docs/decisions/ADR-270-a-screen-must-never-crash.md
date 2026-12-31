---
id: ADR-270
topic: 'Code and testing'
subject: 'A screen must never crash'
rev: R0
status: Partly replaced
decided: 05-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-357
checked: '29-12-2026, live version 28f13d72: evidence.json: rules-of-hooks is an error for apps/web/src (checked earlier in eslint.config.mjs and e2e/page-open.spec.ts); 357 text for where the checks run'
---

> **Partly replaced.** Some of the text below is old. Lint now runs once on GitHub after each push to test and the release waits for it; only the page-open check still runs on the PC (357).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-270: A screen must never crash on opening

**Date:** 2026-11-05
**Status:** Accepted (owner)

### Context

UI standard batch 5 (3f66216c) put a `useState` below an early return in `day-log-tab.tsx`. My Day Log crashed on PROD with "Something went wrong!" (React #310). Lint had no rule for this, typecheck and build cannot see it, and the release script ran no code checks. CI runs after the push and does not hold the deploy.

### Decision

- `react-hooks/rules-of-hooks` is an error for `apps/web/src`.
- `e2e/page-open.spec.ts` opens every fixed-address page on TEST and fails on the crash screen.
- `release/release-prod.sh` runs both before any migration or merge, and stops if either fails.
- CLAUDE.md §23 holds the rule.

### Alternatives Considered

- A CLAUDE.md note alone: rejected, nothing enforces it.
- Checks in CI only: rejected, CI does not stop the deploy.
- The plugin's full recommended set: rejected, only this rule is needed now.

### Consequences

- Positive: this mistake and any crash on opening a fixed-address page stop the release.
- Negative: a release takes a few minutes longer, and adds one development-only package.
- Risks: if TEST is down, the release stops until it is back. Pages with an id in the address are not opened by the check.
