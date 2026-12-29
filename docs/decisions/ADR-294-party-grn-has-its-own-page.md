---
id: ADR-294
topic: 'Delivery Challan and GRN'
subject: 'Party GRN has its own page'
rev: R1
status: Latest
decided: 15-11-2026
replaces: ADR-122
partly_replaces:
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/web/src/modules/party-grn/routes/detail.tsx:54; apps/api/src/modules/party-grn/routes.ts:64; main/packages/shared/src/lib/page-access.ts:224; apps/web/src/modules/party-grn/routes/list.tsx:250'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-294: Party GRN opens a detail page; no details under the row

**Date:** 2026-11-15
**Status:** Accepted (owner approved, 2026-11-15)

### Context

Party GRN was the one document list where a row click opened the GRN's details under the row in the list (`PartyGrnExpand`), and the row ⋯ had "Show / Hide details". Every other document list opens a detail page. The "No detail page" note in the code was only a description of the state after the ▸ removal (owner 2026-10-31, "no ▸"), not a decision. Global search, Edit Approvals, the QC Call Register and the JWSO Related Docs therefore sent people to the list searched on the PGRN No., or showed it as plain text.

### Decision

- New page `/party-grn/$id` in the house style (copied from JW DC / GRN detail): facts, the lines with each line's QC split, Edit / Incoming QC / Preview / Download PDF / Cancel on the action menu under the same rules as the list ⋯, cancelled banner, pending-change chips, Related Docs + History tabs.
- Page rule = the API's read rule: Party GRN view OR Incoming QC view, so a QC inspector opens it from the QC register.
- New `GET /party-grn/:id/related` built with `traceability.section()` like GRN.
- List row click opens the page; the under-row panel and ⋯ Show details are removed.
- Links now open the page: global search, Edit Approvals, QC Call Register (Doc No. and row), JWSO Related Docs, NC detail Party GRN No. New `party-grn` kind in `DOC_NAV_KINDS`.

### Alternatives Considered

- Keep the under-row panel — rejected by the owner (one behaviour on every document list).
- Pop-up instead of a page — rejected: a page can be linked from search, approvals and related docs.

### Consequences

- Positive: Party GRN behaves like every other document; every PGRN No. in the app can open it.
- Negative / open: other documents without a page (CMR, JW Invoice, JW Return, Party Material Issue, JW DC Inward; pop-ups on Store / Tool Issue, CAPA, Daily Task Report) and 13 unreachable under-row panels are left for a separate owner decision (audit 2026-11-15).
