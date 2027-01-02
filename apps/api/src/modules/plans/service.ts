// Plans service (PL-3 of Phase B Planning module per ADR-030).
//
// CRUD + status finalize for the new plans + plan_ops tables. Scope:
//   - list + get + create (in_planning only) + update + softDelete
//   - finalizePlan: in_planning → planned (lone forward transition shipped in PL-3)
//   - planning dashboard aggregate (KPI counts + recent plans table)
//
// Out of scope (deferred to PL-4):
//   - executePlan (planned → jc_created | pr_created with JC/PR creation)
//   - status updates beyond finalize
//   - default-ops auto-load from route_card
//
// Service-layer state-machine guards mirror the DB CHECK constraints from
// 0024_phase8_plans.sql. Both layers must agree; the service enforces friendly
// errors, the DB catches anything that slips through.

import { and, asc, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type {
  CreatePlanInput,
  CreatePlansBatchInput,
  CreatePlansBatchResult,
  CreateRouteCardOpInput,
  DefaultRouteOpsResponse,
  DocumentEditStagedResult,
  DocumentTraceability,
  ListPlansQuery,
  ListPlansResponse,
  Plan,
  PlanDetail,
  PlanOp,
  PlanOpInput,
  PlanOpsSource,
  PlanRequiredDoc,
  PlanningDashboardResponse,
  PlanStatus,
  ReleaseReservationInput,
  ReservationActionResult,
  ReserveStockInput,
  UpdatePlanInput,
} from '@innovic/shared';
import { ActivityAction, opSrNo, wholePieces, type ActivityChange } from '@innovic/shared';
import {
  bomMasters,
  items,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  machines,
  planOps,
  plans,
  productionOrders,
  purchaseRequests,
  routeCardOps,
  routeCards,
  salesOrderLines,
  salesOrders,
  soStockReservations,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import {
  canSeeFormPrice,
  hasFormAccess,
  primeAccess,
  requireAnyFormAccess,
  requireDeleteRight,
  requireFormAccess,
} from '../../lib/access';
import { ownDraftPlanRefusal } from './own-draft';
import { createdByNameSql } from '../../lib/created-by-sql';
import { readSf, sfOrderBy, sfWhere } from '../../lib/list-query';
import { newestFirst } from '../../lib/list-order';
import { polOf } from '../../lib/pol';
import { drawingRevOf } from '../../lib/drawing-rev';
import { planSfColumns } from './sf-columns';
import { resolveRmItem } from '../../lib/rm-item';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { lockDocSeries } from '../../lib/doc-series-lock';
import { assertUnchangedSinceOpened } from '../../lib/edit-conflict';
import { assertMakeItemHasRev } from '../../lib/drawing-rev-strict';
import { assertRevReleasedForWork } from '../../lib/item-revision';
import { loadRelatedItems } from '../../lib/related-items';
import {
  buildTimeline,
  itemSection,
  section,
  toIsoDate,
  type RelatedRow,
} from '../../lib/traceability';
import {
  createReservation,
  itemCodeFor,
  readStockPosition,
  readStockPositionLocked,
  readLineItemId,
  releaseFromLine,
} from '../../lib/stock-reservation';
import { DEFAULT_FINAL_QC_OP, needsDefaultQcOp } from '../../lib/jc-default-qc';
import { derivePlanStatus } from '../../lib/plan-derived-status';
import {
  soLineCoveredRaw,
  soLineIsEquipmentLineRaw,
  soLineOwnCoveredRaw,
} from '../../lib/so-line-coverage';
import {
  PLAN_ACTIVE_ORDER_COUNT_SQL,
  PLAN_COVERED_QTY_SQL,
  PLAN_HAS_ROUTE_CARD_SQL,
  PLAN_HAS_USABLE_ROUTE_CARD_SQL,
  PLAN_LATEST_ORDER_CODE_SQL,
  PLAN_LATEST_ORDER_ID_SQL,
  PLAN_LATEST_ORDER_STATUS_SQL,
  PLAN_OPEN_ORDER_COUNT_SQL,
  PLAN_PENDING_QTY_SQL,
  planDerivedStatusSql,
  readPlanOrderCoverage,
} from '../../lib/plan-order-coverage';
import { isRouteCardUsable } from '../../lib/route-card-usable';
import { readRouteCardForItemRev } from '../../lib/route-card-for-rev';
import { planQtyBelowCoveredError } from '../../lib/production-order-cap';
import { assertNoQcDirectlyAfterOutsource } from '../../lib/jc-osp-qc-rule';
import { labelOf, PLAN_STATUS_LABEL, PLAN_TYPE_LABEL } from '../../lib/status-labels';
import { emitActivityLog } from '../activity-log/service';
import { assertNoPendingCancel } from '../cancel-requests/pending-guard';
import { assertMlNodeCapOnEdit } from '../ml-plan/edit-cap';
import { assertLineFreeForPlan } from '../ml-plan/guards';
import { diffFields, softDeleteStamp, type DiffField } from '../../lib/audit-trail';
import { fmtDate } from '../../lib/format-date';
import { nextJcCode } from '../job-cards/service';
import { recordRouteCardOutcome } from '../job-cards/route-card-outcome';
import { saveRouteCardForItem } from '../route-cards/service';
import { nextSeriesCode } from '../op-entry/osp-cascade';
// T1 — the one "raw material on this item's Route Card" lookup, shared with
// the Route Card side's T2 backfill (modules/plans/rm-backfill.ts).
import {
  bomLineHasGrade,
  bomLineHasSize,
  readBomLineRawMaterial,
  readRouteCardRawMaterial,
  routeCardHasRmItem,
} from './rm-backfill';
import { assertSoAcceptsWork } from '../../lib/so-accepts-work';
import { assertJwLineOpenForWork, lockJwLine } from '../../lib/jw-line-state';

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

export const EDITABLE_STATUSES: readonly PlanStatus[] = ['in_planning', 'planned'];

// Placeholder vendor text stamped on an auto-raised OSP PR when the outsource op
// carries no vendor — the PR stays valid (needs vendorId OR vendorCodeText) and
// signals the buyer to pick a vendor at PO-conversion time.
const OSP_VENDOR_TBD = '(vendor TBD)';

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

/**
 * Next sequential plan code PLN-NNNN, scoped to the company. Only codes that
 * match the strict PLN-<digits> shape count toward the max, so any legacy
 * timestamp/random codes are ignored and the series stays clean.
 */
async function nextPlanCode(tx: DbTransaction, companyId: string): Promise<string> {
  // S2: queue behind any other save numbering this series (lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'plans');
  const rows = await tx
    .select({ code: plans.code })
    .from(plans)
    .where(eq(plans.companyId, companyId));
  let max = 0;
  for (const r of rows) {
    const m = /^PLN-(\d+)$/.exec(r.code ?? '');
    if (m) {
      const n = Number(m[1]);
      if (n > max) max = n;
    }
  }
  return `PLN-${String(max + 1).padStart(4, '0')}`;
}

/** Preview the next PLN-NNNN code for the create form (prefill before save). */
export async function getNextPlanCode(user: AuthContext): Promise<{ code: string }> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => ({ code: await nextPlanCode(tx, companyId) }));
}

function numericToString(v: number | null | undefined): string | null {
  return v == null ? null : v.toFixed(2);
}

function detail(plan: { code: string; planType: string; itemNameText: string | null }): string {
  return `${plan.code} — ${plan.itemNameText ?? labelOf(PLAN_TYPE_LABEL, plan.planType)}`;
}

// ─── Audit trail (ADR-197) ────────────────────────────────────────────────

const dateLabel = (v: unknown): string | null =>
  v == null || v === '' ? null : fmtDate(String(v));

/** The plan fields an Edit compares (screen labels of the Plan form / detail).
 *  Money (Unit Cost, Rate, OSP Cost) is deliberately NOT here: a Viewer who may
 *  not see prices can still open the History tab, so a cost change would leak
 *  through the before → after column. */
export function planEditFields(rmItemCodeById: Map<string, string>): readonly DiffField[] {
  return [
    { key: 'planDate', label: 'Plan Date', format: dateLabel },
    {
      key: 'planType',
      label: 'Plan Type',
      format: (v) => (v == null ? null : labelOf(PLAN_TYPE_LABEL, String(v))),
    },
    { key: 'orderQty', label: 'Order Qty' },
    { key: 'planQty', label: 'Plan Qty' },
    { key: 'plannedStartDate', label: 'Planned Start Date', format: dateLabel },
    { key: 'plannedEndDate', label: 'Planned End Date', format: dateLabel },
    { key: 'customerDispatchDate', label: 'Customer Dispatch Date', format: dateLabel },
    { key: 'rawMaterialGradeText', label: 'RM Grade' },
    { key: 'rawMaterialSizeText', label: 'RM Size' },
    {
      key: 'rawMaterialItemId',
      label: 'RM Item',
      format: (v) => (v == null ? null : (rmItemCodeById.get(String(v)) ?? String(v))),
    },
    { key: 'rmQtyPerPiece', label: 'RM Qty per piece' },
    { key: 'dpVendorCodeText', label: 'Vendor' },
    { key: 'dpRemarks', label: 'Buy Remarks' },
    { key: 'foVendorCodeText', label: 'JW Vendor' },
    { key: 'foProcess', label: 'Process' },
    { key: 'foMaterialSrc', label: 'Material Source' },
    { key: 'foDeliveryDate', label: 'Due Date', format: dateLabel },
    { key: 'foCostCenter', label: 'Cost Centre' },
    { key: 'foRemarks', label: 'Outsource Remarks' },
    {
      key: 'requiredDocs',
      label: 'Required Documents',
      // [{ name, mandatory }] → "Material cert (mandatory), Dim report"
      format: (v) =>
        Array.isArray(v) && v.length > 0
          ? (v as PlanRequiredDoc[])
              .map((d) => (d.mandatory ? `${d.name} (mandatory)` : d.name))
              .join(', ')
          : null,
    },
    { key: 'remarks', label: 'Plan Remarks' },
  ];
}

/** "10 Turning, 20 Milling" — the op list as one readable value, so an ops
 *  replace shows as a single Operations before → after entry. */
function opsSummary(ops: ReadonlyArray<{ opSeq: number; operation: string }>): string | null {
  if (ops.length === 0) return null;
  return [...ops]
    .sort((a, b) => a.opSeq - b.opSeq)
    .map((o) => `${opSrNo(o.opSeq)} ${o.operation}`)
    .join(', ');
}

function planStatusChange(before: PlanStatus, after: PlanStatus): ActivityChange {
  return {
    field: 'planStatus',
    label: 'Status',
    before: labelOf(PLAN_STATUS_LABEL, before),
    after: labelOf(PLAN_STATUS_LABEL, after),
  };
}

/** Execute touched up to three documents: the plan (status moved on), the Job
 *  Card it built and the PR(s) it raised. One row per document (ADR-197). */
async function logPlanExecuted(
  tx: DbTransaction,
  plan: typeof plans.$inferSelect,
  out: {
    newStatus: PlanStatus;
    jc: { id: string; code: string } | null;
    prCodes: string[];
    summary: string;
  },
  user: AuthContext,
): Promise<void> {
  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Edit,
      entity: 'Plan',
      entityId: plan.id,
      refId: plan.code,
      qty: plan.planQty,
      changes: [planStatusChange(plan.planStatus, out.newStatus)],
      detail: out.summary,
    },
    plan.companyId,
    user,
  );
  if (out.jc) {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'JobCard',
        entityId: out.jc.id,
        refId: out.jc.code,
        qty: plan.planQty,
        detail: `${out.jc.code} from Plan ${plan.code}`,
      },
      plan.companyId,
      user,
    );
  }
  if (out.prCodes.length > 0) {
    const prs = await tx
      .select({ id: purchaseRequests.id, code: purchaseRequests.code, qty: purchaseRequests.qty })
      .from(purchaseRequests)
      .where(
        and(
          eq(purchaseRequests.companyId, plan.companyId),
          inArray(purchaseRequests.code, out.prCodes),
          isNull(purchaseRequests.deletedAt),
        ),
      );
    for (const pr of prs) {
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.Create,
          entity: 'PurchaseRequest',
          entityId: pr.id,
          refId: pr.code,
          qty: pr.qty,
          detail: `${pr.code} from Plan ${plan.code}`,
        },
        plan.companyId,
        user,
      );
    }
  }
}

/** The customer's drawing revision for whichever SO line a plan hangs on.
 *
 *  Cast to text on purpose. The contract types this as a string and the column
 *  is only text on a database that has had migration 0119; on one that has not,
 *  it is still the old integer and would arrive at the UI as a number wearing a
 *  string type. The cast is a no-op once 0119 is in.
 *
 *  Every use of it sits behind a LEFT JOIN on sales_order_lines AND one on
 *  job_work_order_lines (ADR-177: a JWSO plan reads the JW line's Rev), so a
 *  plan with neither line (ad-hoc) correctly reports null. It is never
 *  items.revision, which describes the item master and means something else. */
const SO_LINE_REVISION = sql<
  string | null
>`COALESCE(${drawingRevOf(plans.itemRevisionId)}, ${salesOrderLines.revision}::text, ${jobWorkOrderLines.revision}::text)`;

/** Drawing Rev the plan itself stores (plans.item_revision_id → item_revisions.rev).
 *  SO_LINE_REVISION above prefers it, so a split SO line whose plans sit at
 *  different revs shows each plan's own Rev; the line text is only the
 *  fallback for plans made before the register. */
const PLAN_DRAWING_REV_SQL = drawingRevOf(plans.itemRevisionId);

/** POL — the line number printed on the CUSTOMER's own purchase order, read off
 *  the same already-joined SO line as SO_LINE_REVISION above, else the JWSO
 *  line's (ADR-236; every use sits behind the same two LEFT JOINs). An ad-hoc
 *  plan is correctly null. Never sales_order_lines.line_no, which is OUR line
 *  number and a different fact entirely. */
const SO_LINE_CLIENT_PO_LINE_NO = polOf(
  salesOrderLines.clientPoLineNo,
  jobWorkOrderLines.clientPoLineNo,
);

// ─── Reads ────────────────────────────────────────────────────────────────

// ADR-170 — the live facts a route-card plan's derived status hangs on, as SQL
// so the list can FILTER on them (poPending / derivedStatus must cut before
// LIMIT, not after). The row mapper then calls derivePlanStatus() with the same
// facts, so the value shown and the value filtered on cannot disagree.
//
// ADR-182: production_orders is no longer JOINed here. A plan may now have
// several live orders, and a LEFT JOIN on plan_id would return one copy of the
// plan row per order. Every order fact is read as a correlated scalar instead
// (lib/plan-order-coverage.ts), so the list is one row per plan again.
//
// ADR-253 — the route-card facts come from ONE shared fragment
// (lib/plan-order-coverage.ts PLAN_ROUTE_CARD_USABLE_SQL): "has a live card"
// and "that card is approved" are both read off it, so a Pending Approval card
// shows 'route_card_approval_pending', never 'gen_production_order'.
const HAS_ROUTE_CARD_SQL = PLAN_HAS_ROUTE_CARD_SQL;
const ROUTE_CARD_USABLE_SQL = PLAN_HAS_USABLE_ROUTE_CARD_SQL;

const DERIVED_STATUS_SQL = planDerivedStatusSql();

/** ADR-193 phase 3a — the plan's raw-material item code, for display. A scalar
 *  so it cannot multiply the plan row; no deleted_at filter, so a plan keeps
 *  naming the item it was planned with. */
const PLAN_RM_ITEM_CODE_SQL = sql<string | null>`(
  SELECT rmi.code FROM public.items rmi
  WHERE rmi.id = ${plans.rawMaterialItemId} AND rmi.company_id = ${plans.companyId}
)`;

/** ADR-225 phase 4 — the plan sits on a Multi-Level Plan row that has live
 *  child rows (a sub-assembly or the top assembly). Mirrors
 *  lib/ml-assembly.ts planIsMlAssembly (that file exports a function, not a
 *  fragment) as one scalar EXISTS in the same select — no per-row query. */
const PLAN_ML_IS_ASSEMBLY_SQL = sql<boolean>`(
  ${plans.mlPlanNodeId} IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.ml_plan_nodes mlc
    WHERE mlc.parent_node_id = ${plans.mlPlanNodeId}
      AND mlc.company_id = ${plans.companyId}
      AND mlc.deleted_at IS NULL
  )
)`;

/** ADR-207 — the plan's SO's Internal SO No., read live through the SO line
 *  (never copied onto the plan). A scalar so it cannot multiply the row. */
const PLAN_SO_INTERNAL_NO_SQL = sql<string | null>`(
  SELECT so.internal_so_no FROM public.sales_order_lines psol
  JOIN public.sales_orders so ON so.id = psol.sales_order_id
  WHERE psol.id = ${plans.soLineId}
)`;

// ADR-185 — the status a plan's ROW shows (PLAN_EFFECTIVE_STATUSES): the
// derived status for a live route-card plan (production_complete spelled
// 'complete', like the stored word the tile uses), the stored status
// otherwise. The list filter AND the KPI tile counts both read this, so the
// tile a user clicks lists exactly the rows it counted.
const EFFECTIVE_STATUS_SQL = sql<string>`COALESCE(
  REPLACE((${DERIVED_STATUS_SQL})::text, 'production_complete', 'complete'),
  ${plans.planStatus}::text
)`;

// Sort & Filter (ADR-200) column whitelist — sf-columns.ts.
const PLAN_SF_COLUMNS = planSfColumns(EFFECTIVE_STATUS_SQL);

