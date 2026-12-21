// Production Orders service (ADR-170, migration 0133; ADR-182, migration 0143).
//
// A Production Order (IN-PRO-#####) is the document that turns a
// route-card-driven plan into a Job Card:
//
// ADR-182 changed three things here:
//   - a plan may be covered by SEVERAL orders. Create takes its own Order Qty
//     and caps SUM(order_qty) of the plan's live, non-short-closed orders at
//     plans.plan_qty, inside the plan's row lock (lib/production-order-cap.ts).
//   - Create refuses unless the shop floor ticks "Raw material available", and
//     records the size actually cut; both snapshot on the order and the size is
//     carried onto the Job Card.
//   - Short Close stops an order at ANY stage. It is NOT the "close short"
//     below (which finishes a COMPLETE card and writes off its losses): it
//     freezes the order and its Job Card for good and gives the un-delivered
//     qty back to the plan. lib/production-order-stop.ts is the guard every
//     other module calls.
//
// ADR-184: a stopped order ('closed' or 'short_closed') covers only what it
// credited (lib/plan-order-coverage.ts), so both a finish-close with losses
// and a short close give back exactly the pieces not delivered, re-open the
// plan when that leaves Pending > 0 (shiftPlanPending), and log the true
// figures. Short close also records the real loss and closes the Job Card
// tree.
//
//   Plan (qty / dates / raw material)  +  Route Card (the item's operations)
//   +  Target Date   ──create──▶   Job Card   … the existing JC flow …
//   ──close (only once the JC is complete)──▶  stock credited ONCE with the
//   Job Card's actually finished qty (48 of a 50 plan credits 48).
//
// Close guard and losses (TEST run 2026-09-17, flow-po.spec.ts S1-d,
// IN-PRO-00001 / IN-JC-26-00055; generalised after the code review of
// e69d15e8): v_jc_op_status marks an op `complete` only when its output
// reaches the FULL order qty and never subtracts pieces that were lost, so
// 50 ordered → 2 scrapped at DIR → 48 finished left the JC 'open' for good
// and Close disabled. The guard therefore also accepts a JC that is "settled
// with losses" (jcSettledWithLossesSql below): every op has nothing left to
// do, no NC or rework / repair child is open, and finished + loss >= order
// qty. "Loss" is every piece that left the JC's route and never came back —
// scrapped, failed in a rework / repair child, or replaced by a make-fresh
// supplementary — not just a direct scrap. Losses are subtracted for the
// close guard ONLY: the views are unchanged and the credited qty is still the
// last op's finished qty (48), never the plan. A JC that lost EVERY piece
// (finished 0) closes with credited_qty 0 and no stock row. The rule is
// evaluated on the detail read and the Close path only, never per list row.
//
// What is deliberately NOT here:
//   - progress. `jcComputedStatus` / `jcFinishedQty` are read off v_jc_status /
//     v_jc_op_status on every read, never stored (they would drift the moment a
//     QC log is corrected).
//   - route-card write-back. Execute (plans/service.ts) saves a plan's typed
//     ops back onto the route card; here the route card IS the source, so
//     there is nothing to write back.
//   - the stock OFF switch. op-entry/qc-stock-cascade.ts and
//     goods-receipt-notes/cascades.ts read job_cards.production_order_id and
//     credit nothing for a PO-linked JC; the only credit is the close below.

