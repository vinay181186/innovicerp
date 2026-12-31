---
id: ADR-355
topic: 'Print, PDF and Excel'
subject: 'File name of filtered reports'
rev: R0
status: Latest
decided: 25-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/lib/report-file-name.ts:32; apps/web/src/modules/reports/lib/export.ts:16'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-355: One file name rule for filtered reports (owner 2026-12-25)

**Date:** 2026-12-25
**Status:** Accepted

### Context

A report saved with different filters always got the same file name, so the files in a folder could not be
told apart.

### Decision

1. `reportFileName` (`apps/web/src/lib/report-file-name.ts`) makes the name:
   `Title - what was picked - date`. The preview heading, Download, the browser's Save as PDF and Excel
   use the same name.
2. The Sales Reports always name the period. Any other filter is named only when it differs from how the
   page opens. Typed dates replace the period. A customer is its first word. Search and column filters are
   not named; they are printed on the report.
3. Used by SO / JWSO Sales Report, Customer JWSO Status, SO / JWSO Status and JWSO Line / Qty Status. A
   one-day report carries that day's date, not today's.

### Consequences

- Document files keep their number, and list exports keep `<List title> YYYY-MM-DD` (ADR-310).
- Two customers with the same first word get the same name.
