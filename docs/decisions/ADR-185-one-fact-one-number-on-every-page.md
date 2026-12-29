---
id: ADR-185
topic: 'Planning'
subject: 'One fact, one number on every page'
rev: R1
status: Partly replaced
decided: 26-09-2026
replaces:
partly_replaces: ADR-149
replaced_by:
partly_replaced_by: ADR-188
checked: '29-12-2026, live version 28f13d72: apps/api/src/lib/so-line-coverage.ts:1-60, 130-172; apps/api/src/lib/jc-effective-qty.ts:16-45; apps/api/src/modules/plans/service.ts:780-845; apps/api/src/modules/invoices/service.ts:835-838; apps/api/src/modules/trash/routes.ts:19-21'
---

> **Partly replaced.** Some of the text below is old. BOM part plans no longer add into the line's Plan Qty; an equipment line counts complete sets. Empty Trash was removed.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-185: One fact, one number, on every page

**Date:** 2026-09-26
**Status:** Accepted (TEST stack)

### Context

After ADR-184 a cross-page audit read each screen's own API for all 38 SO lines on TEST and
compared every figure two screens both state. It found the same fact stated differently:

- **JC Qty**: the SO list / detail summed a stopped order's card at its full Order Qty (IN-SO-00786
  L9: 25 on a 20-piece line), while the plan said 20 were covered.
- **Direct JC Qty**: SO Planning treated a Production Order's card as "direct" unless it was the
  plan's single `jc_id`, so the same pieces were counted on the plan and again as a direct card.
- **Plan status**: the plan detail showed the stored status ("JC Created") while the Plans list
  showed the derived one ("Completed"). The KPI tiles counted by stored status, so the "Completed"
  tile did not list PLN-0013.
- **Still to plan**: three rules. The Needs Planning tile counted lines with no plan (25), its
  table counted order − plan qty (29 rows), SO Planning counted plans + Buy PRs + direct cards.
- **SO Planning list** totalled open lines only (19 lines / 359), the SO list all lines (20 / 379).
- **Reports**: the SO backlog counted a closed card's full qty as completed; the Item Tracker
  counted a partly closed order's credited pieces both In Stock and In Production.

### Decision

Each fact gets ONE SQL definition in `apps/api/src/lib`, and every screen that states it reads
that definition:

| Fact                        | Definition                                                             | Readers                                                                           |
| --------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| JC Qty                      | `jcEffectiveQtySql`: a stopped order's card counts what it credited    | SO list, SO detail, JC source picker, JC line balance, JW list, SO backlog report |
| Still owed to stock         | `jcOutstandingQtySql`: Order Qty − credited                            | Item Tracker In Production                                                        |
| Covered / to plan           | `soLineCoveredRaw` / `soLineToPlanRaw`: plans + Buy PRs + direct cards | Needs Planning tile + table, SO Planning list (same lines as its detail)          |
| Direct card                 | no Production Order, not a plan's `jc_id`                              | SO Planning (all 5 queries)                                                       |
| Plan status                 | `EFFECTIVE_STATUS_SQL`: derived for route-card plans, stored otherwise | Plans list filter, KPI tiles, plan detail                                         |
| Covered / Pending of a plan | `PLAN_COVERED_QTY_SQL` / `PLAN_PENDING_QTY_SQL`                        | Plans list, plan detail                                                           |

The Production Orders report gains Lost Qty and the missing 'partially_closed' filter.

### Consequences

- The audit (`xpage-audit.ts`, run against TEST as a read-only harness) states 842 figures across
  34 facts with no disagreement. It is the regression check for any new screen that states one of
  these facts.
- Reports that state a JC's own Order Qty (JC Status Summary, JC Ageing) keep the card's literal
  qty: that is a fact about the card, not about the order line.

### ADR-185 addendum (2026-09-26): the writes follow the same rules

The screens now agree; the write paths were made to refuse what the screens would otherwise have
to explain:

- **Plan create / edit** checks Plan Qty against the same "to plan" figure Needs Planning shows
  (plans + Buy PRs + direct cards), under a lock on the SO line, and refuses a draft or cancelled
  SO. **Dispatch** and **invoice** refuse a draft or cancelled SO too.
- **Invoice** locks the SO lines it bills (no double billing from two invoices at once), stores the
  item (it was always null) and bills at the SO rate; a different price is changed on the SO first.
  **Payment** locks the invoice (no over-payment race); the mode is one of a fixed list.
- **QC log** always names an inspector: the logged-in user when the form sends none. Old rows are
  left alone (op_log is append-only; they stay accountable through `created_by`).
- **Job Card edit**: the item cannot change once production is logged; a Production Order's card
  keeps the order's qty; no card goes below what an operation has completed.
- **Store Issue** against a JC / Production Order stores a real link (0149); a JC code that does not
  exist is refused before stock moves.
- **Stock ledger** rows cannot be edited or deleted (0149 trigger); corrections are opposite rows.
- **Empty Trash** falls back to row-by-row only for a table whose set delete was blocked, so one
  row in use no longer keeps its whole table in Trash.
- Plan delete explains itself truthfully: a plan with order history stays.
