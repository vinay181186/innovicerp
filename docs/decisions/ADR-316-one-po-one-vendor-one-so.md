---
id: ADR-316
topic: 'Purchase'
subject: 'One PO, one vendor, one SO'
rev: R1
status: Latest
decided: 24-11-2026
replaces:
partly_replaces: ADR-037
replaced_by:
partly_replaced_by:
checked: '29-12-2026, live version 28f13d72: apps/api/src/modules/purchase-orders/pr-one-order.ts:54; apps/api/src/modules/purchase-orders/pr-one-order.ts:72'
---

> **Latest.** This is still the rule.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-316: One PO = one vendor + one SO (owner 2026-11-24)

**Date:** 2026-11-24
**Status:** Accepted (owner: "1 go")

### Context

One PO could take PRs of several SOs as long as the vendor matched, and even the vendor rule lived only in
the browser (PR list tick lock, PO form banner). The owner wants several PRs on one PO only when they share
the same vendor AND the same SO.

### Decision

- A PR's order is worked out once, on the server (`apps/api/src/lib/pr-order-key.ts`), with the same
  precedence as the SO No. column (PR_ORDER_CODE): the PR's own SO, else its Job Card's JWSO, else the Job
  Card's SO, else none. Keyed by id: `so:<id>` | `jw:<id>` | `none`. Sent on PR list rows and the PR detail
  as `orderKey` / `orderCode`; the screens key on it and never re-derive it.
- A PR with no SO combines only with other no-SO PRs (owner option 1). Same JWSO counts as same order; SO
  and JWSO never mix.
- Server checks, inside the save transaction with the PR rows locked (CLAUDE.md §20.3): create, edit (only
  when the save brings in an order the PO did not have, so an old mixed PO stays editable), batch create.
  The vendor rule moves to the server too: a PR whose own vendor is set must match the PO's; blank / 'TBD' /
  '(vendor TBD)' PRs fit any vendor (shared `isPrVendorTbdText`).
- Screens: PR list and Outsource Jobs lock the SO of the first ticked PR; the PO form blocks a line of a
  second SO; the per-line PR picker asks the server for PRs of the same order (`sameOrderAs`).
- Not changed: the single-PR `/from-pr` door (Job Card op "Create PO") keeps its deliberate vendor
  override — one PR, so no order mix is possible.

### Consequences

- Positive: one rule in one place, enforced by the server; no migration.
- Negative: batch create now refuses PRs whose own vendor is not the chosen vendor.
