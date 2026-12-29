---
id: ADR-074
topic: 'Page layout'
subject: 'Related Documents: short links only'
rev: R0
status: Replaced
decided: 23-07-2026
replaces:
partly_replaces:
replaced_by: ADR-269, ADR-271
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/components/shared/related-docs-tabs.tsx:1-20; apps/web/src/ui/data/RelatedDocs.tsx:126-134; apps/web/src/modules/sales-orders/routes/detail.tsx:447'
---

> **Replaced.** The text below is old. Do not follow it. The short list is gone; all pages, not only the SO, use the full tabbed view.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-074: Related Documents panel is compact/navigation-only everywhere except SO

**Date:** 2026-07-23
**Status:** Accepted

### Context

The shared RelatedDocsPanel rendered a heavy Upstream/Downstream/Related status-table + timeline on
every document detail page. User: the Related Documents section is for ease of navigation — show a
minimal doc-type-wise list of doc names (clickable), no status/date/timeline — everywhere EXCEPT the
Sales Order detail (which keeps the full traceability view).

### Decision

Add a `variant` prop to `components/shared/related-docs-panel.tsx` defaulting to `'compact'`: one
line per document type (section icon+title) with the doc codes as clickable links only — no
StatusBadge, no date column, no Document Timeline. The full view (SectionBlock tables + Timeline) is
retained behind `variant="full"`, passed only by `sales-orders/routes/detail.tsx`. All 14 other
detail pages (design-projects, jw-dc, bom-master, assembly, delivery-challans, invoices,
goods-receipt-notes, job-work-orders, job-cards status, plans, nc-register, purchase-requests,
purchase-orders, service-pos) call the panel with no variant → compact automatically. Atomic: two
files changed, every location resolved.

### Consequences

- Positive: clean minimal navigation list everywhere; SO keeps the rich traceability. No per-page
  edits, no API change. Verified by web typecheck + lint.
- Negative: none; the full renderer is dead only if SO ever drops variant="full".
