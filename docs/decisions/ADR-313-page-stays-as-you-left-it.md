---
id: ADR-313
topic: 'Saving safely'
subject: 'Page stays as you left it'
rev: R0
status: Latest
decided: 23-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/lib/use-form-draft.tsx:7; apps/web/src/stores/open-tabs.ts:30'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-313: A page stays as you left it when you switch tabs

**Date:** 2026-11-23
**Status:** Accepted (owner approved the plan 2026-11-23)

### Context

Owner: "multiple tabs open, I switch to another tab, come back — what I had open on that page is
gone." Audit found four causes: (1) the open-pages tab saved only the pathname, so a list's search,
page, filters and `?tab=` were dropped; (2) every tab click unmounts the page, so sub-tabs, pickers
and expanded rows (all `useState`) reset, and the scroll went to wherever; (3) no form kept a draft —
"Are you sure you want to exit?" only warned; (4) on returning to a Chrome tab, a failed background
refetch made 60+ screens early-return on `isError` and replace the loaded screen with the error box.

### Decision

1. `stores/open-tabs.ts` keeps the visit's `search` beside `path`; the tab link and close-navigation
   pass it back.
2. `lib/use-persistent-state.ts` — one sessionStorage-backed `useState` for VIEW choices (sub-tabs,
   order pickers, expanded rows), keyed screen + record, validated on read.
3. `lib/use-scroll-keeper.ts` — #content scroll per address; restored only on a tab-bar switch
   (`lib/tab-switch.ts` marks it).
4. `lib/use-form-draft.tsx` — the ~50 forms behind `useExitConfirm` keep a draft per person + form +
   record. Never auto-saved; carries the loaded `updatedAt` and is NOT restored if the record changed
   since (§20.4); files are not stored; removed on Save / Cancel / Exit / Discard and at sign-out.
   With a draft, a tab-bar switch no longer asks "exit?" (owner answer 1); other ways out still ask.
5. Screens show the error box only when there is no data; with data a failed refresh shows
   `RefreshFailedNote` above the screen.
6. Pop-up forms: later (owner answer 2). Chrome Memory Saver logout (ADR one-login, 2026-09-19):
   unchanged; PCs add the ERP to "Always keep these sites active" (owner answer 3).

### Alternatives Considered

- Keep-alive (render every open tab hidden) — rejected: 8 mounted pages with live queries, and no
  router support; drafts + saved view state cover the loss for a fraction of the cost (§21).
- localStorage drafts — rejected: two Chrome tabs would overwrite each other, and drafts would outlive
  the browser session on shared PCs.

### Consequences

- Positive: coming back through a tab shows the same list view, sub-tab, scroll and half-typed form.
- Negative: a draft is per browser tab; closing the Chrome tab still loses it (browser prompt warns).
- Risk: a form whose `apply` misses a field restores partially — each wired form was opened on TEST.
