---
id: ADR-361
topic: 'Print, PDF and Excel'
subject: 'Reports page print and Excel'
rev: R1
status: Latest
decided: 26-12-2026
replaces:
partly_replaces: ADR-310, ADR-338
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/reports/lib/export.ts:1; apps/web/src/modules/reports/routes/run.tsx:166'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-361: Every report of the Reports page prints and exports with the shared report code (owner 2026-12-26)

**Date:** 2026-12-26
**Status:** Accepted

### Context

The Reports page (one page for every catalogue report) had only a plain server-made Excel named by its slug, and no print.
The JWSO Line / Qty Status report already had the shared print sheet, Excel look and file name; the owner asked to use them.

### Decision

1. The Reports page uses the same three pieces: `report-sheet.ts` (ADR-338) for Print / PDF, `excel-look.ts` (ADR-339) for
   Excel, `reportFileName` (ADR-355) for the file name, CSV included. `modules/reports/lib/export.ts` only hands over rows.
2. Print, Excel and CSV read every row once, with the filters, column filters and sort on screen. Print and Excel follow
   Columns ▾; totals are the server's (`sum: false` stays without a total). The Excel heading is the full column name.
3. Print stops above 1,000 rows and asks to filter; Excel has no such limit.
4. An Excel is logged once in the Activity Log (ADR-310), and only when the file is saved.

### Consequences

- The server route `/reports/:slug/export.xlsx` stays, but this page no longer calls it. Saved reports keep their own.
- Excel has no date before 1900: `excel-look.ts` keeps such a placeholder as words.