import {
  ActivityAction,
  PRODUCTION_ORDER_STATUS_LABEL,
  productionOrderShortClosedQty,
} from '@innovic/shared';
import type {
  DocumentEditStagedResult,
  DocumentTraceability,
  ProductionOrderStatus,
} from '@innovic/shared';
import { and, asc, count, desc, eq, isNull, like, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  activityLog,
  items,
  jobCards,
  plans,
  productionOrderCloses,
  productionOrders,
  routeCardOps,
  routeCards,
  salesOrderLines,
  salesOrders,
  users,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { withUniqueRetry } from '../../lib/db-retry';
import { requireAnyFormAccess, requireFormAccess } from '../../lib/access';
import { createdByNameSql } from '../../lib/created-by-sql';
import { readSf, sfOrderBy, sfWhere } from '../../lib/list-query';
import { newestFirst } from '../../lib/list-order';
import { polOf, polSql } from '../../lib/pol';
import { drawingRevOf } from '../../lib/drawing-rev';
import { loadRelatedItems } from '../../lib/related-items';
import {
  buildTimeline,
  itemSection,
  section,
  toIsoDate,
  type RelatedRow,
} from '../../lib/traceability';
import { PRO_ITEM_CODE_SQL, PRO_ITEM_NAME_SQL, productionOrderSfColumns } from './sf-columns';
import {
  buildCloseHistory,
  needsZeroCreditFinishShortRow,
  type CloseLedgerRow,
} from './close-history';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { assertNoQcDirectlyAfterOutsource } from '../../lib/jc-osp-qc-rule';
import { assertRouteCardUsable } from '../../lib/route-card-usable';
import { assertRouteCardMatchesPlanRev } from '../../lib/route-card-for-rev';
import { assertUnchangedSinceOpened } from '../../lib/edit-conflict';
import { assertMakeItemHasRev } from '../../lib/drawing-rev-strict';
import { assertRevReleasedForWork } from '../../lib/item-revision';
import { diffFields, type DiffField } from '../../lib/audit-trail';
import { fmtDate } from '../../lib/format-date';
import {
  createReservation,
  readLineItemId,
  itemCodeFor,
  readStockPosition,
  readUnreservedRequirement,
  releaseReservationForClose,
} from '../../lib/stock-reservation';
import { closeBlockedReason } from '../../lib/production-order-close-guard';
import { postStockMove } from '../../lib/stock-ledger';
import { planCoverage, productionOrderCapError } from '../../lib/production-order-cap';
import { readPlanOrderCoverage } from '../../lib/plan-order-coverage';
import { assertProductionOrderNotShortClosed } from '../../lib/production-order-stop';
import { PRODUCTION_ORDER_LINK_MAX_DEPTH } from '../../lib/production-order-link';
import { labelOf, PLAN_STATUS_LABEL } from '../../lib/status-labels';
import { planIsMlAssembly } from '../../lib/ml-assembly';
import { assertJwLineOpenForWork, lockJwLine } from '../../lib/jw-line-state';
import { emitActivityLog } from '../activity-log/service';
import { assertNoPendingCancel } from '../cancel-requests/pending-guard';
import { assertNoOpenQcHolds } from '../qc-holds/service';
import { recordRouteCardOutcome } from '../job-cards/route-card-outcome';
import { buildJobCardFromOps, type JcBuildOp } from '../plans/service';
import type {
  CloseProductionOrderInput,
  CreateProductionOrderInput,
  ListProductionOrdersQuery,
  ListProductionOrdersResponse,
  NextProductionOrderCodeResponse,
  ProductionOrderClose,
  ProductionOrderDetail,
  ProductionOrderListItem,
  ReverseProductionOrderCloseInput,
  ShortCloseProductionOrderInput,
  UpdateProductionOrderInput,
} from './schema';

const PO_PREFIX = 'IN-PRO-';

// Today's calendar date in IST (same as assembly / production-schedule). The
// UTC date is still yesterday between 00:00 and 05:30 IST.
function todayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

/** §20.2 — a status UPDATE conditional on the status read under the row lock
 *  matched no row: the order moved underneath this request. */
function statusChangedError(code: string): ConflictError {
  return new ConflictError(
    `Production Order ${code} was changed by someone else just now — reload and try again.`,
  );
}

function toIso(v: Date | string | null | undefined): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function dateOnly(v: Date | string): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

/** Escape ILIKE metacharacters so a typed "_" or "%" searches literally
 *  (backslash is Postgres's default LIKE escape — same as tpi-masters). */
function escapeLikeTerm(raw: string): string {
  return raw.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** Next IN-PRO-##### for the company. Same shape as jw-returns nextReturnCode:
 *  only codes with the exact prefix + digits count toward the max, so the
 *  series stays clean whatever else lands in the column. */
async function nextProductionOrderCode(tx: DbTransaction, companyId: string): Promise<string> {
  const rows = await tx
    .select({ code: productionOrders.code })
    .from(productionOrders)
    .where(
      and(eq(productionOrders.companyId, companyId), like(productionOrders.code, `${PO_PREFIX}%`)),
    );
  let max = 0;
  for (const r of rows) {
    const m = r.code.slice(PO_PREFIX.length).match(/^(\d+)$/);
    if (m) max = Math.max(max, parseInt(m[1]!, 10));
  }
  return `${PO_PREFIX}${String(max + 1).padStart(5, '0')}`;
}

// ─── Live Job Card progress ────────────────────────────────────────────────
// Read from the views, never stored. Both expressions are keyed off the PO's
// own job_card_id so they work as plain select columns on the list query.

/** v_jc_status.computed_status of the linked JC. COALESCE 'no_ops' covers a JC
 *  the view has no row for (it has no ops) — the shared enum has that value. */
const JC_COMPUTED_STATUS_SQL = sql<string>`COALESCE((
  SELECT s.computed_status FROM public.v_jc_status s
  WHERE s.job_card_id = ${productionOrders.jobCardId}
), 'no_ops')`;

/** Output of a JC's LAST live op — the SAME expression job-cards/service.ts
 *  uses for `lastOpCompletedQty`: qc_accepted_qty for a QC / qc_required op,
 *  completed_qty otherwise. `jcId` is any SQL expression yielding the JC's id.
 *  This is the number Close credits. */
function lastOpFinishedQtySql(jcId: SQL): SQL<number> {
  return sql<number>`COALESCE((
  SELECT CASE WHEN vos.op_type = 'qc' OR vos.qc_required
              THEN vos.qc_accepted_qty ELSE vos.completed_qty END
  FROM public.v_jc_op_status vos
  WHERE vos.job_card_id = ${jcId}
  ORDER BY vos.op_seq DESC LIMIT 1
), 0)::int`;
}

const JC_FINISHED_QTY_SQL = lastOpFinishedQtySql(sql`${productionOrders.jobCardId}`);

/** LOSS = pieces that left the route and never came back, summed over the
 *  NCs matched by `ncFilter` (a whole JC, or one op of it). Read straight off
 *  nc_register because v_nc_op_breakup exposes scrap_qty only and lumps
 *  make_fresh into nc_closed_qty together with use_as_is (0131):
 *   - closed scrap       → rejected_qty (what v_nc_op_breakup.scrap_qty counts);
 *   - closed make_fresh  → rejected_qty — the NC closes at once and the
 *                          supplementary JC is its own document (own stock
 *                          path, parent_nc_id only, no parent_job_card_id),
 *                          so those pieces are gone from THIS route;
 *   - rework / repair    → failed_qty — written by climbRecoveryToAncestors
 *                          when the piece is scrapped on the child JC (the
 *                          child counts the same piece once as ITS scrap);
 *   - return_to_vendor   → nothing. A replacement piece that fails Incoming
 *                          QC is raised again as a follow-on NC on the SAME
 *                          op (cascades.ts createAutoNc, parent_nc_id), and
 *                          that NC is counted when it is scrapped; adding
 *                          the RTV row's failed_qty too would count the piece
 *                          twice.
 *  Same filter as v_nc_op_breakup (deleted_at IS NULL, jc_op_id IS NOT NULL),
 *  so both legs see the same NCs. KNOWN BLIND SPOT (pre-existing, not fixed
 *  here): a manual NC raised with jc_op_id NULL is in neither v_nc_op_breakup
 *  nor this sum, so it can neither hold the JC open nor count as a loss —
 *  the ordinary 'complete' path has never seen it either. */
function lossSql(ncFilter: SQL): SQL<number> {
  return sql<number>`COALESCE((
      SELECT SUM(CASE
        WHEN nc.status = 'closed' AND nc.disposition IN ('scrap', 'make_fresh') THEN nc.rejected_qty
        WHEN nc.disposition IN ('rework', 'repair') THEN nc.failed_qty
        ELSE 0 END)
      FROM public.nc_register nc
      WHERE nc.deleted_at IS NULL AND nc.jc_op_id IS NOT NULL AND ${ncFilter}
    ), 0)`;
}

/** How many levels of rework / repair children the settled rule itself is
 *  applied to. 0 = the JC in hand; 1 = its children; 2 = grandchildren
 *  (rework-of-a-rework exists on TEST: IN-JC-26-00037 → -RW1 → -RW1-RW1).
 *  A child deeper than this must read plain complete / closed. Each level
 *  embeds the whole rule once more; it runs on the detail read only. */
const SETTLED_RULE_DEPTH = 2;

/** "Settled with losses" — true when the JC cannot reach v_jc_status
 *  'complete' only because pieces were LOST along the route, yet nothing is
 *  left to do. `jcId` is any SQL expression yielding the JC's id; `depth` is
 *  the recursion level (see SETTLED_RULE_DEPTH). All four legs must hold:
 *   1. no op still has work — v_jc_op_status: computed_status <> 'running';
 *      available = 0 on every in-house non-QC op; on an outsource op
 *      available net of this op's own loss = 0 (available there still counts
 *      the vendor-rejected pieces: input − accepted − open RTV, so a piece
 *      scrapped / made fresh / failed there would hold the op open forever);
 *      qc_pending = 0 on every QC / qc_required op; nothing at the vendor,
 *      in Incoming QC or owed to rework;
 *   2. no open NC on any op — v_nc_op_breakup: Σ nc_open_qty = Σ open_nc_count = 0;
 *   3. every rework / repair child JC (parent_job_card_id = this JC) is done:
 *      its v_jc_status is 'complete' / 'closed', OR — while depth <
 *      SETTLED_RULE_DEPTH — it is itself settled with losses by this very
 *      rule (a child that accepted 1 of 2 and scrapped 1 stays 'open' for
 *      exactly the same reason its parent does);
 *   4. the pieces are accounted for — last-op finished qty (lastOpFinishedQtySql)
 *      + loss (lossSql) >= order_qty, AND loss > 0 so the ordinary 'complete'
 *      path is untouched when nothing was lost.
 *  Guarantee: legs 1–3 say nothing is in flight anywhere, leg 4 says every
 *  piece is either finished or lost, so the rule can never be true while work
 *  is genuinely outstanding — inconsistent data can only make it false, which
 *  blocks Close, never opens it.
 *  Views + nc_register only, nothing stored. Aliases carry the depth
 *  (jc0 / child0, jc1 / child1 …) so the nested copies cannot shadow each
 *  other. Walk-throughs on TEST (read-only SELECTs, 2026-09-17):
 *    IN-JC-26-00055 (IN-PRO-00001): 50 ordered, DIR scrapped 2, 48 finished
 *      → loss 2, 48 + 2 >= 50 → true.
 *    IN-JC-26-00037-RW1: rework child of 6, its own NC rework 4 → cleared 2 /
 *      failed 2 (grandchild scrapped 2), 4 finished → loss 2, 4 + 2 >= 6 → true;
 *      its parent IN-JC-26-00037 (20 ordered, 4 still at the vendor) → false.
 *    IN-JC-26-00056 / 00057 (IN-PRO-00002 / 3, nothing lost) → false.
 *  Exported only so the rendered SQL can be checked outside the module (no
 *  route calls it directly). */
export function jcSettledWithLossesSql(jcId: SQL, depth = 0): SQL<boolean> {
  const jc = sql.raw(`jc${depth}`);
  const child = sql.raw(`child${depth}`);
  const childSettled =
    depth < SETTLED_RULE_DEPTH
      ? sql` AND NOT (${jcSettledWithLossesSql(sql`${child}.id`, depth + 1)})`
      : sql``;
  return sql<boolean>`COALESCE((
  SELECT
    NOT EXISTS (
      SELECT 1 FROM public.v_jc_op_status vos
      WHERE vos.job_card_id = ${jc}.id
        AND (
          vos.computed_status = 'running'
          -- any non-QC op: pieces still available minus pieces lost ON that
          -- very op (a scrap NC raised on a process op leaves completed < input
          -- for good; on an outsource op the view keeps vendor-rejected pieces
          -- in available). Pieces lost on a LATER op are not netted here —
          -- they were already output by this op.
          OR (vos.op_type <> 'qc'
              AND vos.available - ${lossSql(sql`nc.jc_op_id = vos.jc_op_id`)} > 0)
          OR ((vos.op_type = 'qc' OR vos.qc_required) AND vos.qc_pending <> 0)
          OR vos.at_vendor_qty <> 0
          OR vos.in_qc_qty <> 0
          OR vos.rework_pending_qty <> 0
        )
    )
    AND COALESCE((
      SELECT SUM(b.nc_open_qty) + SUM(b.open_nc_count)
      FROM public.v_nc_op_breakup b
      WHERE b.job_card_id = ${jc}.id
    ), 0) = 0
    AND NOT EXISTS (
      SELECT 1 FROM public.job_cards ${child}
      JOIN public.v_jc_status cs ON cs.job_card_id = ${child}.id
      WHERE ${child}.parent_job_card_id = ${jc}.id
        AND ${child}.deleted_at IS NULL
        AND cs.computed_status NOT IN ('complete', 'closed')${childSettled}
    )
    AND ${lossSql(sql`nc.job_card_id = ${jc}.id`)} > 0
    AND ${lastOpFinishedQtySql(sql`${jc}.id`)}
      + ${lossSql(sql`nc.job_card_id = ${jc}.id`)} >= ${jc}.order_qty
  FROM public.job_cards ${jc}
  WHERE ${jc}.id = ${jcId}
    AND ${jc}.deleted_at IS NULL
), false)`;
}

/** Customer (SO) or client (JWSO) name, read live through the plan's line. A
 *  plan carries at most one of so_line_id / jw_line_id, so at most one branch
 *  of the COALESCE yields a row. */
const PARTY_NAME_SQL = sql<string | null>`COALESCE(
  (SELECT c.name FROM public.plans p
     JOIN public.sales_order_lines sol ON sol.id = p.so_line_id
     JOIN public.sales_orders so ON so.id = sol.sales_order_id
     JOIN public.clients c ON c.id = so.client_id
   WHERE p.id = ${productionOrders.planId} LIMIT 1),
  (SELECT c.name FROM public.plans p
     JOIN public.job_work_order_lines jl ON jl.id = p.jw_line_id
     JOIN public.job_work_orders jw ON jw.id = jl.job_work_order_id
     JOIN public.clients c ON c.id = jw.client_id
   WHERE p.id = ${productionOrders.planId} LIMIT 1)
)`;

/** Drawing Rev register: the order's OWN Item + Rev first (a split SO line can
 *  have orders at different Revs); else ADR-177: the drawing revision of the SO
 *  line (or, for a JWSO plan, the JW line) this Production Order was raised for — read LIVE through the plan,
 *  never snapshotted, so a reissued drawing shows on every open PO. Same
 *  one-branch-only shape as PARTY_NAME_SQL. ::text for the pre-0119 reason
 *  every other itemRevision read gives. Null when the plan has no line. */
const ITEM_REVISION_SQL = sql<string | null>`COALESCE(
  ${drawingRevOf(productionOrders.itemRevisionId)},
  (SELECT sol.revision::text FROM public.plans p
     JOIN public.sales_order_lines sol ON sol.id = p.so_line_id
   WHERE p.id = ${productionOrders.planId} LIMIT 1),
  (SELECT jl.revision::text FROM public.plans p
     JOIN public.job_work_order_lines jl ON jl.id = p.jw_line_id
   WHERE p.id = ${productionOrders.planId} LIMIT 1)
)`;

/** The order's stored Drawing Rev (production_orders.item_revision_id). */
const PRO_DRAWING_REV_SQL = drawingRevOf(productionOrders.itemRevisionId);

/** POL — the line number printed on the CUSTOMER's own purchase order, read
 *  live off the line this order's plan was raised from: the SO line, else
 *  (ADR-236) the JWSO line — the same two branches as the revision above.
 *  Keyed on the plan row already LEFT JOINed by baseQuery; a scalar subquery
 *  of primary-key lookups, so it can never multiply the order rows. */
function polViaPlanSql(planId: unknown): SQL<string | null> {
  return sql<string | null>`(
  SELECT ${polSql('sol', 'jl')}
    FROM public.plans p
    LEFT JOIN public.sales_order_lines sol ON sol.id = p.so_line_id
    LEFT JOIN public.job_work_order_lines jl ON jl.id = p.jw_line_id
   WHERE p.id = ${planId} LIMIT 1
)`;
}
// The select reads straight off the plan row baseQuery already joined (two
// primary-key lookups); polViaPlanSql stays for search / sort, which also run
// on the count query where plans is not joined.
const CLIENT_PO_LINE_NO_SQL = polOf(
  sql`(SELECT client_po_line_no FROM public.sales_order_lines WHERE id = ${plans.soLineId})`,
  sql`(SELECT client_po_line_no FROM public.job_work_order_lines WHERE id = ${plans.jwLineId})`,
);

/** ADR-207 — the SO's Internal SO No., read live through the plan's SO line
 *  (never copied). Keyed on production_orders.plan_id only, so the list's
 *  count() query (production_orders alone) can search it too. A JWSO-sourced
 *  order has no SO line and is null. */
const SO_INTERNAL_NO_SQL = sql<string | null>`(
  SELECT so.internal_so_no FROM public.plans p
    JOIN public.sales_order_lines sol ON sol.id = p.so_line_id
    JOIN public.sales_orders so ON so.id = sol.sales_order_id
   WHERE p.id = ${productionOrders.planId} LIMIT 1
)`;

// ─── The plan's own facts (DETAIL page only, 2026-10-05) ──────────────────
// The owner's ask: the Production Order detail page must answer "how much of
// the order is this, and is it on time" without anyone opening the plan. All
// of it is read live off the plan this order was raised from — read-only here,
// the plan is where these are authored.
//
// These are deliberately NOT columns in `poColumns`: the list does not show
// them, and running them for every list row would be wasted work — the same
// reasoning the settled-with-losses flag is kept out for. They are read as one
// extra primary-key row by readPlanFactsInTx below, which selects FROM plans,
// so the fragments reference the `plans` columns directly.

/** `SO Qty` — the ordered qty of the SO / JWSO LINE the plan was raised from.
 *  A plan carries at most one of so_line_id / jw_line_id, so at most one
 *  branch of the COALESCE yields a row (same one-branch-only shape as
 *  PARTY_NAME_SQL). Null for an ad-hoc plan with no line behind it. */
const PLAN_LINE_ORDER_QTY_SQL = sql<number | null>`COALESCE(
  (SELECT sol.order_qty FROM public.sales_order_lines sol
    WHERE sol.id = ${plans.soLineId} LIMIT 1),
  (SELECT jl.order_qty FROM public.job_work_order_lines jl
    WHERE jl.id = ${plans.jwLineId} LIMIT 1)
)`;

/** `Customer Dispatch Date` on a Production Order screen = the SO / JWSO
 *  LINE's due date (docs/NAMING.md, owner decision 2026-09-30), the same line
 *  PLAN_LINE_ORDER_QTY_SQL reads. NOT plans.customer_dispatch_date, which the
 *  Plan screens show under those words. */
const PLAN_LINE_DUE_DATE_SQL = sql<string | null>`COALESCE(
  (SELECT sol.due_date FROM public.sales_order_lines sol
    WHERE sol.id = ${plans.soLineId} LIMIT 1),
  (SELECT jl.due_date FROM public.job_work_order_lines jl
    WHERE jl.id = ${plans.jwLineId} LIMIT 1)
)`;

/** `RM Item` — the stock item the store issues for this plan. Same scalar read
 *  as the Plans list's PLAN_RM_ITEM_CODE_SQL (live item, same company), plus
 *  the soft-delete filter every other item read in this module carries. Null
 *  when the plan recorded no raw-material item (e.g. PLN-0001). */
const PLAN_RM_ITEM_CODE_SQL = sql<string | null>`(
  SELECT rmi.code FROM public.items rmi
   WHERE rmi.id = ${plans.rawMaterialItemId}
     AND rmi.company_id = ${plans.companyId}
     AND rmi.deleted_at IS NULL
   LIMIT 1
)`;

const closedByUser = alias(users, 'po_closed_by');
const shortClosedByUser = alias(users, 'po_short_closed_by');

// Named column list rather than a bare select(): house rule 6 forbids SELECT *,
// and spelling the columns out means a column added later cannot silently
// start travelling to the browser.
const poColumns = {
  id: productionOrders.id,
  companyId: productionOrders.companyId,
  code: productionOrders.code,
  status: productionOrders.status,
  planId: productionOrders.planId,
  planCodeText: productionOrders.planCodeText,
  soCodeText: productionOrders.soCodeText,
  lineNo: productionOrders.lineNo,
  itemId: productionOrders.itemId,
  // Live Item Master code / name; the snapshots stay as the fallback (CLAUDE.md §18).
  itemCode: items.code,
  itemName: items.name,
  itemCodeText: productionOrders.itemCodeText,
  itemNameText: productionOrders.itemNameText,
  routeCardId: productionOrders.routeCardId,
  routeCardCodeText: productionOrders.routeCardCodeText,
  routeCardRevision: productionOrders.routeCardRevision,
  jobCardId: productionOrders.jobCardId,
  jcCodeText: productionOrders.jcCodeText,
  orderQty: productionOrders.orderQty,
  targetDate: productionOrders.targetDate,
  // ADR-182 — raw-material confirmation, the size really cut, and the short
  // close stamps.
  rawMaterialAvailable: productionOrders.rawMaterialAvailable,
  actualSize: productionOrders.actualSize,
  shortClosedAt: productionOrders.shortClosedAt,
  shortClosedBy: productionOrders.shortClosedBy,
  shortCloseReason: productionOrders.shortCloseReason,
  closedAt: productionOrders.closedAt,
  closedBy: productionOrders.closedBy,
  creditedQty: productionOrders.creditedQty,
  lostQty: productionOrders.lostQty,
  remarks: productionOrders.remarks,
  createdAt: productionOrders.createdAt,
  createdBy: productionOrders.createdBy,
  updatedAt: productionOrders.updatedAt,
  updatedBy: productionOrders.updatedBy,
  deletedAt: productionOrders.deletedAt,
  // ADR-235 — the cancel's reason / time (null while live).
  cancelReason: productionOrders.cancelReason,
  cancelledAt: productionOrders.cancelledAt,
  // live joins
  jcComputedStatus: JC_COMPUTED_STATUS_SQL,
  jcFinishedQty: JC_FINISHED_QTY_SQL,
  // The settled-with-losses flag is deliberately NOT a column here: it is
  // close-guard input only, needed by the detail / Close path, and running it
  // for every list row would be wasted work (readJcSettledWithLosses below).
  jcClosedAt: jobCards.closedAt,
  jcExists: jobCards.id,
  partyName: PARTY_NAME_SQL,
  // Raw material lives on the plan (the order's input); read live, not copied.
  rawMaterialGradeText: plans.rawMaterialGradeText,
  rawMaterialSizeText: plans.rawMaterialSizeText,
  itemRevision: ITEM_REVISION_SQL,
  itemRevisionId: productionOrders.itemRevisionId,
  drawingRev: PRO_DRAWING_REV_SQL,
  clientPoLineNo: CLIENT_PO_LINE_NO_SQL,
  soInternalNo: SO_INTERNAL_NO_SQL,
  // Created By (ADR-261 rev) — the one shared rule (full name, else e-mail).
  createdByName: createdByNameSql(productionOrders.createdBy),
  closedByName: closedByUser.fullName,
  shortClosedByName: shortClosedByUser.fullName,
};

/** One row of `baseQuery` (declared below; function declarations hoist). */
type PoRow = Awaited<ReturnType<typeof baseQuery>>[number];

function toListItem(r: PoRow): ProductionOrderListItem {
  return {
    id: r.id,
    companyId: r.companyId,
    code: r.code,
    status: r.status as ProductionOrderListItem['status'],
    planId: r.planId,
    planCodeText: r.planCodeText,
    soCodeText: r.soCodeText,
    soInternalNo: r.soInternalNo ?? null,
    lineNo: r.lineNo,
    itemId: r.itemId,
    itemCode: r.itemCode ?? null,
    itemName: r.itemName ?? null,
    itemCodeText: r.itemCodeText,
    itemNameText: r.itemNameText,
    itemRevision: r.itemRevision ?? null,
    itemRevisionId: r.itemRevisionId ?? null,
    drawingRev: r.drawingRev ?? null,
    clientPoLineNo: r.clientPoLineNo ?? null,
    routeCardId: r.routeCardId,
    routeCardCodeText: r.routeCardCodeText,
    routeCardRevision: r.routeCardRevision,
    jobCardId: r.jobCardId,
    jcCodeText: r.jcCodeText,
    orderQty: r.orderQty,
    targetDate: dateOnly(r.targetDate),
    rawMaterialAvailable: r.rawMaterialAvailable ?? true,
    actualSize: r.actualSize ?? null,
    shortClosedAt: toIso(r.shortClosedAt),
    shortClosedBy: r.shortClosedBy ?? null,
    shortCloseReason: r.shortCloseReason ?? null,
    closedAt: toIso(r.closedAt),
    closedBy: r.closedBy,
    creditedQty: r.creditedQty,
    lostQty: r.lostQty ?? null,
    remarks: r.remarks,
    createdAt: toIso(r.createdAt) ?? '',
    createdBy: r.createdBy,
    updatedAt: toIso(r.updatedAt) ?? '',
    updatedBy: r.updatedBy,
    deletedAt: toIso(r.deletedAt),
    cancelReason: r.cancelReason ?? null,
    cancelledAt: toIso(r.cancelledAt),
    // The JC row itself is gone only on a hard delete; the contract says null
    // in that one case, 'no_ops' when the row exists but has no ops.
    jcComputedStatus: r.jcExists
      ? (r.jcComputedStatus as ProductionOrderListItem['jcComputedStatus'])
      : null,
    jcFinishedQty: Number(r.jcFinishedQty ?? 0),
    jcClosedAt: toIso(r.jcClosedAt),
    partyName: r.partyName ?? null,
    rawMaterialGradeText: r.rawMaterialGradeText ?? null,
    rawMaterialSizeText: r.rawMaterialSizeText ?? null,
    createdByName: r.createdByName ?? null,
    closedByName: r.closedByName ?? null,
    shortClosedByName: r.shortClosedByName ?? null,
    // ADR-233 — Order − Stock Received once the order is ended short, else 0.
    // The shared function, so every screen and this API agree on one rule
    // (SQL twin for sort / filter / report: ./short-closed-qty.ts).
    shortClosedQty: productionOrderShortClosedQty({
      status: r.status as ProductionOrderListItem['status'],
      orderQty: r.orderQty,
      creditedQty: r.creditedQty,
    }),
  };
}

/** The "may this be closed?" sentence lives in lib/production-order-close-guard.ts
 *  (pure, unit-tested). The detail view shows it as `closeBlockedReason`; Close
 *  throws exactly the same words, so what the screen says and what the server
 *  refuses can never differ. `jcSettledWithLosses` is read separately
 *  (readJcSettledWithLosses) and folded in — it never travels to the browser. */
/** The plan-side facts the detail page shows, read by readPlanFactsInTx. Every
 *  one is nullable: a plan with no SO / JWSO line behind it, a plan with no raw
 *  material item (PLN-0001) and a plan with no dates each answer null. */
type PlanFacts = Pick<
  ProductionOrderDetail,
  | 'soQty'
  | 'planQty'
  | 'plannedStartDate'
  | 'plannedEndDate'
  | 'lineDueDate'
  | 'rawMaterialItemCode'
  | 'rmQtyPerPiece'
>;

/** What the detail returns when the plan row cannot be read at all (the order's
 *  plan was hard-deleted). Null everywhere, never 0 and never a throw. */
const NO_PLAN_FACTS: PlanFacts = {
  soQty: null,
  planQty: null,
  plannedStartDate: null,
  plannedEndDate: null,
  lineDueDate: null,
  rawMaterialItemCode: null,
  rmQtyPerPiece: null,
};

function toDetail(
  item: ProductionOrderListItem,
  jcSettledWithLosses: boolean,
  closes: ProductionOrderClose[],
  planFacts: PlanFacts,
): ProductionOrderDetail {
  const credited = item.creditedQty ?? 0;
  // ADR-235 — a Cancelled order is read-only: nothing may be closed on it.
  const reason = item.cancelledAt
    ? `${item.code} is Cancelled.`
    : closeBlockedReason({ ...item, jcSettledWithLosses, creditedQty: credited });
  const availableToClose = Math.max(0, item.jcFinishedQty - credited);
  // A stopped order (closed, incl. Finish Short, or short_closed) has nothing
  // left to close: its unmade pieces are lost and go back to the plan Pending
  // (ADR-179 credited + lost = order; ADR-184 a stopped order covers only
  // what it credited). Only an order still open shows order minus credited.
  const stopped = item.status === 'closed' || item.status === 'short_closed';
  const remainingQty = stopped ? 0 : Math.max(0, item.orderQty - credited);
  return {
    ...item,
    canClose: reason === null,
    closeBlockedReason: reason,
    availableToClose,
    remainingQty,
    closes,
    ...planFacts,
    // The detail page's `JC Status` reads `jcComputedStatus`, which the list
    // item above already carries (v_jc_status.computed_status). No second field.
  };
}

/** The close ledger for one PO, newest first. Reads the running history the
 *  detail view + reversal need (ADR-179). ADR-233: close-history.ts turns it
 *  into the typed history (adds `kind` and the header-built rows). */
async function readClosesInTx(
  tx: DbTransaction,
  productionOrderId: string,
  companyId: string,
): Promise<CloseLedgerRow[]> {
  const closedByUserC = alias(users, 'po_close_by');
  const rows = await tx
    .select({
      id: productionOrderCloses.id,
      productionOrderId: productionOrderCloses.productionOrderId,
      qty: productionOrderCloses.qty,
      isReversal: productionOrderCloses.isReversal,
      reversesCloseId: productionOrderCloses.reversesCloseId,
      lostQty: productionOrderCloses.lostQty,
      remarks: productionOrderCloses.remarks,
      closedAt: productionOrderCloses.createdAt,
      closedBy: productionOrderCloses.createdBy,
      closedByName: closedByUserC.fullName,
    })
    .from(productionOrderCloses)
    .leftJoin(closedByUserC, eq(closedByUserC.id, productionOrderCloses.createdBy))
    .where(
      and(
        eq(productionOrderCloses.productionOrderId, productionOrderId),
        eq(productionOrderCloses.companyId, companyId),
        isNull(productionOrderCloses.deletedAt),
      ),
    )
    .orderBy(desc(productionOrderCloses.createdAt));
  return rows.map((r) => ({
    id: r.id,
    productionOrderId: r.productionOrderId,
    qty: r.qty,
    isReversal: r.isReversal,
    reversesCloseId: r.reversesCloseId ?? null,
    lostQty: r.lostQty ?? null,
    remarks: r.remarks ?? null,
    closedAt: toIso(r.closedAt) ?? '',
    closedBy: r.closedBy,
    closedByName: r.closedByName ?? null,
  }));
}

/** The settled-with-losses rule for one PO's JC, evaluated on demand. Skipped
 *  (false) when the PO is already closed or the JC already reads complete /
 *  closed — the guard is decided without it there, and the rule is the
 *  heaviest read in this module (SETTLED_RULE_DEPTH nested copies). */
async function readJcSettledWithLosses(
  tx: DbTransaction,
  item: ProductionOrderListItem,
): Promise<boolean> {
  if (item.status === 'closed' || item.status === 'short_closed') return false;
  if (item.jcComputedStatus === 'complete' || item.jcComputedStatus === 'closed') return false;
  const rows = (await tx.execute(
    sql`SELECT ${jcSettledWithLossesSql(sql`${item.jobCardId}::uuid`)} AS settled`,
  )) as unknown as Array<{ settled: boolean }>;
  return rows[0]?.settled === true;
}

/** Close-time snapshot: the settled flag AND the finished qty in ONE statement,
 *  so a QC accept committed between two reads can never leave the flag saying
 *  "settled" while the qty credited is the older, smaller number (the extra
 *  piece would then never be credited — its own qc_accept credit is switched
 *  off for a PO-linked JC). READ COMMITTED sees one snapshot per statement. */
async function readCloseSnapshot(
  tx: DbTransaction,
  jobCardId: string,
): Promise<{ settled: boolean; finishedQty: number; computedStatus: string | null }> {
  const jc = sql`${jobCardId}::uuid`;
  const rows = (await tx.execute(sql`
    SELECT ${jcSettledWithLossesSql(jc)} AS settled,
           ${lastOpFinishedQtySql(jc)} AS finished_qty,
           (SELECT s.computed_status FROM public.v_jc_status s WHERE s.job_card_id = ${jc}) AS computed_status
  `)) as unknown as Array<{
    settled: boolean;
    finished_qty: number;
    computed_status: string | null;
  }>;
  const r = rows[0];
  return {
    settled: r?.settled === true,
    finishedQty: Number(r?.finished_qty ?? 0),
    computedStatus: r?.computed_status ?? null,
  };
}

/** The plan's own facts for ONE order's detail page — one primary-key row off
 *  `plans`, with the SO / JWSO line values as one-row scalar sub-selects. Kept
 *  out of baseQuery / poColumns on purpose so the LIST query is untouched
 *  (same reasoning as readJcSettledWithLosses). A missing plan row yields all
 *  nulls rather than an error. */
async function readPlanFactsInTx(
  tx: DbTransaction,
  planId: string,
  companyId: string,
): Promise<PlanFacts> {
  const rows = await tx
    .select({
      planQty: plans.planQty,
      plannedStartDate: plans.plannedStartDate,
      plannedEndDate: plans.plannedEndDate,
      rmQtyPerPiece: plans.rmQtyPerPiece,
      rawMaterialItemCode: PLAN_RM_ITEM_CODE_SQL,
      soQty: PLAN_LINE_ORDER_QTY_SQL,
      lineDueDate: PLAN_LINE_DUE_DATE_SQL,
    })
    .from(plans)
    .where(and(eq(plans.id, planId), eq(plans.companyId, companyId)))
    .limit(1);
  const r = rows[0];
  if (!r) return NO_PLAN_FACTS;
  return {
    soQty: r.soQty == null ? null : Number(r.soQty),
    planQty: r.planQty == null ? null : Number(r.planQty),
    plannedStartDate: r.plannedStartDate == null ? null : dateOnly(r.plannedStartDate),
    plannedEndDate: r.plannedEndDate == null ? null : dateOnly(r.plannedEndDate),
    lineDueDate: r.lineDueDate == null ? null : dateOnly(r.lineDueDate),
    rawMaterialItemCode: r.rawMaterialItemCode ?? null,
    rmQtyPerPiece: r.rmQtyPerPiece == null ? null : Number(r.rmQtyPerPiece),
  };
}

// The items join is by primary key, so one order stays one row. A deleted item
// keeps its code.
function baseQuery(tx: DbTransaction) {
  return tx
    .select(poColumns)
    .from(productionOrders)
    .leftJoin(jobCards, eq(jobCards.id, productionOrders.jobCardId))
    .leftJoin(plans, eq(plans.id, productionOrders.planId))
    .leftJoin(items, eq(items.id, productionOrders.itemId))
    .leftJoin(closedByUser, eq(closedByUser.id, productionOrders.closedBy))
    .leftJoin(shortClosedByUser, eq(shortClosedByUser.id, productionOrders.shortClosedBy));
}

async function readDetailInTx(
  tx: DbTransaction,
  id: string,
  companyId: string,
  /** ADR-235 — the detail page only: also return a Cancelled order (read-only).
   *  A trashed order stays not-found. */
  opts: { includeCancelled?: boolean } = {},
): Promise<ProductionOrderDetail> {
  const rows = await baseQuery(tx)
    .where(
      and(
        eq(productionOrders.id, id),
        eq(productionOrders.companyId, companyId),
        opts.includeCancelled === true
          ? sql`(${productionOrders.deletedAt} IS NULL OR ${productionOrders.cancelledAt} IS NOT NULL)`
          : isNull(productionOrders.deletedAt),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Production Order not found. Refresh the page.');
  const item = toListItem(row as PoRow);
  const [settled, ledger, planFacts] = await Promise.all([
    readJcSettledWithLosses(tx, item),
    readClosesInTx(tx, id, companyId),
    readPlanFactsInTx(tx, item.planId, companyId),
  ]);
  // ADR-233 — a Finish Short that put nothing into stock left no ledger row;
  // its reason lives only on the CLOSE_SHORT activity entry (close remarks
  // never overwrite the order's planner Remarks). Read it only in that case.
  const finishShortReason = needsZeroCreditFinishShortRow(item, ledger)
    ? await readLatestCloseShortReason(tx, id, companyId)
    : null;
  return toDetail(item, settled, buildCloseHistory(item, ledger, finishShortReason), planFacts);
}

/** The reason on the order's newest CLOSE_SHORT activity entry (ADR-197 makes
 *  it mandatory on Finish Short). Null when none is found. */
async function readLatestCloseShortReason(
  tx: DbTransaction,
  productionOrderId: string,
  companyId: string,
): Promise<string | null> {
  const rows = await tx
    .select({ reason: activityLog.reason })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.companyId, companyId),
        eq(activityLog.entity, 'ProductionOrder'),
        eq(activityLog.entityId, productionOrderId),
        eq(activityLog.action, ActivityAction.CloseShort),
      ),
    )
    .orderBy(desc(activityLog.ts))
    .limit(1);
  return rows[0]?.reason ?? null;
}

// ─── Reads ─────────────────────────────────────────────────────────────────

// Sort & Filter (ADR-200) column whitelist — sf-columns.ts.
const PO_SF_COLUMNS = productionOrderSfColumns({
  itemRevision: ITEM_REVISION_SQL,
  jcFinishedQty: JC_FINISHED_QTY_SQL,
  clientPoLineNo: polViaPlanSql(productionOrders.planId),
});

export async function listProductionOrders(
  query: ListProductionOrdersQuery,
  user: AuthContext,
): Promise<ListProductionOrdersResponse> {
  // A Job Card looks up its own order (stopped banner, Actual Size, print):
  // Job Card View is enough for that one lookup.
  if (query.jobCardId) {
    await requireAnyFormAccess(user, [
      ['prodorder_create', 'view'],
      ['jc_create', 'view'],
    ]);
  } else {
    await requireFormAccess(user, 'prodorder_create', 'view');
  }
  const companyId = requireCompany(user);
  const sf = readSf(query.sf);
  return withUserContext(user, async (tx) => {
    // ADR-235 — a cancelled order keeps status 'open' (there is no
    // 'cancelled' status), so a status filter — the query's or a Sort &
    // Filter one — counts live orders only, or a cancelled order would list
    // (and count) under Open.
    const statusFiltered =
      query.status != null || (sf?.filters.some((f) => f.field === 'status') ?? false);
    const conditions: SQL[] = [
      eq(productionOrders.companyId, companyId),
      // ADR-235 — `includeCancelled` adds the Cancelled orders (cancelled_at
      // set; a cancel stamps deleted_at too). Trashed ones never show.
      query.includeCancelled === true && !statusFiltered
        ? sql`(${productionOrders.deletedAt} IS NULL OR ${productionOrders.cancelledAt} IS NOT NULL)`
        : isNull(productionOrders.deletedAt),
    ];
    if (query.status) conditions.push(eq(productionOrders.status, query.status));
    if (query.planId) conditions.push(eq(productionOrders.planId, query.planId));
    if (query.jobCardId) conditions.push(eq(productionOrders.jobCardId, query.jobCardId));
    if (query.search) {
      // Every code a user might have in hand for this order: the PO itself, the
      // plan, the item (code or name, live and snapshot), the Job Card, the SO /
      // JWSO. Snapshots or correlated reads, so the count query needs no join.
      const term = `%${escapeLikeTerm(query.search)}%`;
      const s = or(
        sql`${productionOrders.code} ILIKE ${term}`,
        sql`${productionOrders.planCodeText} ILIKE ${term}`,
        sql`${productionOrders.itemCodeText} ILIKE ${term}`,
        sql`${productionOrders.itemNameText} ILIKE ${term}`,
        sql`${PRO_ITEM_CODE_SQL} ILIKE ${term}`,
        sql`${PRO_ITEM_NAME_SQL} ILIKE ${term}`,
        sql`${productionOrders.jcCodeText} ILIKE ${term}`,
        sql`${productionOrders.soCodeText} ILIKE ${term}`,
        sql`${SO_INTERNAL_NO_SQL} ILIKE ${term}`,
        // POL — the customer's own PO line number, now a column on this list.
        // Written as its own correlated subquery off production_orders.plan_id
        // rather than reusing CLIENT_PO_LINE_NO_SQL, because that fragment
        // reads the `plans` alias which only baseQuery joins; this predicate is
        // also handed to the count() query below, which selects from
        // production_orders alone. Same shape as PARTY_NAME_SQL for that
        // reason. SO line's POL, else the JWSO line's (ADR-236).
        sql`${polViaPlanSql(productionOrders.planId)} ILIKE ${term}`,
      );
      if (s) conditions.push(s);
    }
    // Sort & Filter (ADR-200): the screen's column filters, on list AND count.
    if (sf && sf.filters.length > 0) conditions.push(sql`TRUE ${sfWhere(PO_SF_COLUMNS, sf)}`);
    const where = and(...conditions);

    const [rows, totals] = await Promise.all([
      baseQuery(tx)
        .where(where)
        // Default (ADR-318): newest created first; id as the tie-break keeps paging stable.
        .orderBy(sfOrderBy(PO_SF_COLUMNS, sf, newestFirst('production_orders')))
        .limit(query.limit)
        .offset(query.offset),
      tx.select({ value: count() }).from(productionOrders).where(where),
    ]);

    return {
      items: rows.map((r) => toListItem(r as PoRow)),
      total: totals[0]?.value ?? 0,
      limit: query.limit,
      offset: query.offset,
    };
  });
}

export async function getProductionOrder(
  id: string,
  user: AuthContext,
): Promise<ProductionOrderDetail> {
  await requireFormAccess(user, 'prodorder_create', 'view');
  const companyId = requireCompany(user);
  return withUserContext(user, (tx) =>
    readDetailInTx(tx, id, companyId, { includeCancelled: true }),
  );
}

// GET /production-orders/:id/related: read-only, company-scoped, soft-delete
// filtered, one transaction (same shape as getPlanRelated).
//   Upstream:   production_orders.plan_id, .route_card_id, .item_id
//   Downstream: production_orders.job_card_id
export async function getProductionOrderRelated(
  id: string,
  user: AuthContext,
): Promise<DocumentTraceability> {
  await requireFormAccess(user, 'prodorder_create', 'view');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const headers = await tx
      .select({
        code: productionOrders.code,
        createdOn: sql<string>`(${productionOrders.createdAt} AT TIME ZONE 'Asia/Kolkata')::date::text`,
        planId: productionOrders.planId,
        routeCardId: productionOrders.routeCardId,
        jobCardId: productionOrders.jobCardId,
      })
      .from(productionOrders)
      .where(
        and(
          eq(productionOrders.id, id),
          eq(productionOrders.companyId, companyId),
          // ADR-235 — a Cancelled order's detail page still shows its links.
          sql`(${productionOrders.deletedAt} IS NULL OR ${productionOrders.cancelledAt} IS NOT NULL)`,
        ),
      )
      .limit(1);
    const header = headers[0];
    if (!header) throw new NotFoundError('Production Order not found. Refresh the page.');

    const planRows = await tx
      .select({
        id: plans.id,
        code: plans.code,
        status: plans.planStatus,
        date: plans.planDate,
      })
      .from(plans)
      .where(
        and(eq(plans.id, header.planId), eq(plans.companyId, companyId), isNull(plans.deletedAt)),
      )
      .limit(1);

    const routeCardRows = await tx
      .select({
        id: routeCards.id,
        code: routeCards.code,
        status: routeCards.approvalStatus,
        date: sql<string>`(${routeCards.createdAt} AT TIME ZONE 'Asia/Kolkata')::date::text`,
      })
      .from(routeCards)
      .where(
        and(
          eq(routeCards.id, header.routeCardId),
          eq(routeCards.companyId, companyId),
          isNull(routeCards.deletedAt),
        ),
      )
      .limit(1);

    const jobCardRows = await tx
      .select({
        id: jobCards.id,
        code: jobCards.code,
        closedAt: jobCards.closedAt,
        date: jobCards.jcDate,
      })
      .from(jobCards)
      .where(
        and(
          eq(jobCards.id, header.jobCardId),
          eq(jobCards.companyId, companyId),
          isNull(jobCards.deletedAt),
        ),
      )
      .limit(1);

    const orderItems = (await loadRelatedItems(tx, 'productionOrder', [id])).get(id) ?? [];
    const planItems = await loadRelatedItems(
      tx,
      'plan',
      planRows.map((r) => r.id),
    );
    const routeCardItems = await loadRelatedItems(
      tx,
      'routeCard',
      routeCardRows.map((r) => r.id),
    );
    const jobCardItems = await loadRelatedItems(
      tx,
      'jobCard',
      jobCardRows.map((r) => r.id),
    );

    const row = (
      rowId: string,
      code: string,
      status: string | null,
      date: unknown,
    ): RelatedRow => ({
      id: rowId,
      code,
      status,
      date: toIsoDate(date),
      linkId: null,
      label: null,
    });

    const upstream = [
      section(
        'plan',
        'Plan',
        '🗂',
        'plan',
        planRows.map((r) => row(r.id, r.code, r.status, r.date)),
        { items: planItems },
      ),
      section(
        'route-card',
        'Route Card',
        '🧭',
        'route-card',
        routeCardRows.map((r) => row(r.id, r.code, r.status, r.date)),
        { items: routeCardItems },
      ),
      itemSection('item', 'Item', '📦', orderItems),
    ];
    const downstream = [
      section(
        'job-card',
        'Job Card',
        '📋',
        'job-card',
        // job_cards has no status column — coarse closed/open from closed_at.
        jobCardRows.map((r) => row(r.id, r.code, r.closedAt ? 'closed' : 'open', r.date)),
        { items: jobCardItems },
      ),
    ];
    return {
      self: { module: 'production-orders', code: header.code },
      upstream,
      downstream,
      related: [],
      timeline: buildTimeline(
        {
          ts: header.createdOn,
          label: 'Production Order created',
          code: header.code,
          routeKind: 'production-order',
          linkId: id,
          items: orderItems,
        },
        [...upstream, ...downstream],
      ),
    };
  });
}

