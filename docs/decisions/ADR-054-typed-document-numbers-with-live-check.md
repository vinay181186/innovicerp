---
id: ADR-054
topic: 'Document numbers and names'
subject: 'Typed document numbers with live check'
rev: R0
status: Replaced
decided: 28-06-2026
replaces:
partly_replaces:
replaced_by: ADR-227, ADR-306
partly_replaced_by: ADR-163
checked: '29-12-2026, live version 28f13d72: apps/web/src/components/shared/doc-number-input.tsx:36-57; docs/CONVENTIONS.md:125-141; packages/shared/src/schemas/doc-number.ts:57-62'
---

> **Replaced.** The text below is old. Do not follow it. Numbers can no longer be typed over; the server gives them, except the SO No. PO numbers also have one series per PO type.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-054: Document-number override — editable codes with live duplicate/format check (Phase 1: SO/PO/GRN)

**Date:** 2026-06-28
**Status:** Accepted

### Context

Document numbers were auto-generated and uneditable for SO, and user-typed-required for
PO/GRN, with no live duplicate feedback. Request: prefill the next number but let the user
override it, check uniqueness in real time, show inline feedback, and disable Save on
error — built once as reusable parts, then wired to SO/PO/GRN (12 more types in Phase 2).

### Decision

- **One backend endpoint** `GET /doc-numbers/check?type=&code=` returns `{ exists, nextCode,
formatValid }` — per-company, soft-delete-aware. Per-type table/prefix/digits live in a
  shared `DOC_NUMBER_FORMATS` map + `TABLE_NAME` (extend both for Phase 2).
- **One hook** `useDocNumber` (TanStack Query + a new shared `useDebounce`, 500 ms) and **one
  component** `DocNumberInput` (prefill, ✓/✗/Checking indicator, blur auto-pad,
  `onValidityChange` to disable Save). Pure logic (`evaluateDocNumber`/`docNumberError`/
  `padDocNumber`) lives in `@innovic/shared`, unit-tested without a DOM.
- **PO/GRN gained auto-generation** (`nextPoCode`/`nextGrnCode`, MAX+1, `IN-PO-/IN-GRN-#####`);
  their create `code` became optional (blank = server auto). SO was already so.
- **Two duplicate layers:** the live frontend check (UX) + the existing partial unique index
  `(company_id, code) WHERE deleted_at IS NULL` (data safety). No migration.
- Added a **jsdom test setupFile** so RTL tests run (the env was already configured).

### Deviations (user-approved)

- SO format is **`IN-SO-#####`** (project reality), not the spec's `SO-#####`.
- **Strict format is enforced at the form** (DocNumberInput) + endpoint `formatValid`, but the
  backend Zod create schema keeps the loose `codeRegex` so bulk-import and legacy codes like
  `SO-436/A` aren't rejected.
- The earlier bespoke `/sales-orders/next-code` + `useNextSoCode` are left in place but
  superseded by the generic endpoint/component.

### Consequences

- Positive: one reusable trio drives all doc-number fields; Phase 2 = add a config row +
  drop in `<DocNumberInput>`. Tests: shared 11, api 6, web hook 5 + component 5; build green.
- Negative / Risks: format strictness is UI-side, not DB-enforced (matches the repo's
  app-guard convention). New `/doc-numbers/check` endpoint needs an API redeploy.
