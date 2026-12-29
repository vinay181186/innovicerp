---
id: ADR-367
topic: 'Hosting and backup'
subject: 'ERP runs on our own server'
rev: R1
status: Latest
decided: 29-12-2026
replaces: ADR-010
partly_replaces: ADR-001, ADR-036
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: release/release-prod.sh and release/deploy-test.sh (VPS), ADR-334, ADR-343'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-367: The ERP runs on our own server

**Date:** 2026-12-29 (written down now; live since 2026-12-08)

### Context

ADR-001 put the database on Supabase cloud and ADR-010 put the API on Railway. The ERP moved to our own server on 08-12-2026, but no decision was written, so ADR-010 still read "Accepted".

### Decision

- The screens, the API and Supabase (database, login, live updates) run on our own server in Mumbai.
- The main site and TEST have separate databases there.
- The database is copied every night, tested, and sent to AWS Mumbai. Backblaze is no longer used.
- Railway, Cloudflare Pages and Supabase cloud are not used for the live ERP.

### Consequences

ADR-010 is replaced. The part of ADR-001 that chose the cloud plan is replaced; Supabase itself stays. The backup part of ADR-036 is replaced.