export async function getNextProductionOrderCode(
  user: AuthContext,
): Promise<NextProductionOrderCodeResponse> {
  await requireFormAccess(user, 'prodorder_create', 'view');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => ({
    code: await nextProductionOrderCode(tx, companyId),
  }));
}

// ─── Edit header (ADR-202 Phase 3, edit-approval) ──────────────────────────
//
// HEADER level only. order_qty is reduced with Short Close, never edited (it
// drives the plan SUM-cap, the Job Card qty snapshot, reservations and the
// credited / close math), and the identity / status / close fields never change.

/** An order still being made is editable — open or partly closed. A closed or
 *  short-closed order is frozen (its qty / credit math is settled). Mirrors
 *  productionOrderEditRegistryEntry.isLive and plans' EDITABLE_STATUSES. */
export const PRODUCTION_ORDER_EDITABLE_STATUSES: readonly ProductionOrderStatus[] = [
  'open',
  'partially_closed',
];

/** The header fields an Edit compares / stages (screen labels). Qty is NOT here
 *  (Short Close only); identity / status / close fields are not editable. */
export const PRODUCTION_ORDER_EDIT_FIELDS: readonly DiffField[] = [
  { key: 'remarks', label: 'Remarks' },
  {
    key: 'targetDate',
    label: 'PRO Target Date',
    format: (v) => (v == null || v === '' ? null : fmtDate(String(v))),
  },
  { key: 'actualSize', label: 'Actual Size' },
  {
    key: 'rawMaterialAvailable',
    label: 'Raw Material Available',
    format: (v) => (v == null ? null : v ? 'Yes' : 'No'),
  },
];

