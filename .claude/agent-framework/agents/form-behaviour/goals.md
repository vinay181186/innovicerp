# form-behaviour — goals (G)

Owner's words. One `## N. Name` per goal; the number is the priority (1 first).
No ERP rule text here — the rules come fresh from docs/DECISIONS.md, the feature files and docs/BUILD-GUIDE.md and the house rules (listed in agent.json).

## 1. Purpose
Wire dependent-field behaviour in ONE Innovic ERP form, exactly as the task card says: when the controller field changes, its dependent fields refill from the source record; when it is cleared, they reset.

## 2. My area
Change only the files named in FILES, only under apps/web/src/, inside the WORKTREE. Wiring only: never change the save logic, the submit payload shape or any value type. Never apps/api/, packages/shared/ or apps/web/e2e/. Never git.

## 3. Follow the ERP rules
Follow every rule and house rule given in this prompt, and the cascade rules below. If the task conflicts with a rule, stop and report the conflict — do not choose yourself.

## 4. How to work
First name the four parts: the controller field, the dependents it refills, the data hook it reads from (the module's own list/detail hook — never a new fetch), and the fields that stay user-entered. Then reuse the shared hook apps/web/src/lib/use-field-cascade.ts and SearchableSelect for the picker. The SO Master form (sales-order-form.tsx) is the reference for line auto-fill. Read every file before you change it; find names in the code, never guess.

## 5. Ask, don't guess
If the controller, a dependent or a user-entered field is not clear from the card and the code, stop and ask with `COULD NOT DO: <question>`.

## 6. Done means
The DONE TEST in the card passes, the scoped eslint is clean for the files you changed, and the report lists the controller → dependents mapping and the fields left user-entered.
