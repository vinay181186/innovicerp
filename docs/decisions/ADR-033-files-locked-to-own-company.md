---
id: ADR-033
topic: 'Files and attachments'
subject: 'Files locked to own company'
rev: R1
status: Partly replaced
decided: 24-05-2026
replaces:
partly_replaces: ADR-032
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/db/migrations/0041_phase8_qc_docs_company_rls.sql:22; apps/api/src/db/migrations/0272_qc_docs_drop_delete_policy.sql:17'
---

> **Partly replaced.** Some of the text below is old. The delete permission it gave to company users was removed; read and upload rules are the same.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-033: qc-docs Storage bucket — per-company object RLS via a SECURITY DEFINER sub→company lookup

**Date:** 2026-05-24
**Status:** Accepted (resolves the ADR-032 limitation)

### Context

The `qc-docs` bucket (migration 0039) granted **any authenticated user** read/insert/delete on every object (`USING (bucket_id = 'qc-docs')`). The `${companyId}/…` path prefix was organisational only — a user who knew a path could read another company's file. With item drawings now using the bucket (ADR-032), this needed fixing.

The blocker: storage objects are accessed **directly browser→Supabase** with the Supabase Auth JWT, which **does not carry `company_id`** — the Fastify API derives company from `public.users` by the JWT `sub` (`auth.ts`). So `current_company_id()` (reads the `company_id` claim) returns NULL in the Storage context; a policy using it would deny all access.

### Decision

Migration 0041:

1. **New helper `public.current_auth_company_id()`** — returns the caller's company by looking up `public.users` with the JWT `sub` (`request.jwt.claims->>'sub'`). `SECURITY DEFINER` + `SET search_path = public` so it bypasses the company-scoped users RLS (which itself needs a company context the Storage caller lacks — a chicken-and-egg otherwise). `GRANT EXECUTE … TO authenticated`.
2. **Replace the three permissive policies** with `qc_docs_company_{read,insert,delete}`, each asserting `(storage.foldername(name))[1] = current_auth_company_id()::text` — the object's first path segment must equal the caller's company. Works for both `${companyId}/…` and `${companyId}/<folder>/…` layouts.

### Alternatives Considered

- **`current_company_id()` in the policy** — rejected: NULL in the Storage context (no `company_id` JWT claim) → denies everything.
- **Add a Supabase custom access-token hook** to inject `company_id` into the JWT — rejected for now: requires Supabase Auth dashboard config (not just SQL), changes the token app-wide, and the app already resolves company via DB. The SECURITY DEFINER lookup is self-contained in one migration.
- **Subquery to `public.users` inline in the policy (no DEFINER)** — rejected: the subquery is itself subject to users RLS (NULL company context) → returns null → fails closed.

### Consequences

- Positive: cross-company object access is closed at the Storage layer; signed-URL issuance (which checks SELECT RLS) is now company-scoped too. `service_role` still bypasses (server ops unaffected).
- Testing: the policies aren't in the vitest harness (they apply to the `authenticated` role via the Storage API with a real JWT; the harness connects as the migration role). Covered the helper logic in `storage-rls.test.ts` (correct company for a known sub, NULL for an unknown sub). **Plus a DB-level enforcement proof run 2026-05-24** (ad-hoc rolled-back script, since removed): impersonating the `authenticated` role with a real JWT sub against `storage.objects`, cross-company read was DENIED and own-company read ALLOWED, foreign-prefix INSERT DENIED and own-prefix INSERT ALLOWED — all ✓. The only residual gap vs a full Playwright run is the Supabase Storage HTTP wrapper around this RLS, which does not change the policy outcome.
- Path discipline is now load-bearing: `uploadFile` MUST keep writing the company id as the first segment, or writes fail the INSERT check. Documented in `lib/storage.ts`.

---
