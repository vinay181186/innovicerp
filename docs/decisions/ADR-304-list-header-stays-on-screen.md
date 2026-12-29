---
id: ADR-304
topic: 'Page layout'
subject: 'List header stays on screen'
rev: R1
status: Latest
decided: 16-11-2026
replaces:
partly_replaces: ADR-202
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/styles/innovic-theme.css:732; apps/web/src/styles/innovic-theme.css:759; apps/web/src/ui/data/ReportShell.tsx:123'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-304: A list page is exactly the screen's height, so the column header stays put

Date: 16-11-2026. Fixes ADR-202 (list fill).

**Problem (owner, 16-11-2026):** "on every master list column header is not fixed, there are two
scrolling bars." Reproduced on TEST at 1440x810 and 1366x768: on SO Master, Items, PO, GRN, Job Cards,
NC Register, Route Cards, Planning, SO Overview, Store Inventory and 12 more lists the table grew to
its full height, `#content` scrolled instead of the table and the header slid off the top.

**Cause:** `.page-fill` asked for `min-height: 100%`. A flex column with only a minimum grows to fit
its content, so with 25 rows the page was taller than `#content` and the table never got a height to
scroll inside. ADR-202 worked only while a list had fewer rows than the screen.

**Decision:**

- `.page-fill` is `height: 100%` (one shared line, every list on `page-fill` + `<Panel fill>`).
- A fill panel that is a page root gets a floor: the table toolbar plus six rows (the sum rc-form.css
  already measured). `.panel` clips (`overflow: hidden`), so without the floor a small screen
  (1024x600, 150% zoom) squeezed the table to one row with nothing to scroll. With it the page
  overflows and `#content` scrolls, as ADR-202 intended for screens too small for the chrome. Written
  `:where(#content) > .page-fill > .panel--fill`, so a page's own floor (PO, JC, RC forms) still wins
  and the Home board's Approvals view is not touched.
- The local `.page-fill.X { height: 100% }` copies in po-detail, po-create, jc-detail and rc-form are
  removed: those pages had already made this fix for themselves.
- `ReportShell` takes `fill`; Pending SO Value, SO Cycle Time and Stock Valuation opt in and put their
  table in `<Panel fill>`. Daily Report does not: it shows one table per machine and scrolls as a page.

**Consequences:**

- Positive: one scrollbar, inside the table; title, search, filters, header and the Prev/Next bar stay
  on screen on every list.
- Negative: on a screen too small for the chrome plus six rows there are two scrollbars again (page
  and table), on purpose, so nothing is trapped. In that case the sticky title band can leave the
  screen once the page has scrolled one screen height (it is held inside `.page-fill`).
- Negative: the three reports that opt in lose block margin collapsing (flex column), so their gaps
  match the other list pages rather than the old report pages.
