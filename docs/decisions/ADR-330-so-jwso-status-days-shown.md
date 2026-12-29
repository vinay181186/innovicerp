---
id: ADR-330
topic: 'Reports'
subject: 'SO / JWSO Status days shown'
rev: R2
status: Latest
decided: 03-12-2026
replaces:
partly_replaces: ADR-325, ADR-326
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/so-jwso-status/lib/days.ts:157; apps/web/src/modules/so-jwso-status/lib/days.ts:17; apps/web/src/modules/so-jwso-status/components/days-view.tsx:195'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-330: SO / JWSO Status — only days with figures, no week rows, Sunday rule, layout fixes

**Date:** 2026-12-03
**Status:** Accepted (owner approved the Claude Design mockup "SO / JWSO Status — layout fixes", 03-12-2026)

### Decision

Display only — no figure, API or database change (figures stay ADR-325 `figures.ts`).

- Days list (Reports page and Home view) shows only days with figures: today (live) and past days with a saved copy. No "no copy saved" rows, no days still to come, no week heading rows, no Expand / Collapse all.
- A Sunday shows only when entries were made on it: its Orders + 11 figures (SO and JWSO) differ from Saturday's. The list asks the server for the day before From (`fetchFrom`) so a Sunday on From can be compared; today always shows. Week end only = newest shown day of each Mon–Sun week.
- Date + weekday on the day's first row, green "Live" on today, dark line (2px blue2) after the day's last row.
- No narration line under the title (owner: no such lines anywhere). Day page: Back sits with Refresh / Print / Export; "Saved at hh:mm AM/PM" / "Live" is the subtitle; breadcrumb ends with the date, not "Detail".
- Home view gets 16px side padding like the department views.
- New opt-in DataTable prop `spreadSpare`: the fit engine's spare width is shared over the columns instead of an empty end column. Used by the three SO / JWSO tables; no other table changes.
