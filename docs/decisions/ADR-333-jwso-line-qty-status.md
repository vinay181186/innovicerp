---
id: ADR-333
topic: 'Reports'
subject: 'JWSO Line / Qty Status'
rev: R0
status: Partly replaced
decided: 05-12-2026
replaces:
partly_replaces:
replaced_by:
partly_replaced_by: ADR-336, ADR-339, ADR-356
checked: '29-12-2026, live version 28f13d72: packages/shared/src/schemas/jwso-line-status.ts:245; apps/api/src/modules/jwso-line-status/routes.ts:14; apps/api/src/modules/jwso-line-status/snapshot.ts:92'
---

> **Partly replaced.** Some of the text below is old. The 5-sheet server Excel is gone: Excel is now made in the browser and looks like the screen. New Pending, Duplicate and Unique Route Card counts were added.
>
> Rules of today: `docs/DECISIONS.md` and `docs/features/`.

## ADR-333: Reports › JWSO Line / Qty Status — line rows, saved by day (owner 2026-12-05)

**Date:** 2026-12-05
**Status:** Accepted (owner-approved plan + Excel sample v4, 05-12-2026)

### Context

The owner tracks JWSO progress line by line (planned, customer RM in, route card ready, JC released / running / completed, dispatched) and by pieces, per day. ADR-325 counts documents per ORDER and cannot show this.

### Decision

- **One row per JWSO line per IST day** (`jwsoLineRowSchema`, packages/shared `jwso-line-status.ts`). Every figure on Line-wise, Qty-wise, % Summary, the day page and the Excel comes from the ONE shared summariser `summariseJwsoLines` (§26.3); the API never re-sums.
- **One reader:** `apps/api/src/modules/jwso-line-status/figures.ts` `loadJwsoLineRows` — reuses `customerRmByJw` + `partyGrnStatus` (Customer RM), `routeCardForItemRevSql` (exact Item + Rev, the Create PRO rule), `enrichOps` / `opHasStartedWork` / `rollupJC` (started / completed). Closed JWSOs included; cancelled / deleted left out; rework children left out. Caps: RM received and completed at line order qty; completed per JC at JC qty.
- **RC state of a planned line:** ready = every route-card plan has an approved card; not_approved = every plan has a card, one not approved; pending = a plan has no card, or no plan uses a route card (owner's Excel rule).
- **Saved copy:** `jwso_line_status_snapshots` (0274). ONE writer `writeJwsoLineSnapshot`, called from the ADR-325 timer `takeSoStatusSnapshot` inside the same transaction, after the same advisory lock, in its own SAVEPOINT (a failure is logged and does not lose the order copy). Upsert today's rows, soft-delete today's rows not touched this run. Past days never written.
- **Backfill:** 0275 rebuilds 2026-11-21 … yesterday from document dates (source 'rebuilt'), never over a saved day. Rebuilt days use today's Rev links and today's line qty / returned qty.
- **API:** GET `/jwso-line-status/days`, `/day/:date`, `/export.xlsx` (from/to ≤ today IST, ≤ 92 days). Page right `jwsolinestatus_view` (Super Admin always). Today live, past saved, days with no rows left out. Excel = 5 sheets (Line-wise, Qty-wise, % Summary, Lines, About) exactly as the owner's sample; one EXPORT Activity Log row (ADR-310, server side).

### Alternatives Considered

- Extend ADR-325's per-order table — rejected: the figures are per line and per piece; one order row cannot hold them.
- A second timer — rejected (§20.1 one writer, §21 no new infrastructure).

### Consequences

- A JC raised on a line with no plan counts as Not Planned (shared `lineStage` rule) — the line's JC No. still shows on the day page.
- Not Started / Running can differ by a few lines from the owner's PROD Excel: the ERP started rule also counts OSP sent and open rework.
