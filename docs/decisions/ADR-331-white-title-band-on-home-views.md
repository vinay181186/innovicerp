---
id: ADR-331
topic: 'Page layout'
subject: 'White title band on Home views'
rev: R0
status: Latest
decided: 03-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/dashboard/components/approvals-view.tsx:12; apps/web/src/modules/so-jwso-status/components/days-view.tsx:212; apps/web/src/modules/approvals/components/approvals-list.tsx:163'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-331: Home views — one white title band (SO / JWSO Status, Approvals)

**Date:** 2026-12-03
**Status:** Accepted (owner approved the Claude Design mockup "Home views — one white title band", 03-12-2026: "all approve go")

### Decision

Every Home left-menu view starts with the same white Home title band (`ViewHead`, `.dh-vh`): title only, no icon, no line under it, small buttons on the right. Display only.

- Home › SO / JWSO Status: was the Reports page header (grey sticky band, icon, large buttons). Now ViewHead + small Refresh / Print / Export ▾; filters and table under it in `.dh-fillbody` (12px / 16px in). Reports › SO / JWSO Status unchanged.
- Home › Approvals: was ListHeader (icon, "1 waiting for me" line, touching the menu). Now ViewHead "Approvals"; ApprovalsList `homeView` hides only its title row (search / Approval Type / Clear stay), the list sits in `.dh-fillbody` with its panel border. Settings › Approvals unchanged.
- Opt-in props, defaults unchanged everywhere else: HeaderBand / ListHeader `hideTitle`, ActionMenu `size="sm"`.
