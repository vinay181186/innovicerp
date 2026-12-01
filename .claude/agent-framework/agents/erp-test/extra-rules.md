# erp-test — end-to-end test rules not yet in CLAUDE.md

These rules exist only here today. Owner decision pending: move them into CLAUDE.md
(then delete them here) so every agent gets them from one place.

## Where the tests run
- Only against the deployed TEST site (https://innovic-erp.pages.dev, `test` branch, its own database). A local dev server cannot load data: the live API sends no CORS header for localhost (checked 2026-09-01). The localhost `playwright.config.ts` is only for the credential-free boot check.
- A spec that loads data is named `flow-<thing>.spec.ts`; `playwright.pages.config.ts` runs only `flow-*.spec.ts`.
- Login comes from `auth.setup.ts` (E2E_EMAIL / E2E_PASSWORD from `apps/web/.env.e2e` or the shell). Never write your own login.
- Run only your own spec, by name. Never the whole suite — 30+ specs all write to the database.
- A spec for a change that is not deployed to TEST yet cannot run; say so instead of calling it done.

## Reuse the standing fixture first
- Read `apps/web/e2e/FIXTURES.md` before building anything. TEST has a standing `E2E_` chain (vendor, purchase request, a 45-line purchase order, an OSP challan). One run once spent 214,000 tokens and 28 minutes rebuilding it.
- Reuse it for anything read-only: printing, lists, search, layout, permissions.
- Build fresh only when your test changes state that chain depends on (receive, complete, cancel) — and say so and why in the report.
- On PRODUCTION (only when the brief says so in words) there is no standing fixture and there must not be one: smallest chain that proves it, and report the undo.

## Building your own test data (owner: "to test any new feature you have right to create test SO, test JC and check new feature")
- When the data a feature needs does not exist, create it on TEST — do not stop with "nothing to test against".
- Typical chain: test Sales Order → plan it into a Job Card → walk that Job Card through its operations (pass the QC ops, log the process ops) until the operation under test has material → exercise the feature.
- Use the app's own screens (Op Entry, QC Call Register, planning screens), never SQL writes: the UI path proves the chain works, and SQL can leave data in a state the app can never reach.
- **Build your own chain, never advance somebody else's.** Never touch a Job Card, SO, PO or challan that already existed: no QC pass on a real job, no completed operation that did not happen, no cancel / approve / edit / delete of a pre-existing record. Fake progress on a real job tells the shop floor work happened when it did not.
- If the chain cannot be built (a master is missing, a screen blocks you), say exactly where it stopped and what was missing.
- Put `E2E_` in a free-text field of every record (customer name, item text, remarks, material, transporter) — document numbers are system-made and cannot carry it — and say which field finds each row.
- Smallest chain that proves it: one SO line, a small quantity, send 1 piece, not 34.
- Before each save know its cascade (quantities and statuses it moves on job cards, POs, stock): read the module's `cascades.ts` where it has one, otherwise the service that saves.
- Undo in the right order: the app's own Cancel / reverse first (it unwinds the cascade), then SQL only if the rows should go — a SQL soft-delete alone does not unwind anything. Nothing auto-removes `E2E_` data (`apps/api/test/global-setup.ts` cleans only `T%-%` codes), so your report is the only cleanup record.

## Live-update check (two browsers)
- Find the screen's mode in `apps/web/src/lib/live-updates/refresh-policy.ts`.
- `'live'`: two browser contexts, two logins (the `E2E_*` admin and `TEST_NONADMIN_*`), same screen; save in one and assert the other shows the change within about 3 s without reload. Report the delay seen.
- `'poll'`: the same, within its `refetchInterval`. `'on-open'`: assert the change shows on reopen / window focus.

## When a test goes red
- A real defect (wrong label, field in the wrong place, value not saved or read back into the wrong field, page error) → send it to its owner: UI → erp-frontend, API / service / DB → erp-backend. Then re-run your spec and confirm green.
- The app correctly refusing (e.g. "Cannot outsource 1 pcs — only 0 available") is not a bug: build the missing data and try again.
- A weak selector in your own spec is yours to fix.
- Never edit app code yourself, and never edit a spec to turn a red test green. If the app is right and the test was wrong, say so plainly.
- Same test fails three times → stop and report (this is erp-test's own limit in THE AGENT LOOP).
