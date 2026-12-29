---
id: ADR-299
topic: 'Ask ERP'
subject: 'Ask ERP in the top bar'
rev: R0
status: Partly replaced
decided: 16-11-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-300
checked: '29-12-2026, live version 28f13d72: apps/web/src/components/shared/top-nav.tsx:211; apps/web/src/ui/feedback/FloatingPanel.tsx:18; apps/web/src/styles/innovic-theme.css:325'
---

> **Partly replaced.** Some of the text below is old. The button is no longer a symbol after the bell; it is a blue button with the name, before the search box (300).
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-299: Ask ERP lives in the top bar, not over the page

**Date:** 2026-11-16
**Status:** Accepted (owner approved the mockup "Ask ERP Button Placement")

### Context

ADR-293 put the Ask ERP button fixed 16px from the bottom-right corner, above the page.
Every create / edit form keeps its Save bar (FormActions) stuck to the bottom with the
primary button on the right, and paged lists put Prev / Next there too — so the button
sat on Save SO, Save PO … and Next. The open chat (460 × 660, same corner) hid more.

### Decision

- Ask ERP is one symbol-only button in TopNav's right cluster, after the bell
  (`.tn-ask`, blue icon; btn-primary while open; name in the tooltip). Still role
  admin only. Nothing floats over the page any more.
- The chat (FloatingPanel `top`) opens just under `#app-header` and ends
  `ABOVE_SAVE_BAR` (64px) off the bottom, so the Save bar and pager stay clickable.
  The button toggles it: a press on it is not "a click outside" (`toggleRef`), and
  closing goes through the panel's own close rule (`closeRef`), so typed text still asks.
  Placed this way it stacks at 55: under the top bar's own drop-downs (bell, module
  menus, search results) and above page chrome; it never shrinks below 320px.
- One-row top bar (owner): module buttons 6px a side (was 8); at ≤1350px the search
  box narrows to 140px instead of the right cluster dropping to a second row. The band
  keeps flex-wrap, so a narrower window wraps rather than overflows.

### Alternatives Considered

- A smaller round button higher up the corner — rejected: still covers whatever a
  page puts there (pager, totals) and moves with every page height.
- Padding every page's bottom — rejected: touches every screen, and the open chat
  would still cover the Save bar.

### Consequences

- Positive: no page control is ever covered; one place to find the chat.
- Risks: a Super Admin sees twelve modules; at exactly 1366px the row is tight — if a
  font renders wider, the right cluster wraps (as before), it never overflows.