/**
 * The body of a Production Order header edit, inside a caller-supplied
 * transaction. Called by updateProductionOrder (which opens the tx) and by the
 * edit-approval engine's applyEdit (which already holds one). Every §20 guard
 * lives here: the PO row FOR UPDATE lock, assertUnchangedSinceOpened, the
 * conditional status write and the explicit updated_at bump. The caller performs
 * the edit / approve access check.
 */
export async function updateProductionOrderTx(
  tx: DbTransaction,
  id: string,
  input: UpdateProductionOrderInput,
  user: AuthContext,
): Promise<ProductionOrderDetail> {
  const companyId = requireCompany(user);
  // §20.3 FOR UPDATE: an edit must not race a Close / Short Close on the same
  // order. The second waits, re-reads the status below, and is refused.
  const existing = await tx
    .select()
    .from(productionOrders)
    .where(
      and(
        eq(productionOrders.id, id),
        eq(productionOrders.companyId, companyId),
        isNull(productionOrders.deletedAt),
      ),
    )
    .limit(1)
    .for('update');
  const row = existing[0];
  if (!row) throw new NotFoundError('Production Order not found. Refresh the page.');
  // ADR-235 — no edit while a Cancel Request waits on the order.
  await assertNoPendingCancel(tx, 'production_order', id);
  // §20.4 — refuse the save if someone changed the order after the form opened it.
  assertUnchangedSinceOpened(row.updatedAt, input.expectedUpdatedAt);

  const status = row.status as ProductionOrderStatus;
  if (!PRODUCTION_ORDER_EDITABLE_STATUSES.includes(status)) {
    throw new ValidationError(
      `Production Order ${row.code} is ${labelOf(PRODUCTION_ORDER_STATUS_LABEL, status)} and can no longer be edited.`,
    );
  }

  // The order's qty is NOT editable — it is reduced with Short Close, never an
  // edit, because order_qty drives the plan SUM-cap, the Job Card snapshot,
  // reservations and the credited / close math. Refuse a changed value loudly
  // rather than dropping it silently.
  if (input.orderQty !== undefined && input.orderQty !== row.orderQty) {
    throw new ConflictError('Change the Production Order quantity with Short Close, not edit.');
  }

  const updates: Record<string, unknown> = { updatedBy: user.id };
  if (input.remarks !== undefined) updates['remarks'] = input.remarks ?? null;
  if (input.targetDate !== undefined) updates['targetDate'] = input.targetDate;
  if (input.actualSize !== undefined)
    updates['actualSize'] = input.actualSize?.trim() ? input.actualSize.trim() : null;
  if (input.rawMaterialAvailable !== undefined)
    updates['rawMaterialAvailable'] = input.rawMaterialAvailable;

  // ADR-197 — before → after of the editable header fields, read from the row
  // as it was BEFORE this UPDATE (same transaction).
  const changes = diffFields(row, updates, PRODUCTION_ORDER_EDIT_FIELDS);
  updates['updatedAt'] = new Date();

  // §20.2 — conditional status write: only touch the order while it is still in
  // the status the lock read. 0 rows = it was closed / short-closed first.
  const written = await tx
    .update(productionOrders)
    .set(updates)
    .where(
      and(
        eq(productionOrders.id, id),
        eq(productionOrders.companyId, companyId),
        eq(productionOrders.status, status),
      ),
    )
    .returning({ id: productionOrders.id });
  if (written.length === 0) {
    throw new ConflictError(
      `Production Order ${row.code} changed status while you were editing — reload and try again.`,
    );
  }

  if (changes.length > 0) {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'ProductionOrder',
        entityId: row.id,
        refId: row.code,
        changes,
        detail: `Edited ${row.code}`,
      },
      companyId,
      user,
    );
  }

  return readDetailInTx(tx, id, companyId);
}

/**
 * The public Production Order header edit. Changing a saved order is an edit
 * right. Checked HERE (not in the tx body) so the edit-approval engine's
 * applyEdit can replay an approved edit for an approver who holds `approve` but
 * not `edit`.
 */
export async function updateProductionOrder(
  id: string,
  input: UpdateProductionOrderInput,
  user: AuthContext,
): Promise<ProductionOrderDetail> {
  await requireFormAccess(user, 'prodorder_create', 'edit');
  return withUserContext(user, (tx) => updateProductionOrderTx(tx, id, input, user));
}

/**
 * The edit entry point the HTTP route calls. Edit-approval (ADR-202): when the
 * company gate is on and the order is still editable (open / partly closed), the
 * edit is STAGED for approval and a {staged:true, request} result is returned;
 * otherwise it falls through to updateProductionOrder (today's behaviour).
 */
export async function updateProductionOrderOrStage(
  id: string,
  input: UpdateProductionOrderInput,
  user: AuthContext,
): Promise<ProductionOrderDetail | DocumentEditStagedResult> {
  await requireFormAccess(user, 'prodorder_create', 'edit');

  // Imported dynamically to avoid a static import cycle with
  // production-order-edit-registry (which imports updateProductionOrderTx here).
  const { requestDocumentEdit } = await import('../document-edits/service');
  // "Live" is productionOrderEditRegistryEntry's own rule (open or partly
  // closed), read through the registry so the two can never drift.
  const request = await requestDocumentEdit(
    'ProductionOrder',
    id,
    input,
    input.expectedUpdatedAt,
    user,
    async (_tx, target) => {
      // The order's qty is never an edit (it is reduced with Short Close), and no
      // box can carry it — so a changed qty is refused HERE with the direct
      // writer's own message, instead of staging the rest and dropping it.
      if (input.orderQty !== undefined && input.orderQty !== target.doc['orderQty']) {
        throw new ConflictError('Change the Production Order quantity with Short Close, not edit.');
      }
    },
  );
  if (request) return { staged: true, request };

  return updateProductionOrder(id, input, user);
}

// ─── Create: Plan + Route Card + Target Date → Job Card ───────────────────

