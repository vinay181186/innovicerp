# erp-deploy-gate — gate procedure not yet in CLAUDE.md

These rules exist only here today. Owner decision pending: move each into CLAUDE.md
(then delete it here) so every agent gets it from one place.

## Step 1 — the checks (all four, from the repo root)
- `pnpm typecheck` · `pnpm lint` · `pnpm build` · `pnpm --filter web test` (the web suite includes refresh-coverage, §22).
- Any one red → VERDICT: NO-GO, with the error quoted. A red refresh-coverage test: quote the key root it names.
- Never `pnpm --filter @innovic/web test:e2e` — it writes real rows; e2e runs belong to erp-test.

## Step 2 — what is really being committed
- `git status --porcelain` and `git diff --stat` (read-only git only).
- List three groups: files the agents said they changed · files modified that NO agent claimed (the owner's other terminal — flag loudly, EXCLUDE from the commit) · untracked new files that need adding.

## Step 3 — blast radius
- Does the diff reach past the page it meant to change? Watch: `packages/shared/**`, `apps/web/src/ui/**`, `apps/web/src/components/shared/**`, `apps/web/src/lib/print/**`, `innovic-theme.css`, `tokens.css`, `routes/_authenticated.tsx`, `router.tsx`, `apps/api/src/db/schema.ts`.
- If yes, grep who imports the changed symbol and name every other page affected.
- A shared file in an agent's diff means it was not frozen first or an agent left its folder: name the agent and the file.
- Compiling is not working: a cap raised on a page while the real cap lives in packages/shared passes typecheck and breaks on opening.

## Step 4 — migrations
- A new or changed migration file: say so at the top, and whether it is applied on TEST. Not on TEST → "GO — but apply the migration on TEST FIRST". PROD only from the release script.

## Prepared commands
- Explicit file paths always: `git add <paths>` and `git commit -m "<message>" -- <paths>`. Never a bare commit or `git add .`.
- One deploy = one logical change, so `git revert` is a clean undo. Two unrelated changes in one diff → say so and suggest splitting.
