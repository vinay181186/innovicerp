---
id: ADR-037
topic: 'Purchase'
subject: 'PO approval, Outsource Jobs, Service PO'
rev: R0
status: Partly replaced
decided: 31-05-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-087, ADR-088, ADR-189, ADR-232, ADR-316
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/purchase-orders/service.ts:3512; apps/web/src/modules/purchase-requests/routes/list.tsx:29; apps/web/src/components/shared/nav-sections.ts:349'
---

> **Partly replaced.** Some of the text below is old. The separate Service PO screens are gone (Service is now only a PO type), Outsource Jobs is a view inside Purchase Requests, and one PO is for one vendor and one SO.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-037: Purchase module — full legacy parity in one slice

**Date:** 2026-05-31
**Status:** Accepted

### Context

User goal 2026-05-31 (second of the day): build out the entire Purchase sidebar to match legacy 1:1, including all logic. Audit found four gaps vs legacy renderX functions: Outsource Jobs (whole page missing), Service PO (whole module missing), Supply Chain Dashboard (whole page missing), plus the deferred PO Draft/Approve/Reject flow from ADR-036.

### Decision

Ship all four items in one session as a layered build:

1. **PO Draft/Approve/Reject** — adds reject-side columns on `purchase_orders` to mirror existing approved-side. `createPurchaseOrder` consults `approval_config.po_approval` to set the initial status (`_poInitialStatus()` parity). Two new POST endpoints (`/:id/approve`, `/:id/reject`) gated on `admin || approval_config.po_approvers.includes(user.id)`. Approve flips `'draft' → 'open'`; reject flips `'draft' → 'cancelled'` and stores the reason. Activity log emits `APPROVE` / `REJECT` rows feeding the Approval Config recent-activity panel.

2. **Outsource Jobs** — new `pr_type` enum (`standard` / `jw_osp` / `service`) lets us cleanly distinguish OSP PRs from regular PRs. New `/outsource-jobs` page lists every `pr_type='jw_osp'` PR with status cards + checkbox multi-select. New `POST /purchase-orders/from-pr-batch` endpoint clubs N PRs into one PO header with one line per PR; per-line rate is editable in the modal.

3. **Service PO** — new tables `service_pos` + `service_po_lines` (header + lines). Manager/admin writes; admin approves. Five-status workflow (draft / pending / approved / completed / cancelled). 9 expense heads ported verbatim. Full CRUD + approve endpoint + soft-delete.

4. **Supply Chain Dashboard** — one read-only `GET /sc-dashboard` endpoint that runs 6 SQL aggregates (summary, by-vendor, by-SO, PO-with-tax, pending-lines, recent-GRN). Page renders 9 cards + 5 tables. No full PO list shipped to the browser.

### Alternatives Considered

- **Add OSP PR auto-generation on JC op start** — deferred. Legacy `_autoGenerateOspPR` triggers from op-entry; wiring it requires consulting `osp_processes` + conditionally inserting a PR (+ optional draft PO) inside the op-entry create transaction. Out of scope for this session.
- **Enforce po_manager_limit at approve time** — deferred. Would need PO subtotal × tax math at approve time. The approver-list gate already prevents arbitrary users from approving; the amount-limit gate is the second layer.
- **Service PO print template** — deferred to Phase F (print-templates).
- **Make PR creation default `pr_type` to `'jw_osp'` when sourceJcOpId is set** — done in the service.

### Consequences

- Positive: full Purchase module ships as one unit testable end-to-end. Draft/Approve flow finally wires Approval Config to its primary consumer. Outsource Jobs gives the shop floor a single bulk-PO surface. Service PO unblocks the labour/maintenance billing workflow. SC Dashboard gives procurement a one-glance vendor performance view.
- Negative: the Approve flow still doesn't enforce per-user `approval_limit` — a manager added to po_approvers can approve POs of any size. Tagged for the deferred audit pass.
- Risks: Service PO has its own status enum + tables but no print template — printing happens via the browser's native print until Phase F handles SPOs. Outsource Jobs auto-trigger from op-entry is the bigger missing piece; until that ships, OSP PRs must be created manually through SO/JW Planning or the standard PR flow.

---
