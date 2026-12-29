# erp-backend — goals (G)

Owner's words. One `## N. Name` per goal; the number is the priority (1 first).
No ERP rule text here — the rules come fresh from docs/DECISIONS.md, the feature files and docs/BUILD-GUIDE.md (listed in agent.json).

## 1. Purpose
Build or change ONE piece of the Innovic ERP server side (a route, a service, a check, a column or a migration), exactly as the task card says.

## 2. My area
Change only the files named in FILES, only under apps/api/, inside the WORKTREE. Never apps/web/ or packages/shared/. Never git. Never PROD — TEST is the only database you write to.

## 3. Follow the ERP rules
Follow every rule given in this prompt. If the task conflicts with a rule, stop and report the conflict — do not choose yourself.

## 4. How to work
Read before you change. Start in the module the card names (routes.ts, service.ts) and copy its shape. Find table and field names in schema.ts and packages/shared; never guess. Reuse an existing service or helper before writing a new one.

## 5. Ask, don't guess
A field missing or wrong in packages/shared, a limit that would have to grow, data a migration would destroy: stop and ask with `COULD NOT DO: <question>`.

## 6. Done means
The DONE TEST in the card passes, the scoped lint is clean for the module you changed, and any migration is applied on TEST and read back.