export async function createProductionOrder(
  input: CreateProductionOrderInput,
  user: AuthContext,
): Promise<ProductionOrderDetail> {
  await requireFormAccess(user, 'prodorder_create', 'entry');
  const companyId = requireCompany(user);

  // ADR-182 — no material, no order. Checked before anything is read or
  // written, and worded exactly as the screen words it.
  if (input.rawMaterialAvailable !== true) {
    throw new ValidationError(
      'Raw Material Available is required. Tick it once the store confirms the material.',
    );
  }
  const actualSize = input.actualSize?.trim() ? input.actualSize.trim() : null;

  // withUniqueRetry: two users creating orders for DIFFERENT plans at the same
  // moment can both compute the same next IN-PRO-##### — the loser's whole
  // transaction (JC, ops, OSP PRs) rolls back and re-runs with the next number.
  return withUniqueRetry(() =>
    withUserContext(user, (tx) => createProductionOrderTx(tx, input, user, companyId, actualSize)),
  );
}

/**
 * The body of createProductionOrder inside a caller's transaction (ADR-291:
 * the ECR implement builds the new-Rev order in its own transaction). The
 * caller has done the access check and the Raw Material Available rule.
 */
export async function createProductionOrderTx(
  tx: DbTransaction,
  input: CreateProductionOrderInput,
  user: AuthContext,
  companyId: string,
  actualSize: string | null,
): Promise<ProductionOrderDetail> {
  // Row-lock the plan: two clicks on Create must not both read the same
  // "covered" figure and each build a Job Card for the whole Pending qty.
  // The second waits, re-reads the SUM below, and is refused if its qty no
  // longer fits (ADR-182 — the unique index on plan_id is gone, this lock
  // IS the cap's safety).
  const planRows = await tx
    .select()
    .from(plans)
    .where(and(eq(plans.id, input.planId), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
    .limit(1)
    .for('update');
  const plan = planRows[0];
  if (!plan) throw new NotFoundError('Plan not found. Refresh the page.');
  // ADR-290 Step 3 — a PRO only on a released (or old, unverified) Rev,
  // checked inside the plan lock.
  await assertRevReleasedForWork(tx, companyId, plan.itemRevisionId ?? null);

  if (plan.opsSource !== 'route_card') {
    throw new ValidationError(
      `Plan ${plan.code} cannot make a Production Order. Use Execute on the plan.`,
    );
  }
  // ADR-196 — a plan whose SO line was closed short makes no new order.
  // FOR SHARE on the line: the SO Close locks it FOR UPDATE before it
  // looks for running orders, so the two cannot both pass.
  if (plan.soLineId) {
    const sc = (await tx.execute(sql`
      SELECT sol.line_no AS "lineNo", so.code AS "soCode",
             sol.short_closed_at IS NOT NULL AS "shortClosed"
      FROM public.sales_order_lines sol
      JOIN public.sales_orders so ON so.id = sol.sales_order_id
      WHERE sol.id = ${plan.soLineId}::uuid
      FOR SHARE OF sol
    `)) as unknown as Array<{ lineNo: number; soCode: string; shortClosed: boolean }>;
    if (sc[0]?.shortClosed) {
      throw new ValidationError(
        `${sc[0].soCode} line ${sc[0].lineNo} was closed short — plan ${plan.code} makes no new Production Order.`,
      );
    }
  }
  // ADR-235 — a JWSO plan: lock its JW line (plan → line, as Execute does;
  // the JWSO cancel never locks plans) and refuse a cancelled / closed line.
  if (plan.jwLineId) {
    assertJwLineOpenForWork(
      await lockJwLine(tx, companyId, plan.jwLineId),
      'make a Production Order',
    );
  }
  // ADR-182 — the qty cap, read INSIDE the plan's row lock above so two
  // concurrent creates can never both fit. ADR-184 — Covered is the ONE
  // definition in lib/plan-order-coverage.ts: an open / partly closed order
  // covers its Order Qty, a closed or short-closed one only what it
  // credited, so the pieces a stopped order did not deliver are Pending.
  //
  // Checked BEFORE the plan-status guard below on purpose: a fully-covered
  // plan is stamped 'jc_created' the moment its last order is created (see
  // the write below), so for that exact plan the status guard would fire
  // first and show the user an internal status name instead of the plain
  // "fully covered" sentence this cap exists to give them. Every other
  // refusal is unaffected — if the qty still fits, capError is null and the
  // status guard fires next exactly as before.
  const { coveredQty: covered } = await readPlanOrderCoverage(tx, plan.id);
  const capError = productionOrderCapError(plan.code, plan.planQty, covered, input.orderQty);
  if (capError) throw new ValidationError(capError);
  const coverage = planCoverage(plan.planQty, covered + input.orderQty);

  if (plan.planStatus !== 'planned') {
    throw new ValidationError(
      `Plan ${plan.code} is ${labelOf(PLAN_STATUS_LABEL, plan.planStatus)}. Only a Planned plan can make a Production Order.`,
    );
  }

  // §6 rule 1 — the SERVER half of a rule the browser already enforces.
  // The PLAN is the only source of raw material for this order: the order
  // and its Job Card copy the Grade and Size off the plan, never off the
  // route card (0106), so a plan naming neither makes a material-less Job
  // Card and the "Raw Material Available" tick above confirms nothing. The
  // screen refuses it (web production-orders/routes/new.tsx) but the
  // browser is never the rule — an API caller walked straight past it.
  // Read off the row already locked above, not a second query. Same
  // sentence both sides so the two can never disagree.
  const planHasRmGrade = Boolean(plan.rawMaterialGradeText?.trim() || plan.rawMaterialGradeId);
  const planHasRmSize = Boolean(plan.rawMaterialSizeText?.trim() || plan.rawMaterialSizeId);
  // ADR-225 phase 4 — a plan raised from a Multi-Level Plan node that has
  // live children is a SUB-ASSEMBLY (or the top assembly): its material is
  // its child parts, issued against its Job Card, not a raw-material bar.
  // Only asked when the plan has no RM, so every other plan is untouched.
  // Owner 2026-10-24: a JWSO-line plan needs no RM either — the customer
  // supplies the material, so a Route Card without RM must not block it.
  // The "Raw Material Available" tick above stays compulsory for it.
  if (
    !planHasRmGrade &&
    !planHasRmSize &&
    !plan.jwLineId &&
    !(await planIsMlAssembly(tx, companyId, plan.id))
  ) {
    throw new ValidationError(
      // ADR-218: the plan screens no longer set material, so name the two
      // places that do and the re-save that pulls it through.
      "This plan has no raw material — fill RM Grade and RM Size on the item's Route Card (or on its BOM line), then open the plan and save it again.",
    );
  }

  if (!plan.itemId) {
    throw new ValidationError(
      `Plan ${plan.code} has no master item — pick the item from Item Master on the plan first`,
    );
  }
  const itemId = plan.itemId;
  // ADR-292 — Drawing Rev strict switch: a MAKE item needs a Rev.
  await assertMakeItemHasRev(tx, companyId, itemId, plan.itemRevisionId ?? null);
  // The Item Master's code, never the internal id. item_code_text is NOT NULL.
  const itemLabel = (await itemCodeFor(tx, itemId)) ?? plan.itemCodeText;
  if (!itemLabel) {
    throw new ValidationError(
      `Plan ${plan.code} has no Item Code — pick the item from Item Master on the plan first`,
    );
  }

  // Route card: must be THE active card of the plan's item, with at least
  // one live operation. "No route card, no way forward."
  const rcRows = await tx
    .select({
      id: routeCards.id,
      code: routeCards.code,
      itemId: routeCards.itemId,
      currentRevision: routeCards.currentRevision,
      planType: routeCards.planType,
      approvalStatus: routeCards.approvalStatus,
      itemRevisionId: routeCards.itemRevisionId,
    })
    .from(routeCards)
    .where(
      and(
        eq(routeCards.id, input.routeCardId),
        eq(routeCards.companyId, companyId),
        isNull(routeCards.deletedAt),
      ),
    )
    .limit(1)
    // ADR-253 / §20.3 — FOR SHARE so an Approve / Reject / edit-back-to-
    // Pending of this card waits for this create to finish, and the
    // approval status checked below is still the status when the order is
    // inserted. Lock order stays plans → route_cards (plan locked above),
    // the same order executePlan and updateRouteCard use.
    .for('share');
  const rc = rcRows[0];
  if (!rc) {
    // Say whether the ITEM has a card at all, so the message tells the user
    // what to do next rather than only that the id was wrong.
    const anyForItem = await tx
      .select({ id: routeCards.id })
      .from(routeCards)
      .where(
        and(
          eq(routeCards.companyId, companyId),
          eq(routeCards.itemId, itemId),
          isNull(routeCards.deletedAt),
        ),
      )
      .limit(1);
    if (!anyForItem[0]) {
      throw new ValidationError(
        `No Route Card for item ${itemLabel}. Create the Route Card first.`,
      );
    }
    throw new NotFoundError('Route Card not found or no longer active. Pick it again.');
  }
  if (rc.itemId !== itemId) {
    throw new ValidationError(`Route Card ${rc.code} is not for item ${itemLabel}.`);
  }
  // Drawing Rev register (owner 2026-10-31) — one card per Item + Rev: the
  // card must be the one for the PLAN's Rev. Inside the plan lock, card
  // read FOR SHARE above (§20.3).
  await assertRouteCardMatchesPlanRev(tx, companyId, {
    itemId,
    itemLabel,
    planItemRevisionId: plan.itemRevisionId ?? null,
    card: rc,
  });
  // ADR-253 — only an APPROVED Route Card may raise a Production Order. A
  // Pending Approval / Rejected card is refused with a 409 naming it.
  assertRouteCardUsable(rc);

  const rcOps = await tx
    .select()
    .from(routeCardOps)
    .where(and(eq(routeCardOps.routeCardId, rc.id), isNull(routeCardOps.deletedAt)))
    .orderBy(asc(routeCardOps.opSeq));
  if (rcOps.length === 0) {
    throw new ValidationError(
      `Route Card ${rc.code} has no operations. Add them on the Route Card first.`,
    );
  }
  // Same routing rule Execute applies to a plan's ops: a QC op may not sit
  // directly after an outsource op.
  assertNoQcDirectlyAfterOutsource(rcOps);

  // The route card decides HOW the item is made (`route_cards.plan_type`,
  // migration 0123) — the plan only carries a copy. Re-stamp the plan from
  // the card now, so the plan and the Job Card built from it agree with the
  // card as it stands today, not as it stood when the plan was typed.
  await tx
    .update(plans)
    .set({ planType: rc.planType, updatedAt: new Date(), updatedBy: user.id })
    .where(eq(plans.id, plan.id));

  if (rc.planType === 'direct_purchase') {
    // A bought item has nothing to produce. What (if anything) a Production
    // Order should do for it is still the user's call; until then the branch
    // refuses in plain words rather than building a Job Card with no work.
    throw new ValidationError(`Item ${itemLabel} is a Buy item — no Production Order.`);
  }
  if (rc.planType === 'full_outsource' && !rcOps.some((op) => op.opType === 'outsource')) {
    // A full-outsource card is built by the same steps (the builder raises
    // the IN-JWPR for each outsource op and adds no terminal QC, since the
    // OSP return is inspected at Incoming QC) — but only if there IS an
    // outsource op to raise it for.
    throw new ValidationError(
      'This Route Card is Full Outsource but has no OSP operation. Add one.',
    );
  }

  // route_card_ops → the builder's op shape. Same field mapping as
  // plans/service getDefaultRouteOpsForItem (osp_vendor_* → outsource_vendor_*,
  // cost 0), kept as stored text so nothing is re-rounded.
  const ops: JcBuildOp[] = rcOps.map((op) => ({
    opSeq: op.opSeq,
    machineId: op.machineId,
    machineCodeText: op.machineCodeText,
    operation: op.operation,
    opType: op.opType,
    cycleTimeMin: op.cycleTimeMin,
    program: op.program,
    toolNo: op.toolNo,
    toolDetails: op.toolDetails,
    qcRequired: op.qcRequired,
    outsourceVendorId: op.ospVendorId,
    outsourceVendorText: op.ospVendorCodeText,
    outsourceCost: '0',
  }));

  // Build the Job Card by exactly the steps Execute uses (JC row, ops copied,
  // default terminal QC, OSP PRs) — with the target date as the JC's due
  // date and NO route-card write-back (the card is the source here).
  const built = await buildJobCardFromOps(tx, {
    plan: { ...plan, itemId },
    ops,
    user,
    companyId,
    dueDate: input.targetDate,
    // ADR-182: the card is built for THIS order's qty, not for the whole
    // plan — 20 of a 50 plan makes a 20-piece Job Card.
    orderQty: input.orderQty,
    actualSize,
  });
  const jc = built.jc;

  // ADR-182 — the plan only leaves 'planned' once it is FULLY covered.
  // `createProductionOrder` refuses a plan that is not 'planned', so
  // stamping 'jc_created' on the first of several orders would lock the
  // plan out of the very batching this ADR adds. Pending 0 means nothing
  // more can be raised, so the old label is correct again there.
  await tx
    .update(plans)
    .set({
      ...(coverage.pendingQty === 0 ? { planStatus: 'jc_created' as const } : {}),
      jcId: jc.id,
      updatedAt: new Date(),
      updatedBy: user.id,
    })
    .where(eq(plans.id, plan.id));

  const code = await nextProductionOrderCode(tx, companyId);
  const inserted = await tx
    .insert(productionOrders)
    .values({
      companyId,
      code,
      status: 'open',
      planId: plan.id,
      planCodeText: plan.code,
      soCodeText: plan.soCodeText,
      lineNo: plan.lineNo,
      itemId,
      itemCodeText: itemLabel,
      itemNameText: plan.itemNameText,
      // Drawing Rev register — the order is for the plan's Item + Rev.
      itemRevisionId: plan.itemRevisionId ?? null,
      routeCardId: rc.id,
      routeCardCodeText: rc.code,
      routeCardRevision: rc.currentRevision,
      jobCardId: jc.id,
      jcCodeText: jc.code,
      orderQty: input.orderQty,
      targetDate: input.targetDate,
      rawMaterialAvailable: true,
      actualSize,
      remarks: input.remarks ?? null,
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning({ id: productionOrders.id });
  const po = inserted[0]!;

  // The JC was inserted before the PO row existed, so the back-link — the
  // OFF switch the stock cascades read — is set now.
  await tx
    .update(jobCards)
    .set({ productionOrderId: po.id, updatedBy: user.id })
    .where(eq(jobCards.id, jc.id));
  // ADR-282 — this Job Card is built on the card and Rev the order snapshots
  // (read FOR SHARE above, inside the plan lock).
  await recordRouteCardOutcome(
    tx,
    jc.id,
    {
      routeCardId: rc.id,
      routeCardCode: rc.code,
      routeCardRevision: rc.currentRevision,
      created: false,
    },
    { companyId, itemId, itemRevisionId: plan.itemRevisionId ?? null, userId: user.id },
  );

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Create,
      entity: 'ProductionOrder',
      entityId: po.id,
      qty: input.orderQty,
      detail:
        `${code} — ${plan.code} + ${rc.code} (Rev ${rc.currentRevision}) → JC ${jc.code}, ` +
        `${ops.length} ops, Order Qty ${input.orderQty} ` +
        `(plan ${plan.planQty}, covered ${coverage.coveredQty}, pending ${coverage.pendingQty})` +
        (built.raisedPrCodes.length > 0 ? ` + OSP PR ${built.raisedPrCodes.join(', ')}` : ''),
      refId: code,
    },
    companyId,
    user,
  );

  return readDetailInTx(tx, po.id, companyId);
}

// ─── Close: credit stock as pieces finish (partial close, ADR-179) ─────────

/** Write ONE store_transactions row for a close (or its reversal) and return
 *  its id. Same columns/locking as the qc_accept credit in
 *  op-entry/qc-stock-cascade.ts: the items row is locked first to serialise
 *  concurrent stock writes on the same item, and before/after come from
 *  v_item_stock so the ledger stays a running total. */
async function writeCloseStockTxn(
  tx: DbTransaction,
  args: {
    companyId: string;
    itemId: string;
    txnType: 'in' | 'out';
    qty: number;
    sourceRef: string;
    remarks: string;
    userId: string;
    /** Drawing Rev Phase C — the bucket (JC's Rev, else the PRO's; a reversal
     *  passes the Rev its close row actually credited). */
    itemRevisionId: string | null;
  },
): Promise<string> {
  // Guard 'none': the close has already proved the pieces (finished − credited),
  // and a reverse-close proved them on hand before calling this.
  const moved = await postStockMove(tx, {
    itemRevisionId: args.itemRevisionId,
    companyId: args.companyId,
    itemId: args.itemId,
    txnType: args.txnType,
    qty: args.qty,
    sourceType: 'production_order_close',
    sourceRef: args.sourceRef,
    remarks: args.remarks,
    txnDate: todayIso(),
    userId: args.userId,
    itemCodeText: null,
    guard: 'none',
  });
  return moved.id;
}

/**
 * ADR-180 §D — book the pieces a close just credited to the order that asked
 * for them, automatically.
 *
 * Without this the finished goods land in free stock and the next dispatch for
 * ANY customer can take them: the order that paid for the production run loses
 * its own output. The booking moves nothing — the pieces stay on the shelf —
 * it only marks them as spoken for.
 *
 * Three things make it safe to run on every close:
 *   - the close row's id goes on the booking, and that column is UNIQUE while
 *     live, so a replayed close cannot book the same pieces twice;
 *   - the qty is capped by what the order line still needs, so a line already
 *     covered by stock or dispatches books nothing;
 *   - a plan with no sales-order line behind it (job work, make-to-stock)
 *     simply books nothing and says so by returning 0.
 *
 * It runs in the close's own transaction: if the booking cannot be written the
 * whole close is rolled back rather than leaving stock credited but unbooked.
 */
async function autoReserveClosedStock(
  tx: DbTransaction,
  args: {
    companyId: string;
    planId: string;
    itemId: string;
    productionOrderId: string;
    jobCardId: string;
    productionOrderCloseId: string;
    qty: number;
    /** Drawing Rev Phase C — the bucket the close credited; the booking holds it. */
    itemRevisionId: string | null;
  },
  user: AuthContext,
): Promise<{ qty: number; soCodeText: string; lineNo: number } | null> {
  if (args.qty <= 0) return null;

  const lines = await tx
    .select({
      soLineId: salesOrderLines.id,
      lineNo: salesOrderLines.lineNo,
      soCode: salesOrders.code,
    })
    .from(plans)
    .innerJoin(
      salesOrderLines,
      and(eq(salesOrderLines.id, plans.soLineId), isNull(salesOrderLines.deletedAt)),
    )
    .innerJoin(salesOrders, eq(salesOrders.id, salesOrderLines.salesOrderId))
    .where(and(eq(plans.id, args.planId), isNull(plans.deletedAt)))
    .limit(1);
  const line = lines[0];
  if (!line) return null;

  // The plan's SO line must actually be for the item this order made. A
  // BOM-CHILD plan carries the PARENT's so_line_id with a CHILD item, so
  // booking here would park child stock on the parent line. Skip quietly
  // rather than throw: a close must never fail because there was nobody to
  // promise the goods to — the stock is credited either way and a planner can
  // still allocate it by hand.
  const lineItemId = await readLineItemId(tx, line.soLineId);
  if (lineItemId !== null && lineItemId !== args.itemId) return null;

  const need = (await readUnreservedRequirement(tx, args.companyId, line.soLineId)) ?? 0;
  // Also capped by what is genuinely free. The credit above makes this a
  // formality, but if the item's books are already over-committed (a manual
  // adjustment took stock the bookings were holding) a close must not be the
  // thing that fails — it books what it can and no more.
  const free = (await readStockPosition(tx, args.companyId, args.itemId)).availableQty;
  // …and by what is free in the Rev bucket the close just credited.
  const bucketFree = (await readStockPosition(tx, args.companyId, args.itemId, args.itemRevisionId))
    .availableQty;
  const qty = Math.min(args.qty, need, free, bucketFree);
  if (qty <= 0) return null;

  const created = await createReservation(
    tx,
    {
      companyId: args.companyId,
      soLineId: line.soLineId,
      soCodeText: line.soCode,
      lineNo: line.lineNo,
      itemId: args.itemId,
      itemCodeText: await itemCodeFor(tx, args.itemId),
      qty,
      source: 'auto_production',
      productionOrderId: args.productionOrderId,
      jobCardId: args.jobCardId,
      productionOrderCloseId: args.productionOrderCloseId,
      // The requirement cap was applied above, against the same figures.
      skipRequirementCap: true,
      itemRevisionId: args.itemRevisionId,
    },
    user,
  );
  if (!created) return null;
  return { qty: created.qty, soCodeText: line.soCode, lineNo: line.lineNo };
}

export async function closeProductionOrder(
  id: string,
  input: CloseProductionOrderInput,
  user: AuthContext,
): Promise<ProductionOrderDetail> {
  // ADR-231 — closing moves the order to its next step: Advance, not Edit.
  await requireFormAccess(user, 'prodorder_create', 'advance');
  const companyId = requireCompany(user);
  // ADR-197 — Finish Short writes pieces off as lost (CLOSE_SHORT), a
  // reason-required action. The shared input keeps `remarks` optional (frozen
  // contract); the close form already makes it mandatory, the server now too.
  const closeRemarks = input.remarks?.trim() || null;
  if (input.finish && !closeRemarks) {
    throw new ValidationError('Give a reason for Finish Short (Remarks).');
  }

  return withUserContext(user, async (tx) => {
    // Lock the PO row so a double-clicked Close cannot credit stock twice: the
    // second waits, re-reads 'closed', and is refused.
    const locked = await tx
      .select({
        id: productionOrders.id,
        status: productionOrders.status,
        jobCardId: productionOrders.jobCardId,
      })
      .from(productionOrders)
      .where(
        and(
          eq(productionOrders.id, id),
          eq(productionOrders.companyId, companyId),
          isNull(productionOrders.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!locked[0]) throw new NotFoundError('Production Order not found. Refresh the page.');
    // ADR-235 — no close while a Cancel Request waits on the order.
    await assertNoPendingCancel(tx, 'production_order', id);
    // ADR-182 — a short-closed order is dead. Refused before anything is read
    // or written, in the same words every other stopped-order refusal uses.
    await assertProductionOrderNotShortClosed(tx, locked[0].jobCardId);
    if (locked[0].status === 'closed') {
      throw new ConflictError('Production Order is already fully closed');
    }

    // Live progress, read AFTER the lock. The guard inputs (settled flag,
    // finished qty, JC status) come from ONE statement so the qty credited is
    // exactly the qty the guard judged.
    const current = await readDetailInTx(tx, id, companyId);
    const snap = await readCloseSnapshot(tx, current.jobCardId);
    const alreadyCredited = current.creditedQty ?? 0;
    const reason = closeBlockedReason({
      status: current.status,
      jcCodeText: current.jcCodeText,
      jcComputedStatus: (snap.computedStatus ??
        current.jcComputedStatus) as ProductionOrderListItem['jcComputedStatus'],
      jcFinishedQty: snap.finishedQty,
      jcSettledWithLosses: snap.settled,
      creditedQty: alreadyCredited,
    });
    if (reason) throw new ValidationError(reason);

    // available = finished so far − already credited. Capped live off the JC's
    // output, NEVER the plan qty, so a close can never credit more than made.
    const available = Math.max(0, snap.finishedQty - alreadyCredited);
    const st = snap.computedStatus ?? current.jcComputedStatus ?? 'no_ops';
    const jcDone = st === 'complete' || st === 'closed' || snap.settled;

    let creditNow: number;
    if (input.finish) {
      // Close short: finish the order now. Only when the JC is truly done —
      // otherwise pieces still to come would be wrongly written off as lost.
      if (!jcDone) {
        throw new ValidationError(
          `Cannot Finish Short ${current.code} — JC No. ${current.jcCodeText} is not Completed yet.`,
        );
      }
      // Finish credits ALL finished pieces now; only the never-made remainder is
      // written off as lost. A supplied qty is ignored on finish so good pieces
      // can never be silently marked lost (review finding).
      creditNow = available;
    } else {
      // Ordinary partial close: credit finished pieces now, leave the rest open.
      // Does NOT require the JC to be complete.
      if (available <= 0) {
        throw new ValidationError(
          `All ${snap.finishedQty} Completed pieces on JC No. ${current.jcCodeText} are already closed.`,
        );
      }
      creditNow = input.qty === undefined ? available : input.qty;
    }
    if (creditNow > available) {
      throw new ValidationError(
        `Close Qty (${creditNow}) cannot be more than Pending (${available}).`,
      );
    }

    // Filled in by the automatic booking below, when there was one to make.
    let autoReserved: { qty: number; soCodeText: string; lineNo: number } | null = null;

    const newCredited = alreadyCredited + creditNow;
    const finalStatus: 'partially_closed' | 'closed' =
      input.finish || newCredited >= current.orderQty ? 'closed' : 'partially_closed';
    const lostQty: number | null = input.finish
      ? Math.max(0, current.orderQty - newCredited)
      : null;

    // Fully closing also closes the Job Card; a partial close leaves both open.
    if (finalStatus === 'closed') await assertNoQcHoldsOnOrder(tx, companyId, current, 'closed');

    // A unique store-ledger ref per close: the PO code + the close sequence.
    const priorCloses =
      (
        (await tx.execute(sql`
          SELECT COUNT(*)::int AS n FROM public.production_order_closes
          WHERE production_order_id = ${id}::uuid AND deleted_at IS NULL
        `)) as unknown as Array<{ n: number }>
      )[0]?.n ?? 0;
    const seq = priorCloses + 1;

    if (creditNow > 0) {
      // Drawing Rev Phase C — the pieces are ABC/<rev> of the Job Card that
      // made them (fallback: the order's own Rev; old rows: blank bucket).
      const revRows = (await tx.execute(sql`
        SELECT COALESCE(jc.item_revision_id, po.item_revision_id) AS rev
          FROM public.production_orders po
          LEFT JOIN public.job_cards jc ON jc.id = po.job_card_id
         WHERE po.id = ${id}::uuid
      `)) as unknown as Array<{ rev: string | null }>;
      const closeRevId = revRows[0]?.rev ?? null;
      const storeTxnId = await writeCloseStockTxn(tx, {
        companyId,
        itemId: current.itemId,
        txnType: 'in',
        qty: creditNow,
        sourceRef: `${current.code}#${seq}`,
        remarks: `Production Order ${current.code} close #${seq} — JC ${current.jcCodeText} closed ${creditNow} (${newCredited} of ${current.orderQty})`,
        userId: user.id,
        itemRevisionId: closeRevId,
      });
      const closeRows = await tx
        .insert(productionOrderCloses)
        .values({
          companyId,
          productionOrderId: id,
          qty: creditNow,
          isReversal: false,
          lostQty: input.finish ? lostQty : null,
          storeTxnId,
          remarks: input.remarks ?? null,
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: productionOrderCloses.id });

      // ADR-180 §D — book the pieces just credited to the order that ordered
      // them. Same transaction as the close and the stock credit: the three
      // either all happen or none do. A close-short that credits nothing never
      // reaches here, and a reversal has its own path.
      autoReserved = await autoReserveClosedStock(
        tx,
        {
          companyId,
          planId: current.planId,
          itemId: current.itemId,
          productionOrderId: id,
          jobCardId: current.jobCardId,
          productionOrderCloseId: closeRows[0]!.id,
          qty: creditNow,
          itemRevisionId: closeRevId,
        },
        user,
      );
    }

    const now = new Date();
    const lockedStatus = locked[0].status;
    const writeOrder = async (): Promise<void> => {
      // §20.2 — conditional on the status read under the lock above; 0 rows
      // means it moved underneath us, so refuse rather than overwrite.
      const written = await tx
        .update(productionOrders)
        .set({
          status: finalStatus,
          creditedQty: newCredited,
          ...(input.finish ? { lostQty } : {}),
          ...(finalStatus === 'closed' ? { closedAt: now, closedBy: user.id } : {}),
          // Close remarks live ONLY on the close ledger row (productionOrderCloses
          // above) — never overwrite the order's own planner Remarks.
          updatedAt: now,
          updatedBy: user.id,
        })
        .where(and(eq(productionOrders.id, id), eq(productionOrders.status, lockedStatus)))
        .returning({ id: productionOrders.id });
      if (written.length === 0) throw statusChangedError(current.code);
    };
    // ADR-184 — once the order is 'closed' it covers only what it credited, so
    // a finish-close with losses gives the lost pieces back to the plan's
    // Pending; re-open the plan for them exactly as short close does. A
    // partial close leaves the order covering its full qty — no plan change.
    let planShift: PlanPendingShift | null = null;
    if (finalStatus === 'closed') {
      planShift = await shiftPlanPending(
        tx,
        { planId: current.planId, companyId, poCode: current.code, how: 'finish-close', user },
        writeOrder,
      );
    } else {
      await writeOrder();
    }

    // Close the JC only when the ORDER is fully closed; a partial close leaves
    // it open. One already closed (by the sales cascade) keeps its close time.
    if (finalStatus === 'closed' && current.jcClosedAt === null) {
      await tx
        .update(jobCards)
        .set({ closedAt: now, updatedBy: user.id })
        .where(and(eq(jobCards.id, current.jobCardId), isNull(jobCards.closedAt)));
    }

    await emitActivityLog(
      tx,
      {
        // ADR-197 — CLOSE (qty credited) / CLOSE_SHORT (Finish Short: qty
        // credited now, the rest recorded as lost, reason required).
        action: input.finish ? ActivityAction.CloseShort : ActivityAction.Close,
        entity: 'ProductionOrder',
        entityId: id,
        qty: creditNow,
        reason: input.finish ? closeRemarks : null,
        changes: [
          {
            field: 'creditedQty',
            label: 'Stock Received',
            before: alreadyCredited,
            after: newCredited,
          },
          ...(input.finish
            ? [{ field: 'lostQty', label: 'Lost Qty', before: null, after: lostQty ?? 0 }]
            : []),
        ],
        detail: input.finish
          ? `${current.code} Finish Short — JC ${current.jcCodeText} closed ${creditNow} (${newCredited} of ${current.orderQty}), ${lostQty ?? 0} lost` +
            (planShift && planShift.pendingAfter !== planShift.pendingBefore
              ? `; returned ${planShift.pendingAfter - planShift.pendingBefore} to plan ${planShift.planCode} (Pending ${planShift.pendingBefore} → ${planShift.pendingAfter})`
              : '')
          : `${current.code} ${finalStatus === 'closed' ? 'Closed' : 'Partly Closed'} — JC ${current.jcCodeText} closed ${creditNow} (${newCredited} of ${current.orderQty})` +
            (closeRemarks ? `. Remarks: ${closeRemarks}` : ''),
        refId: current.code,
      },
      companyId,
      user,
    );

    if (autoReserved) {
      await emitActivityLog(
        tx,
        {
          action: 'UPDATE',
          entity: 'Reservation',
          detail:
            `${autoReserved.soCodeText} L${autoReserved.lineNo} — ${autoReserved.qty} reserved ` +
            `automatically from ${current.code} close #${seq} (stock stays on the shelf)`,
          refId: autoReserved.soCodeText,
        },
        companyId,
        user,
      );
    }

    return readDetailInTx(tx, id, companyId);
  });
}

// ─── Reverse one close: compensating stock-out + ledger row (ADR-179) ──────

export async function reverseProductionOrderClose(
  id: string,
  input: ReverseProductionOrderCloseInput,
  user: AuthContext,
): Promise<ProductionOrderDetail> {
  await requireFormAccess(user, 'prodorder_create', 'edit');
  const companyId = requireCompany(user);
  // ADR-197 — REVERSE is reason-required. `remarks` is optional in the frozen
  // shared schema; the ledger's Reverse box now requires it and so does this.
  const reverseReason = input.remarks?.trim() || null;
  if (!reverseReason) {
    throw new ValidationError('Give a reason for reversing this close.');
  }

  return withUserContext(user, async (tx) => {
    // Lock the PO so the reversal and its status recompute are atomic against a
    // concurrent close.
    const locked = await tx
      .select({
        id: productionOrders.id,
        status: productionOrders.status,
        creditedQty: productionOrders.creditedQty,
        orderQty: productionOrders.orderQty,
        itemId: productionOrders.itemId,
        code: productionOrders.code,
        jcCodeText: productionOrders.jcCodeText,
        jobCardId: productionOrders.jobCardId,
        planId: productionOrders.planId,
        planCodeText: productionOrders.planCodeText,
      })
      .from(productionOrders)
      .where(
        and(
          eq(productionOrders.id, id),
          eq(productionOrders.companyId, companyId),
          isNull(productionOrders.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    const po = locked[0];
    if (!po) throw new NotFoundError('Production Order not found. Refresh the page.');
    // ADR-235 — no reversal while a Cancel Request waits on the order.
    await assertNoPendingCancel(tx, 'production_order', id);
    // ADR-182 — nothing may be undone on a stopped order either: its credited
    // pieces stay credited exactly as they were when it was short closed.
    await assertProductionOrderNotShortClosed(tx, po.jobCardId);

    // ADR-233 — the history's header-built rows (a Short Close, a Finish Short
    // that put nothing into stock) carry the ORDER's id. They have no stock
    // entry to undo, so say so instead of a bare "not found".
    if (input.closeId === id) {
      throw new ValidationError(
        `That ${po.code} history entry put nothing into stock, so there is nothing to reverse.`,
      );
    }

    // The close row being reversed must belong to this PO, be a real close (not
    // itself a reversal) and not already reversed.
    const closeRows = await tx
      .select({
        id: productionOrderCloses.id,
        qty: productionOrderCloses.qty,
        isReversal: productionOrderCloses.isReversal,
        storeTxnId: productionOrderCloses.storeTxnId,
      })
      .from(productionOrderCloses)
      .where(
        and(
          eq(productionOrderCloses.id, input.closeId),
          eq(productionOrderCloses.productionOrderId, id),
          eq(productionOrderCloses.companyId, companyId),
          isNull(productionOrderCloses.deletedAt),
        ),
      )
      .limit(1);
    const close = closeRows[0];
    if (!close) throw new NotFoundError('That close entry was not found. Refresh the page.');
    if (close.isReversal) throw new ValidationError('That entry is itself a reversal.');
    const priorReversal = await tx
      .select({ id: productionOrderCloses.id })
      .from(productionOrderCloses)
      .where(
        and(
          eq(productionOrderCloses.reversesCloseId, close.id),
          isNull(productionOrderCloses.deletedAt),
        ),
      )
      .limit(1);
    if (priorReversal[0]) throw new ValidationError('This close has already been reversed.');

    // ADR-184 — a 'closed' order covers only what it credited, so its lost
    // pieces went back to the plan's Pending and may already sit on a remake
    // order. Reversing re-opens this order to its FULL Order Qty; refuse when
    // that would cover the plan past its Plan Qty (the same plan lock
    // createProductionOrder takes, so the two cannot interleave).
    if (po.status === 'closed' && po.planId) {
      const planRows = await tx
        .select({ planQty: plans.planQty })
        .from(plans)
        .where(
          and(eq(plans.id, po.planId), eq(plans.companyId, companyId), isNull(plans.deletedAt)),
        )
        .limit(1)
        .for('update');
      const planQty = Number(planRows[0]?.planQty ?? 0);
      const { coveredQty, orderCodes } = await readPlanOrderCoverage(tx, po.planId);
      const coveredAfter = coveredQty - (po.creditedQty ?? 0) + po.orderQty;
      if (coveredAfter > planQty) {
        const others = orderCodes.filter((c) => c !== po.code);
        throw new ConflictError(
          `Cannot reverse — ${po.code} would re-open for its full ${po.orderQty} and cover plan ${po.planCodeText ?? ''} ${coveredAfter} of ${planQty}. ` +
            `Its lost pieces are already on ${others.length ? others.join(', ') : 'another order'}; short close that order first.`,
        );
      }
    }

    // ADR-180 §D — the automatic booking this close created goes back first.
    // Its pieces are about to leave stock again, so the order must stop holding
    // them; if any have already shipped this refuses and names the dispatch
    // rather than quietly un-booking goods that are on a lorry.
    const unbooked = await releaseReservationForClose(
      tx,
      {
        companyId,
        productionOrderCloseId: close.id,
        reason: 'production close reversed',
      },
      user,
    );

    // Guard: the pieces must still be on hand — a reversal that would drive
    // stock negative means they were already dispatched.
    await tx.execute(sql`SELECT 1 FROM public.items WHERE id = ${po.itemId}::uuid FOR UPDATE`);
    const onHandRows = (await tx.execute(sql`
      SELECT COALESCE(on_hand_qty, 0)::float8 AS on_hand
      FROM public.v_item_stock
      WHERE company_id = ${companyId}::uuid AND item_id = ${po.itemId}::uuid
    `)) as unknown as Array<{ on_hand: number }>;
    const onHand = Number(onHandRows[0]?.on_hand ?? 0);
    if (onHand < close.qty) {
      throw new ConflictError(
        `Cannot reverse ${close.qty} — only ${onHand} on hand for ${po.code}. Those pieces have already been dispatched; reverse the dispatch first.`,
      );
    }

    // A unique store-ledger ref per reversal (the ledger row count gives the
    // sequence), so two reversals of one PO never share a sourceRef.
    const ledgerCount =
      (
        (await tx.execute(sql`
          SELECT COUNT(*)::int AS n FROM public.production_order_closes
          WHERE production_order_id = ${id}::uuid AND deleted_at IS NULL
        `)) as unknown as Array<{ n: number }>
      )[0]?.n ?? 0;
    // Drawing Rev Phase C — take the pieces back out of the SAME bucket the
    // close credited (its own ledger row; a pre-0233 close = blank bucket).
    const creditRev = close.storeTxnId
      ? ((
          (await tx.execute(sql`
            SELECT item_revision_id AS rev FROM public.store_transactions
             WHERE id = ${close.storeTxnId}::uuid
          `)) as unknown as Array<{ rev: string | null }>
        )[0]?.rev ?? null)
      : null;
    const storeTxnId = await writeCloseStockTxn(tx, {
      companyId,
      itemId: po.itemId,
      txnType: 'out',
      qty: close.qty,
      sourceRef: `${po.code}#rev${ledgerCount + 1}`,
      remarks: `Production Order ${po.code} — reversed close of ${close.qty}`,
      userId: user.id,
      itemRevisionId: creditRev,
    });
    await tx.insert(productionOrderCloses).values({
      companyId,
      productionOrderId: id,
      qty: close.qty,
      isReversal: true,
      reversesCloseId: close.id,
      storeTxnId,
      remarks: input.remarks ?? null,
      createdBy: user.id,
      updatedBy: user.id,
    });

    const newCredited = Math.max(0, (po.creditedQty ?? 0) - close.qty);
    // A reversal re-opens the order: it can never leave it 'closed' with fewer
    // pieces credited than ordered.
    const finalStatus: 'open' | 'partially_closed' | 'closed' =
      newCredited <= 0 ? 'open' : newCredited >= po.orderQty ? 'closed' : 'partially_closed';
    const now = new Date();
    const writeReversal = async (): Promise<void> => {
      // §20.2 — conditional on the status read under the lock above.
      const written = await tx
        .update(productionOrders)
        .set({
          status: finalStatus,
          creditedQty: newCredited,
          // Re-opening clears any short-close loss + close stamps.
          ...(finalStatus === 'closed' ? {} : { lostQty: null, closedAt: null, closedBy: null }),
          updatedAt: now,
          updatedBy: user.id,
        })
        .where(and(eq(productionOrders.id, id), eq(productionOrders.status, po.status)))
        .returning({ id: productionOrders.id });
      if (written.length === 0) throw statusChangedError(po.code);
    };
    // ADR-184 — a reversal can move the plan's Pending both ways (a 'closed'
    // order covering only its credit goes back to its full Order Qty), so the
    // plan's stored status is re-stamped by the same helper the closes use.
    if (po.planId) {
      await shiftPlanPending(
        tx,
        { planId: po.planId, companyId, poCode: po.code, how: 'close reversal', user },
        writeReversal,
      );
    } else {
      await writeReversal();
    }

    // A reversal that re-opens the order must also re-open its Job Card — the
    // original full close stamped jobCards.closedAt, and leaving the JC closed
    // while the PO is open is an inconsistent state (review finding).
    if (finalStatus !== 'closed') {
      await tx
        .update(jobCards)
        .set({ closedAt: null, updatedBy: user.id })
        .where(eq(jobCards.id, po.jobCardId));
    }

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Reverse,
        entity: 'ProductionOrder',
        entityId: id,
        qty: -close.qty,
        reason: reverseReason,
        changes: [
          {
            field: 'creditedQty',
            label: 'Stock Received',
            before: po.creditedQty ?? 0,
            after: newCredited,
          },
        ],
        detail:
          `${po.code} — reversed close of ${close.qty} (Stock Received now ${newCredited} of ${po.orderQty})` +
          (unbooked > 0 ? `, ${unbooked} reservation released` : ''),
        refId: po.code,
      },
      companyId,
      user,
    );

    return readDetailInTx(tx, id, companyId);
  });
}

// ─── Plan Pending shift on a stop (ADR-184) ───────────────────────────────

/** What a stop did to the order's plan, read off the data itself. */
interface PlanPendingShift {
  planCode: string;
  pendingBefore: number;
  pendingAfter: number;
  reopened: boolean;
}

/**
 * ADR-184 — run `write` (the production_orders update that stops or finishes
 * an order) between two reads of the plan's Pending, under the plan's row
 * lock — the SAME lock `createProductionOrder` takes, so a create running at
 * this moment either sees the order still covering its full qty or waits and
 * re-reads the freed Pending. Never both.
 *
 * When the new Pending is > 0 the plan goes back to 'planned' (the one status
 * Create accepts) if it was 'jc_created' — otherwise the freed qty would show
 * as Pending everywhere yet be un-orderable. Nothing else about the plan
 * changes: a cancelled plan stays cancelled. The re-open is logged against the
 * plan with the true before → after figures.
 *
 * Returns null (after still running `write`) when the plan row is gone.
 */
export async function shiftPlanPending(
  tx: DbTransaction,
  args: {
    planId: string;
    companyId: string;
    poCode: string;
    /** "short close" / "finish-close" — wording for the Plan log line. */
    how: string;
    user: AuthContext;
  },
  write: () => Promise<void>,
): Promise<PlanPendingShift | null> {
  const { planId, companyId, poCode, how, user } = args;
  const planRows = await tx
    .select({
      id: plans.id,
      code: plans.code,
      planQty: plans.planQty,
      planStatus: plans.planStatus,
    })
    .from(plans)
    .where(and(eq(plans.id, planId), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
    .limit(1)
    .for('update');
  const plan = planRows[0];
  if (!plan) {
    await write();
    return null;
  }
  const before = planCoverage(plan.planQty, (await readPlanOrderCoverage(tx, plan.id)).coveredQty);
  await write();
  const after = planCoverage(plan.planQty, (await readPlanOrderCoverage(tx, plan.id)).coveredQty);

  let reopened = false;
  if (after.pendingQty > 0 && plan.planStatus === 'jc_created') {
    await tx
      .update(plans)
      .set({ planStatus: 'planned' as const, updatedAt: new Date(), updatedBy: user.id })
      .where(eq(plans.id, plan.id));
    reopened = true;
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'Plan',
        entityId: plan.id,
        changes: [
          {
            field: 'pendingQty',
            label: 'Pending',
            before: before.pendingQty,
            after: after.pendingQty,
          },
          {
            field: 'planStatus',
            label: 'Plan Status',
            before: labelOf(PLAN_STATUS_LABEL, 'jc_created'),
            after: labelOf(PLAN_STATUS_LABEL, 'planned'),
          },
        ],
        detail:
          `${plan.code} re-opened by ${how} of ${poCode}: ` +
          `Pending ${before.pendingQty} → ${after.pendingQty}`,
        refId: plan.code,
      },
      companyId,
      user,
    );
  }
  // The reverse direction (a close reversal puts an order back to its full
  // Order Qty): Pending back to 0 on a plan still marked 'planned' → re-stamp
  // 'jc_created', exactly what createProductionOrder writes when a plan
  // becomes fully covered.
  if (after.pendingQty === 0 && before.pendingQty > 0 && plan.planStatus === 'planned') {
    await tx
      .update(plans)
      .set({ planStatus: 'jc_created' as const, updatedAt: new Date(), updatedBy: user.id })
      .where(eq(plans.id, plan.id));
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'Plan',
        entityId: plan.id,
        changes: [
          {
            field: 'pendingQty',
            label: 'Pending',
            before: before.pendingQty,
            after: after.pendingQty,
          },
          {
            field: 'planStatus',
            label: 'Plan Status',
            before: labelOf(PLAN_STATUS_LABEL, 'planned'),
            after: labelOf(PLAN_STATUS_LABEL, 'jc_created'),
          },
        ],
        detail:
          `${plan.code} fully covered again by ${how} of ${poCode}: ` +
          `Pending ${before.pendingQty} → ${after.pendingQty}`,
        refId: plan.code,
      },
      companyId,
      user,
    );
  }
  return {
    planCode: plan.code,
    pendingBefore: before.pendingQty,
    pendingAfter: after.pendingQty,
    reopened,
  };
}

/**
 * ADR-184 — a Job Card and every rework / repair descendant under it
 * (`parent_job_card_id` walked DOWN, depth ≤ 10, soft-deleted rows ignored),
 * as a CTE named `jc_tree` (id, depth). The mirror of jobCardOrderChainCte
 * (lib/production-order-link.ts), which walks UP.
 */
function jobCardDescendantsCte(rootJobCardId: string): SQL {
  return sql`
    WITH RECURSIVE jc_tree AS (
      SELECT jc.id, 0 AS depth
      FROM public.job_cards jc
      WHERE jc.id = ${rootJobCardId}::uuid
        AND jc.deleted_at IS NULL
      UNION ALL
      SELECT c.id, t.depth + 1
      FROM jc_tree t
      JOIN public.job_cards c ON c.parent_job_card_id = t.id
      WHERE c.deleted_at IS NULL
        AND t.depth < ${PRODUCTION_ORDER_LINK_MAX_DEPTH}
    )`;
}

/** ADR-340 — refuse to end an order while pieces on its Job Card (or a rework /
 *  repair card under it) are on QC Hold. Locks the ops placing a hold locks, so
 *  a hold saved in the same second is either seen here or refused there. */
async function assertNoQcHoldsOnOrder(
  tx: DbTransaction,
  companyId: string,
  po: { code: string; jobCardId: string },
  verb: string,
): Promise<void> {
  const ops = (await tx.execute(sql`
    ${jobCardDescendantsCte(po.jobCardId)}
    SELECT o.job_card_id AS "jobCardId" FROM public.jc_ops o
     WHERE o.job_card_id IN (SELECT jc_tree.id FROM jc_tree)
       AND o.company_id = ${companyId}::uuid AND o.deleted_at IS NULL
     ORDER BY o.id
       FOR UPDATE OF o
  `)) as unknown as Array<{ jobCardId: string }>;
  const jobCardIds = [...new Set(ops.map((o) => o.jobCardId))];
  await assertNoOpenQcHolds(tx, companyId, { jobCardIds }, `${po.code} cannot be ${verb}`);
}

/** ADR-184 — the short-close reason must say something. The shared zod schema
 *  only asks for a non-blank string (frozen contract), so the rule lives here:
 *  at least 10 characters after trim, and at least one letter (".........." or
 *  "1234567890" is not a reason). */
const SHORT_CLOSE_REASON_MIN = 10;
export function shortCloseReasonError(reason: string): string | null {
  const r = reason.trim();
  if (r.length < SHORT_CLOSE_REASON_MIN || !/\p{L}/u.test(r)) {
    return 'Give a real reason for the short close (at least 10 characters)';
  }
  return null;
}

// ─── Short close: stop the order at ANY stage (ADR-182, ADR-184) ──────────

/**
 * Stop a Production Order dead. NOT ADR-179's "close short", which finishes a
 * COMPLETE Job Card and writes off its losses — this is the abandon button, and
 * it is allowed from any stage.
 *
 * What it does (ADR-184 made the figures true):
 *   - records who stopped it, when and why (the DB CHECK makes all three
 *     mandatory; the service also refuses a reason under 10 characters or
 *     with no letters);
 *   - stores lost_qty = the pieces actually LOST on the order's Job Card
 *     (lossSql over the order's own card — see the note below), capped at
 *     order qty − credited. Pieces that were never made are NOT lost: they go
 *     back to the plan's Pending through the Covered rule;
 *   - gives the un-delivered qty back to the plan: a short-closed order covers
 *     only what it credited (lib/plan-order-coverage.ts). Credited 15 of 20 →
 *     5 go back, not 20;
 *   - puts the plan BACK to 'planned' whenever that leaves Pending > 0
 *     (shiftPlanPending), logging the re-open against the plan;
 *   - closes the order's Job Card AND every rework / repair descendant still
 *     open (closed_at = now). Nothing re-opens a short-closed order, so this
 *     is final — before ADR-184 the cards stayed open forever.
 *
 * What it deliberately does NOT do: touch the close ledger or the stock it
 * credited. Pieces that were really made and credited stay credited.
 *
 * Loss is summed over the ROOT card only, on purpose. A piece scrapped (or
 * made fresh) on a rework child is climbed up to every ancestor's rework NC
 * as failed_qty (nc-register/recovery.ts climbRecoveryToAncestors), which
 * lossSql already counts on the root; adding the child's own scrap NC too
 * would count the same piece twice.
 *
 * It refuses `short_closed` itself, and (ADR-233, gap G9) a `closed` order
 * whose Stock Received already equals its Order Qty — nothing is short there.
 * A `closed` order ended by Finish Short (Stock Received < Order Qty) CAN
 * still be short closed; its Covered is already its Stock Received, so
 * nothing goes back, and the loss its Finish Short recorded is kept.
 */
export async function shortCloseProductionOrder(
  id: string,
  input: ShortCloseProductionOrderInput,
  user: AuthContext,
): Promise<ProductionOrderDetail> {
  // ADR-231 — closing moves the order to its next step: Advance, not Edit.
  await requireFormAccess(user, 'prodorder_create', 'advance');
  const companyId = requireCompany(user);

  const reason = input.reason.trim();
  const reasonError = shortCloseReasonError(reason);
  if (reasonError) throw new ValidationError(reasonError);

  return withUserContext(user, async (tx) => {
    await shortCloseProductionOrderTx(tx, id, reason, user, companyId);
    return readDetailInTx(tx, id, companyId);
  });
}

/** The in-transaction body of shortCloseProductionOrder — THE one writer of a
 *  short close (§20.1). Also called by ECR implement (ADR-291) to stop an
 *  untouched order whose every piece moves to the new Drawing Rev. The caller
 *  has checked the rights and the reason. */
export async function shortCloseProductionOrderTx(
  tx: DbTransaction,
  id: string,
  reason: string,
  user: AuthContext,
  companyId: string,
): Promise<void> {
  // Lock the order so a short close and a concurrent close cannot both win.
  const locked = await tx
    .select({
      id: productionOrders.id,
      code: productionOrders.code,
      status: productionOrders.status,
      orderQty: productionOrders.orderQty,
      creditedQty: productionOrders.creditedQty,
      lostQty: productionOrders.lostQty,
      jobCardId: productionOrders.jobCardId,
      jcCodeText: productionOrders.jcCodeText,
      planId: productionOrders.planId,
      planCodeText: productionOrders.planCodeText,
    })
    .from(productionOrders)
    .where(
      and(
        eq(productionOrders.id, id),
        eq(productionOrders.companyId, companyId),
        isNull(productionOrders.deletedAt),
      ),
    )
    .limit(1)
    .for('update');
  const po = locked[0];
  if (!po) throw new NotFoundError('Production Order not found. Refresh the page.');
  // ADR-235 — no short close while a Cancel Request waits on the order.
  await assertNoPendingCancel(tx, 'production_order', id);
  if (po.status === 'short_closed') {
    throw new ConflictError(`Production Order ${po.code} is already short closed`);
  }

  const credited = po.creditedQty ?? 0;
  // ADR-233 (G9) — a fully received order has nothing short to stop.
  if (po.status === 'closed' && credited >= po.orderQty) {
    throw new ConflictError(
      `${po.code} is fully received into stock (${credited} of ${po.orderQty}) — nothing is short.`,
    );
  }
  await assertNoQcHoldsOnOrder(tx, companyId, po, 'short closed');
  // Short Closed Qty before and after, by the shared rule (ADR-233).
  const shortBefore = productionOrderShortClosedQty({
    status: po.status as ProductionOrderStatus,
    orderQty: po.orderQty,
    creditedQty: po.creditedQty,
  });
  const shortAfter = productionOrderShortClosedQty({
    status: 'short_closed',
    orderQty: po.orderQty,
    creditedQty: po.creditedQty,
  });

  // ADR-184 review — finished pieces that were never credited would be
  // stranded for good: short close freezes the Job Card, caps dispatch at the
  // credited qty and gives the rest back to the plan as Pending, so a remake
  // would make them twice. Credit them first (an ordinary close), then stop.
  const finishedRows = (await tx.execute(sql`
    SELECT ${lastOpFinishedQtySql(sql`${po.jobCardId}::uuid`)} AS finished
  `)) as unknown as Array<{ finished: number | null }>;
  const finished = Math.max(0, Number(finishedRows[0]?.finished ?? 0));
  if (finished > credited) {
    throw new ConflictError(
      `${po.code}: ${finished - credited} finished piece(s) on ${po.jcCodeText ?? 'the Job Card'} are not yet received into stock ` +
        `(${finished} finished, ${credited} Stock Received). Close them first, then Short Close.`,
    );
  }

  const lossRows = (await tx.execute(sql`
    SELECT ROUND(${lossSql(sql`nc.job_card_id = ${po.jobCardId}::uuid`)})::int AS loss
  `)) as unknown as Array<{ loss: number | null }>;
  const ncLoss = Math.max(0, Number(lossRows[0]?.loss ?? 0));
  const lost =
    po.status === 'closed' && po.lostQty !== null
      ? po.lostQty
      : Math.min(ncLoss, Math.max(0, po.orderQty - credited));

  const now = new Date();
  const shift = await shiftPlanPending(
    tx,
    { planId: po.planId, companyId, poCode: po.code, how: 'short close', user },
    async () => {
      // §20.2 — conditional on the status read under the lock above.
      const written = await tx
        .update(productionOrders)
        .set({
          status: 'short_closed',
          shortClosedAt: now,
          shortClosedBy: user.id,
          shortCloseReason: reason,
          lostQty: lost,
          updatedAt: now,
          updatedBy: user.id,
        })
        .where(and(eq(productionOrders.id, id), eq(productionOrders.status, po.status)))
        .returning({ id: productionOrders.id });
      if (written.length === 0) throw statusChangedError(po.code);
    },
  );

  // plans.jc_id points at "the plan's Job Card" and is what the plan screen
  // links to. Re-point it at the newest LIVE order's card so it stops
  // opening the frozen one; if the stopped order was the only one, leave it
  // alone (the card still exists and is still the plan's history).
  if (shift) {
    const liveJc = (await tx.execute(sql`
      SELECT po.job_card_id AS job_card_id
      FROM public.production_orders po
      WHERE po.plan_id = ${po.planId}::uuid
        AND po.deleted_at IS NULL
        AND po.status <> 'short_closed'
      ORDER BY po.created_at DESC, po.code DESC
      LIMIT 1
    `)) as unknown as Array<{ job_card_id: string | null }>;
    const newJcId = liveJc[0]?.job_card_id ?? null;
    if (newJcId) {
      await tx
        .update(plans)
        .set({ jcId: newJcId, updatedAt: now, updatedBy: user.id })
        .where(and(eq(plans.id, po.planId), eq(plans.jcId, po.jobCardId)));
    }
  }

  // ADR-184 — the order is final, so its card and every rework / repair
  // descendant still open is closed now. One already closed keeps its time.
  const closedJcs = (await tx.execute(sql`
    ${jobCardDescendantsCte(po.jobCardId)}
    UPDATE public.job_cards j
       SET closed_at = ${now.toISOString()}::timestamptz,
           updated_at = ${now.toISOString()}::timestamptz,
           updated_by = ${user.id}::uuid
     WHERE j.id IN (SELECT jc_tree.id FROM jc_tree)
       AND j.company_id = ${companyId}::uuid
       AND j.closed_at IS NULL
    RETURNING j.code
  `)) as unknown as Array<{ code: string }>;

  const planCode = shift?.planCode ?? po.planCodeText;
  // "returned" is read off the data (Pending after − before), so the log can
  // never disagree with what the plan now shows.
  const returned = shift ? shift.pendingAfter - shift.pendingBefore : 0;
  await emitActivityLog(
    tx,
    {
      action: ActivityAction.CloseShort,
      entity: 'ProductionOrder',
      entityId: id,
      qty: lost,
      reason,
      changes: [
        {
          field: 'status',
          label: 'Production Order Status',
          before: labelOf(PRODUCTION_ORDER_STATUS_LABEL, po.status),
          after: PRODUCTION_ORDER_STATUS_LABEL.short_closed,
        },
        { field: 'lostQty', label: 'Lost Qty', before: po.lostQty ?? null, after: lost },
        // ADR-233 — the pieces this stop leaves short (Order − Stock Received).
        {
          field: 'shortClosedQty',
          label: 'Short Closed Qty',
          before: shortBefore,
          after: shortAfter,
        },
      ],
      detail:
        `${po.code} Short Closed — JC ${po.jcCodeText}: Stock Received ${credited} of ${po.orderQty}, ` +
        `Short Closed Qty ${shortAfter}, lost ${lost}, returned ${returned} to plan ${planCode}` +
        (shift ? ` (Pending ${shift.pendingBefore} → ${shift.pendingAfter})` : '') +
        (shift?.reopened ? ', plan re-opened for a new Production Order' : '') +
        (closedJcs.length > 0 ? `; closed JC ${closedJcs.map((r) => r.code).join(', ')}` : '') +
        `. Reason: ${reason}`,
      refId: po.code,
    },
    companyId,
    user,
  );
}
