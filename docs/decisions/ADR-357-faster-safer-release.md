---
id: ADR-357
topic: 'Release and sites'
subject: 'Faster, safer release'
rev: R1
status: Latest
decided: 25-12-2026
replaces:
partly_replaces: ADR-270, ADR-284
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: evidence.json key 357 (release/release-prod.sh:3-21, ci_wait, AGE -lt 3600; .github/workflows/ci.yml:6, 36-77), already checked against the live version'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-357: Faster, safer release: each check once, one locked version (owner 2026-12-25)

**Date:** 2026-12-25
**Status:** Accepted (owner approved the plan).

### Context

A release took about 10.5 minutes (measured 2026-12-17). The page-open check downloaded the whole ERP
again for every page, lint and the standard check ran in the dry run and again in the real run, and
`test` was re-read at several steps, so work pushed midway could go live untested. The production
database was changed before the screens were built.

### Decision

- **Page-open:** each worker keeps one browser store and opens every page in a new tab. A page is judged
  after the API has answered and been quiet for a second; one the API never answers fails.
- **Each test runs in one place** (owner, same day, after the first release with the GitHub gate). Typecheck,
  lint, format, the standard check and the unit tests: GitHub, after every push to `test`; the release
  waits for them and stops unless they passed on its version. Page-open: this PC, against TEST. Builds and
  the health check: the server. For a few hours lint and the standard check also ran on the server; the
  two copies had already drifted apart, so that one was removed.
- **A later push never cancels the checks of an earlier version** (`ci.yml`), as a release may be locked to it.
- **The server takes the code from GitHub itself** (`deploy.sh --from`, read-only deploy key).
- **Page-open passes count for 60 minutes** on the same version, as they also depend on TEST and its data.
- **One command:** `release-prod.sh` runs the checks and goes live. `--dry-run` is optional.
- **Locked version:** `test` and `main` are read once. TEST is held still while its pages are opened.
  One release at a time. The merge must equal the tested code, or the release stops.
- **Pending migrations** come from the production `schema_migrations`, not from a git comparison alone.
- **`deploy.sh` builds everything first,** then applies migrations, then swaps.

### Alternatives Considered

- `networkidle` with the shared store: rejected. With the files already downloaded it fires before the
  page asks for its data, so a crash is missed.
- A "skip tests" option: rejected. Checks are made faster, not skipped.

### Consequences

- The scripts still live outside the repo (`release/`, and `/opt/innovic/tools` on the server). Copies from
  before this change end in `.bak-20261225`.
- Going back after a release does not undo database changes.
