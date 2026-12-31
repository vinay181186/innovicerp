---
id: ADR-139
topic: 'Purchase'
subject: 'Server refuses a PO without PR'
rev: R0
status: Partly replaced
decided: 02-09-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-217
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/purchase-orders/routes.ts:46-72; packages/shared/src/schemas/purchase-order.ts:362-374'
---

> **Partly replaced.** Some of the text below is old. The removed POST /purchase-orders route is open again; the check is now on the lines, and an NC also counts.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-139: PR-compulsory PO is enforced server-side — the `POST /purchase-orders` door is removed

**Date:** 2026-09-02
**Status:** Accepted

### Context

ADR-138 made "+ New PO" PR-first in the UI, but left enforcement UI-only: `POST /purchase-orders` (→ `createPurchaseOrder`) still accepted a PR-less PO, reachable by typing `/purchase-orders/new` or via SO-Status → "🛒 Create PO". Per Engineering Rule #1 (the browser is hostile; authorization/validation live server-side) a UI-only rule is not enforcement. User: _"I did not block the server. why u not fix it?"_

### Decision

Remove the client door, not the primitive.

- **API:** deleted the `POST /purchase-orders` route. The only create doors are now `POST /purchase-orders/from-pr` (one PR) and `POST /purchase-orders/from-pr-batch` (many PRs), both of which link + lock the PR. `service.createPurchaseOrder` is KEPT but documented as internal/test-fixture only (it has no HTTP route) — ~20+ GRN/DC/approval tests call it directly to stand up a PO fixture in an arbitrary state, so removing it would gut unrelated suites for no gain; it is unreachable by any client.
- **Route tests:** the four `POST /purchase-orders` tests (201 happy, two 400 validation, viewer 403) are replaced by one asserting the door is closed (404).
- **Web:** deleted the dead `/purchase-orders/new` route (`PurchaseOrderNewPage` + `purchaseOrderNewRoute`), the now-unused `useCreatePurchaseOrder` hook, and the router registration; repointed SO-Status "Create PO" to `/purchase-orders/from-pr`.

### Alternatives Considered

- Make `createPurchaseOrder` (the service) throw / require `prId` — rejected: it is the shared fixture primitive across purchase-orders, goods-receipt-notes and delivery-challans tests; changing its contract breaks ~20+ setups I cannot re-run here (they hit the shared prod DB), for no extra safety over closing the HTTP door.
- Require `prId` only at the route while the service stays lenient — rejected: same outcome as deleting the route (no client can create a PR-less PO) but leaves a live endpoint whose sole purpose is to reject, plus the duplicate-of-from-pr question. Deleting is cleaner.

### Consequences

- Positive: there is now NO API path to a PR-less PO; the rule is enforced where it must be. One create semantics (always PR-backed) across UI and API.
- Positive: fresh multi-line POs come from `from-pr-batch` (multiple PRs); single from `from-pr`; multi-line editing on an existing PO is unchanged.
- Negative: `createPurchaseOrder` survives as un-routed code — a latent temptation to re-expose. Guarded by an explicit "do NOT wire back to a route" comment.
- Verification limited to typecheck + lint (agents + combined tree); the api suite must be run on a non-prod DB before deploy to confirm the 404 door-closed test and that fixtures still build POs.
