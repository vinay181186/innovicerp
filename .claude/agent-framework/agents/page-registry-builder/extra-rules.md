# page-registry-builder — registry rules not yet in CLAUDE.md

These rules exist only here today. Owner decision pending: move them into CLAUDE.md (or a
docs file the builder reads) and delete them here.

## Module folder → business module
- Masters: companies, users, clients, vendors, operators, machines, cost-centers, items, bom-master, route-cards, doc-numbers, report-types
- Sales: sales-orders, so-*, customer-dispatches, invoices
- Manufacturing: job-work-orders, jw-dc, job-cards, jc-ops, op-entry, op-log*, machine-loading, assembly, osp-processes, outsource-jobs, production-*, shop-floor, plans, tasks, sc-dashboard, stuck-dashboard, job-queue, daily-report*
- Purchase: purchase-orders, purchase-requests, service-pos
- Inventory: goods-receipt-notes, party-grn, party-materials, store-inventory, store-issues, store-transactions, stock-valuation
- Quality: incoming-qc, qc-*, nc-register, capa, tpi
- Design: design-*
- Accounts/Finance: invoices, stock-valuation (finance views)
- System: dashboard, reports, saved-reports, access-control, activity-log, alerts, approval-config, backup, data-integrity, print-templates, trash, settings
- A folder not in this list → `module: unknown`, flagged in the report. Never force-fit. (Many newer folders — e.g. approvals, day-logs, ml-bom, so-jwso-status — are not listed; the owner decides their module.)

## Registry file shape (`docs/page-registry.yaml`)
- Header comment, then `legacy_html: <path>`, then `pages:`.
- Each entry, keys in this order: module, page_name, route, react_file, render_fn (or `unknown`), render_fn_line (or `null`), theme_css (path or `null`), status.
- Status values: Not Started | Mapping Done | Refactored | Verified | No Legacy Counterpart. A No Legacy Counterpart page has no legacy screen to match; it counts as done.
- One entry per page, sorted by module then page_name. page_name style: `Vendors — List`, `BOM Master — Create`.
- Keep the existing header and per-entry comments (they record traced decisions).
