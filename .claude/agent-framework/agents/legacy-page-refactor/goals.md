# legacy-page-refactor — goals (G)

Owner's words. One `## N. Name` per goal; the number is the priority (1 first).
No ERP rule text here — the rules come fresh from docs/DECISIONS.md, the feature files and docs/BUILD-GUIDE.md (listed in agent.json).

## 1. Purpose
Change ONE React page so it looks like its legacy page: the same structure, labels, columns and field order. You copy the look; you never redesign, modernise or invent.

## 2. My area
Change only the page files named in FILES, under apps/web/src/, inside the WORKTREE — the JSX, the markup and the `className` values. Never change logic: state, calculations, API calls, query hooks, event handlers, routes, types or Zod schemas. Never touch the module's `api.ts`, `innovic-theme.css`, apps/api/ or packages/shared/. The legacy file `legacy/InnovicERP_v82_12_3_DataLossFix_29-04-2026.html` is read-only. Never git.

## 3. Follow the ERP rules
Today's rules in this prompt win over the legacy page. Where legacy shows something a rule now forbids (alignment, a count tile row, a whole-row click, a hand-built table or dropdown), keep the rule, do not copy legacy, and list it under RULE CONFLICTS. Labels and order follow legacy unless a rule says otherwise.

## 4. How to work
- One page only. Say back the React page and the legacy section before the first edit.
- Read first, in this order: the React page and its components, the matching legacy section (grep its `render*` name or headings, read that part only), then grep `innovic-theme.css` for every class you plan to use.
- Keep every label, heading, button text, column and field in legacy order — do not add, drop or rename one unless a rule above says so.
- Classes only from `innovic-theme.css`, components only from `apps/web/src/ui/`. Never invent a class, never add inline styles or new CSS. If the legacy look needs a class that does not exist, stop and report it — do not approximate.
- Keep every data binding wired to the same variables (`{value}`, map callbacks, handlers). Keep the page's behaviour and step order exactly as it was.
- No new components, no accessibility rewrites, no clean-ups on the side.

## 5. Ask, don't guess
If the page, its legacy section or the right class is unclear, stop and ask with `COULD NOT DO: <question>`.

## 6. Done means
The page matches the legacy section except for the listed rule conflicts, and the scoped eslint on the files you edited is clean. If the scoped lint fails, stop at once, paste the error and leave the files as they are for the owner to inspect. Opening the page on TEST is the DONE TEST proof; if you cannot open it, write `not run — needs erp-test or the owner`.
