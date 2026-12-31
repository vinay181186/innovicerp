---
id: ADR-343
topic: 'Release and sites'
subject: 'One TEST site'
rev: R1
status: Latest
decided: 21-12-2026
replaces: ADR-010
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: evidence.json key 343 (release/deploy-test.sh:14-17, 21, 29-35, 53-80, 109-113; apps/api/test/global-setup.ts:12-21), already checked against the live version; in S/main only the ports, apps/api/src/db/db-target.ts:24'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-343: One TEST site, test.innovicerp.com, updated by one command (owner 2026-12-21)

**Date:** 2026-12-21
**Status:** Accepted (owner approved the plan).

### Context

Production moved to our own server, but a push to `test` still updated only the old cloud TEST site,
with another database. The new TEST site fell behind, and the release script updated its code without
its migrations.

### Decision

- TEST = `test.innovicerp.com`. Every terminal updates it with `release/deploy-test.sh --push`.
- One update at a time (lock on the server). An older version never replaces a newer one.
- It adds each migration from 0276 on that `schema_migrations` on TEST does not list, before the code.
  A failed migration or build leaves the running version in place.
- The TEST database is reached through `localhost:15432` (`release/vps-test-tunnel.sh`). The API test
  suite now refuses `localhost:15433`, the production tunnel: before, any localhost address passed.
- `release-prod.sh` brings TEST up to date with the same command.
- The old site (innovic-erp.pages.dev) stays online as it is and no longer gets new code (owner
  2026-12-21, replacing "forwards after one week"): the push trigger of `deploy-web-test.yml` is
  removed and the Railway service `api-test` is disconnected from GitHub.

### Alternatives Considered

- GitHub updating the server: rejected. It needs a server key stored outside, on the machine that also
  runs production.
- Keeping both sites current: rejected. They drift apart again.

### Consequences

- The scripts live in `release/`, outside the repo, and work from this PC only.
- Old e2e specs still name the old address; change each when it is next used.
