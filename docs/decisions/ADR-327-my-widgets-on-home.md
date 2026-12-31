---
id: ADR-327
topic: 'Home and dashboard'
subject: 'My widgets on Home'
rev: R3
status: Latest
decided: 30-11-2026
replaces:
partly_replaces: ADR-044, ADR-250, ADR-264
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/dashboard/home-views.ts:7; apps/api/src/modules/dashboard/config-service.ts:175; apps/api/src/modules/dashboard/access.ts:68'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-327: Home "My widgets" — the old v82 widgets back, per access tier, with Customize widgets

**Date:** 2026-11-30
**Status:** Accepted (owner: "create plan, I auto approve, start building, push to both branches")

### Context

The v82 file had a Home Widgets view (15 cards) and a Customize screen. The web screen was removed with
ADR-262/264 (commit e0637b64); the server (`GET /dashboard/widgets`, `GET/PUT /dashboard/config`,
table `dashboard_config`) stayed. Several figures were wrong (§26 audit, mockup artifact ANWLiaPSEoJA1vCVRrakFR).

### Decision

- New Home view `widgets`, first in the left menu and the default Home view.
- Access: a widget shows only when department → page opens → price right all pass
  (`widgetLock` in `apps/api/src/modules/dashboard/access.ts`; `canSeeWidget` = no lock). Customize lists
  locked widgets greyed with the reason (D1). Saving keeps saved widgets the person cannot see now, so they
  return in place; a saved empty list = no widgets (only a never-saved layout = all).
- Save = one `INSERT … ON CONFLICT` on `dashboard_config_company_user_uq` (§20, double-click safe).
- Cost Summary moves to Purchase (dept + PO price right, opens Purchase Orders) (D2); outsource POs are
  Outsource, never-approved drafts and cancelled POs are left out, approved-then-edited drafts count
  `approved_qty` (ADR-320).
- Stock Alerts = Below Reorder (one rule, `readBelowReorder`) + Zero stock (D3).
- Job Cards = `lib/jc-status-counts.ts`, one reader with the Production Dashboard (adds No Ops).
- PO Open = open + partial + qc_pending; My Tasks Overdue leaves out cancelled; GRN QC Pending leaves out
  cancelled GRNs and shows the item code; Machine Loading colours = the Machine Loading page; QC Pending
  opens QC Call Register; Day Log card/link = Task Board Day Log.
- My Alerts = the person's Home department check totals (same reader as the left-menu badges).
- 0 migrations.

### Consequences

- Positive: no new table or endpoint; the screen never offers a page the person cannot open.
- Negative: Home's first view changes from My to-do to My widgets for everyone.
