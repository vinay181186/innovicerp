---
id: ADR-300
topic: 'Ask ERP'
subject: 'Blue Ask ERP button'
rev: R1
status: Latest
decided: 16-11-2026
replaces:
partly_replaces: ADR-299
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/components/shared/top-nav.tsx:209; apps/web/src/styles/innovic-theme.css:325; apps/web/src/styles/innovic-theme.css:307'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-300: Ask ERP is a coloured symbol + name, before the search box

**Date:** 2026-11-16
**Status:** Accepted (owner on the mockup: "little big with ask erp"). Supersedes the
button shape and place, and the ≤1350px search rule, of ADR-299; the panel placement of
ADR-299 stands.

### Context

The ADR-299 symbol-only button after the bell was too small to find. Measuring the real
stylesheet in Chromium (Barlow) also showed that the ≤1350px search rule never applied:
the base `width: 190px` came later at the same specificity, so at 1366 the right cluster
already wrapped to a second row.

### Decision

- Ask ERP sits before the search box: `btn tn-ask`, 18px chat symbol + "Ask ERP", the
  bell's size (32px, --radius-sm), blue border on pale blue; solid blue while open.
  Accessible name "Ask ERP" / "Close Ask ERP".
- One row: search 170px, 120px below 1440px (rule placed after the base width), right
  cluster gap 6px. Measured for a Super Admin's twelve modules: 1401px of 1440 and
  1351px of 1366.

### Consequences

- Positive: easy to find; one row on a 1366 laptop.
- Negative: below 1440px the search box is 120px for every user, so its hint reads
  "Search anything…" without "(Ctrl+K)".
- Risks: while "Live updates paused — reconnecting" shows, the right cluster wraps to a
  second row until the connection is back (it never overflows).
- Amended 2026-11-16 (owner: "bg color blue as shown in mockup"): the button is solid
  blue with white text, the darker blue while open (was blue border on pale blue).