export async function listPlans(
  query: ListPlansQuery,
  user: AuthContext,
): Promise<ListPlansResponse> {
  const companyId = requireCompany(user);
  // Read before the transaction so a malformed `sf` is a 400 straight away.
  const sf = readSf(query.sf);

  return withUserContext(user, async (tx) => {
    const conditions = [eq(plans.companyId, companyId), isNull(plans.deletedAt)];
    if (query.status) conditions.push(sql`${EFFECTIVE_STATUS_SQL} = ${query.status}`);
    if (query.planType) conditions.push(eq(plans.planType, query.planType));
    if (query.soLineId) conditions.push(eq(plans.soLineId, query.soLineId));
    if (query.opsSource) conditions.push(eq(plans.opsSource, query.opsSource));
    // Derived-status filters (ADR-170). Evaluated in SQL against the same
    // joined facts the rows report, so paging stays exact.
    if (query.derivedStatus) conditions.push(sql`${DERIVED_STATUS_SQL} = ${query.derivedStatus}`);
    // Close Production Order picker — any plan with an OPEN order, whether
    // it reads In Production or Part Prod (owner 2026-11-03).
    // Read off the ONE derived-status rule so the picker and the badge agree.
    if (query.hasOpenOrder) {
      conditions.push(sql`${DERIVED_STATUS_SQL} IN ('in_production', 'partly_in_production')`);
    }
    if (query.poPending) {
      // ADR-182 — "still needs a Production Order" is no longer "has none at
      // all": a plan 20-covered of 50 still needs one for the other 30.
      conditions.push(
        sql`${plans.opsSource} = 'route_card' AND ${plans.planStatus} <> 'cancelled' AND ${PLAN_PENDING_QTY_SQL} > 0`,
      );
    }

    if (query.search) {
      const term = `%${query.search}%`;
      conditions.push(
        sql`(${plans.code} ILIKE ${term} OR ${plans.itemCodeText} ILIKE ${term} OR ${plans.itemNameText} ILIKE ${term} OR ${plans.soCodeText} ILIKE ${term}
          OR ${PLAN_SO_INTERNAL_NO_SQL} ILIKE ${term}
          OR EXISTS (SELECT 1 FROM public.production_orders po
                       WHERE po.plan_id = ${plans.id} AND po.deleted_at IS NULL
                         AND po.code ILIKE ${term})
          OR EXISTS (SELECT 1 FROM ${jobCards} jc WHERE jc.id = ${plans.jcId} AND jc.code ILIKE ${term})
          OR EXISTS (SELECT 1 FROM ${salesOrderLines} sol WHERE sol.id = ${plans.soLineId} AND sol.deleted_at IS NULL AND sol.client_po_line_no ILIKE ${term})
          -- ADR-236: SO POL else JWSO POL (the rule in lib/pol.ts) as two EXISTS —
          -- this predicate also runs on the count query, which has no line joins.
          -- A plan has one source, so OR finds the same rows as the COALESCE.
          OR EXISTS (SELECT 1 FROM public.job_work_order_lines sjwl WHERE sjwl.id = ${plans.jwLineId} AND sjwl.deleted_at IS NULL AND sjwl.client_po_line_no ILIKE ${term}))`,
      );
    }
    // Sort & Filter (ADR-200): the screen's column filters, on list AND count.
    const sfFrag = sfWhere(PLAN_SF_COLUMNS, sf);
    if (sf && sf.filters.length > 0) conditions.push(sql`TRUE ${sfFrag}`);

    const rows = await tx
      .select({
        plan: plans,
        itemCode: items.code,
        itemName: items.name,
        itemRevision: SO_LINE_REVISION,
        drawingRev: PLAN_DRAWING_REV_SQL,
        clientPoLineNo: SO_LINE_CLIENT_PO_LINE_NO,
        // The customer's wanted date: the SO line's Due Date, else the JWSO line's.
        lineDueDate: sql<
          string | null
        >`COALESCE(${salesOrderLines.dueDate}, ${jobWorkOrderLines.dueDate})::text`,
        // ADR-182 — the NEWEST live order of the plan, read as scalars so
        // several orders cannot multiply the plan row.
        productionOrderId: PLAN_LATEST_ORDER_ID_SQL,
        productionOrderCode: PLAN_LATEST_ORDER_CODE_SQL,
        productionOrderStatus: PLAN_LATEST_ORDER_STATUS_SQL,
        coveredQty: PLAN_COVERED_QTY_SQL,
        pendingQty: PLAN_PENDING_QTY_SQL,
        activeOrderCount: PLAN_ACTIVE_ORDER_COUNT_SQL,
        openOrderCount: PLAN_OPEN_ORDER_COUNT_SQL,
        jcCode: jobCards.code,
        // The card's live status off v_jc_status, so the Plans list can offer
        // Close only when the card is actually finished.
        jcStatus: sql<string | null>`jcs.computed_status`,
        hasRouteCard: HAS_ROUTE_CARD_SQL,
        routeCardUsable: ROUTE_CARD_USABLE_SQL,
        rmItemCode: PLAN_RM_ITEM_CODE_SQL,
        mlIsAssembly: PLAN_ML_IS_ASSEMBLY_SQL,
        soInternalNo: PLAN_SO_INTERNAL_NO_SQL,
        // ADR-261 rev — Created By: who entered the plan (same row as Created On).
        createdByName: createdByNameSql(plans.createdBy),
      })
      .from(plans)
      .leftJoin(items, and(eq(items.id, plans.itemId), isNull(items.deletedAt)))
      // LEFT, never inner: a JW-sourced or ad-hoc plan has no SO line and must
      // still appear in the list, with a null revision.
      .leftJoin(
        salesOrderLines,
        and(eq(salesOrderLines.id, plans.soLineId), isNull(salesOrderLines.deletedAt)),
      )
      .leftJoin(
        jobWorkOrderLines,
        and(eq(jobWorkOrderLines.id, plans.jwLineId), isNull(jobWorkOrderLines.deletedAt)),
      )
      .leftJoin(jobCards, eq(jobCards.id, plans.jcId))
      .leftJoin(sql`public.v_jc_status jcs`, sql`jcs.job_card_id = ${jobCards.id}`)
      .where(and(...conditions))
      // Default (ADR-318): newest created first; ends on plans.id so paging is stable.
      .orderBy(sfOrderBy(PLAN_SF_COLUMNS, sf, newestFirst('plans')))
      .limit(query.limit)
      .offset(query.offset);

    // Since ADR-182 every Production Order fact in the conditions above is a
    // correlated sub-select on plans. The count joins the same one-row-per-plan
    // tables as the page (item, SO line, JWSO line) because the Sort & Filter
    // columns read them — so it sees exactly the rows the pages do.
    const totalRows = await tx
      .select({ value: count() })
      .from(plans)
      .leftJoin(items, and(eq(items.id, plans.itemId), isNull(items.deletedAt)))
      .leftJoin(
        salesOrderLines,
        and(eq(salesOrderLines.id, plans.soLineId), isNull(salesOrderLines.deletedAt)),
      )
      .leftJoin(
        jobWorkOrderLines,
        and(eq(jobWorkOrderLines.id, plans.jwLineId), isNull(jobWorkOrderLines.deletedAt)),
      )
      .where(and(...conditions));
    const total = totalRows[0]?.value ?? 0;

    // Ops counts in one batched query
    const ids = rows.map((r) => r.plan.id);
    const opsCounts = new Map<string, number>();
    if (ids.length > 0) {
      const opsAgg = await tx
        .select({ planId: planOps.planId, c: count() })
        .from(planOps)
        .where(and(inArray(planOps.planId, ids), isNull(planOps.deletedAt)))
        .groupBy(planOps.planId);
      for (const r of opsAgg) opsCounts.set(r.planId, Number(r.c));
    }

    return {
      items: rows.map((r) => {
        const hasRouteCard = Boolean(r.hasRouteCard);
        return {
          ...toPlan(r.plan, r.rmItemCode, r.mlIsAssembly, r.drawingRev),
          soInternalNo: r.soInternalNo ?? null,
          createdByName: r.createdByName ?? null,
          itemCode: r.itemCode ?? null,
          // Null passed through, not coerced to a blank string: the UI has to be
          // able to tell "this plan has no SO line" from "the revision is empty".
          itemRevision: r.itemRevision ?? null,
          clientPoLineNo: r.clientPoLineNo ?? null,
          lineDueDate: r.lineDueDate ?? null,
          itemName: r.itemName ?? null,
          opsCount: opsCounts.get(r.plan.id) ?? 0,
          derivedStatus: derivePlanStatus({
            opsSource: r.plan.opsSource,
            planStatus: r.plan.planStatus,
            hasRouteCard,
            routeCardUsable: Boolean(r.routeCardUsable),
            activeOrderCount: Number(r.activeOrderCount ?? 0),
            openOrderCount: Number(r.openOrderCount ?? 0),
            pendingQty: Number(r.pendingQty ?? 0),
          }),
          productionOrderId: r.productionOrderId ?? null,
          productionOrderCode: r.productionOrderCode ?? null,
          productionOrderStatus: r.productionOrderStatus ?? null,
          jcCode: r.jcCode ?? null,
          jcStatus: r.jcStatus ?? null,
          hasRouteCard,
          // ADR-182 — Plan Qty / Covered / Pending, so the list can show how
          // much of the plan is still un-ordered and keep the "Gen production
          // order" action alive while Pending > 0.
          coveredQty: Number(r.coveredQty ?? 0),
          pendingQty: Number(r.pendingQty ?? 0),
        };
      }),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  });
}

// Money-hiding for L1 Viewers ("Can See Price"). A plan's die/proto cost,
// final-op rate and per-op outsource cost ride the Planning price permission.
function hidePlanMoney(p: PlanDetail): PlanDetail {
  return {
    ...p,
    priceVisible: false,
    dpCost: null,
    foRate: null,
    ops: p.ops.map((o) => ({ ...o, outsourceCost: null })),
  };
}

export async function getPlan(id: string, user: AuthContext): Promise<PlanDetail> {
  const companyId = requireCompany(user);
  const showMoney = await canSeeFormPrice(user, 'plan_create');

  return withUserContext(user, async (tx) => {
    const headers = await tx
      .select({
        plan: plans,
        itemCode: items.code,
        itemName: items.name,
        itemRevision: SO_LINE_REVISION,
        drawingRev: PLAN_DRAWING_REV_SQL,
        clientPoLineNo: SO_LINE_CLIENT_PO_LINE_NO,
        // ADR-185 — the same Covered / Pending / derived-status facts the
        // Plans list states, from the same SQL, so the list and the detail can
        // never show one plan two ways.
        coveredQty: PLAN_COVERED_QTY_SQL,
        pendingQty: PLAN_PENDING_QTY_SQL,
        activeOrderCount: PLAN_ACTIVE_ORDER_COUNT_SQL,
        openOrderCount: PLAN_OPEN_ORDER_COUNT_SQL,
        hasRouteCard: HAS_ROUTE_CARD_SQL,
        routeCardUsable: ROUTE_CARD_USABLE_SQL,
        rmItemCode: PLAN_RM_ITEM_CODE_SQL,
        mlIsAssembly: PLAN_ML_IS_ASSEMBLY_SQL,
        soInternalNo: PLAN_SO_INTERNAL_NO_SQL,
      })
      .from(plans)
      .leftJoin(items, and(eq(items.id, plans.itemId), isNull(items.deletedAt)))
      // LEFT, never inner: a JW-sourced or ad-hoc plan has no SO line and must
      // still open, with a null revision.
      .leftJoin(
        salesOrderLines,
        and(eq(salesOrderLines.id, plans.soLineId), isNull(salesOrderLines.deletedAt)),
      )
      .leftJoin(
        jobWorkOrderLines,
        and(eq(jobWorkOrderLines.id, plans.jwLineId), isNull(jobWorkOrderLines.deletedAt)),
      )
      .where(and(eq(plans.id, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
      .limit(1);
    const row = headers[0];
    if (!row) throw new NotFoundError('Plan not found. It may have been deleted.');

    const opRows = await tx
      .select()
      .from(planOps)
      .where(and(eq(planOps.planId, id), isNull(planOps.deletedAt)))
      .orderBy(asc(planOps.opSeq));

    const detail: PlanDetail = {
      ...toPlan(row.plan, row.rmItemCode, row.mlIsAssembly, row.drawingRev),
      soInternalNo: row.soInternalNo ?? null,
      itemCode: row.itemCode ?? null,
      // Null passed through, not coerced to a blank string: the UI has to be
      // able to tell "this plan has no SO line" from "the revision is empty".
      itemRevision: row.itemRevision ?? null,
      clientPoLineNo: row.clientPoLineNo ?? null,
      itemName: row.itemName ?? null,
      ops: opRows.map(toPlanOp),
      priceVisible: showMoney,
      derivedStatus: derivePlanStatus({
        opsSource: row.plan.opsSource,
        planStatus: row.plan.planStatus,
        hasRouteCard: Boolean(row.hasRouteCard),
        routeCardUsable: Boolean(row.routeCardUsable),
        activeOrderCount: Number(row.activeOrderCount ?? 0),
        openOrderCount: Number(row.openOrderCount ?? 0),
        pendingQty: Number(row.pendingQty ?? 0),
      }),
      coveredQty: Number(row.coveredQty ?? 0),
      pendingQty: Number(row.pendingQty ?? 0),
    };
    return showMoney ? detail : hidePlanMoney(detail);
  });
}

// ─── Writes ───────────────────────────────────────────────────────────────

// Over-plan guard: a line can only be planned up to its ORDER qty, summed
// across all its non-cancelled plans. Reads the authoritative order_qty from
// the linked SO/JW line (not the client-supplied snapshot) and also confirms
// the line exists in this company. No-op for ad-hoc plans not tied to a line.
//
// ADR-107 — a BOM child plan is capped against ITS OWN requirement instead:
// qty_per_set x the parent line's order qty, counting only other plans for the
// same child. Both numbers come from the DB (bom_master_lines + the SO line),
// never from the caller, so a client cannot inflate its own allowance.
async function assertBomChildQtyWithinRequirement(
  tx: DbTransaction,
  companyId: string,
  opts: {
    soLineId: string;
    bomMasterId: string;
    bomChildCode: string;
    planQty: number;
    excludePlanId?: string;
  },
): Promise<void> {
  const { soLineId, bomMasterId, bomChildCode, planQty, excludePlanId } = opts;

  const reqRows = (await tx.execute(sql`
    SELECT sol.order_qty::int              AS "orderQty",
           bml.qty_per_set::numeric        AS "qtyPerSet",
           i.code                          AS "childCode"
    FROM public.sales_order_lines sol
    JOIN public.bom_master_lines bml
      ON bml.bom_master_id = ${bomMasterId}::uuid AND bml.deleted_at IS NULL
    LEFT JOIN public.items i ON i.id = bml.child_item_id
    WHERE sol.id = ${soLineId}::uuid
      AND sol.company_id = ${companyId}::uuid
      AND sol.deleted_at IS NULL
      AND i.code = ${bomChildCode}
    LIMIT 1
  `)) as unknown as Array<{ orderQty: number; qtyPerSet: string; childCode: string }>;
  const req = reqRows[0];
  // No matching BOM line: the BOM was edited after the box was opened. A new plan
  // has no limit to be checked against, so it is refused (ADR-375: it may raise a
  // PR too). An existing plan can still be edited.
  if (!req) {
    if (excludePlanId) return;
    throw new ConflictError(
      `${bomChildCode} is not in the BOM any more. Close this box and open it again.`,
    );
  }

  const required = wholePieces(Number(req.qtyPerSet) * Number(req.orderQty));
  const excl = excludePlanId ? sql`AND p.id <> ${excludePlanId}::uuid` : sql``;
  const rows = (await tx.execute(sql`
    SELECT COALESCE(SUM(p.plan_qty), 0)::int AS "planned"
    FROM public.plans p
    WHERE p.company_id = ${companyId}::uuid
      AND p.deleted_at IS NULL
      AND p.plan_status <> 'cancelled'
      AND p.so_line_id = ${soLineId}::uuid
      AND p.bom_master_id = ${bomMasterId}::uuid
      AND p.bom_child_code = ${bomChildCode}
      ${excl}
  `)) as unknown as Array<{ planned: number }>;
  const alreadyPlanned = Number(rows[0]?.planned ?? 0);
  const remaining = required - alreadyPlanned;
  if (planQty > remaining) {
    throw new ValidationError(
      `Plan Qty (${planQty}) for ${bomChildCode} cannot be more than Pending to Plan ` +
        `(${Math.max(0, remaining)}).`,
    );
  }
}

/** No part plan on a draft / cancelled order or a line closed short (the own-plan
 *  branch below asks the same). The caller has locked the SO line. */
async function assertSoLineAcceptsPartPlan(
  tx: DbTransaction,
  companyId: string,
  soLineId: string,
): Promise<void> {
  const rows = (await tx.execute(sql`
    SELECT so.status::text AS status, so.code, sol.line_no AS "lineNo",
           sol.short_closed_at IS NOT NULL AS "shortClosed"
    FROM public.sales_order_lines sol
    JOIN public.sales_orders so ON so.id = sol.sales_order_id
    WHERE sol.id = ${soLineId}::uuid AND sol.company_id = ${companyId}::uuid
      AND sol.deleted_at IS NULL
  `)) as unknown as Array<{ status: string; code: string; lineNo: number; shortClosed: boolean }>;
  const line = rows[0];
  if (!line) throw new NotFoundError('Sales Order line not found. Refresh the page.');
  assertSoAcceptsWork(line.status, line.code, 'it cannot be planned');
  if (line.shortClosed) {
    throw new ValidationError(soLineClosedShortMessage(line.code, line.lineNo));
  }
}

async function assertPlanQtyWithinRemaining(
  tx: DbTransaction,
  companyId: string,
  opts: {
    soLineId: string | null;
    jwLineId: string | null;
    planQty: number;
    excludePlanId?: string;
    /** ADR-107: set for a BOM child plan. Its allowance is its OWN requirement
     *  (qty per set x the line's order qty), not the parent line's. */
    bomMasterId?: string | null;
    bomChildCode?: string | null;
  },
): Promise<void> {
  const { soLineId, jwLineId, planQty, excludePlanId, bomMasterId, bomChildCode } = opts;
  if (!soLineId && !jwLineId) return;

  // ADR-185 / ADR-221 (§20.3) — lock the SO line FIRST, before either branch,
  // so EVERY plan writer on the line (own plan, BOM part plan, Raise PR from
  // Planning, the SO qty edit) queues on the same row lock. A part plan used
  // to take its cap without it, so a part plan and a line-qty cut could both
  // pass. The lock is its OWN statement on purpose: under READ COMMITTED a
  // statement that waits on a row lock re-checks only that row, not its
  // sub-queries, so a covered sum taken in the same statement could miss the
  // plan / PR the lock holder just committed. The next SELECT takes a fresh
  // snapshot and sees it (same as raisePlanningPr in so-planning).
  if (soLineId) {
    await tx.execute(sql`
      SELECT 1 FROM public.sales_order_lines sol
      WHERE sol.id = ${soLineId}::uuid AND sol.company_id = ${companyId}::uuid
      FOR NO KEY UPDATE OF sol
    `);
  }

  // ADR-107 — a BOM child plan is counted in CHILD PARTS; the parent line's
  // order qty is counted in ASSEMBLIES. Measuring one against the other broke
  // BOM planning two ways: a child at 2-per-set on a 3-unit order asked for 6
  // against a cap of 3, and with several children the FIRST plan consumed the
  // whole line allowance so every sibling was refused. Cap a child against its
  // own requirement, and count only other plans for that same child.
  if (bomMasterId && bomChildCode && soLineId) {
    // ADR-375 — a NEW part plan obeys the same order checks as any other plan.
    if (!excludePlanId) await assertSoLineAcceptsPartPlan(tx, companyId, soLineId);
    await assertBomChildQtyWithinRequirement(tx, companyId, {
      soLineId,
      bomMasterId,
      bomChildCode,
      planQty,
      ...(excludePlanId ? { excludePlanId } : {}),
    });
    return;
  }

  if (soLineId) {
    // ADR-185 — the SO line is already locked above. Refuse a draft /
    // cancelled order, and measure against the "to plan" rule
    // (lib/so-line-coverage.ts) — ADR-221: its OWN-covered form (own plans +
    // a Buy line's PRs + direct cards, BOM part plans excluded). Part plans
    // have their own per-part cap (ADR-107); counting them here refused an
    // assembly line's Final Assembly plan once its parts were planned
    // ("Pending to Plan (0)").
    const r = (await tx.execute(sql`
      SELECT sol.order_qty AS "orderQty", so.status AS "soStatus", so.code AS "soCode",
             sol.line_no AS "lineNo", sol.short_closed_at IS NOT NULL AS "shortClosed",
             ${sql.raw(soLineIsEquipmentLineRaw('sol'))} AS "isEquipmentLine",
             COALESCE((SELECT i_l.code FROM public.items i_l WHERE i_l.id = sol.item_id),
                      sol.item_code_text) AS "itemCode",
             ${sql.raw(soLineOwnCoveredRaw('sol'))} AS "covered",
             COALESCE((SELECT p_x.plan_qty FROM public.plans p_x
                       WHERE p_x.id = ${excludePlanId ?? null}::uuid
                         AND p_x.so_line_id = sol.id AND p_x.deleted_at IS NULL
                         AND p_x.plan_status <> 'cancelled'), 0)::int AS "own"
      FROM public.sales_order_lines sol
      JOIN public.sales_orders so ON so.id = sol.sales_order_id
      WHERE sol.id = ${soLineId}::uuid AND sol.company_id = ${companyId}::uuid
        AND sol.deleted_at IS NULL
    `)) as unknown as Array<{
      orderQty: number;
      soStatus: string;
      soCode: string;
      lineNo: number;
      shortClosed: boolean;
      isEquipmentLine: boolean;
      itemCode: string | null;
      covered: number;
      own: number;
    }>;
    const line = r[0];
    // No row = the SO line was deleted (possibly while this request waited on
    // the lock) — never wave a plan through against a line that is gone.
    if (!line) throw new NotFoundError('Sales Order line not found. Refresh the page.');
    // ADR-221 (a) — THE equipment line (Equipment SO, live header BOM, and
    // this line's item is that BOM's parent — the machine) is never planned
    // itself; only its parts are, from Plan Equipment BOM. A spare-part line
    // on the same SO is ordinary and planned as usual. Refused on
    // create and on an edit that raises the qty. A CUT of a legacy own plan
    // is still let through below, so a planner can wind it down.
    const isCut = Number(line.own) > 0 && planQty <= Number(line.own);
    if (line.isEquipmentLine && !isCut) {
      throw new ValidationError(
        `${line.itemCode ?? 'This item'} is an equipment item — plan its parts from Planning → Plan Equipment BOM.`,
      );
    }
    // A cut (or an unchanged re-save) of an existing plan only ever reduces
    // what the line is covered by — always allowed, even on an over-covered
    // line or a cancelled order, so a planner can fix an over-plan.
    if (isCut) return;
    assertSoAcceptsWork(line.soStatus, line.soCode, 'it cannot be planned');
    // ADR-196 — a line closed short wants nothing more planned.
    if (line.shortClosed) {
      throw new ValidationError(soLineClosedShortMessage(line.soCode, line.lineNo));
    }
    const covered = Number(line.covered) - Number(line.own);
    const toPlan = Math.max(0, Number(line.orderQty) - covered);
    if (planQty > toPlan) {
      throw new ValidationError(
        `Plan Qty (${planQty}) cannot be more than Pending to Plan (${toPlan}).`,
      );
    }
    return;
  }

  // JW lines: Plan Qty against the order qty less the other plans.
  // ADR-235 — lock the JWSO line first (the JWSO cancel locks header → lines,
  // so a plan create queues behind a running cancel and then sees it), and
  // refuse a cancelled / short-closed / closed line. A cut of an existing plan
  // is still let through, as on the SO branch above.
  if (!jwLineId) return;
  const jwLine = await lockJwLine(tx, companyId, jwLineId);
  if (excludePlanId) {
    const ownRows = (await tx.execute(sql`
      SELECT COALESCE(SUM(plan_qty), 0)::int AS "own" FROM public.plans
      WHERE id = ${excludePlanId}::uuid AND jw_line_id = ${jwLineId}::uuid
        AND deleted_at IS NULL AND plan_status <> 'cancelled'
    `)) as unknown as Array<{ own: number }>;
    const own = Number(ownRows[0]?.own ?? 0);
    if (!(own > 0 && planQty <= own)) assertJwLineOpenForWork(jwLine, 'plan it');
  } else {
    assertJwLineOpenForWork(jwLine, 'plan it');
  }
  const orderQty = jwLine.orderQty;
  const lineCond = sql`p.jw_line_id = ${jwLineId}::uuid`;
  const excl = excludePlanId ? sql`AND p.id <> ${excludePlanId}::uuid` : sql``;
  const rows = (await tx.execute(sql`
    SELECT COALESCE(SUM(p.plan_qty), 0)::int AS "planned"
    FROM public.plans p
    WHERE p.company_id = ${companyId}::uuid
      AND p.deleted_at IS NULL
      AND p.plan_status <> 'cancelled'
      AND ${lineCond}
      ${excl}
  `)) as unknown as Array<{ planned: number }>;
  const alreadyPlanned = Number(rows[0]?.planned ?? 0);
  const remaining = orderQty - alreadyPlanned;
  if (planQty > remaining) {
    throw new ValidationError(
      `Plan Qty (${planQty}) cannot be more than Pending to Plan (${Math.max(0, remaining)}).`,
    );
  }
}

export async function createPlan(input: CreatePlanInput, user: AuthContext): Promise<PlanDetail> {
  // Phase 2 matrix enforcement: creating a plan is Planning `plan_create` entry.
  await requireFormAccess(user, 'plan_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, (tx) => createPlanInTx(tx, companyId, input, user));
}

/** What a refused plan is called in the batch message: a BOM part by its code,
 *  an order line as "Ln 12 · CODE", else the item code. */
function batchPlanLabel(one: CreatePlanInput): string {
  if (one.bomChildCode) return one.bomChildCode;
  if (one.lineNo != null) {
    return one.itemCodeText ? `Ln ${one.lineNo} · ${one.itemCodeText}` : `Ln ${one.lineNo}`;
  }
  return one.itemCodeText ?? 'a plan';
}

/** Take every lock a batch needs before its first plan. ORDER MATTERS:
 *    1. the plan number series — a single createPlan takes it first too;
 *    2. the SO lines, then the JWSO lines, each ORDER BY id — the order the
 *       SO / JWSO cancel locks them in;
 *    3. the PR number series, last — nextSeriesCode takes it when a Buy part's
 *       PR is raised (ADR-375). raisePlanningPr also takes line, then PR series.
 *  The SO line lock is FOR NO KEY UPDATE: every FOR UPDATE on the line still
 *  queues, but a save that holds the PR series and inserts a PR on this line
 *  (its foreign key takes KEY SHARE) does not wait, so the two cannot deadlock.
 *  Locking line by line in screen order could deadlock two savers. A line that
 *  is gone is not refused here: createPlanInTx says so, with its label. */
async function lockForPlansBatch(
  tx: DbTransaction,
  companyId: string,
  input: CreatePlansBatchInput,
): Promise<void> {
  await lockDocSeries(tx, companyId, 'plans');
  await lockPlanLines(tx, companyId, input.plans);
}

/** ADR-375 — a PR is raised only for what the BOM calls Buy NOW, not for what the
 *  open box said: the BOM may have been edited since. */
async function assertStillBuyPart(
  tx: DbTransaction,
  companyId: string,
  bomMasterId: string,
  childCode: string,
): Promise<void> {
  const rows = (await tx.execute(sql`
    SELECT bml.bom_type::text AS "bomType"
    FROM public.bom_master_lines bml
    JOIN public.items i ON i.id = bml.child_item_id
    WHERE bml.bom_master_id = ${bomMasterId}::uuid AND bml.company_id = ${companyId}::uuid
      AND bml.deleted_at IS NULL AND i.code = ${childCode}
    LIMIT 1
  `)) as unknown as Array<{ bomType: string }>;
  if (rows[0]?.bomType !== 'purchase') {
    throw new ConflictError(
      `${childCode} is not a Buy part in the BOM any more. Close this box and open it again.`,
    );
  }
}

/** Lock the SO / JWSO lines new plans hang on, in id order. Refuses nothing. */
async function lockPlanLines(
  tx: DbTransaction,
  companyId: string,
  forPlans: ReadonlyArray<Pick<CreatePlanInput, 'soLineId' | 'jwLineId'>>,
): Promise<void> {
  const soLineIds = [...new Set(forPlans.flatMap((p) => (p.soLineId ? [p.soLineId] : [])))];
  if (soLineIds.length > 0) {
    await tx.execute(sql`
      SELECT sol.id FROM public.sales_order_lines sol
      WHERE sol.id = ANY(${sql.param(soLineIds)}::uuid[]) AND sol.company_id = ${companyId}::uuid
      ORDER BY sol.id
      FOR NO KEY UPDATE OF sol
    `);
  }
  const jwLineIds = [...new Set(forPlans.flatMap((p) => (p.jwLineId ? [p.jwLineId] : [])))];
  if (jwLineIds.length > 0) {
    await tx.execute(sql`
      SELECT l.id FROM public.job_work_order_lines l
      WHERE l.id = ANY(${sql.param(jwLineIds)}::uuid[]) AND l.company_id = ${companyId}::uuid
        AND l.deleted_at IS NULL
      ORDER BY l.id
      FOR UPDATE OF l
    `);
  }
}

/**
 * Many plans in ONE transaction: BOM Planning "Save N Plans" and, ADR-369, the
 * pending lines of one SO / JWSO. Each goes through exactly the same rules as a
 * single createPlan; if any one is refused the whole batch rolls back, so the
 * planner never ends up with rows 1–2 saved and row 3 missing. EVERY refused
 * plan is named in one error. Plans are created in input order, so their
 * numbers follow the screen.
 *
 * ADR-375 — `raiseBuyPartPrs` (BOM Planning) also raises the PR of every Buy
 * PART plan, in that plan's own savepoint: a refusal takes back both. The gate
 * stays `plan_create` entry, not the `advance` that executePlan asks: here the
 * PR is part of making the plan, as in raisePlanningPr ("+ PR" on a Buy line).
 */
export async function createPlansBatch(
  input: CreatePlansBatchInput,
  user: AuthContext,
): Promise<CreatePlansBatchResult> {
  await requireFormAccess(user, 'plan_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const out: PlanDetail[] = [];
    const prCodes: string[] = [];
    if (input.plans.length === 0) return { plans: out, prCodes };
    await lockForPlansBatch(tx, companyId, input);

    const refused: Array<{ label: string; reason: string; one: CreatePlanInput }> = [];
    let badInput = false;
    for (const one of input.plans) {
      try {
        // Own savepoint: a plan refused AFTER its row went in (its operations)
        // must not stay counted, or a later good plan on the same line would
        // read as over Pending to Plan.
        const saved = await tx.transaction(async (sp): Promise<ExecutePlanResult> => {
          const spTx = sp as DbTransaction;
          const made = await createPlanInTx(spTx, companyId, one, user);
          const isBuyPart =
            made.planType === 'direct_purchase' && made.bomMasterId && made.bomChildCode;
          if (!input.raiseBuyPartPrs || !isBuyPart) return { plan: made };
          await assertStillBuyPart(spTx, companyId, made.bomMasterId!, made.bomChildCode!);
          const rows = await spTx
            .select()
            .from(plans)
            .where(and(eq(plans.id, made.id), eq(plans.companyId, companyId)))
            .limit(1);
          return executeDirectPurchase(spTx, rows[0]!, user);
        });
        out.push(saved.plan);
        if (saved.primaryPrCode) prCodes.push(saved.primaryPrCode);
      } catch (e) {
        const isRefusal =
          e instanceof ValidationError || e instanceof ConflictError || e instanceof NotFoundError;
        if (!isRefusal) throw e;
        if (e instanceof ValidationError) badInput = true;
        refused.push({ label: batchPlanLabel(one), reason: e.message, one });
      }
    }
    if (refused.length > 0) {
      const list = refused.map((r) => {
        const text = `${r.label}: ${r.reason}`;
        return /[.!?]$/.test(text) ? text : `${text}.`;
      });
      const message = `${list.join(' ')} Nothing was saved.`;
      const details = refused.map((r) => ({
        lineNo: r.one.lineNo ?? null,
        itemCode: r.one.bomChildCode ?? r.one.itemCodeText ?? null,
        reason: r.reason,
      }));
      throw badInput ? new ValidationError(message, details) : new ConflictError(message, details);
    }
    return { plans: out, prCodes };
  });
}

/**
 * The Item + Drawing Rev a new plan is for (owner 2026-10-31). First match wins,
 * and only for the SAME item as the plan:
 *   1. the Multi-Level Plan node that raises it (ml_plan_nodes.item_revision_id);
 *   2. the SO line / JWSO line it hangs on (the line's own item);
 *   3. a BOM child plan (bom-planning sends the PARENT line + the child item):
 *      the BOM line's child_item_revision_id.
 * Ad-hoc plans and Buy items: null. One query.
 */
async function planItemRevisionId(
  tx: DbTransaction,
  companyId: string,
  input: Pick<CreatePlanInput, 'itemId' | 'soLineId' | 'jwLineId' | 'bomMasterId'>,
  mlPlanNodeId: string | undefined,
): Promise<string | null> {
  if (!input.itemId) return null;
  const item = sql`${input.itemId}::uuid`;
  const rows = (await tx.execute(sql`
    SELECT COALESCE(
      ${
        mlPlanNodeId
          ? sql`(SELECT n.item_revision_id FROM public.ml_plan_nodes n
         WHERE n.id = ${mlPlanNodeId}::uuid AND n.company_id = ${companyId}::uuid AND n.item_id = ${item})`
          : sql`NULL::uuid`
      },
      ${
        input.soLineId
          ? sql`(SELECT sol.item_revision_id FROM public.sales_order_lines sol
         WHERE sol.id = ${input.soLineId}::uuid AND sol.company_id = ${companyId}::uuid AND sol.item_id = ${item})`
          : sql`NULL::uuid`
      },
      ${
        input.jwLineId
          ? sql`(SELECT jwl.item_revision_id FROM public.job_work_order_lines jwl
         WHERE jwl.id = ${input.jwLineId}::uuid AND jwl.company_id = ${companyId}::uuid AND jwl.item_id = ${item})`
          : sql`NULL::uuid`
      },
      ${
        input.bomMasterId
          ? sql`(SELECT bml.child_item_revision_id FROM public.bom_master_lines bml
         JOIN public.bom_masters bm ON bm.id = bml.bom_master_id AND bm.deleted_at IS NULL
         WHERE bml.bom_master_id = ${input.bomMasterId}::uuid AND bml.company_id = ${companyId}::uuid
           AND bml.child_item_id = ${item} AND bml.deleted_at IS NULL
         ORDER BY bml.line_no LIMIT 1)`
          : sql`NULL::uuid`
      }
    ) AS "itemRevisionId"
  `)) as unknown as Array<{ itemRevisionId: string | null }>;
  return rows[0]?.itemRevisionId ?? null;
}

// ADR-369 — the words createPlanInTx refuses with. Exported so the Planning
// screen's planBlockedReason (so-planning/line-plan-block.ts) says the same.
export const customerSuppliedPartMessage = (code: string): string =>
  `${code}: the customer supplies this part — receive it on a Party GRN`;
export const PLAN_NEEDS_ITEM_MESSAGE =
  'Pick the item from Item Master — a Production Order needs the item to find its Route Card';
export const buyItemPlanMessage = (itemCode: string | null | undefined): string =>
  `${itemCode ? `Item ${itemCode}` : 'This item'} is a Buy item — use + PR.`;
export const soLineClosedShortMessage = (soCode: string, lineNo: number): string =>
  `${soCode} line ${lineNo} was closed short — it cannot be planned.`;

// ADR-307 — a customer-supplied part is never planned (no plan, no JC, no PR
// from a plan). Refused two ways: the item itself is a Party Supplied Material,
// or the plan targets a BOM child whose BOM line is typed Party Supplied. Every
// plan writer (POST /plans, /plans/batch, BOM Planning, the ADR-305 parts
// table, Multi-Level Plan) goes through createPlanInTx, so this one check
// covers them all.
async function assertNotCustomerSuppliedPart(
  tx: DbTransaction,
  companyId: string,
  input: Pick<CreatePlanInput, 'itemId' | 'bomMasterId' | 'bomChildCode' | 'itemCodeText'>,
): Promise<void> {
  const refuse = (code: string): never => {
    throw new ValidationError(customerSuppliedPartMessage(code));
  };
  if (input.itemId) {
    const r = (await tx.execute(sql`
      SELECT i.code FROM public.items i
       WHERE i.id = ${input.itemId}::uuid AND i.company_id = ${companyId}::uuid
         AND i.item_type = 'party_supplied_material'
       LIMIT 1
    `)) as unknown as Array<{ code: string }>;
    if (r[0]) refuse(r[0].code);
  }
  if (input.bomMasterId && input.bomChildCode) {
    const r = (await tx.execute(sql`
      SELECT i.code FROM public.bom_master_lines bml
        JOIN public.items i ON i.id = bml.child_item_id
       WHERE bml.bom_master_id = ${input.bomMasterId}::uuid
         AND bml.company_id = ${companyId}::uuid
         AND bml.deleted_at IS NULL
         AND bml.bom_type = 'party_supplied'
         AND i.code = ${input.bomChildCode}
       LIMIT 1
    `)) as unknown as Array<{ code: string }>;
    if (r[0]) refuse(r[0].code);
  }
}

export async function createPlanInTx(
  tx: DbTransaction,
  companyId: string,
  input: CreatePlanInput,
  user: AuthContext,
  /** Internal only — never on the shared input schema. ADR-225 phase 4: set
   *  when a Multi-Level Plan node raises this plan, so the "line already has
   *  a Multi-Level Plan" guard lets its own plans through. */
  opts: { mlPlanNodeId?: string } = {},
): Promise<PlanDetail> {
  // Blank/omitted code → auto-number the next PLN-NNNN. A user-supplied code
  // is still honoured (and dup-checked).
  // S2: a typed number is checked under the same series lock (lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'plans');
  const code =
    input.code && input.code.trim().length > 0
      ? input.code.trim()
      : await nextPlanCode(tx, companyId);

  const dup = await tx
    .select({ id: plans.id })
    .from(plans)
    .where(and(eq(plans.companyId, companyId), eq(plans.code, code), isNull(plans.deletedAt)))
    .limit(1);
  if (dup.length > 0) {
    throw new ConflictError(`Plan code "${code}" already exists`);
  }

  await assertNotCustomerSuppliedPart(tx, companyId, input);

  // ADR-171 — a bought SO line is not planned; it gets "+ PR" on SO Planning.
  // Only a BOM child marked Purchase (BOM Planning) still makes a Buy plan
  // against a line. (Unlinked legacy Buy plans are left as they were.)
  if (
    input.planType === 'direct_purchase' &&
    !input.bomMasterId &&
    (input.soLineId || input.jwLineId)
  ) {
    throw new ValidationError('A Buy item is not planned — use + PR on SO Planning.');
  }

  // ADR-225 decision 6 (extended) — an SO line uses a Multi-Level Plan OR
  // plans, never both; only the Multi-Level Plan's own plans pass. Locks the
  // SO line (as ml-plan create does) before checking.
  if (input.soLineId) {
    await assertLineFreeForPlan(tx, companyId, input.soLineId, Boolean(opts.mlPlanNodeId));
  }

  // ADR-170 — a route-card-driven plan holds qty / dates / raw material /
  // remark only. Operations arrive from the item's Route Card when a
  // Production Order is created, so the plan is stored `planned` straight
  // away (there is nothing to finalize) and carries no ops of its own. The
  // Production Order needs a master item to find the Route Card, so a
  // text-only item is refused here rather than at order time.
  //
  // The plan TYPE is the route card's decision, not the client's
  // (`route_cards.plan_type`, migration 0123: how the item is normally
  // made). Whatever planType the form sent is ignored for such a plan and
  // the card's value is stored; an item with no card yet falls back to
  // 'manufacture'. The Production Order re-reads the card when it is
  // created and re-stamps the plan, so a card changed in between still wins.
  const isRouteCardPlan = input.opsSource === 'route_card';
  // Drawing Rev register (owner 2026-10-31) — the plan stores the Item + Rev it
  // is for: the SO/JWSO line's (same item), a BOM child plan's BOM line, or the
  // Multi-Level Plan node's. Ad-hoc plans: null.
  //
  // ADR-370 — the order line is locked before the Rev row below (lock order:
  // order line → plan → Rev). The SO line usually is already; a JWSO line and a
  // Multi-Level Plan's own SO line were locked only by the qty cap further down.
  await lockPlanLines(tx, companyId, [input]);
  const itemRevisionId = await planItemRevisionId(tx, companyId, input, opts.mlPlanNodeId);
  // ADR-290 Step 3 — a Plan only on a Rev Design has released (or old data).
  await assertRevReleasedForWork(tx, companyId, itemRevisionId);
  let planType = input.planType;
  if (isRouteCardPlan) {
    if (!input.itemId) {
      throw new ValidationError(PLAN_NEEDS_ITEM_MESSAGE);
    }
    // The card for THIS Item + Rev (an item may now have one card per Rev);
    // no such card yet → the default type.
    const rc = await readRouteCardForItemRev(tx, companyId, input.itemId, itemRevisionId);
    planType = rc?.planType ?? 'manufacture';
    // ADR-171: bought items are flagged on the Item Master (Source = Buy) and
    // raise a PR from the Planning line — a card still marked with the
    // retired "Direct Purchase" tile must not silently become an
    // un-orderable plan.
    if (planType === 'direct_purchase') {
      throw new ValidationError(buyItemPlanMessage(input.itemCodeText));
    }
  }

  // Direct Purchase (buy finished item outright) is not valid for job-work —
  // the client owns the job and supplies the material.
  if (planType === 'direct_purchase' && input.jwLineId) {
    throw new ValidationError('A Buy plan is not allowed for a JWSO order.');
  }

  await assertPlanQtyWithinRemaining(tx, companyId, {
    soLineId: input.soLineId ?? null,
    jwLineId: input.jwLineId ?? null,
    planQty: input.planQty,
    bomMasterId: input.bomMasterId ?? null,
    bomChildCode: input.bomChildCode ?? null,
  });

  // T1 (plan-rm-backfill), extending ADR-193 phase 3a — a plan saved with
  // BLANK raw material fills from the item's Route Card, the source of truth,
  // exactly as getDefaultRouteOpsForItem serves it to the form.
  //
  // The live contract is unchanged, per field:
  //   not sent (undefined)                  → fill from the Route Card
  //   sent as null (the user cleared it)     → stays null
  //   sent with a value                      → untouched
  //
  // What is new: ADR-193 defaulted the RM ITEM + qty pair only — grade and
  // size were never included, and that was the gap. A plan made BEFORE the
  // item's Route Card existed (the designed `route_card_pending` flow) kept
  // blank grade/size for ever, because Create Production Order reads the
  // PLAN's stored snapshot and not the card. One lookup serves all of it
  // (modules/plans/rm-backfill.ts), ordered newest-card-first.
  //
  // A BOM-CHILD PLAN TAKES GRADE + SIZE FROM ITS BOM LINE FIRST, PER FIELD:
  //   grade:  BOM line's grade → Route Card's grade → blank
  //   size:   BOM line's size  → Route Card's size  → blank
  // decided SEPARATELY. The card is per ITEM; the BOM line is per CHILD OF
  // THIS BOM, and that is the more specific statement — the same child can sit
  // in two BOMs and be cut from different stock, which is why
  // `bom_master_lines` carries its own grade / size (§17 already says a BOM
  // child Job Card takes its material from the BOM line). Per FIELD and not
  // per ROW, because a BOM line that names a size and no grade used to own
  // BOTH pairs and so gave the plan a permanently blank grade — and Create
  // Production Order refuses a plan only when grade AND size are both empty,
  // so that half-material plan went through and made a Job Card with a size
  // and no grade. Grade and size each still move as an id + text PAIR, so a
  // line's id is never paired with a card's text. The RM ITEM + qty-per-piece
  // pair is unaffected and still comes from the card alone: the BOM line has
  // no such columns.
  const wantsGradeDefault =
    input.rawMaterialGradeId === undefined && input.rawMaterialGradeText === undefined;
  const wantsSizeDefault =
    input.rawMaterialSizeId === undefined && input.rawMaterialSizeText === undefined;
  const wantsRmItemDefault = input.rawMaterialItemId === undefined;
  const bomLineRm =
    input.bomMasterId && input.bomChildCode && (wantsGradeDefault || wantsSizeDefault)
      ? await readBomLineRawMaterial(tx, companyId, input.bomMasterId, input.bomChildCode)
      : null;
  // Per field: the line wins the grade pair only if it HAS a grade, and the
  // size pair only if it HAS a size.
  const gradeFromLine = bomLineRm !== null && bomLineHasGrade(bomLineRm);
  const sizeFromLine = bomLineRm !== null && bomLineHasSize(bomLineRm);
  // The card is still read for the RM item pair, and for either half the BOM
  // line left unanswered (no line, or a line blank on that half). Not read at
  // all when the line answered BOTH halves and the RM item pair is the
  // caller's.
  const needsCardForGradeSize =
    (wantsGradeDefault && !gradeFromLine) || (wantsSizeDefault && !sizeFromLine);
  const rcRm =
    input.itemId && (needsCardForGradeSize || wantsRmItemDefault)
      ? await readRouteCardRawMaterial(tx, companyId, input.itemId, itemRevisionId)
      : null;
  /** The grade pair comes from the BOM line when the line states a grade, else
   *  from the card; the size pair is decided on its own the same way. Each
   *  field is written from ONE document, so a line's id never pairs with a
   *  card's text. */
  const gradeRm = gradeFromLine ? bomLineRm : rcRm;
  const sizeRm = sizeFromLine ? bomLineRm : rcRm;
  // Grade and size each move as an id + text PAIR: the id links to the
  // master, the text is the snapshot that prints. Either field being sent
  // (value or explicit null) means the caller owns the pair and nothing is
  // defaulted into it.
  const gradeSizeValues = {
    rawMaterialGradeId: wantsGradeDefault
      ? (gradeRm?.rawMaterialGradeId ?? null)
      : (input.rawMaterialGradeId ?? null),
    rawMaterialGradeText: wantsGradeDefault
      ? (gradeRm?.rawMaterialGradeText ?? null)
      : (input.rawMaterialGradeText ?? null),
    rawMaterialSizeId: wantsSizeDefault
      ? (sizeRm?.rawMaterialSizeId ?? null)
      : (input.rawMaterialSizeId ?? null),
    rawMaterialSizeText: wantsSizeDefault
      ? (sizeRm?.rawMaterialSizeText ?? null)
      : (input.rawMaterialSizeText ?? null),
  };

  let rmInput: {
    rawMaterialItemId?: string | null | undefined;
    rmQtyPerPiece?: number | null | undefined;
  } = input;
  if (wantsRmItemDefault && rcRm && routeCardHasRmItem(rcRm)) {
    rmInput = {
      rawMaterialItemId: rcRm.rawMaterialItemId,
      rmQtyPerPiece: input.rmQtyPerPiece ?? rcRm.rmQtyPerPiece,
    };
  }
  // Review M3: a Route Card default the user never typed must not block
  // "+ Plan" — if it no longer passes the rule (item retyped), drop it.
  const defaulted = wantsRmItemDefault && rmInput !== input;
  const rmItem = defaulted
    ? await resolveRmItem(tx, companyId, rmInput).catch(() => ({
        rawMaterialItemId: null,
        rmQtyPerPiece: null,
      }))
    : await resolveRmItem(tx, companyId, rmInput);

  const inserted = await tx
    .insert(plans)
    .values({
      companyId,
      code,
      planDate: input.planDate,
      planStatus: isRouteCardPlan ? 'planned' : 'in_planning',
      planType,
      opsSource: isRouteCardPlan ? 'route_card' : 'plan',
      soLineId: input.soLineId ?? null,
      jwLineId: input.jwLineId ?? null,
      itemRevisionId,
      // ADR-225 phase 4 — the Multi-Level Plan row that raised it (internal).
      mlPlanNodeId: opts.mlPlanNodeId ?? null,
      soCodeText: input.soCodeText ?? null,
      lineNo: input.lineNo ?? null,
      itemId: input.itemId ?? null,
      itemCodeText: input.itemCodeText ?? null,
      itemNameText: input.itemNameText ?? null,
      orderQty: input.orderQty,
      planQty: input.planQty,
      plannedStartDate: input.plannedStartDate ?? null,
      plannedEndDate: input.plannedEndDate ?? null,
      // Customer Dispatch Date (0137) — the day the goods must leave for the customer.
      customerDispatchDate: input.customerDispatchDate ?? null,
      // Raw material (0106) — both masters optional and independent. The FK
      // and the text snapshot are stored together; the snapshot is what is
      // displayed and printed, and what gets copied onto the JC at execute.
      // Defaulted from the item's Route Card where the caller sent neither
      // field (T1, above).
      ...gradeSizeValues,
      ...rmItem,
      bomMasterId: input.bomMasterId ?? null,
      bomParentCode: input.bomParentCode ?? null,
      bomChildCode: input.bomChildCode ?? null,
      dpVendorId: input.dpVendorId ?? null,
      dpVendorCodeText: input.dpVendorCodeText ?? null,
      dpCost: numericToString(input.dpCost),
      dpRemarks: input.dpRemarks ?? null,
      foVendorId: input.foVendorId ?? null,
      foVendorCodeText: input.foVendorCodeText ?? null,
      foProcess: input.foProcess ?? null,
      foRate: numericToString(input.foRate),
      foMaterialSrc: input.foMaterialSrc ?? null,
      foDeliveryDate: input.foDeliveryDate ?? null,
      foCostCenter: input.foCostCenter ?? null,
      foRemarks: input.foRemarks ?? null,
      requiredDocs: input.requiredDocs ?? [],
      remarks: input.remarks ?? null,
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning();
  const plan = inserted[0]!;

  if (!isRouteCardPlan && input.ops && input.ops.length > 0) {
    await insertOps(tx, companyId, plan.id, input.ops, user);
  }

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Create,
      entity: 'Plan',
      entityId: plan.id,
      refId: plan.code,
      qty: plan.planQty,
      detail: detail(plan),
    },
    companyId,
    user,
  );

  return getPlanInTx(tx, plan.id, companyId);
}

/**
 * True when the submitted plan operations ADD, REMOVE, re-sequence or change any
 * op versus what is stored. Mirrors poLinesAddedOrRemoved but also catches field
 * changes, because this pass stages only the plan's RECORD fields — an ops change
 * cannot ride along unapproved. Route-card–derived fields (program / toolNo /
 * toolDetails / machineId / outsourceVendorId) are restored from the stored op
 * when the payload sends them null (updatePlanTx: `op.x ?? prior.x`), so only a
 * NON-NULL payload value that differs from the stored one counts as a change.
 */
function planOpsChanged(
  current: ReadonlyArray<{
    opSeq: number;
    operation: string;
    machineId: string | null;
    program: string | null;
    toolNo: string | null;
    toolDetails: string | null;
    outsourceVendorId: string | null;
    outsourceVendorText: string | null;
  }>,
  proposed: readonly PlanOpInput[],
): boolean {
  if (proposed.length !== current.length) return true;
  const norm = (v: string | null | undefined): string | null => (v == null || v === '' ? null : v);
  const bySeq = new Map(current.map((o) => [o.opSeq, o]));
  for (const pOp of proposed) {
    const c = bySeq.get(pOp.opSeq);
    if (!c) return true; // op added or re-sequenced
    if (norm(pOp.operation) !== norm(c.operation)) return true;
    if (norm(pOp.outsourceVendorText) !== norm(c.outsourceVendorText)) return true;
    if (pOp.machineId != null && pOp.machineId !== c.machineId) return true;
    if (pOp.outsourceVendorId != null && pOp.outsourceVendorId !== c.outsourceVendorId) return true;
    if (pOp.program != null && norm(pOp.program) !== norm(c.program)) return true;
    if (pOp.toolNo != null && norm(pOp.toolNo) !== norm(c.toolNo)) return true;
    if (pOp.toolDetails != null && norm(pOp.toolDetails) !== norm(c.toolDetails)) return true;
  }
  return false;
}

/**
 * E5 / ADR-234 — which plan edits the caller may save, decided BEFORE the
 * transaction opens (the access read runs its own tx). 'edit' = any editable
 * plan. 'own-draft' = an Entry-only planner finishing the plan they just made
 * (the "+ Plan" box saves, then EditPlanModal saves the rest): only a plan
 * they created that is still In Planning — checked under the plan's lock in
 * updatePlanTx via assertOwnDraftPlan.
 */
export type PlanEditMode = 'edit' | 'own-draft';

export async function planEditMode(user: AuthContext): Promise<PlanEditMode> {
  await primeAccess(user);
  if (await hasFormAccess(user, 'plan_create', 'edit')) return 'edit';
  if (await hasFormAccess(user, 'plan_create', 'entry')) return 'own-draft';
  await requireAnyFormAccess(user, [
    ['plan_create', 'entry'],
    ['plan_create', 'edit'],
  ]); // throws, naming the ticks
  return 'edit';
}

export async function updatePlan(
  id: string,
  input: UpdatePlanInput,
  user: AuthContext,
  mode?: PlanEditMode,
): Promise<PlanDetail> {
  // Checked HERE, not in the tx body, so the edit-approval engine's applyEdit can
  // replay an approved edit for an approver who holds `approve` but not `edit`.
  const m = mode ?? (await planEditMode(user));
  return withUserContext(user, (tx) =>
    updatePlanTx(tx, id, input, user, m === 'own-draft' ? { ownDraftOnly: true } : undefined),
  );
}

/**
 * The body of a plan edit, inside a caller-supplied transaction. Called by
 * updatePlan (which opens the tx) and by the edit-approval engine's applyEdit
 * (which already holds one). Every §20 guard lives here: the plan FOR UPDATE
 * lock, assertUnchangedSinceOpened, the coverage / below-covered caps, the
 * raw-material-retyped-while-live guard, the over-plan qty cap and the explicit
 * updated_at bump. The caller performs the edit / approve access check.
 */
export async function updatePlanTx(
  tx: DbTransaction,
  id: string,
  input: UpdatePlanInput,
  user: AuthContext,
  opts?: { ownDraftOnly?: boolean },
): Promise<PlanDetail> {
  const companyId = requireCompany(user);
  // FOR UPDATE: since ADR-182 a plan stays 'planned' while it is only PART
  // covered by Production Orders, so an edit can now land at the same moment
  // as a create. Both take this lock, so the coverage figure read below is
  // the one the create either saw or will re-read.
  const existing = await tx
    .select()
    .from(plans)
    .where(and(eq(plans.id, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
    .limit(1)
    .for('update');
  const row = existing[0];
  if (!row) throw new NotFoundError('Plan not found. It may have been deleted.');
  await assertNoPendingCancel(tx, 'plan', row.id);
  // E5: an Entry-only caller, checked under the lock so a concurrent finalise wins.
  if (opts?.ownDraftOnly) {
    const refusal = ownDraftPlanRefusal(row, user.id);
    if (refusal) throw new AuthorizationError(refusal);
  }
  // R5: refuse the save if someone else edited the plan after this form opened it.
  assertUnchangedSinceOpened(row.updatedAt, input.expectedUpdatedAt);

  if (!EDITABLE_STATUSES.includes(row.planStatus)) {
    throw new ValidationError(
      `Plan ${row.code} is ${labelOf(PLAN_STATUS_LABEL, row.planStatus)}. Only In Planning or Planned plans can be edited.`,
    );
  }

  // ADR-182 review — 'planned' no longer means "nothing has been made from
  // this plan". A plan of 50 with a live order for 20 is still 'planned' so
  // the other 30 can be ordered, and that re-opened a door the old
  // one-order-per-plan rule kept shut: the plan could be cut below what its
  // Job Cards are already building, or have its raw material re-typed after
  // the card had snapshotted it. Both are refused while live work exists.
  // ADR-184: a stopped order counts what it credited (lib/plan-order-coverage.ts).
  const { coveredQty } = await readPlanOrderCoverage(tx, row.id);
  if (coveredQty > 0) {
    const resultingPlanQty = input.planQty ?? row.planQty;
    const belowCovered = planQtyBelowCoveredError(row.code, resultingPlanQty, coveredQty);
    if (belowCovered) throw new ValidationError(belowCovered);

    const changed = <T>(sent: T | undefined, stored: T | null | undefined): boolean =>
      sent !== undefined && (sent ?? null) !== (stored ?? null);
    const rawMaterialRetyped =
      changed(input.rawMaterialGradeId, row.rawMaterialGradeId) ||
      changed(input.rawMaterialGradeText, row.rawMaterialGradeText) ||
      changed(input.rawMaterialSizeId, row.rawMaterialSizeId) ||
      changed(input.rawMaterialSizeText, row.rawMaterialSizeText) ||
      changed(input.rawMaterialItemId, row.rawMaterialItemId) ||
      changed(input.rmQtyPerPiece, row.rmQtyPerPiece);
    // ADR-184 review — only an order STILL BEING MADE has a card that copied
    // the raw material and would disagree with the plan. A stopped order's
    // credited pieces count toward Covered (above) but no longer lock the
    // material: the remake order for the Pending qty may need a new one.
    const liveRows = (await tx.execute(sql`
      SELECT COALESCE(ARRAY_AGG(po.code ORDER BY po.code), '{}') AS codes
      FROM public.production_orders po
      WHERE po.plan_id = ${row.id}::uuid
        AND po.deleted_at IS NULL
        AND po.status IN ('open', 'partially_closed')
    `)) as unknown as Array<{ codes: string[] | null }>;
    const liveOrderCodes = liveRows[0]?.codes ?? [];
    if (rawMaterialRetyped && liveOrderCodes.length > 0) {
      throw new ValidationError(
        `Cannot change raw material: Production Order ${liveOrderCodes.join(', ')} exists. Short close it first.`,
      );
    }
  }

  // Direct Purchase is not valid for a job-work (JWSO) plan.
  const resultingType = input.planType ?? row.planType;
  if (resultingType === 'direct_purchase' && row.jwLineId) {
    throw new ValidationError('A Buy plan is not allowed for a JWSO order.');
  }

  // ADR-170 — a route-card-driven plan has no operations of its own; they
  // come from the item's Route Card when the Production Order is created.
  // Qty / dates / raw material / remarks stay editable as before. Its plan
  // TYPE is the route card's too (re-stamped when the Production Order is
  // created), so a client-sent planType is ignored below rather than refused.
  if (row.opsSource === 'route_card' && input.ops !== undefined) {
    throw new ValidationError(
      'This plan takes its operations from the Route Card in Item Master — edit the Route Card there instead',
    );
  }

  // Over-plan guard on qty change: cap at the line's remaining qty, excluding
  // this plan's own current qty from the "already planned" sum.
  if (input.planQty !== undefined && input.planQty !== row.planQty) {
    await assertPlanQtyWithinRemaining(tx, companyId, {
      soLineId: row.soLineId,
      jwLineId: row.jwLineId,
      planQty: input.planQty,
      excludePlanId: id,
      // Editing a BOM child plan's qty must use the same child-level cap the
      // create path uses, or the edit would re-impose the parent-line limit.
      bomMasterId: row.bomMasterId,
      bomChildCode: row.bomChildCode,
    });
    // ADR-225 phase 4 — a plan raised from a Multi-Level Plan row is ALSO
    // capped at that row's To Raise (under the Multi-Level Plan's lock).
    await assertMlNodeCapOnEdit(tx, companyId, {
      mlPlanNodeId: row.mlPlanNodeId,
      doc: { kind: 'plan', id },
      oldQty: row.planQty,
      newQty: input.planQty,
    });
  }

  const updates: Record<string, unknown> = { updatedBy: user.id };
  if (input.planDate !== undefined) updates['planDate'] = input.planDate;
  if (input.planType !== undefined && row.opsSource !== 'route_card') {
    updates['planType'] = input.planType;
  }
  if (input.orderQty !== undefined) updates['orderQty'] = input.orderQty;
  if (input.planQty !== undefined) updates['planQty'] = input.planQty;
  if (input.plannedStartDate !== undefined) updates['plannedStartDate'] = input.plannedStartDate;
  if (input.plannedEndDate !== undefined) updates['plannedEndDate'] = input.plannedEndDate;
  // Customer Dispatch Date (0137) — the day the goods must leave for the customer.
  if (input.customerDispatchDate !== undefined)
    updates['customerDispatchDate'] = input.customerDispatchDate;
  // Raw material (0106). Each of the four is written only when the payload
  // carries it, so clearing the grade on the form (null) is honoured while an
  // omitted field leaves the stored value alone.
  if (input.rawMaterialGradeId !== undefined)
    updates['rawMaterialGradeId'] = input.rawMaterialGradeId;
  if (input.rawMaterialGradeText !== undefined)
    updates['rawMaterialGradeText'] = input.rawMaterialGradeText;
  if (input.rawMaterialSizeId !== undefined) updates['rawMaterialSizeId'] = input.rawMaterialSizeId;
  if (input.rawMaterialSizeText !== undefined)
    updates['rawMaterialSizeText'] = input.rawMaterialSizeText;
  // ADR-193 phase 3a — RM item + qty per piece. Same "only when sent" rule,
  // but validated as a PAIR: a field left out keeps its stored value, and
  // the resulting pair must still be both-set or both-null.
  if (input.rawMaterialItemId !== undefined || input.rmQtyPerPiece !== undefined) {
    const rmItem = await resolveRmItem(tx, companyId, {
      rawMaterialItemId:
        input.rawMaterialItemId !== undefined ? input.rawMaterialItemId : row.rawMaterialItemId,
      rmQtyPerPiece: input.rmQtyPerPiece !== undefined ? input.rmQtyPerPiece : row.rmQtyPerPiece,
    });
    updates['rawMaterialItemId'] = rmItem.rawMaterialItemId;
    updates['rmQtyPerPiece'] = rmItem.rmQtyPerPiece;
  }
  // Money in, same rule as money out (hidePlanMoney): a caller who may not see
  // prices was never shown Unit Cost / Rate, and their form posts them back as
  // null — which must not wipe the stored figures. What is stored stands.
  const showMoney = await canSeeFormPrice(user, 'plan_create');
  if (input.dpVendorId !== undefined) updates['dpVendorId'] = input.dpVendorId;
  if (input.dpVendorCodeText !== undefined) updates['dpVendorCodeText'] = input.dpVendorCodeText;
  if (input.dpCost !== undefined && showMoney) updates['dpCost'] = numericToString(input.dpCost);
  if (input.dpRemarks !== undefined) updates['dpRemarks'] = input.dpRemarks;
  if (input.foVendorId !== undefined) updates['foVendorId'] = input.foVendorId;
  if (input.foVendorCodeText !== undefined) updates['foVendorCodeText'] = input.foVendorCodeText;
  if (input.foProcess !== undefined) updates['foProcess'] = input.foProcess;
  if (input.foRate !== undefined && showMoney) updates['foRate'] = numericToString(input.foRate);
  if (input.foMaterialSrc !== undefined) updates['foMaterialSrc'] = input.foMaterialSrc;
  if (input.foDeliveryDate !== undefined) updates['foDeliveryDate'] = input.foDeliveryDate;
  if (input.foCostCenter !== undefined) updates['foCostCenter'] = input.foCostCenter;
  if (input.foRemarks !== undefined) updates['foRemarks'] = input.foRemarks;
  if (input.requiredDocs !== undefined) updates['requiredDocs'] = input.requiredDocs;
  if (input.remarks !== undefined) updates['remarks'] = input.remarks;

  // T1 (plan-rm-backfill) — an EDIT of a plan whose raw material is STILL
  // BLANK fills it from the item's Route Card. The create path has defaulted
  // the RM item pair since ADR-193; the edit path had no Route Card default
  // at all, so a plan made before the item's card existed (the designed
  // `route_card_pending` flow) stayed blank even when the planner re-saved
  // it.
  //
  // Same contract as create, read against the STORED row: a field the
  // payload does not carry AND that is still blank in the database is
  // filled; a field sent as null (the user cleared it) stays null; a sent
  // value is untouched. Only a plan nothing has been made from yet is
  // touched — a Job Card (jc_id) or any covered qty means the plan's blank
  // was already copied downstream, and plan-vs-card must not drift.
  //
  // Same precedence as create for a BOM-child plan, PER FIELD: the grade pair
  // is BOM line → Route Card → blank, and the size pair is decided separately
  // the same way. The BOM line is per child of THIS BOM and so the more
  // specific statement; the RM item + qty-per-piece pair still comes from the
  // card alone, because `bom_master_lines` has no such columns.
  const canDefaultRm = row.jcId === null && coveredQty === 0;
  const defaultGrade =
    canDefaultRm &&
    input.rawMaterialGradeId === undefined &&
    input.rawMaterialGradeText === undefined &&
    row.rawMaterialGradeId === null &&
    row.rawMaterialGradeText === null;
  const defaultSize =
    canDefaultRm &&
    input.rawMaterialSizeId === undefined &&
    input.rawMaterialSizeText === undefined &&
    row.rawMaterialSizeId === null &&
    row.rawMaterialSizeText === null;
  const defaultRmItem =
    canDefaultRm &&
    input.rawMaterialItemId === undefined &&
    input.rmQtyPerPiece === undefined &&
    row.rawMaterialItemId === null &&
    row.rmQtyPerPiece === null;
  /** Where the values nobody typed came from — named in the History row. One
   *  save can draw on BOTH: grade / size off the BOM line and the RM item pair
   *  off the card (the line has no RM item columns), so every source that
   *  actually supplied something is collected and all of them are named. */
  const rmSources: string[] = [];
  const noteRmSource = (label: string): void => {
    if (!rmSources.includes(label)) rmSources.push(label);
  };
  // Same precedence as create — BOM line → Route Card → blank — read off the
  // STORED row's BOM link, not the payload: the plan's BOM child is not
  // editable, so the link it was born with is the one that decides.
  const bomLineRm =
    row.bomMasterId && row.bomChildCode && (defaultGrade || defaultSize)
      ? await readBomLineRawMaterial(tx, companyId, row.bomMasterId, row.bomChildCode)
      : null;
  // Per field: the line wins the grade pair only if it HAS a grade, and the
  // size pair only if it HAS a size.
  const gradeFromLine = bomLineRm !== null && bomLineHasGrade(bomLineRm);
  const sizeFromLine = bomLineRm !== null && bomLineHasSize(bomLineRm);
  if (bomLineRm) {
    // id AND text together, same rule as the card below.
    if (defaultGrade && gradeFromLine) {
      updates['rawMaterialGradeId'] = bomLineRm.rawMaterialGradeId;
      updates['rawMaterialGradeText'] = bomLineRm.rawMaterialGradeText;
      noteRmSource(`BOM line ${row.bomChildCode}`);
    }
    if (defaultSize && sizeFromLine) {
      updates['rawMaterialSizeId'] = bomLineRm.rawMaterialSizeId;
      updates['rawMaterialSizeText'] = bomLineRm.rawMaterialSizeText;
      noteRmSource(`BOM line ${row.bomChildCode}`);
    }
  }
  // Whichever half the BOM line did NOT answer falls to the card — a line that
  // states a size and no grade no longer blanks the grade for ever. The halves
  // never mix WITHIN a pair, so the plan still shows one document's grade and
  // one document's size; one save can legitimately draw on both, and the
  // History row below names each source it used.
  const cardDefaultGrade = defaultGrade && !gradeFromLine;
  const cardDefaultSize = defaultSize && !sizeFromLine;
  if (row.itemId && (cardDefaultGrade || cardDefaultSize || defaultRmItem)) {
    const rcRm = await readRouteCardRawMaterial(
      tx,
      companyId,
      row.itemId,
      row.itemRevisionId ?? null,
    );
    if (rcRm) {
      // id AND text together — text without the id displays a grade that is
      // not linked to the master.
      if (
        cardDefaultGrade &&
        (rcRm.rawMaterialGradeId !== null || rcRm.rawMaterialGradeText !== null)
      ) {
        updates['rawMaterialGradeId'] = rcRm.rawMaterialGradeId;
        updates['rawMaterialGradeText'] = rcRm.rawMaterialGradeText;
        noteRmSource(`Route Card ${rcRm.routeCardCode}`);
      }
      if (
        cardDefaultSize &&
        (rcRm.rawMaterialSizeId !== null || rcRm.rawMaterialSizeText !== null)
      ) {
        updates['rawMaterialSizeId'] = rcRm.rawMaterialSizeId;
        updates['rawMaterialSizeText'] = rcRm.rawMaterialSizeText;
        noteRmSource(`Route Card ${rcRm.routeCardCode}`);
      }
      if (defaultRmItem && routeCardHasRmItem(rcRm)) {
        // Review M3 (create path): a Route Card default the user never typed
        // must not block the save — if the pair no longer passes the rule
        // (RM item retyped to a non-material type), it is dropped.
        const rcRmItem = await resolveRmItem(tx, companyId, {
          rawMaterialItemId: rcRm.rawMaterialItemId,
          rmQtyPerPiece: rcRm.rmQtyPerPiece,
        }).catch(() => null);
        if (rcRmItem) {
          updates['rawMaterialItemId'] = rcRmItem.rawMaterialItemId;
          updates['rmQtyPerPiece'] = rcRmItem.rmQtyPerPiece;
          noteRmSource(`Route Card ${rcRm.routeCardCode}`);
        }
      }
    }
  }

  // ADR-197 — before → after: the row locked above (stored values) against
  // what is about to be written.
  const rmIds = [row.rawMaterialItemId, updates['rawMaterialItemId']].filter(
    (v): v is string => typeof v === 'string',
  );
  const rmItemCodeById = new Map<string, string>();
  if (rmIds.length > 0) {
    const rmRows = await tx
      .select({ id: items.id, code: items.code })
      .from(items)
      .where(inArray(items.id, rmIds));
    for (const r of rmRows) rmItemCodeById.set(r.id, r.code);
  }
  const changes = diffFields(row, updates, planEditFields(rmItemCodeById));
  // R5: plans has no set_updated_at trigger until 0187, so bump the version
  // here — every edit must move updated_at for the next edit-conflict check.
  updates['updatedAt'] = new Date();

  await tx.update(plans).set(updates).where(eq(plans.id, id));

  // Ops replace-all when provided. The edit form payload does NOT carry the
  // route-card–derived fields (program / toolNo / toolDetails / machineId), so
  // a naive soft-delete + reinsert would wipe them on every edit. Load the
  // existing ops first, key them by opSeq, and restore those fields onto any
  // new op whose opSeq matches — but only where the payload itself does not
  // supply a value (`?? prior`). New ops with no matching opSeq keep null, as
  // before.
  //
  // outsourceVendorId (the live vendor FK) is restored too, but ONLY when the
  // op still names the same vendor in text. The payload carries the vendor as
  // text and never as an id, so a blind `?? prior` would keep pointing at the
  // OLD vendor after someone retyped the vendor on the op — and execute reads
  // the FK in preference to the text, which would raise the OSP PR against the
  // wrong vendor. Text changed → the stale FK is dropped, exactly as today.
  if (input.ops !== undefined) {
    const priorOps = await tx
      .select({
        opSeq: planOps.opSeq,
        operation: planOps.operation,
        program: planOps.program,
        toolNo: planOps.toolNo,
        toolDetails: planOps.toolDetails,
        machineId: planOps.machineId,
        outsourceVendorId: planOps.outsourceVendorId,
        outsourceVendorText: planOps.outsourceVendorText,
      })
      .from(planOps)
      .where(and(eq(planOps.planId, id), isNull(planOps.deletedAt)));
    const priorBySeq = new Map(priorOps.map((op) => [op.opSeq, op]));
    const opsBefore = opsSummary(priorOps);
    const opsAfter = opsSummary(input.ops);
    if (opsBefore !== opsAfter) {
      changes.push({ field: 'ops', label: 'Operations', before: opsBefore, after: opsAfter });
    }

    await tx
      .update(planOps)
      .set({ ...softDeleteStamp(user), updatedBy: user.id })
      .where(and(eq(planOps.planId, id), isNull(planOps.deletedAt)));
    if (input.ops.length > 0) {
      const preservedOps = input.ops.map((op) => {
        const prior = priorBySeq.get(op.opSeq);
        if (!prior) return op;
        const sameVendorText = (op.outsourceVendorText ?? '') === (prior.outsourceVendorText ?? '');
        return {
          ...op,
          program: op.program ?? prior.program,
          toolNo: op.toolNo ?? prior.toolNo,
          toolDetails: op.toolDetails ?? prior.toolDetails,
          machineId: op.machineId ?? prior.machineId,
          outsourceVendorId:
            op.outsourceVendorId ?? (sameVendorText ? prior.outsourceVendorId : null),
        };
      });
      await insertOps(tx, companyId, id, preservedOps, user);
    }
  }

  if (changes.length > 0) {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'Plan',
        entityId: row.id,
        refId: row.code,
        changes,
        // ADR-197 — say where a value nobody typed came from: the BOM line or
        // the Route Card, whichever actually supplied it.
        detail:
          rmSources.length > 0
            ? `Edited ${row.code} — raw material filled from ${rmSources.join(' and ')}`
            : `Edited ${row.code}`,
      },
      companyId,
      user,
    );
  }

  return getPlanInTx(tx, id, companyId);
}

/**
 * The plan edit entry point the HTTP route calls. Edit-approval (ADR-202): when
 * the company gate is on and the plan is still editable (In Planning / Planned),
 * the edit is STAGED for approval and a {staged:true, request} result is
 * returned; otherwise it falls through to updatePlan (today's behaviour).
 *
 * Child-row guard: this pass stages the plan's RECORD fields only. A submitted
 * ops change cannot be staged yet, so it is refused clearly rather than silently
 * dropped — turn the gate off to edit operations.
 */
export async function updatePlanOrStage(
  id: string,
  input: UpdatePlanInput,
  user: AuthContext,
): Promise<PlanDetail | DocumentEditStagedResult> {
  const mode = await planEditMode(user);
  // E5: an Entry-only planner finishing their own In Planning draft saves it
  // directly — staging needs the Edit tick (requestDocumentEdit), and a draft
  // nobody else has seen is not a live-document edit.
  if (mode === 'own-draft') return updatePlan(id, input, user, mode);

  // Imported dynamically to avoid a static import cycle with plan-edit-registry
  // (which imports updatePlanTx from this file).
  const { requestDocumentEdit } = await import('../document-edits/service');
  // "Live" is planEditRegistryEntry's own rule (In Planning or Planned), read
  // through the registry so the two can never drift.
  const request = await requestDocumentEdit(
    'Plan',
    id,
    input,
    input.expectedUpdatedAt,
    user,
    async (tx) => {
      await assertNoPendingCancel(tx, 'plan', id);
      if (input.ops !== undefined) {
        const currentOps = await tx
          .select({
            opSeq: planOps.opSeq,
            operation: planOps.operation,
            machineId: planOps.machineId,
            program: planOps.program,
            toolNo: planOps.toolNo,
            toolDetails: planOps.toolDetails,
            outsourceVendorId: planOps.outsourceVendorId,
            outsourceVendorText: planOps.outsourceVendorText,
          })
          .from(planOps)
          .where(and(eq(planOps.planId, id), isNull(planOps.deletedAt)));
        if (planOpsChanged(currentOps, input.ops)) {
          throw new ConflictError(
            "Editing plan operations isn't available while Document Edit Approval is on yet — only the plan's own fields go for approval. Turn the gate off to edit operations.",
          );
        }
      }
    },
  );
  if (request) return { staged: true, request };

  return updatePlan(id, input, user, mode);
}

/** Transition: in_planning → planned. Single forward state move shipped in
 *  PL-3; the bigger executePlan() that lands jc_created / pr_created comes
 *  with PL-4. Idempotent: planned → planned is a no-op. */
export async function finalizePlan(id: string, user: AuthContext): Promise<PlanDetail> {
  // Finalising moves a saved plan to its next step → advance (ADR-231). The
  // matrix alone decides: no role guard in front of it.
  await requireFormAccess(user, 'plan_create', 'advance');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const existing = await tx
      .select()
      .from(plans)
      .where(and(eq(plans.id, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
      .limit(1);
    const row = existing[0];
    if (!row) throw new NotFoundError('Plan not found. It may have been deleted.');
    await assertNoPendingCancel(tx, 'plan', row.id);

    if (row.planStatus === 'planned') {
      // Idempotent: caller sent finalize again on an already-planned row.
      return getPlanInTx(tx, id, companyId);
    }
    if (row.planStatus !== 'in_planning') {
      throw new ValidationError(
        `Only an In Planning plan can be marked Planned. This one is ${labelOf(PLAN_STATUS_LABEL, row.planStatus)}.`,
      );
    }

    // Manufacture + assembly plans require at least 1 op to be finalized.
    // ADR-170: a route-card-driven plan is born `planned` and never carries
    // ops, so the check does not apply to it (it only reaches here if some
    // client sent finalize on a plan that was never in_planning — harmless).
    if (
      row.opsSource !== 'route_card' &&
      (row.planType === 'manufacture' || row.planType === 'assembly')
    ) {
      const opCheck = await tx
        .select({ c: count() })
        .from(planOps)
        .where(and(eq(planOps.planId, id), isNull(planOps.deletedAt)));
      const ops = opCheck[0]?.c ?? 0;
      if (Number(ops) === 0) {
        throw new ValidationError('Add at least one operation before marking the plan Planned.');
      }
    }

    await tx
      .update(plans)
      .set({ planStatus: 'planned', updatedBy: user.id })
      .where(eq(plans.id, id));

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'Plan',
        entityId: row.id,
        refId: row.code,
        changes: [planStatusChange(row.planStatus, 'planned')],
        detail: `${row.code} — ${labelOf(PLAN_TYPE_LABEL, row.planType)} marked Planned`,
      },
      companyId,
      user,
    );

    return getPlanInTx(tx, id, companyId);
  });
}

export async function softDeletePlan(
  id: string,
  reason: string,
  user: AuthContext,
): Promise<{ ok: true }> {
  // ADR-232 — deleting any record needs L6 Super Admin.
  await requireDeleteRight(user, 'Plans');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const existing = await tx
      .select({
        id: plans.id,
        code: plans.code,
        planType: plans.planType,
        planStatus: plans.planStatus,
        itemNameText: plans.itemNameText,
      })
      .from(plans)
      .where(and(eq(plans.id, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
      .limit(1);
    const row = existing[0];
    if (!row) throw new NotFoundError('Plan not found. It may have been deleted.');
    await assertNoPendingCancel(tx, 'plan', row.id);

    if (!EDITABLE_STATUSES.includes(row.planStatus)) {
      throw new ConflictError(
        `Plan ${row.code} is ${labelOf(PLAN_STATUS_LABEL, row.planStatus)}. Only In Planning or Planned plans can be deleted.`,
      );
    }

    // ADR-182 review — a part-covered plan is still 'planned', so the status
    // check above no longer proves nothing was built from it. Deleting it would
    // leave its Production Orders and their Job Cards pointing at a row that no
    // plan-side read can see any more (the coverage query keys on plan_id and
    // never joins plans), so the orders would simply vanish.
    //
    // EVERY live order counts here, short-closed ones included: a stopped order
    // no longer holds plan qty (it may be re-ordered, and the edit guard above
    // ignores it), but it is still history hanging off this plan and must not
    // be orphaned by a delete.
    const orderRows = (await tx.execute(sql`
      SELECT po.code FROM public.production_orders po
      WHERE po.plan_id = ${id}::uuid AND po.deleted_at IS NULL
      ORDER BY po.code
    `)) as unknown as Array<{ code: string }>;
    const orderCodes = orderRows.map((r) => r.code);
    if (orderCodes.length > 0) {
      throw new ConflictError(
        // ADR-185 — the old wording told the user to short close the orders,
        // yet a short-closed order blocks the delete too (it is history). Say
        // what is true: a plan with order history stays.
        `Plan ${row.code} has Production Order(s) ${orderCodes.join(', ')}. ` +
          `A plan with order history cannot be deleted.`,
      );
    }

    const stamp = softDeleteStamp(user);
    await tx
      .update(planOps)
      .set({ ...stamp, updatedBy: user.id })
      .where(and(eq(planOps.planId, id), isNull(planOps.deletedAt)));
    await tx
      .update(plans)
      .set({ ...stamp, updatedBy: user.id })
      .where(eq(plans.id, id));

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Delete,
        entity: 'Plan',
        entityId: row.id,
        refId: row.code,
        reason,
        detail: detail(row),
      },
      companyId,
      user,
    );

    return { ok: true };
  });
}

// ─── Default route-card ops loader (PL-4) ─────────────────────────────────

/** Fetch the active route card's ops for an item, formatted as PlanOpInput[]
 *  ready to splice into a plan create form, together with WHICH card they came
 *  from (code + revision) so the screen can say so. Both identity fields are
 *  null — and ops empty — when the item has no active route card. UI calls this
 *  from the "Load default ops" button. */
export async function getDefaultRouteOpsForItem(
  itemId: string,
  user: AuthContext,
  /** Drawing Rev register: the Rev the form is for. Given → that Rev's card,
   *  else the item's no-Rev card. Omitted → the no-Rev card, else the newest. */
  itemRevisionId?: string | null,
): Promise<DefaultRouteOpsResponse> {
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const rcRows = await tx
      .select({
        id: routeCards.id,
        code: routeCards.code,
        currentRevision: routeCards.currentRevision,
        approvalStatus: routeCards.approvalStatus,
        rawMaterialGradeId: routeCards.rawMaterialGradeId,
        rawMaterialGradeText: routeCards.rawMaterialGradeText,
        rawMaterialSizeId: routeCards.rawMaterialSizeId,
        rawMaterialSizeText: routeCards.rawMaterialSizeText,
        rawMaterialItemId: routeCards.rawMaterialItemId,
        rmQtyPerPiece: routeCards.rmQtyPerPiece,
        rawMaterialItemCode: sql<string | null>`(
          SELECT rmi.code FROM public.items rmi
          WHERE rmi.id = ${routeCards.rawMaterialItemId} AND rmi.company_id = ${routeCards.companyId}
        )`,
      })
      .from(routeCards)
      .where(
        and(
          eq(routeCards.companyId, companyId),
          eq(routeCards.itemId, itemId),
          isNull(routeCards.deletedAt),
          // ADR-277 — a Draft stays with its creator, and its Rev 0 still changes.
          ne(routeCards.approvalStatus, 'draft'),
          itemRevisionId
            ? sql`(${routeCards.itemRevisionId} = ${itemRevisionId}::uuid OR ${routeCards.itemRevisionId} IS NULL)`
            : undefined,
        ),
      )
      // One card per Item + Rev now — pick ONE deterministically: the Rev's own
      // card first, then the old no-Rev card, then the newest.
      .orderBy(
        itemRevisionId
          ? sql`(${routeCards.itemRevisionId} IS NULL) ASC`
          : sql`(${routeCards.itemRevisionId} IS NULL) DESC`,
        desc(routeCards.createdAt),
      )
      .limit(1);
    const rc = rcRows[0];
    if (!rc)
      return {
        ops: [],
        routeCardCode: null,
        routeCardRevision: null,
        rawMaterialGradeId: null,
        rawMaterialGradeText: null,
        rawMaterialSizeId: null,
        rawMaterialSizeText: null,
        rawMaterialItemId: null,
        rawMaterialItemCode: null,
        rmQtyPerPiece: null,
      };

    const ops = await tx
      .select()
      .from(routeCardOps)
      .where(and(eq(routeCardOps.routeCardId, rc.id), isNull(routeCardOps.deletedAt)))
      .orderBy(asc(routeCardOps.opSeq));

    const mapped: PlanOpInput[] = ops.map((op) => ({
      opSeq: op.opSeq,
      machineId: op.machineId,
      machineCodeText: op.machineCodeText,
      operation: op.operation,
      opType: op.opType,
      cycleTimeMin: Number(op.cycleTimeMin),
      program: op.program,
      toolNo: op.toolNo,
      toolDetails: op.toolDetails,
      qcRequired: op.qcRequired,
      outsourceVendorId: op.ospVendorId,
      outsourceVendorText: op.ospVendorCodeText,
      outsourceCost: 0,
    }));

    // ADR-253: ops may prefill from any live card, but raw material reaches a
    // plan / Job Card only from an APPROVED card (the readRouteCardRawMaterial
    // rule) — a pending or rejected card's RM stays on the card.
    const rmOk = isRouteCardUsable(rc.approvalStatus);
    return {
      ops: mapped,
      routeCardCode: rc.code,
      routeCardRevision: rc.currentRevision,
      rawMaterialGradeId: rmOk ? rc.rawMaterialGradeId : null,
      rawMaterialGradeText: rmOk ? rc.rawMaterialGradeText : null,
      rawMaterialSizeId: rmOk ? rc.rawMaterialSizeId : null,
      rawMaterialSizeText: rmOk ? rc.rawMaterialSizeText : null,
      rawMaterialItemId: rmOk ? rc.rawMaterialItemId : null,
      rawMaterialItemCode: rmOk ? (rc.rawMaterialItemCode ?? null) : null,
      rmQtyPerPiece: rmOk ? rc.rmQtyPerPiece : null,
    };
  });
}

// ─── Execute plan (PL-4): planned → jc_created | pr_created ──────────────

export interface ExecutePlanResult {
  plan: PlanDetail;
  /** Code of the JC that was created (manufacture / assembly). */
  jcCode?: string;
  /** Code of the primary PR that was created (direct_purchase / full_outsource). */
  primaryPrCode?: string;
  /** Code of the material PR that was created (full_outsource only). */
  materialPrCode?: string;
  /** ADR-249: the plan's routing differed from the item's Route Card and was
   *  sent for approval — the card is unchanged until approved. */
  routeCardSentForApproval?: boolean;
  /** The routing differed but could not be sent for approval — plain reason. */
  routeCardNotSentReason?: string;
}

/** Execute a planned plan. Type-specific:
 *   - manufacture / assembly  → create JC (+ copy plan_ops → jc_ops), set plan.jc_id, status=jc_created
 *   - direct_purchase         → create 1 PR, set plan.dp_pr_id, status=pr_created
 *   - full_outsource          → create 1 JW PR (+ optional material PR), set plan.fo_pr_id (+ fo_mat_pr_id), status=pr_created
 *  Wraps all writes in a single transaction so rollback unwinds JC/PR atomically. */
export async function executePlan(id: string, user: AuthContext): Promise<ExecutePlanResult> {
  // Executing moves a saved plan to its next step (it spawns the Job Card or
  // the PRs) → advance (ADR-231). The matrix alone decides: no role guard in
  // front of it. This is the ONLY gate: the Job Card / PR rows it creates are
  // written directly in this transaction (buildJobCardFromOps, executeDirect-
  // Purchase, executeFullOutsource) with no jc_create or pr_create check of
  // their own. The one inner check is non-throwing: the route-card write-back
  // fills blanks only for a caller with routecard_create edit.
  await requireFormAccess(user, 'plan_create', 'advance');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    // Row-lock the plan so a double-clicked execute can't both read 'planned'
    // and each emit PRs — the second waits, re-reads 'pr_created', and is
    // rejected by the status guard below (no duplicate PRs).
    const existing = await tx
      .select()
      .from(plans)
      .where(and(eq(plans.id, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
      .limit(1)
      .for('update');
    const plan = existing[0];
    if (!plan) throw new NotFoundError('Plan not found. It may have been deleted.');
    await assertNoPendingCancel(tx, 'plan', plan.id);
    // ADR-170 — a route-card-driven plan is never executed here: its Job Card
    // is built by a Production Order, which is where the Route Card and the
    // target date are chosen.
    if (plan.opsSource === 'route_card') {
      throw new ValidationError(
        'This plan is built by a Production Order — Production → Entry → Create Production Order',
      );
    }
    if (plan.planStatus !== 'planned') {
      throw new ValidationError(
        `Only a Planned plan can create a JC / PR. This one is ${labelOf(PLAN_STATUS_LABEL, plan.planStatus)}.`,
      );
    }
    // ADR-235 — a JWSO plan: lock its JW line (plan → line; the JWSO cancel
    // never locks plans) and refuse a cancelled / closed line.
    if (plan.jwLineId) {
      assertJwLineOpenForWork(await lockJwLine(tx, companyId, plan.jwLineId), 'create a JC / PR');
    }

    let result: ExecutePlanResult;
    if (plan.planType === 'manufacture' || plan.planType === 'assembly') {
      result = await executeManufacture(tx, plan, user);
    } else if (plan.planType === 'direct_purchase') {
      result = await executeDirectPurchase(tx, plan, user);
    } else {
      result = await executeFullOutsource(tx, plan, user);
    }
    return result;
  });
}

// ─── Job Card builder (shared by Execute and Production Orders) ───────────

/** One operation to copy onto the Job Card. Exactly the columns `jc_ops`
 *  stores, in the stored (numeric-as-text) form — a `plan_ops` row satisfies it
 *  directly, and a `route_card_ops` row maps onto it with two renames
 *  (osp_vendor_* → outsource_vendor_*). Kept as text on purpose: converting
 *  through Number() and back would re-round a stored numeric. */
export interface JcBuildOp {
  opSeq: number;
  machineId: string | null;
  machineCodeText: string | null;
  operation: string;
  opType: (typeof jcOps.$inferSelect)['opType'];
  cycleTimeMin: string;
  program: string | null;
  toolNo: string | null;
  toolDetails: string | null;
  qcRequired: boolean;
  outsourceVendorId: string | null;
  outsourceVendorText: string | null;
  /** Numeric text; jc_ops.outsource_cost is NOT NULL, pass '0' for none. */
  outsourceCost: string;
}

/** The plan fields the builder reads. A full `plans` row satisfies it once
 *  `itemId` has been checked non-null. */
export interface JcBuildPlan {
  id: string;
  code: string;
  companyId: string;
  itemId: string;
  itemCodeText: string | null;
  itemNameText: string | null;
  planQty: number;
  soLineId: string | null;
  jwLineId: string | null;
  /** Drawing Rev register — the plan's Item + Rev, copied onto the JC. */
  itemRevisionId: string | null;
  rawMaterialGradeId: string | null;
  rawMaterialGradeText: string | null;
  rawMaterialSizeId: string | null;
  rawMaterialSizeText: string | null;
  // ADR-193 phase 3a — RM item + qty per piece, copied onto the JC like grade/size.
  rawMaterialItemId: string | null;
  rmQtyPerPiece: number | null;
}

export interface JcBuildResult {
  jc: { id: string; code: string };
  /** Number of operations copied from the caller (before the default QC op). */
  opsCount: number;
  /** Codes of the OSP purchase requests auto-raised for outsource ops. */
  raisedPrCodes: string[];
  /** machine code → machine id resolved for ops that only carried a code. */
  machineIdByCode: Map<string, string>;
}

/** ADR-370 — before a Job Card is built from a plan: its SO line, ahead of the
 *  Rev row (lock order: order line → Rev), because the new Job Card's link to
 *  the line needs that line anyway. FOR SHARE, as Create Production Order takes
 *  it, so the two never upgrade a lock against each other. */
async function shareLockSoLine(tx: DbTransaction, soLineId: string | null): Promise<void> {
  if (!soLineId) return;
  await tx.execute(sql`
    SELECT 1 FROM public.sales_order_lines sol WHERE sol.id = ${soLineId}::uuid FOR SHARE OF sol`);
}

/** Build a Job Card from a plan + a list of operations, inside the caller's
 *  transaction. This is the body of the old `executeManufacture`, lifted out so
 *  a Production Order (ADR-170) builds its Job Card by exactly the same steps:
 *
 *    1. insert the job_cards row (next IN-JC code, order_qty = opts.orderQty
 *       and, when the caller passes none, the plan qty as it always was; the
 *       plan's SO / JW line, the plan's raw-material snapshot, due date,
 *       production order link);
 *    2. resolve machine ids for ops that only carry a machine code;
 *    3. copy the ops → jc_ops, appending the default terminal QC op when
 *       `needsDefaultQcOp` says so (ADR-069 Rule B);
 *    4. `afterOpsInserted` hook — Execute uses it to write the routing back to
 *       the route card at the same point it always did; the Production Order
 *       path passes nothing (the route card IS the source, nothing to write back);
 *    5. auto-raise one JW_OSP purchase request per outsource op.
 *
 *  It does NOT touch the plan row or write an activity log — each caller does
 *  that in its own words. */
export async function buildJobCardFromOps(
  tx: DbTransaction,
  opts: {
    plan: JcBuildPlan;
    ops: JcBuildOp[];
    user: AuthContext;
    companyId: string;
    /** job_cards.due_date. Execute passes null (as it always did); a Production
     *  Order passes its target date. */
    dueDate: string | null;
    /** Set when a Production Order is building this JC — the stock cascades
     *  read it as their OFF switch. */
    productionOrderId?: string | null;
    /** `job_cards.order_qty` — how many pieces THIS card is for. Omitted means
     *  the whole plan qty, which is what Execute has always built, so the old
     *  path is byte-for-byte unchanged. A Production Order passes its own Order
     *  Qty instead: since ADR-182 a plan of 50 may be covered by 20 + 20 + 10,
     *  and each card must be built for its own order, not for the plan. */
    orderQty?: number;
    /** ADR-182 — the size the store really had / really cut, snapshotted on the
     *  Production Order and carried onto the card so the traveller prints it.
     *  Execute passes nothing. */
    actualSize?: string | null;
    afterOpsInserted?: (ctx: {
      jc: { id: string; code: string };
      machineIdByCode: Map<string, string>;
    }) => Promise<void>;
  },
): Promise<JcBuildResult> {
  const { plan, ops, user, companyId } = opts;
  await shareLockSoLine(tx, plan.soLineId);
  // ADR-290 Step 3 — Execute (Manufacture) and a Production Order both build
  // their Job Card here: only on a Rev whose release status allows work.
  await assertRevReleasedForWork(tx, companyId, plan.itemRevisionId ?? null);
  // ADR-292 — Drawing Rev strict switch: a MAKE item needs a Rev.
  await assertMakeItemHasRev(tx, companyId, plan.itemId, plan.itemRevisionId ?? null);
  const today = todayIso();
  const jcCode = await nextJcCode(tx, companyId);
  // How many pieces THIS card is for — the Production Order's Order Qty since
  // ADR-182, the whole plan qty on the old Execute path. Everything built below
  // (the card AND the OSP purchase requests raised for its outsource ops) must
  // use this one number: a 50-piece plan covered by 20 + 20 + 10 must send the
  // vendor three requests for 20, 20 and 10, never three for 50.
  const jcOrderQty = opts.orderQty ?? plan.planQty;

  const jcRows = await tx
    .insert(jobCards)
    .values({
      companyId,
      code: jcCode,
      jcDate: today,
      itemId: plan.itemId,
      orderQty: jcOrderQty,
      priority: 'normal',
      dueDate: opts.dueDate,
      productionOrderId: opts.productionOrderId ?? null,
      // A plan sources from either an SO line or a JW line (never both);
      // pass whichever is set so the JC links back to the right order.
      sourceSoLineId: plan.soLineId ?? null,
      sourceJwLineId: plan.jwLineId ?? null,
      // Drawing Rev register — the JC is for the plan's Item + Rev.
      itemRevisionId: plan.itemRevisionId ?? null,
      // Raw material carried down from the plan (0106) so the JC header and the
      // printed JC show what the part is cut from without anyone re-typing it.
      // The TEXT is copied from the plan's own snapshot, never re-read from the
      // master — the JC must record exactly what the plan said, even if the
      // grade or size has since been renamed.
      rawMaterialGradeId: plan.rawMaterialGradeId,
      rawMaterialGradeText: plan.rawMaterialGradeText,
      rawMaterialSizeId: plan.rawMaterialSizeId,
      rawMaterialSizeText: plan.rawMaterialSizeText,
      // ADR-193 phase 3a — RM item + qty per piece, from the plan's snapshot.
      rawMaterialItemId: plan.rawMaterialItemId,
      rmQtyPerPiece: plan.rmQtyPerPiece,
      // ADR-182 — what was really cut, beside the master-picked size above.
      actualSize: opts.actualSize ?? null,
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning({ id: jobCards.id, code: jobCards.code });
  const jc = jcRows[0]!;

  // Resolve a machine_id FK for ops that only carry machine_code_text (route-card
  // fallback, ADR-012 #10) so the Job Card ops land first-class and appear in the
  // machine queue directly. Unmatched codes stay text-only (the queue resolves
  // those by code at read time). Company-scoped, soft-delete filtered.
  const unresolvedCodes = [
    ...new Set(
      ops
        .filter((op) => !op.machineId && op.machineCodeText)
        .map((op) => op.machineCodeText as string),
    ),
  ];
  const machineIdByCode = new Map<string, string>();
  if (unresolvedCodes.length > 0) {
    const mrows = await tx
      .select({ id: machines.id, code: machines.code })
      .from(machines)
      .where(
        and(
          eq(machines.companyId, companyId),
          isNull(machines.deletedAt),
          inArray(machines.code, unresolvedCodes),
        ),
      );
    for (const m of mrows) machineIdByCode.set(m.code, m.id);
  }

  // Copy ops → jc_ops, backfilling machine_id from the code where possible.
  // Capture the created jc_op ids (by op_seq) so outsource ops can be linked to
  // their auto-raised PRs below.
  const opRows = ops.map((op) => ({
    companyId,
    jobCardId: jc.id,
    opSeq: op.opSeq,
    machineId:
      op.machineId ??
      (op.machineCodeText ? (machineIdByCode.get(op.machineCodeText) ?? null) : null),
    machineCodeText: op.machineCodeText,
    operation: op.operation,
    opType: op.opType,
    cycleTimeMin: op.cycleTimeMin,
    program: op.program,
    toolNo: op.toolNo,
    toolDetails: op.toolDetails,
    qcRequired: op.qcRequired,
    outsourceVendorId: op.outsourceVendorId,
    outsourceVendorText: op.outsourceVendorText,
    outsourceCost: op.outsourceCost,
    createdBy: user.id,
    updatedBy: user.id,
  }));
  // Rule B (ADR-069): guarantee a terminal QC op so the JC's finished goods are
  // credited to stock (qc_accept fires only on the last op). Route cards without
  // a final QC would otherwise never credit stock (SPACER / IN-JC-26-00007).
  if (needsDefaultQcOp(opRows)) {
    opRows.push({
      companyId,
      jobCardId: jc.id,
      opSeq: opRows[opRows.length - 1]!.opSeq + 1,
      machineId: null,
      machineCodeText: 'QC',
      operation: DEFAULT_FINAL_QC_OP,
      opType: 'qc',
      cycleTimeMin: '0',
      program: null,
      toolNo: null,
      toolDetails: null,
      qcRequired: true,
      outsourceVendorId: null,
      outsourceVendorText: null,
      outsourceCost: '0',
      createdBy: user.id,
      updatedBy: user.id,
    });
  }
  const insertedOps = await tx.insert(jcOps).values(opRows).returning({
    id: jcOps.id,
    opSeq: jcOps.opSeq,
    opType: jcOps.opType,
    operation: jcOps.operation,
    outsourceVendorId: jcOps.outsourceVendorId,
    outsourceVendorText: jcOps.outsourceVendorText,
    outsourceCost: jcOps.outsourceCost,
  });

  if (opts.afterOpsInserted) await opts.afterOpsInserted({ jc, machineIdByCode });

  // Auto-raise a JW_OSP purchase request for every op ticked "Outsource".
  // Mirrors the manual OSP-PR flow (op-entry/osp-cascade) but fires at plan
  // execute: the buyer then converts each PR → PO (editable) via the existing
  // createPurchaseOrderFromPr bridge. The PR carries source_jc_op_id +
  // source_so_line_id so the whole PO→DC→GRN→QC chain traces back to this JC op
  // and its Sales Order (keeps SO-wise stock exact — see the outsource ADR).
  const outsourceOps = insertedOps.filter((o) => o.opType === 'outsource');
  const raisedPrCodes: string[] = [];
  for (const op of outsourceOps) {
    const prCode = await nextSeriesCode(tx, 'pr', companyId, 'IN-JWPR-');
    const prRows = await tx
      .insert(purchaseRequests)
      .values({
        companyId,
        code: prCode,
        prDate: today,
        status: 'open',
        prType: 'jw_osp',
        vendorId: op.outsourceVendorId ?? null,
        // PR needs a vendor id OR text; flag "to be decided at PO time" when the
        // op carries neither.
        vendorCodeText: op.outsourceVendorId ? null : (op.outsourceVendorText ?? OSP_VENDOR_TBD),
        itemId: plan.itemId,
        itemCodeText: plan.itemCodeText ?? null,
        itemName: plan.itemNameText ?? null,
        // The qty this CARD is for, not the plan's (ADR-182 review). The PR
        // carries source_jc_op_id, so the whole PO → outward DC → GRN →
        // Incoming QC chain inherits it; the plan qty here let a 20-piece op be
        // over-received against a 50-piece request.
        qty: jcOrderQty,
        estCost: op.outsourceCost ?? '0',
        sourceJcOpId: op.id,
        sourceSoLineId: plan.soLineId ?? null,
        operation: op.operation,
        remarks: `Auto OSP PR from plan ${plan.code} — op "${op.operation}" (${jc.code})`,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning({ id: purchaseRequests.id, code: purchaseRequests.code });
    const pr = prRows[0]!;
    raisedPrCodes.push(pr.code);

    await tx
      .update(jcOps)
      .set({ outsourcePrId: pr.id, outsourceStatus: 'pr_raised', updatedBy: user.id })
      .where(eq(jcOps.id, op.id));
  }

  return { jc, opsCount: ops.length, raisedPrCodes, machineIdByCode };
}

async function executeManufacture(
  tx: DbTransaction,
  plan: typeof plans.$inferSelect,
  user: AuthContext,
): Promise<ExecutePlanResult> {
  const ops = await tx
    .select()
    .from(planOps)
    .where(and(eq(planOps.planId, plan.id), isNull(planOps.deletedAt)))
    .orderBy(asc(planOps.opSeq));
  if (ops.length === 0) {
    throw new ValidationError('Add at least one operation before running this plan.');
  }
  // Routing rule: a QC op may not sit directly after an OSP op. A plan-born JC
  // is never a rework/repair child, so no exemption. Checked on the plan's own
  // ops (already ordered by op_seq), before the terminal QC op is appended.
  assertNoQcDirectlyAfterOutsource(ops);
  if (!plan.itemId) {
    throw new ValidationError('Please select the Item Code from Item Master first.');
  }
  const itemId = plan.itemId;

  let routeCardSentForApproval = false;
  let routeCardNotSentReason: string | undefined;
  const built = await buildJobCardFromOps(tx, {
    plan: { ...plan, itemId },
    ops,
    user,
    companyId: plan.companyId,
    dueDate: null,
    // Route-card auto-save (ADR-051 write half): remember this item's routing so
    // the next plan for the same item can load it straight back. Fed from the
    // PLAN's ops — never the inserted jc_ops, which may carry the
    // system-appended terminal QC op (ADR-069 Rule B); saving that would make
    // the routing grow one QC op per cycle. Same transaction as the JC, so a
    // failure unwinds both. Runs at the same point it always did — after the
    // ops are inserted, before the OSP PRs are raised.
    // ADR-218: the ROUTING is still remembered here, but the raw material is
    // NOT — this path can only fill a blank half on the card, never replace
    // what it already holds. The card is the author; this is not.
    afterOpsInserted: async ({ jc: builtJc, machineIdByCode }) => {
      const routeCardOpsFromPlan: CreateRouteCardOpInput[] = ops.map((op) => ({
        machineId:
          op.machineId ??
          (op.machineCodeText ? (machineIdByCode.get(op.machineCodeText) ?? null) : null),
        machineCodeText: op.machineCodeText,
        operation: op.operation,
        opType: op.opType,
        cycleTimeMin: Number(op.cycleTimeMin),
        program: op.program,
        toolNo: op.toolNo,
        toolDetails: op.toolDetails,
        qcRequired: op.qcRequired,
        ospVendorId: op.outsourceVendorId,
        ospVendorCodeText: op.outsourceVendorText,
        ospLeadDays: null,
      }));
      const writeBack = await saveRouteCardForItem(
        tx,
        plan.companyId,
        itemId,
        routeCardOpsFromPlan,
        user,
        plan.code,
        {
          rawMaterialGradeId: plan.rawMaterialGradeId,
          rawMaterialGradeText: plan.rawMaterialGradeText,
          rawMaterialSizeId: plan.rawMaterialSizeId,
          rawMaterialSizeText: plan.rawMaterialSizeText,
          rawMaterialItemId: plan.rawMaterialItemId,
          rmQtyPerPiece: plan.rmQtyPerPiece,
        },
        // Drawing Rev register — write back to THIS Item + Rev's card.
        plan.itemRevisionId ?? null,
        builtJc.id,
      );
      // ADR-282 — the card and Rev this Job Card is built on.
      await recordRouteCardOutcome(tx, builtJc.id, writeBack, {
        companyId: plan.companyId,
        itemId,
        itemRevisionId: plan.itemRevisionId ?? null,
        userId: user.id,
      });
      routeCardSentForApproval = writeBack?.sentForApproval === true;
      routeCardNotSentReason = writeBack?.notSentReason;
    },
  });
  const { jc, raisedPrCodes } = built;

  await tx
    .update(plans)
    .set({
      planStatus: 'jc_created',
      jcId: jc.id,
      updatedBy: user.id,
    })
    .where(eq(plans.id, plan.id));

  await logPlanExecuted(
    tx,
    plan,
    {
      newStatus: 'jc_created',
      jc,
      prCodes: raisedPrCodes,
      summary:
        raisedPrCodes.length > 0
          ? `${plan.code} → JC ${jc.code} (${labelOf(PLAN_TYPE_LABEL, plan.planType)}, ${ops.length} operations) + OSP PR ${raisedPrCodes.join(', ')}`
          : `${plan.code} → JC ${jc.code} (${labelOf(PLAN_TYPE_LABEL, plan.planType)}, ${ops.length} operations)`,
    },
    user,
  );

  return {
    plan: await getPlanInTx(tx, plan.id, plan.companyId),
    jcCode: jc.code,
    ...(routeCardSentForApproval ? { routeCardSentForApproval: true } : {}),
    ...(routeCardNotSentReason ? { routeCardNotSentReason } : {}),
  };
}

async function executeDirectPurchase(
  tx: DbTransaction,
  plan: typeof plans.$inferSelect,
  user: AuthContext,
): Promise<ExecutePlanResult> {
  if (!plan.dpVendorId && !plan.dpVendorCodeText) {
    throw new ValidationError('Vendor is required for a Buy plan.');
  }
  const today = todayIso();
  // A Buy plan raises a STANDARD (material) PR, so it takes the standard
  // IN-PR- series (docs/NAMING.md). IN-JWPR- is for job-work / OSP PRs only.
  const prCode = await nextSeriesCode(tx, 'pr', plan.companyId, 'IN-PR-');

  const prRows = await tx
    .insert(purchaseRequests)
    .values({
      companyId: plan.companyId,
      code: prCode,
      prDate: today,
      status: 'open',
      vendorId: plan.dpVendorId ?? null,
      vendorCodeText: plan.dpVendorCodeText ?? null,
      itemId: plan.itemId ?? null,
      itemCodeText: plan.itemCodeText ?? null,
      itemName: plan.itemNameText ?? null,
      qty: plan.planQty,
      estCost: plan.dpCost ?? '0',
      requiredDate: plan.plannedEndDate ?? null,
      sourceSoLineId: plan.soLineId ?? null,
      remarks: `Auto from plan ${plan.code} (direct_purchase)`,
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning();
  const pr = prRows[0]!;

  await tx
    .update(plans)
    .set({
      planStatus: 'pr_created',
      dpPrId: pr.id,
      updatedBy: user.id,
    })
    .where(eq(plans.id, plan.id));

  await logPlanExecuted(
    tx,
    plan,
    {
      newStatus: 'pr_created',
      jc: null,
      prCodes: [pr.code],
      summary: `${plan.code} → PR ${pr.code} (Buy)`,
    },
    user,
  );

  return {
    plan: await getPlanInTx(tx, plan.id, plan.companyId),
    primaryPrCode: pr.code,
  };
}

async function executeFullOutsource(
  tx: DbTransaction,
  plan: typeof plans.$inferSelect,
  user: AuthContext,
): Promise<ExecutePlanResult> {
  if (!plan.foVendorId && !plan.foVendorCodeText) {
    throw new ValidationError('Vendor is required for a Full Outsource plan.');
  }
  if (!plan.foProcess) {
    throw new ValidationError('Process is required for a Full Outsource plan.');
  }
  await shareLockSoLine(tx, plan.soLineId);
  // ADR-290 Step 3 — the seeded Job Card is new work on the plan's Rev.
  await assertRevReleasedForWork(tx, plan.companyId, plan.itemRevisionId ?? null);
  const today = todayIso();

  // Seed a Job Card with ONE default outsource op (the default OSP route), so a
  // full-outsource plan lands as an editable JC op — vendor/cost prefilled from
  // the plan, adjustable on the JC — instead of only a PR. Requires a resolved
  // itemId (job_cards.item_id is NOT NULL); a text-only plan keeps the PR-only
  // path. No QC op is added: OSP returns are QC'd via incoming QC (grn_qc),
  // consistent with Rule B (needsDefaultQcOp) which skips outsource JCs.
  let jc: { id: string; code: string } | null = null;
  let ospOpId: string | null = null;
  if (plan.itemId) {
    const seedJcCode = await nextJcCode(tx, plan.companyId);
    const seededJc = await tx
      .insert(jobCards)
      .values({
        companyId: plan.companyId,
        code: seedJcCode,
        jcDate: today,
        itemId: plan.itemId,
        orderQty: plan.planQty,
        priority: 'normal',
        sourceSoLineId: plan.soLineId ?? null,
        sourceJwLineId: plan.jwLineId ?? null,
        itemRevisionId: plan.itemRevisionId ?? null,
        // Same raw-material carry-down as the manufacture path: FK plus the
        // plan's own text snapshot (not a fresh read of the master).
        rawMaterialGradeId: plan.rawMaterialGradeId,
        rawMaterialGradeText: plan.rawMaterialGradeText,
        rawMaterialSizeId: plan.rawMaterialSizeId,
        rawMaterialSizeText: plan.rawMaterialSizeText,
        rawMaterialItemId: plan.rawMaterialItemId,
        rmQtyPerPiece: plan.rmQtyPerPiece,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning({ id: jobCards.id, code: jobCards.code });
    jc = seededJc[0]!;
    const seededOp = await tx
      .insert(jcOps)
      .values({
        companyId: plan.companyId,
        jobCardId: jc.id,
        opSeq: 1,
        machineId: null,
        machineCodeText: null,
        operation: plan.foProcess ?? 'Outsource',
        opType: 'outsource',
        cycleTimeMin: '0',
        program: null,
        toolDetails: null,
        qcRequired: false,
        outsourceVendorId: plan.foVendorId ?? null,
        outsourceVendorText: plan.foVendorId ? null : (plan.foVendorCodeText ?? null),
        outsourceCost: plan.foRate ?? '0',
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning({ id: jcOps.id });
    ospOpId = seededOp[0]!.id;
  }

  // 1. Primary JW PR. When a JC op was seeded, link the PR to it (jw_osp +
  //    source_jc_op_id) so the PO→DC→GRN→QC chain traces back to the op.
  const jwCode = await nextSeriesCode(tx, 'pr', plan.companyId, 'IN-JWPR-');
  const jwRows = await tx
    .insert(purchaseRequests)
    .values({
      companyId: plan.companyId,
      code: jwCode,
      prDate: today,
      status: 'open',
      // Always job work (IN-JWPR- series), so it converts to a Job Work PO
      // even when no JC op was seeded; the op link is added when there is one.
      prType: 'jw_osp' as const,
      ...(ospOpId ? { sourceJcOpId: ospOpId } : {}),
      vendorId: plan.foVendorId ?? null,
      vendorCodeText: plan.foVendorCodeText ?? null,
      itemId: plan.itemId ?? null,
      itemCodeText: plan.itemCodeText ?? null,
      itemName: plan.itemNameText ?? null,
      qty: plan.planQty,
      estCost: plan.foRate ?? '0',
      requiredDate: plan.foDeliveryDate ?? null,
      sourceSoLineId: plan.soLineId ?? null,
      operation: plan.foProcess ?? 'OUTSOURCE',
      remarks: `Auto from plan ${plan.code} (full_outsource: ${plan.foProcess})`,
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning();
  const jwPr = jwRows[0]!;

  if (ospOpId) {
    await tx
      .update(jcOps)
      .set({ outsourcePrId: jwPr.id, outsourceStatus: 'pr_raised', updatedBy: user.id })
      .where(eq(jcOps.id, ospOpId));
  }

  // 2. NO material PR (ADR-095). A full-outsource job buys the finished part
  // from the vendor — the vendor supplies his own material. One JW PR is the
  // whole procurement for this plan.
  //
  // This also keeps the stock ledger honest. With no BOM the raw and finished
  // part share one item code, so buying material AND receiving the vendor's
  // return would credit the same pieces twice (+qty on the material GRN, +qty
  // again on the return, which is the JC's last op) — 2× booked for 1× physical.
  // Raising nothing here leaves exactly one credit, on the return.
  //
  // fo_mat_pr_id is left NULL going forward; legacy rows that already carry one
  // keep it, and the read paths (plan detail, SO-planning workflow) still show
  // theirs.

  await tx
    .update(plans)
    .set({
      planStatus: jc ? 'jc_created' : 'pr_created',
      ...(jc ? { jcId: jc.id } : {}),
      foPrId: jwPr.id,
      foMatPrId: null,
      updatedBy: user.id,
    })
    .where(eq(plans.id, plan.id));

  await logPlanExecuted(
    tx,
    plan,
    {
      newStatus: jc ? 'jc_created' : 'pr_created',
      jc,
      prCodes: [jwPr.code],
      summary: `${plan.code} → ${jc ? `JC ${jc.code} + ` : ''}PR ${jwPr.code} (Full Outsource)`,
    },
    user,
  );

  const out: ExecutePlanResult = {
    plan: await getPlanInTx(tx, plan.id, plan.companyId),
    primaryPrCode: jwPr.code,
  };
  if (jc) out.jcCode = jc.code;
  return out;
}

// ─── Planning dashboard ───────────────────────────────────────────────────

export async function getPlanningDashboard(user: AuthContext): Promise<PlanningDashboardResponse> {
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const [statusCounts, recentRows, needsPlanningRows] = await Promise.all([
      // ADR-185 — counted by the status each row SHOWS (EFFECTIVE_STATUS_SQL),
      // the same expression the list filters on.
      tx
        .select({ status: sql<string>`${EFFECTIVE_STATUS_SQL}`, c: count() })
        .from(plans)
        .where(and(eq(plans.companyId, companyId), isNull(plans.deletedAt)))
        .groupBy(sql`1`),
      tx
        .select({
          plan: plans,
          itemCode: items.code,
          itemName: items.name,
          itemRevision: SO_LINE_REVISION,
          drawingRev: PLAN_DRAWING_REV_SQL,
          clientPoLineNo: SO_LINE_CLIENT_PO_LINE_NO,
          rmItemCode: PLAN_RM_ITEM_CODE_SQL,
          mlIsAssembly: PLAN_ML_IS_ASSEMBLY_SQL,
          soInternalNo: PLAN_SO_INTERNAL_NO_SQL,
        })
        .from(plans)
        .leftJoin(items, and(eq(items.id, plans.itemId), isNull(items.deletedAt)))
        // LEFT, never inner: a JW-sourced or ad-hoc plan has no SO line and must
        // still count towards, and appear on, the dashboard.
        .leftJoin(
          salesOrderLines,
          and(eq(salesOrderLines.id, plans.soLineId), isNull(salesOrderLines.deletedAt)),
        )
        .leftJoin(
          jobWorkOrderLines,
          and(eq(jobWorkOrderLines.id, plans.jwLineId), isNull(jobWorkOrderLines.deletedAt)),
        )
        .where(and(eq(plans.companyId, companyId), isNull(plans.deletedAt)))
        .orderBy(desc(plans.planDate), asc(plans.code))
        .limit(50),
      // needsPlanning = open SO lines on open SOs with qty still TO PLAN (ADR-185,
      // lib/so-line-coverage.ts) — the same rows the Needs Planning table lists.
      // Counts each unplanned SO line once. Same shape as the legacy renderPlanDashboard
      // "Needs Planning" tile: open SO lines that haven't been planned yet.
      tx.execute(sql`
        SELECT COUNT(*)::int AS c
        FROM public.sales_order_lines sol
        JOIN public.sales_orders so ON so.id = sol.sales_order_id
        WHERE so.company_id = ${companyId}::uuid
          AND so.status = 'open'
          AND so.deleted_at IS NULL
          AND sol.deleted_at IS NULL
          AND sol.status = 'open'
          -- ADR-185 — exactly the rows the Needs Planning table lists.
          AND sol.order_qty > ${sql.raw(soLineCoveredRaw('sol'))}
      `),
    ]);

    const byStatus = new Map<string, number>();
    for (const r of statusCounts) byStatus.set(r.status, Number(r.c));

    const recentIds = recentRows.map((r) => r.plan.id);
    const opsCounts = new Map<string, number>();
    if (recentIds.length > 0) {
      const opsAgg = await tx
        .select({ planId: planOps.planId, c: count() })
        .from(planOps)
        .where(and(inArray(planOps.planId, recentIds), isNull(planOps.deletedAt)))
        .groupBy(planOps.planId);
      for (const r of opsAgg) opsCounts.set(r.planId, Number(r.c));
    }

    const needsPlanning = Number((needsPlanningRows as unknown as Array<{ c: number }>)[0]?.c ?? 0);

    return {
      generatedAt: new Date().toISOString(),
      kpi: {
        needsPlanning,
        inPlanning: byStatus.get('in_planning') ?? 0,
        planned: byStatus.get('planned') ?? 0,
        jcCreated: byStatus.get('jc_created') ?? 0,
        prCreated: byStatus.get('pr_created') ?? 0,
        inProduction: byStatus.get('in_production') ?? 0,
        rcPending: byStatus.get('route_card_pending') ?? 0,
        rcApprovalPending: byStatus.get('route_card_approval_pending') ?? 0,
        rcCreated: byStatus.get('gen_production_order') ?? 0,
        partlyInProduction: byStatus.get('partly_in_production') ?? 0,
        complete: byStatus.get('complete') ?? 0,
      },
      recentPlans: recentRows.map((r) => ({
        ...toPlan(r.plan, r.rmItemCode, r.mlIsAssembly, r.drawingRev),
        soInternalNo: r.soInternalNo ?? null,
        itemCode: r.itemCode ?? null,
        // Null passed through, not coerced to a blank string: the UI has to be
        // able to tell "this plan has no SO line" from "the revision is empty".
        itemRevision: r.itemRevision ?? null,
        clientPoLineNo: r.clientPoLineNo ?? null,
        itemName: r.itemName ?? null,
        opsCount: opsCounts.get(r.plan.id) ?? 0,
      })),
    };
  });
}

// ─── Needs Planning (PL-3b) ── lives in unplanned-orders.ts (paged, ADR-201).
export { getUnplannedOrders } from './unplanned-orders';

// ─── Internals ────────────────────────────────────────────────────────────

async function insertOps(
  tx: DbTransaction,
  companyId: string,
  planId: string,
  ops: PlanOpInput[],
  user: AuthContext,
): Promise<void> {
  const seen = new Set<number>();
  for (const [i, op] of ops.entries()) {
    if (seen.has(op.opSeq)) {
      throw new ValidationError(
        `Row #${i + 1}: Op ${opSrNo(op.opSeq)} is used twice. Each Op number must be unique.`,
      );
    }
    seen.add(op.opSeq);
  }
  // Routing rule: a QC op may not sit directly after an OSP op. Refused at plan
  // save (create and edit both land here) so the bad routing never reaches
  // execute. Ordered by op_seq because the payload order is not guaranteed.
  assertNoQcDirectlyAfterOutsource(
    [...ops]
      .sort((a, b) => a.opSeq - b.opSeq)
      .map((op) => ({ opType: op.opType ?? 'process', opSeq: op.opSeq })),
  );
  const values = ops.map((op) => ({
    companyId,
    planId,
    opSeq: op.opSeq,
    machineId: op.machineId ?? null,
    machineCodeText: op.machineCodeText ?? null,
    operation: op.operation,
    opType: op.opType ?? 'process',
    cycleTimeMin: (op.cycleTimeMin ?? 0).toFixed(2),
    program: op.program ?? null,
    toolNo: op.toolNo ?? null,
    toolDetails: op.toolDetails ?? null,
    qcRequired: op.qcRequired ?? false,
    outsourceVendorId: op.outsourceVendorId ?? null,
    outsourceVendorText: op.outsourceVendorText ?? null,
    outsourceCost: (op.outsourceCost ?? 0).toFixed(2),
    createdBy: user.id,
    updatedBy: user.id,
  }));
  await tx.insert(planOps).values(values);
}

async function getPlanInTx(tx: DbTransaction, id: string, companyId: string): Promise<PlanDetail> {
  const headers = await tx
    .select({
      plan: plans,
      itemCode: items.code,
      itemName: items.name,
      itemRevision: SO_LINE_REVISION,
      drawingRev: PLAN_DRAWING_REV_SQL,
      clientPoLineNo: SO_LINE_CLIENT_PO_LINE_NO,
      // ADR-185 — same facts, same SQL as getPlan and the Plans list.
      coveredQty: PLAN_COVERED_QTY_SQL,
      pendingQty: PLAN_PENDING_QTY_SQL,
      activeOrderCount: PLAN_ACTIVE_ORDER_COUNT_SQL,
      openOrderCount: PLAN_OPEN_ORDER_COUNT_SQL,
      hasRouteCard: HAS_ROUTE_CARD_SQL,
      routeCardUsable: ROUTE_CARD_USABLE_SQL,
      rmItemCode: PLAN_RM_ITEM_CODE_SQL,
      mlIsAssembly: PLAN_ML_IS_ASSEMBLY_SQL,
      soInternalNo: PLAN_SO_INTERNAL_NO_SQL,
    })
    .from(plans)
    .leftJoin(items, and(eq(items.id, plans.itemId), isNull(items.deletedAt)))
    // LEFT, never inner: a JW-sourced or ad-hoc plan has no SO line, and a
    // write-back that dropped such a plan would fail the write it just made.
    .leftJoin(
      salesOrderLines,
      and(eq(salesOrderLines.id, plans.soLineId), isNull(salesOrderLines.deletedAt)),
    )
    .leftJoin(
      jobWorkOrderLines,
      and(eq(jobWorkOrderLines.id, plans.jwLineId), isNull(jobWorkOrderLines.deletedAt)),
    )
    .where(and(eq(plans.id, id), eq(plans.companyId, companyId)))
    .limit(1);
  const row = headers[0];
  if (!row) throw new NotFoundError('Plan not found. Refresh the page.');
  const opRows = await tx
    .select()
    .from(planOps)
    .where(and(eq(planOps.planId, id), isNull(planOps.deletedAt)))
    .orderBy(asc(planOps.opSeq));
  return {
    ...toPlan(row.plan, row.rmItemCode, row.mlIsAssembly, row.drawingRev),
    soInternalNo: row.soInternalNo ?? null,
    itemCode: row.itemCode ?? null,
    // Null passed through, not coerced to a blank string: the UI has to be able
    // to tell "this plan has no SO line" from "the revision is empty".
    itemRevision: row.itemRevision ?? null,
    clientPoLineNo: row.clientPoLineNo ?? null,
    itemName: row.itemName ?? null,
    ops: opRows.map(toPlanOp),
    // Write-back shape: the caller re-applies the money gate before returning
    // (see hidePlanMoney, which sets this false). Default true so the field is
    // always present and the gate stays the single decision point.
    priceVisible: true,
    derivedStatus: derivePlanStatus({
      opsSource: row.plan.opsSource,
      planStatus: row.plan.planStatus,
      hasRouteCard: Boolean(row.hasRouteCard),
      routeCardUsable: Boolean(row.routeCardUsable),
      activeOrderCount: Number(row.activeOrderCount ?? 0),
      openOrderCount: Number(row.openOrderCount ?? 0),
      pendingQty: Number(row.pendingQty ?? 0),
    }),
    coveredQty: Number(row.coveredQty ?? 0),
    pendingQty: Number(row.pendingQty ?? 0),
  };
}

function toPlan(
  row: typeof plans.$inferSelect,
  rmItemCode: string | null,
  /** PLAN_ML_IS_ASSEMBLY_SQL from the same select. */
  mlIsAssembly: boolean | null = false,
  /** PLAN_DRAWING_REV_SQL from the same select. */
  drawingRev: string | null = null,
): Plan {
  return {
    id: row.id,
    companyId: row.companyId,
    code: row.code,
    planDate: row.planDate,
    planStatus: row.planStatus,
    planType: row.planType,
    // Stored as text with a CHECK (0133); the two values are the shared enum.
    opsSource: row.opsSource as PlanOpsSource,
    soLineId: row.soLineId,
    jwLineId: row.jwLineId,
    itemRevisionId: row.itemRevisionId ?? null,
    drawingRev: drawingRev ?? null,
    soCodeText: row.soCodeText,
    lineNo: row.lineNo,
    itemId: row.itemId,
    itemCodeText: row.itemCodeText,
    itemNameText: row.itemNameText,
    orderQty: row.orderQty,
    planQty: row.planQty,
    plannedStartDate: row.plannedStartDate,
    plannedEndDate: row.plannedEndDate,
    // The plan's Customer Dispatch Date (migration 0137).
    customerDispatchDate: row.customerDispatchDate ?? null,
    rawMaterialGradeId: row.rawMaterialGradeId,
    rawMaterialGradeText: row.rawMaterialGradeText,
    rawMaterialSizeId: row.rawMaterialSizeId,
    rawMaterialSizeText: row.rawMaterialSizeText,
    rawMaterialItemId: row.rawMaterialItemId,
    rawMaterialItemCode: rmItemCode ?? null,
    rmQtyPerPiece: row.rmQtyPerPiece,
    bomMasterId: row.bomMasterId,
    bomParentCode: row.bomParentCode,
    bomChildCode: row.bomChildCode,
    mlPlanNodeId: row.mlPlanNodeId ?? null,
    mlIsAssembly: mlIsAssembly === true,
    jcId: row.jcId,
    dpVendorId: row.dpVendorId,
    dpVendorCodeText: row.dpVendorCodeText,
    dpCost: row.dpCost,
    dpRemarks: row.dpRemarks,
    dpPrId: row.dpPrId,
    foVendorId: row.foVendorId,
    foVendorCodeText: row.foVendorCodeText,
    foProcess: row.foProcess,
    foRate: row.foRate,
    foMaterialSrc: row.foMaterialSrc,
    foDeliveryDate: row.foDeliveryDate,
    foCostCenter: row.foCostCenter,
    foRemarks: row.foRemarks,
    foPrId: row.foPrId,
    foMatPrId: row.foMatPrId,
    materialPrId: row.materialPrId,
    requiredDocs: (Array.isArray(row.requiredDocs) ? row.requiredDocs : []) as PlanRequiredDoc[],
    remarks: row.remarks,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    createdBy: row.createdBy,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    updatedBy: row.updatedBy,
    deletedAt: row.deletedAt
      ? row.deletedAt instanceof Date
        ? row.deletedAt.toISOString()
        : String(row.deletedAt)
      : null,
    // ADR-235 (0220) — the cancel's reason and time (null while live).
    cancelReason: row.cancelReason ?? null,
    cancelledAt: row.cancelledAt
      ? row.cancelledAt instanceof Date
        ? row.cancelledAt.toISOString()
        : String(row.cancelledAt)
      : null,
  };
}

function toPlanOp(row: typeof planOps.$inferSelect): PlanOp {
  return {
    id: row.id,
    companyId: row.companyId,
    planId: row.planId,
    opSeq: row.opSeq,
    machineId: row.machineId,
    machineCodeText: row.machineCodeText,
    operation: row.operation,
    opType: row.opType,
    cycleTimeMin: row.cycleTimeMin,
    program: row.program,
    toolNo: row.toolNo,
    toolDetails: row.toolDetails,
    qcRequired: row.qcRequired,
    outsourceVendorId: row.outsourceVendorId,
    outsourceVendorText: row.outsourceVendorText,
    outsourceCost: row.outsourceCost,
    outsourcePrId: row.outsourcePrId,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    createdBy: row.createdBy,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt),
    updatedBy: row.updatedBy,
    deletedAt: row.deletedAt
      ? row.deletedAt instanceof Date
        ? row.deletedAt.toISOString()
        : String(row.deletedAt)
      : null,
  };
}

/**
 * Read-only document traceability for one plan (new-ERP navigation aid, not in
 * legacy). Mirrors getSalesOrderRelated: single withUserContext transaction so
 * RLS applies, an existence/visibility check, and every subquery company-scoped
 * + soft-delete filtered.
 *
 * Upstream (what this plan was built FROM):
 *   - plans.so_line_id      → sales_order_lines → sales_order (SO the plan lines up under)
 *   - plans.jw_line_id      → job_work_order_lines → job_work_order
 *   - plans.bom_master_id   → bom_masters
 *   - plans.item_id         → items (master)
 *
 * Downstream (generated by executePlan):
 *   - plans.jc_id           → job_cards
 *   - DISTINCT purchase_requests referenced by plans.dp_pr_id / fo_pr_id /
 *     fo_mat_pr_id / material_pr_id (this plan) + plan_ops.outsource_pr_id
 *     (this plan's ops).
 */
export async function getPlanRelated(id: string, user: AuthContext): Promise<DocumentTraceability> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const headers = await tx
      .select({
        id: plans.id,
        code: plans.code,
        planDate: plans.planDate,
        status: plans.planStatus,
        soLineId: plans.soLineId,
        jwLineId: plans.jwLineId,
        bomMasterId: plans.bomMasterId,
        jcId: plans.jcId,
        dpPrId: plans.dpPrId,
        foPrId: plans.foPrId,
        foMatPrId: plans.foMatPrId,
        materialPrId: plans.materialPrId,
      })
      .from(plans)
      .where(and(eq(plans.id, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
      .limit(1);
    const header = headers[0];
    if (!header) throw new NotFoundError('Plan not found. It may have been deleted.');

    const row = (
      id_: string,
      code: string,
      status: string | null,
      date: unknown,
      extra?: { linkId?: string; label?: string },
    ): RelatedRow => ({
      id: id_,
      code,
      status,
      date: toIsoDate(date),
      linkId: extra?.linkId ?? null,
      label: extra?.label ?? null,
    });

    // ── Upstream: source Sales Order (via SO line → header) ──────────────────
    const soRows = header.soLineId
      ? await tx
          .select({
            id: salesOrders.id,
            code: salesOrders.code,
            status: salesOrders.status,
            date: salesOrders.soDate,
          })
          .from(salesOrderLines)
          .innerJoin(salesOrders, eq(salesOrders.id, salesOrderLines.salesOrderId))
          .where(
            and(
              eq(salesOrderLines.id, header.soLineId),
              isNull(salesOrderLines.deletedAt),
              eq(salesOrders.companyId, companyId),
              isNull(salesOrders.deletedAt),
            ),
          )
          .limit(1)
      : [];

    // ── Upstream: source Job Work Order (via JW line → header) ───────────────
    const jwoRows = header.jwLineId
      ? await tx
          .select({
            id: jobWorkOrders.id,
            code: jobWorkOrders.code,
            status: jobWorkOrders.status,
            date: jobWorkOrders.jwDate,
          })
          .from(jobWorkOrderLines)
          .innerJoin(jobWorkOrders, eq(jobWorkOrders.id, jobWorkOrderLines.jobWorkOrderId))
          .where(
            and(
              eq(jobWorkOrderLines.id, header.jwLineId),
              isNull(jobWorkOrderLines.deletedAt),
              eq(jobWorkOrders.companyId, companyId),
              isNull(jobWorkOrders.deletedAt),
            ),
          )
          .limit(1)
      : [];

    // ── Upstream: BOM master ─────────────────────────────────────────────────
    const bomRows = header.bomMasterId
      ? await tx
          .select({
            id: bomMasters.id,
            code: bomMasters.bomNo,
            status: bomMasters.status,
            date: bomMasters.revisionDate,
          })
          .from(bomMasters)
          .where(
            and(
              eq(bomMasters.id, header.bomMasterId),
              eq(bomMasters.companyId, companyId),
              isNull(bomMasters.deletedAt),
            ),
          )
          .limit(1)
      : [];

    // ── Upstream: item under plan ────────────────────────────────────────────
    const planItems = (await loadRelatedItems(tx, 'plan', [id])).get(id) ?? [];

    // ── Downstream: generated Job Card ───────────────────────────────────────
    const jcRows = header.jcId
      ? await tx
          .select({ id: jobCards.id, code: jobCards.code, date: jobCards.jcDate })
          .from(jobCards)
          .where(
            and(
              eq(jobCards.id, header.jcId),
              eq(jobCards.companyId, companyId),
              isNull(jobCards.deletedAt),
            ),
          )
          .limit(1)
      : [];

    // ── Downstream: purchase requests referenced by this plan + its ops ──────
    const opPrRows = await tx
      .select({ prId: planOps.outsourcePrId })
      .from(planOps)
      .where(
        and(eq(planOps.planId, id), eq(planOps.companyId, companyId), isNull(planOps.deletedAt)),
      );
    const prIds = Array.from(
      new Set(
        [
          header.dpPrId,
          header.foPrId,
          header.foMatPrId,
          header.materialPrId,
          ...opPrRows.map((r) => r.prId),
        ].filter((v): v is string => Boolean(v)),
      ),
    );
    const prRows =
      prIds.length === 0
        ? []
        : await tx
            .select({
              id: purchaseRequests.id,
              code: purchaseRequests.code,
              status: purchaseRequests.status,
              date: purchaseRequests.prDate,
            })
            .from(purchaseRequests)
            .where(
              and(
                eq(purchaseRequests.companyId, companyId),
                isNull(purchaseRequests.deletedAt),
                inArray(purchaseRequests.id, prIds),
              ),
            )
            .orderBy(desc(purchaseRequests.prDate));

    // ── Downstream: Production Orders raised on this plan ────────────────────
    const proRows = await tx
      .select({
        id: productionOrders.id,
        code: productionOrders.code,
        status: productionOrders.status,
        date: sql<string>`(${productionOrders.createdAt} AT TIME ZONE 'Asia/Kolkata')::date::text`,
      })
      .from(productionOrders)
      .where(
        and(
          eq(productionOrders.planId, id),
          eq(productionOrders.companyId, companyId),
          isNull(productionOrders.deletedAt),
        ),
      )
      .orderBy(desc(productionOrders.createdAt));

    // A row names the plan's own SO / JWSO line, not every line of that order.
    const soItems = await loadRelatedItems(
      tx,
      'so',
      soRows.map((r) => r.id),
      { column: 'id', ids: [header.soLineId] },
    );
    const jwoItems = await loadRelatedItems(
      tx,
      'jwo',
      jwoRows.map((r) => r.id),
      { column: 'id', ids: [header.jwLineId] },
    );
    const bomItems = await loadRelatedItems(
      tx,
      'bom',
      bomRows.map((r) => r.id),
    );
    const jcItems = await loadRelatedItems(
      tx,
      'jobCard',
      jcRows.map((r) => r.id),
    );
    const prItems = await loadRelatedItems(
      tx,
      'purchaseRequest',
      prRows.map((r) => r.id),
    );
    const proItems = await loadRelatedItems(
      tx,
      'productionOrder',
      proRows.map((r) => r.id),
    );

    // ── Upstream sections ────────────────────────────────────────────────────
    const soSection = section(
      'sales-order',
      'Sales Order',
      '📄',
      'sales-order',
      soRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: soItems },
    );
    const jwoSection = section(
      'job-work-order',
      'Job Work Order',
      '🛠',
      'job-work-order',
      jwoRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: jwoItems },
    );
    const bomSection = section(
      'bom-master',
      'BOM Master',
      '📐',
      'bom-master',
      bomRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: bomItems },
    );
    const itemTab = itemSection('item', 'Item', '📦', planItems);

    // ── Downstream sections ──────────────────────────────────────────────────
    const proSection = section(
      'production-orders',
      'Production Orders',
      '⚙',
      'production-order',
      proRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: proItems },
    );
    const jcSection = section(
      'job-card',
      'Job Card',
      '📋',
      'job-card',
      jcRows.map((r) => row(r.id, r.code, null, r.date)),
      { items: jcItems },
    );
    const prSection = section(
      'purchase-requests',
      'Purchase Requests',
      '📝',
      'purchase-request',
      prRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: prItems },
    );

    const upstream = [soSection, jwoSection, bomSection, itemTab];
    const downstream = [proSection, jcSection, prSection];
    return {
      self: { module: 'plans', code: header.code },
      upstream,
      downstream,
      related: [],
      timeline: buildTimeline(
        {
          ts: toIsoDate(header.planDate),
          label: 'Plan created',
          code: header.code,
          routeKind: 'plan',
          linkId: id,
          items: planItems,
        },
        [...upstream, ...downstream],
      ),
    };
  });
}

// ─── SO stock reservation (ADR-180) ──────────────────────────────────────
// Booking model: reserving marks stock as promised to an order line and does
// NOT move it. Physical stock stays put; only AVAILABLE falls. All the
// arithmetic, the item row lock and the audit trail live in one shared place,
// `lib/stock-reservation.ts`, so the planning screen, the production close and
// the dispatch path can never disagree about what is reserved.

/** The Sales Order a line belongs to — the document a reservation row logs on. */
async function soIdOfLine(tx: DbTransaction, soLineId: string): Promise<string | null> {
  const r = await tx
    .select({ soId: salesOrderLines.salesOrderId })
    .from(salesOrderLines)
    .where(eq(salesOrderLines.id, soLineId))
    .limit(1);
  return r[0]?.soId ?? null;
}

export async function reserveStock(
  input: ReserveStockInput,
  user: AuthContext,
): Promise<ReservationActionResult> {
  // Booking stock to an order is a planner's act, gated by the planning form —
  // never an open stock-changing endpoint.
  await requireFormAccess(user, 'plan_create', 'entry');
  const companyId = requireCompany(user);
  if (input.qty <= 0) throw new ValidationError('Reserve qty must be greater than 0');

  return withUserContext(user, async (tx) => {
    const itemCode = await itemCodeFor(tx, input.itemId);
    const created = await createReservation(
      tx,
      {
        companyId,
        soLineId: input.soLineId,
        soCodeText: input.soCodeText,
        lineNo: input.lineNo,
        itemId: input.itemId,
        itemCodeText: itemCode,
        qty: input.qty,
        // The public route always books a MANUAL reservation. Only the
        // Production Order close may claim 'auto_production'.
        source: 'manual',
        remarks: input.remarks ?? null,
      },
      user,
    );
    if (!created) {
      const position = await readStockPosition(tx, companyId, input.itemId);
      return { reservations: [], qtyMoved: 0, ...position };
    }

    // ADR-197 — a booking is logged on its Sales Order (the document), at the
    // line it was booked to.
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'SalesOrder',
        entityId: await soIdOfLine(tx, input.soLineId),
        lineRef: `Line ${input.lineNo}`,
        qty: input.qty,
        detail:
          `${input.soCodeText} L${input.lineNo} — reserved ${input.qty} of ${itemCode ?? 'item'} ` +
          `(available ${created.position.availableQty}, physical unchanged at ${created.position.physicalQty})`,
        refId: input.soCodeText,
      },
      companyId,
      user,
    );

    return {
      reservations: [
        {
          id: created.id,
          soLineId: input.soLineId,
          itemId: input.itemId,
          itemCode,
          qty: input.qty,
          consumedQty: 0,
          releasedQty: 0,
          remainingQty: input.qty,
          source: 'manual' as const,
          status: 'active' as const,
        },
      ],
      qtyMoved: input.qty,
      ...created.position,
    };
  });
}

export async function releaseReservationsForLine(
  input: ReleaseReservationInput,
  user: AuthContext,
): Promise<ReservationActionResult> {
  // Giving promised stock back is a correction to a saved position, so it is
  // `edit` — an L2 data-entry planner may book, not un-book.
  await requireFormAccess(user, 'plan_create', 'edit');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    // Find the item behind this line so the lock is taken before the read,
    // exactly as a booking does — a release racing a booking must serialize.
    const held = await tx
      .select({ itemId: soStockReservations.itemId })
      .from(soStockReservations)
      .where(
        and(
          eq(soStockReservations.companyId, companyId),
          eq(soStockReservations.soLineId, input.soLineId),
          isNull(soStockReservations.deletedAt),
          sql`${soStockReservations.status} IN ('active', 'partially_consumed')`,
        ),
      )
      .orderBy(soStockReservations.createdAt)
      .limit(1);
    const itemId = held[0]?.itemId ?? null;
    if (!itemId) {
      // Nothing held (someone else released it first). Report the line item's
      // REAL position rather than zeros — a fabricated "Physical 0" on the
      // confirmation strip would read as "the shelf is empty" for an item that
      // may have hundreds on it.
      const lineItemId = await readLineItemId(tx, input.soLineId);
      const position = lineItemId
        ? await readStockPosition(tx, companyId, lineItemId)
        : { physicalQty: 0, reservedQty: 0, availableQty: 0 };
      return { reservations: [], qtyMoved: 0, ...position };
    }
    await readStockPositionLocked(tx, companyId, itemId);

    const { released, touched } = await releaseFromLine(
      tx,
      {
        companyId,
        soLineId: input.soLineId,
        qty: input.qty ?? null,
        reason: input.reason,
      },
      user,
    );
    const position = await readStockPosition(tx, companyId, itemId);

    if (released > 0 && touched[0]) {
      await emitActivityLog(
        tx,
        {
          // Giving a booking back cancels (part of) it; the reason is required.
          action: ActivityAction.Cancel,
          entity: 'SalesOrder',
          entityId: await soIdOfLine(tx, input.soLineId),
          lineRef: `Line ${touched[0].lineNo}`,
          qty: released,
          reason: input.reason,
          detail:
            `${touched[0].soCodeText} L${touched[0].lineNo} — released ${released} back to free stock ` +
            `(reason: ${input.reason}; physical unchanged at ${position.physicalQty})`,
          refId: touched[0].soCodeText,
        },
        companyId,
        user,
      );
    }

    return {
      reservations: touched.map((r) => ({
        id: r.id,
        soLineId: r.soLineId,
        itemId: r.itemId,
        itemCode: r.itemCodeText,
        qty: r.qty,
        consumedQty: r.consumedQty,
        releasedQty: r.releasedQty,
        remainingQty: Math.max(0, r.qty - r.consumedQty - r.releasedQty),
        source: r.reservationSource as 'auto_production' | 'manual',
        status: r.status as 'active' | 'partially_consumed' | 'consumed' | 'released' | 'cancelled',
      })),
      qtyMoved: released,
      ...position,
    };
  });
}
