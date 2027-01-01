// Job Cards service (T-032). Read-only at this phase — JC writes still go
// through op-entry per Phase 3.
//
// One canonical query joins:
//   job_cards
//   ⨝ items (LEFT — drawing/code/name)
//   ⨝ v_jc_status (LEFT — computed_status + ops counts)
//   ⨝ sales_order_lines + sales_orders (LEFT — SO source link)
//   ⨝ job_work_order_lines + job_work_orders (LEFT — JW source link)
//   ⨝ clients (LEFT — fallback customer name)
//
// Filters live as conditional `sql\`\`` fragments. machineId / operatorId use
// EXISTS sub-selects on jc_ops / op_log so we don't blow up the row set.

import { and, asc, count, desc, eq, inArray, isNull, like, ne, or, sql } from 'drizzle-orm';
import {
  deliveryChallanLines,
  deliveryChallans,
  fileRegistry,
  goodsReceiptNoteLines,
  goodsReceiptNotes,
  items,
  jcOpPoLines,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  machines,
  materialGrades,
  materialSizes,
  ncRegister,
  plans,
  productionOrders,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequests,
  salesOrderLines,
  salesOrders,
  vendors,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { canSeeFormPrice, requireDeleteRight, requireFormAccess } from '../../lib/access';
import { createdByNameSql } from '../../lib/created-by-sql';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { lockDocSeries } from '../../lib/doc-series-lock';
import { assertUnchangedSinceOpened } from '../../lib/edit-conflict';
import { assertMakeItemHasRev } from '../../lib/drawing-rev-strict';
import { readOpHolds } from '../../lib/jc-op-hold';
import { assertJobCardQcHoldsFit } from '../qc-holds/service';
import { assertRevReleasedForWork } from '../../lib/item-revision';
import { editConflicts, rowChangedByName } from '../../lib/row-changed-by';
import { assertProductionOrderNotShortClosed } from '../../lib/production-order-stop';
import { resolveRmItem } from '../../lib/rm-item';
import { assertJwLineOpenForWork, lockJwLine } from '../../lib/jw-line-state';
import { DEFAULT_FINAL_QC_OP, needsDefaultQcOp } from '../../lib/jc-default-qc';
import {
  assertNoQcDirectlyAfterOutsource,
  grandfatheredOspQcPairs,
} from '../../lib/jc-osp-qc-rule';
import { loadRelatedItems } from '../../lib/related-items';
import {
  buildTimeline,
  itemSection,
  section,
  toIsoDate,
  type RelatedRow,
} from '../../lib/traceability';
import { diffFields, softDeleteStamp } from '../../lib/audit-trail';
import { emitActivityLog } from '../activity-log/service';
import {
  assertJobCardNotPendingCancel,
  jobCardCancelBlockers,
  lockJobCardForCancel,
} from './cancel';
import {
  isJcOpCommitted,
  isJcOpDispatched,
  JC_OP_EDIT_ATTRS,
  jcLockedOpSubject,
  jcOpMoveRefusal,
  jcOpAttrApplies,
  jcOpAttrSnapshot,
  JC_FINISHED_OPS_FROZEN_MESSAGE,
  jcFinishedRoutingChanged,
  jobCardIsFinished,
  terminalQcOp,
  withoutOpId,
  withStagedTerminalQcOpId,
} from './jc-op-edit';
import { nextSeriesCode } from '../op-entry/osp-cascade';
import { saveRouteCardForItem } from '../route-cards/service';
import { recordRouteCardOutcome } from './route-card-outcome';
import {
  closeRouteCardNoticeTx,
  readRouteCardSync,
  sendToRouteCardTx,
  toRouteCardOps,
} from './route-card-sync';
import {
  ActivityAction,
  type ActivityChange,
  isGeneratedTerminalQcOp,
  itemRevLabel,
  opSrNo,
  stripStaleGeneratedTerminalQc,
} from '@innovic/shared';
import type {
  DocumentEditStagedResult,
  DocumentTraceability,
  JcRouteCardWriteBack,
  JobCardSaveResult,
} from '@innovic/shared';
import type {
  JcOpInput,
  JcOpPoLinkView,
  JcOspCountsQuery,
  JcOspCountsResponse,
  JcStatusCountsQuery,
  JcStatusCountsResponse,
  JobCardCompletionEvent,
  JobCardEditModel,
  JobCardListItem,
  JobCardSourceLink,
  JobCardSourceOption,
  JobCardStatusExtras,
  JobCardStatusOpExtra,
  JobCardStatusQcDoc,
  JobCardUpdateInput,
  JobCardWriteInput,
  ListJobCardsQuery,
  ListJobCardsResponse,
} from './schema';
import { jcEffectiveQtySql } from '../../lib/jc-effective-qty';
import { readSf, sfOrderBy } from '../../lib/list-query';
import { newestFirst } from '../../lib/list-order';
import { liveOspPrForOpSql } from '../../lib/osp-pr';
import { polSql } from '../../lib/pol';
import { displayRouteCardIdSql } from '../../lib/route-card-for-rev';
import { assertSoAcceptsWork } from '../../lib/so-accepts-work';
import { JC_SF_COLUMNS } from './sf-columns';
import { assertJcDateNotBeforeSo } from './jc-date-order';
import { JC_LIST_JOINS, jcListWhere, jcOspCounts, jcStatusCounts } from './list-filters';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

// Placeholder vendor on an auto-raised OSP PR when the op carries no vendor yet
// (the buyer picks the real vendor at PR→PO time). Mirrors plans/service.ts.
const OSP_VENDOR_TBD = '(vendor TBD)';

// ADR-203 — customer-material figures for a JW-sourced card (the JC
// customer-material panel). Read off the DOCUMENTS, not the ledger: a cancelled
// GRN / issue / return is soft-deleted or 'cancelled', so excluding it is the
// netting of its reversal. Everything keys on the JWSO line id
// (never the line-number text). All 0 on a non-JW card (jwl.id NULL).
//
//   Line totals (the whole JWSO line, every JC on it):
//     cmLineAccepted  Σ party_grn_lines.accepted_qty, live GRN. A line still
//                     waiting for Incoming QC carries accepted 0 (0193 §12), so
//                     it adds nothing until QC books it.
//     cmLineIssued    Σ (issue qty − returned to store), live issues
//     cmLineReturned  Σ good pieces sent back on a live Customer Material Return
//                     (rejects never entered the register)
//   This card:
//     cmJcIssued          Σ issue qty to this JC
//     cmJcReturnedToStore Σ returned_to_store_qty of those issues
//     cmJcUsed            first op's Σ (qty + reject_qty) on 'complete' rows —
//                         a rejected piece used up its material too (ADR-183).
//                         NC re-injections (LOG-NC-…) are not new material.
//                         PLUS the first op's outsource_sent_qty (ADR-208):
//                         pieces sent out on an OSP Outward DC are consumed too.
//                         The challan is stock-neutral (ADR-067) and an
//                         outsourced op never carries a 'complete' op_log row,
//                         so without this term an outsourced first op reported
//                         its material as still sitting on the card for ever.
//                         MUST stay identical to jcMaterial().used in
//                         party-material-issues/register.ts — the Return to
//                         store / Cancel Issue caps read that one, and the caps
//                         and this panel have to show the same number.
const JC_CUSTOMER_MATERIAL_SELECT = sql`
        COALESCE((SELECT SUM(pgl.accepted_qty)
          FROM public.party_grn_lines pgl
          JOIN public.party_grn pg ON pg.id = pgl.party_grn_id AND pg.deleted_at IS NULL
          WHERE pgl.jw_line_id = jwl.id AND pgl.deleted_at IS NULL), 0)::int AS "cmLineAccepted",
        COALESCE((SELECT SUM(mi.qty - mi.returned_to_store_qty)
          FROM public.party_material_issues mi
          WHERE mi.jw_line_id = jwl.id AND mi.deleted_at IS NULL), 0)::int AS "cmLineIssued",
        COALESCE((SELECT SUM(cl.qty)
          FROM public.customer_material_return_lines cl
          JOIN public.customer_material_returns c
            ON c.id = cl.return_id AND c.deleted_at IS NULL AND c.status <> 'cancelled'
          WHERE cl.jw_line_id = jwl.id AND cl.kind = 'good' AND cl.deleted_at IS NULL), 0)::int AS "cmLineReturned",
        CASE WHEN jwl.id IS NULL THEN 0 ELSE COALESCE((SELECT SUM(mi.qty)
          FROM public.party_material_issues mi
          WHERE mi.job_card_id = jc.id AND mi.deleted_at IS NULL), 0) END::int AS "cmJcIssued",
        CASE WHEN jwl.id IS NULL THEN 0 ELSE COALESCE((SELECT SUM(mi.returned_to_store_qty)
          FROM public.party_material_issues mi
          WHERE mi.job_card_id = jc.id AND mi.deleted_at IS NULL), 0) END::int AS "cmJcReturnedToStore",
        CASE WHEN jwl.id IS NULL THEN 0 ELSE COALESCE((SELECT SUM(l.qty + l.reject_qty)
          FROM public.op_log l
          WHERE l.jc_op_id = (SELECT o.id FROM public.jc_ops o
                               WHERE o.job_card_id = jc.id AND o.deleted_at IS NULL
                               ORDER BY o.op_seq LIMIT 1)
            AND l.log_type = 'complete'
            AND l.log_no NOT LIKE '%LOG-NC-%'), 0)
          + COALESCE((SELECT o.outsource_sent_qty FROM public.jc_ops o
                       WHERE o.job_card_id = jc.id AND o.deleted_at IS NULL
                       ORDER BY o.op_seq LIMIT 1), 0) END::int AS "cmJcUsed",
`;

/** The JC customer-material panel (ADR-203). The first five fields are the
 *  shared contract's `customerMaterial` shape, now carrying the JWSO LINE's
 *  register figures (received = accepted on the line, issued = issued on the
 *  line net of returns to store, returned = good returned to the customer,
 *  balance = the line's register balance) and Needed = this card's qty (1
 *  piece per part, owner D1). The four extra fields are THIS card's figures.
 *  `usedQty` now includes pieces sent out to an OSP vendor from the first op
 *  (ADR-208), so `onJcQty` is what is genuinely on the shelf. */
type JcCustomerMaterial = NonNullable<JobCardListItem['customerMaterial']> & {
  issuedToJcQty: number;
  returnedToStoreQty: number;
  usedQty: number;
  onJcQty: number;
};

// ─── Reads ────────────────────────────────────────────────────────────────

// The Job Card's Drawing No. (detail screen + print): the number typed on THIS
// card's SO / JWSO line (owner 2026-11-07) — only when that line is for THIS
// card's item (a BOM child card sits on its parent's line, whose drawing is the
// assembly's) AND on THIS card's Rev (a closed card stays on its old Rev when the
// line moves on) — else the card's Item + Drawing Rev record, else the Item Master.
// The Rev record keeps the FIRST line's number, so it cannot come first: a later
// SO with its own number would show the other order's. Blank text counts as none.
const JC_DRAWING_NO_SQL = sql`COALESCE(
  CASE WHEN sol.item_id = jc.item_id AND sol.item_revision_id IS NOT DISTINCT FROM jc.item_revision_id
    THEN NULLIF(sol.drawing_no, '') END,
  CASE WHEN jwl.item_id = jc.item_id AND jwl.item_revision_id IS NOT DISTINCT FROM jc.item_revision_id
    THEN NULLIF(jwl.drawing_no, '') END,
  NULLIF(jir.drawing_no, ''),
  NULLIF(i.drawing_no, '')
)`;

export async function listJobCards(
  // includeCancelled optional for in-process callers (the route always parses it).
  input: Omit<ListJobCardsQuery, 'includeCancelled'> & { includeCancelled?: boolean },
  user: AuthContext,
): Promise<ListJobCardsResponse> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // FROM joins + WHERE (search, status, overdue, dates, machine, operator,
    // Sort & Filter) live in list-filters.ts — shared with the count below and
    // the JC Status dropdown counts (ADR-201), so they always agree.
    const where = jcListWhere(companyId, input);
    // Default (ADR-318): newest created first, ending on jc.id so paging never
    // skips or repeats a card.
    const orderBy = sfOrderBy(JC_SF_COLUMNS, readSf(input.sf), newestFirst('jc'));

    const result = await tx.execute(sql`
      SELECT
        jc.id, jc.company_id AS "companyId", jc.code,
        jc.jc_date AS "jcDate", jc.item_id AS "itemId",
        jc.order_qty AS "orderQty", jc.priority,
        COALESCE(jc.due_date, sol.due_date, jwl.due_date) AS "dueDate", jc.drawing_file_path AS "drawingFilePath",
        -- ADR-289 (warning only): a MAKE item card with no Drawing Rev.
        (jc.item_revision_id IS NULL AND EXISTS (
          SELECT 1 FROM public.items mi
          WHERE mi.id = jc.item_id AND mi.procurement_type = 'make')) AS "drawingRevMissing",
        jc.remarks AS "remarks", jc.closed_at AS "closedAt",
        jc.cancel_reason AS "cancelReason", jc.cancelled_at AS "cancelledAt",
        jc.created_at AS "createdAt", jc.created_by AS "createdBy",
        ${createdByNameSql(sql`jc.created_by`)} AS "createdByName",
        jc.updated_at AS "updatedAt", jc.updated_by AS "updatedBy",
        i.code AS "itemCode", i.name AS "itemName",
        i.image_path AS "itemImagePath",
        -- The customer's drawing revision, read live off the SO line this card was
        -- raised against — or, for a JWSO-sourced card, off the JW line
        -- (ADR-177; a card has one source, never both). It is deliberately NOT
        -- items.revision, which is a different column describing the item
        -- master, and not a snapshot on the card either: if the customer
        -- reissues the drawing, every card against that line should report the
        -- new revision. Both joins are LEFT JOINs, so standalone cards
        -- correctly come back null.
        --
        -- Cast to text on purpose. The contract types this as a string, and the
        -- column is only text on a database that has had migration 0119; on one
        -- that has not, it is still the old integer and would arrive here as a
        -- number wearing a string type. The cast is a no-op once 0119 is in.
        COALESCE(jir.rev, sol.revision::text, jwl.revision::text) AS "itemRevision",
        jc.item_revision_id AS "itemRevisionId", jir.rev AS "drawingRev",
        ${JC_DRAWING_NO_SQL} AS "drawingNo",
        COALESCE(s.computed_status, 'no_ops') AS "computedStatus",
        -- ADR-235: a Cancelled card is not in v_jc_status; its op count is the
        -- ops cancelled with it (deleted_at equal to the card's).
        COALESCE(s.total_ops, (
          SELECT COUNT(*) FROM public.jc_ops co
          WHERE co.job_card_id = jc.id AND jc.cancelled_at IS NOT NULL
            AND co.deleted_at = jc.deleted_at
        ), 0)::int AS "totalOps",
        COALESCE(s.done_ops, 0)::int         AS "doneOps",
        COALESCE(s.qc_pending_ops, 0)::int   AS "qcPendingOps",
        sol.id   AS "soLineId",   so.id  AS "soId",
        so.code  AS "soCode",     sol.line_no AS "soLineNo",
        so.internal_so_no AS "soInternalNo",
        sol.part_name AS "soPartName",
        jwl.id   AS "jwLineId",   jw.id  AS "jwId",
        jw.code  AS "jwCode",     jwl.line_no AS "jwLineNo",
        jwl.part_name AS "jwPartName",
        ${JC_CUSTOMER_MATERIAL_SELECT}
        COALESCE(cli_so.name, cli_jw.name, so.customer_name, jw.customer_name) AS "customerName",
        ${polSql('sol', 'jwl')} AS "clientPoLineNo",
        rc.code AS "routeCardCode", rc.current_revision AS "routeCardRevision",
        -- ADR-282 — the Rev THIS card is built on, and whether a change is held back.
        jc.route_card_revision AS "routeCardBuiltRevision",
        jc.route_card_not_sent AS "routeCardNotSent",
        -- Raw material the JC was raised with. The TEXT snapshots are read, not
        -- the masters, so the header and the printed JC still show the grade and
        -- size the JC was raised with after a master row is renamed or removed.
        jc.raw_material_grade_text AS "rawMaterialGradeText",
        jc.raw_material_size_text  AS "rawMaterialSizeText",
        -- ADR-193 phase 3a: RM item + qty per piece (code joined live).
        jc.raw_material_item_id AS "rawMaterialItemId",
        (SELECT rmi.code FROM public.items rmi
          WHERE rmi.id = jc.raw_material_item_id) AS "rawMaterialItemCode",
        jc.rm_qty_per_piece AS "rmQtyPerPiece",
        -- Rework / repair child (docs/QC-NC-HANDLING-DESIGN.md §4). The parent
        -- card's and the NC's codes are joined live: neither is ever renamed,
        -- and the FK is the link the banner and the related-docs card follow.
        -- All null on an ordinary card.
        jc.recovery_kind      AS "recoveryKind",
        jc.parent_job_card_id AS "parentJobCardId",
        pjc.code              AS "parentJobCardCode",
        jc.origin_op_seq      AS "originOpSeq",
        jc.parent_nc_id       AS "parentNcId",
        pnc.code              AS "parentNcCode",
        -- ADR-170: the Production Order that built this card (null on an old
        -- or standalone card). Such a card is credited to stock only when that
        -- PO is closed. Code joined live — a PO is never renamed.
        jc.production_order_id AS "productionOrderId",
        po.code                AS "productionOrderCode",
        -- The plan's Customer Dispatch Date (migration 0137): the plan this card
        -- was executed from, reached either through its Production Order or
        -- directly via plans.jc_id. A rework/repair child has no plan of its
        -- own — its pieces return to the parent, so it reads the parent's plan
        -- (pjc / its Production Order). Null on a card with no plan. ::text so
        -- the date arrives as YYYY-MM-DD and not a Date at local midnight.
        (
          SELECT p.customer_dispatch_date::text
          FROM public.plans p
          WHERE (
              p.jc_id = jc.id OR p.id = po.plan_id
              OR p.jc_id = pjc.id OR p.id = pjc_po.plan_id
            )
            AND p.deleted_at IS NULL AND p.plan_status <> 'cancelled'
          ORDER BY (p.jc_id = jc.id OR p.id = po.plan_id) DESC, p.created_at DESC LIMIT 1
        ) AS "customerDispatchDate",
        -- Rework / repair CHILD cards raised off this card, so the parent's
        -- header can name them. One aggregate per row — no per-card query.
        (
          SELECT COALESCE(json_agg(json_build_object(
                   'id', c.id, 'code', c.code, 'recoveryKind', c.recovery_kind
                 ) ORDER BY c.code), '[]'::json)
          FROM public.job_cards c
          WHERE c.parent_job_card_id = jc.id AND c.deleted_at IS NULL
        ) AS "childJobCards",
        -- Tier A (QC-NC §4): source context of the rejected work, derived live
        -- from the parent NC — WHICH operation and machine produced the rejected
        -- pieces and how many. Null on a non-recovery card (pnc left-joined).
        pnc.operation_text    AS "parentOpName",
        pnc.machine_code_text AS "parentMachineCode",
        pnc.rejected_qty::int AS "parentRejectedQty",
        COALESCE((
          SELECT CASE WHEN vos.op_type = 'qc' OR vos.qc_required
                      THEN vos.qc_accepted_qty ELSE vos.completed_qty END
          FROM public.v_jc_op_status vos
          WHERE vos.job_card_id = jc.id
          ORDER BY vos.op_seq DESC LIMIT 1
        ), 0)::int AS "lastOpCompletedQty",
        (
          SELECT COUNT(*) FROM public.running_ops ro
          JOIN public.jc_ops jor ON jor.id = ro.jc_op_id
          WHERE jor.job_card_id = jc.id AND ro.status = 'running'
        )::int AS "runningCount"
      FROM public.job_cards jc
      ${JC_LIST_JOINS}
      WHERE ${where}
      ORDER BY ${orderBy}
      LIMIT ${input.limit} OFFSET ${input.offset}
    `);

    // Total count uses the same FROM + WHERE minus pagination.
    const countResult = await tx.execute(sql`
      SELECT COUNT(*)::int AS count
      FROM public.job_cards jc
      ${JC_LIST_JOINS}
      WHERE ${where}
    `);
    const total = Number((countResult as unknown as Array<{ count: number }>)[0]?.count ?? 0);

    const items = (result as unknown as Array<Record<string, unknown>>).map(toListItem);
    return { items, total, limit: input.limit, offset: input.offset };
  });
}

/** JC Status dropdown counts over every card the list's other filters match. */
export async function jobCardStatusCounts(
  input: JcStatusCountsQuery,
  user: AuthContext,
): Promise<JcStatusCountsResponse> {
  return jcStatusCounts(input, requireCompany(user), user);
}

/** OSP dropdown counts (ADR-351) over every live card the other filters match. */
export async function jobCardOspCounts(
  input: JcOspCountsQuery,
  user: AuthContext,
): Promise<JcOspCountsResponse> {
  return jcOspCounts(input, requireCompany(user), user);
}

export async function getJobCard(id: string, user: AuthContext): Promise<JobCardListItem> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // Cheap exists-check first so we surface 404 (not "no rows" silent empty)
    // before running the heavy join.
    const exists = await tx
      .select({ id: jobCards.id })
      .from(jobCards)
      .where(
        and(
          eq(jobCards.id, id),
          eq(jobCards.companyId, companyId),
          // ADR-235 — a Cancelled card still opens (read-only); a trashed one 404s.
          sql`(${jobCards.deletedAt} IS NULL OR ${jobCards.cancelledAt} IS NOT NULL)`,
        ),
      )
      .limit(1);
    if (exists.length === 0)
      throw new NotFoundError('Job Card not found. It may have been moved to Trash.');

    const result = await tx.execute(sql`
      SELECT
        -- ADR-282 — the card itself, for the live routing check (detail only).
        rc.id AS "routeCardId", rc.approval_status AS "routeCardApprovalStatus",
        rc.item_revision_id AS "routeCardItemRevisionId",
        -- ADR-364 — someone closed the "Differs from Route Card" line (detail only).
        jc.route_card_notice_closed_at AS "routeCardNoticeClosedAt",
        jc.id, jc.company_id AS "companyId", jc.code,
        jc.jc_date AS "jcDate", jc.item_id AS "itemId",
        jc.order_qty AS "orderQty", jc.priority,
        COALESCE(jc.due_date, sol.due_date, jwl.due_date) AS "dueDate", jc.drawing_file_path AS "drawingFilePath",
        -- ADR-289 (warning only): a MAKE item card with no Drawing Rev.
        (jc.item_revision_id IS NULL AND EXISTS (
          SELECT 1 FROM public.items mi
          WHERE mi.id = jc.item_id AND mi.procurement_type = 'make')) AS "drawingRevMissing",
        jc.remarks AS "remarks", jc.closed_at AS "closedAt",
        jc.cancel_reason AS "cancelReason", jc.cancelled_at AS "cancelledAt",
        jc.created_at AS "createdAt", jc.created_by AS "createdBy",
        ${createdByNameSql(sql`jc.created_by`)} AS "createdByName",
        jc.updated_at AS "updatedAt", jc.updated_by AS "updatedBy",
        i.code AS "itemCode", i.name AS "itemName",
        i.image_path AS "itemImagePath",
        -- The customer's drawing revision, read live off the SO line this card was
        -- raised against — or, for a JWSO-sourced card, off the JW line
        -- (ADR-177; a card has one source, never both). It is deliberately NOT
        -- items.revision, which is a different column describing the item
        -- master, and not a snapshot on the card either: if the customer
        -- reissues the drawing, every card against that line should report the
        -- new revision. Both joins are LEFT JOINs, so standalone cards
        -- correctly come back null.
        --
        -- Cast to text on purpose. The contract types this as a string, and the
        -- column is only text on a database that has had migration 0119; on one
        -- that has not, it is still the old integer and would arrive here as a
        -- number wearing a string type. The cast is a no-op once 0119 is in.
        COALESCE(jir.rev, sol.revision::text, jwl.revision::text) AS "itemRevision",
        jc.item_revision_id AS "itemRevisionId", jir.rev AS "drawingRev",
        ${JC_DRAWING_NO_SQL} AS "drawingNo",
        COALESCE(s.computed_status, 'no_ops') AS "computedStatus",
        -- ADR-235: a Cancelled card is not in v_jc_status; its op count is the
        -- ops cancelled with it (deleted_at equal to the card's).
        COALESCE(s.total_ops, (
          SELECT COUNT(*) FROM public.jc_ops co
          WHERE co.job_card_id = jc.id AND jc.cancelled_at IS NOT NULL
            AND co.deleted_at = jc.deleted_at
        ), 0)::int AS "totalOps",
        COALESCE(s.done_ops, 0)::int         AS "doneOps",
        COALESCE(s.qc_pending_ops, 0)::int   AS "qcPendingOps",
        sol.id   AS "soLineId",   so.id  AS "soId",
        so.code  AS "soCode",     sol.line_no AS "soLineNo",
        so.internal_so_no AS "soInternalNo",
        sol.part_name AS "soPartName",
        jwl.id   AS "jwLineId",   jw.id  AS "jwId",
        jw.code  AS "jwCode",     jwl.line_no AS "jwLineNo",
        jwl.part_name AS "jwPartName",
        ${JC_CUSTOMER_MATERIAL_SELECT}
        COALESCE(cli_so.name, cli_jw.name, so.customer_name, jw.customer_name) AS "customerName",
        ${polSql('sol', 'jwl')} AS "clientPoLineNo",
        rc.code AS "routeCardCode", rc.current_revision AS "routeCardRevision",
        -- ADR-282 — the Rev THIS card is built on, and whether a change is held back.
        jc.route_card_revision AS "routeCardBuiltRevision",
        jc.route_card_not_sent AS "routeCardNotSent",
        -- Raw material the JC was raised with. The TEXT snapshots are read, not
        -- the masters, so the header and the printed JC still show the grade and
        -- size the JC was raised with after a master row is renamed or removed.
        jc.raw_material_grade_text AS "rawMaterialGradeText",
        jc.raw_material_size_text  AS "rawMaterialSizeText",
        -- ADR-193 phase 3a: RM item + qty per piece (code joined live).
        jc.raw_material_item_id AS "rawMaterialItemId",
        (SELECT rmi.code FROM public.items rmi
          WHERE rmi.id = jc.raw_material_item_id) AS "rawMaterialItemCode",
        jc.rm_qty_per_piece AS "rmQtyPerPiece",
        -- Rework / repair child (docs/QC-NC-HANDLING-DESIGN.md §4). The parent
        -- card's and the NC's codes are joined live: neither is ever renamed,
        -- and the FK is the link the banner and the related-docs card follow.
        -- All null on an ordinary card.
        jc.recovery_kind      AS "recoveryKind",
        jc.parent_job_card_id AS "parentJobCardId",
        pjc.code              AS "parentJobCardCode",
        jc.origin_op_seq      AS "originOpSeq",
        jc.parent_nc_id       AS "parentNcId",
        pnc.code              AS "parentNcCode",
        -- ADR-170: the Production Order that built this card (null on an old
        -- or standalone card). Such a card is credited to stock only when that
        -- PO is closed. Code joined live — a PO is never renamed.
        jc.production_order_id AS "productionOrderId",
        po.code                AS "productionOrderCode",
        -- The plan's Customer Dispatch Date (migration 0137): the plan this card
        -- was executed from, reached either through its Production Order or
        -- directly via plans.jc_id. A rework/repair child has no plan of its
        -- own — its pieces return to the parent, so it reads the parent's plan
        -- (pjc / its Production Order). Null on a card with no plan. ::text so
        -- the date arrives as YYYY-MM-DD and not a Date at local midnight.
        (
          SELECT p.customer_dispatch_date::text
          FROM public.plans p
          WHERE (
              p.jc_id = jc.id OR p.id = po.plan_id
              OR p.jc_id = pjc.id OR p.id = pjc_po.plan_id
            )
            AND p.deleted_at IS NULL AND p.plan_status <> 'cancelled'
          ORDER BY (p.jc_id = jc.id OR p.id = po.plan_id) DESC, p.created_at DESC LIMIT 1
        ) AS "customerDispatchDate",
        -- Rework / repair CHILD cards raised off this card, so the parent's
        -- header can name them. One aggregate per row — no per-card query.
        (
          SELECT COALESCE(json_agg(json_build_object(
                   'id', c.id, 'code', c.code, 'recoveryKind', c.recovery_kind
                 ) ORDER BY c.code), '[]'::json)
          FROM public.job_cards c
          WHERE c.parent_job_card_id = jc.id AND c.deleted_at IS NULL
        ) AS "childJobCards",
        -- Tier A (QC-NC §4): source context of the rejected work, derived live
        -- from the parent NC — WHICH operation and machine produced the rejected
        -- pieces and how many. Null on a non-recovery card (pnc left-joined).
        pnc.operation_text    AS "parentOpName",
        pnc.machine_code_text AS "parentMachineCode",
        pnc.rejected_qty::int AS "parentRejectedQty",
        COALESCE((
          SELECT CASE WHEN vos.op_type = 'qc' OR vos.qc_required
                      THEN vos.qc_accepted_qty ELSE vos.completed_qty END
          FROM public.v_jc_op_status vos
          WHERE vos.job_card_id = jc.id
          ORDER BY vos.op_seq DESC LIMIT 1
        ), 0)::int AS "lastOpCompletedQty",
        (
          SELECT COUNT(*) FROM public.running_ops ro
          JOIN public.jc_ops jor ON jor.id = ro.jc_op_id
          WHERE jor.job_card_id = jc.id AND ro.status = 'running'
        )::int AS "runningCount"
      FROM public.job_cards jc
      LEFT JOIN public.items i ON i.id = jc.item_id
      LEFT JOIN public.v_jc_status s ON s.job_card_id = jc.id
      LEFT JOIN public.job_cards pjc ON pjc.id = jc.parent_job_card_id
      LEFT JOIN public.nc_register pnc ON pnc.id = jc.parent_nc_id
      LEFT JOIN public.production_orders po
        ON po.id = jc.production_order_id AND po.deleted_at IS NULL
      -- The parent card's Production Order — a rework/repair child reads its
      -- Customer Dispatch Date off the parent's plan (see the select above).
      LEFT JOIN public.production_orders pjc_po
        ON pjc_po.id = pjc.production_order_id AND pjc_po.deleted_at IS NULL
      -- Drawing Rev register: an item may have one Route Card per Rev, so the
      -- card is picked, never joined on item (that would duplicate the row):
      -- the card this Job Card is built on (ADR-282), else the card the Production
      -- Order was built from, else the card for the JC's own Item + Rev, else the
      -- item's old no-Rev card.
      LEFT JOIN public.route_cards rc
        ON rc.id = COALESCE((SELECT lc.id FROM public.route_cards lc WHERE lc.id = jc.route_card_id AND lc.deleted_at IS NULL), po.route_card_id, ${displayRouteCardIdSql(sql`jc.item_id`, sql`jc.item_revision_id`)})
       AND rc.deleted_at IS NULL
      -- The JC's own Item + Drawing Rev (ABC/1) — one row per card.
      LEFT JOIN public.item_revisions jir ON jir.id = jc.item_revision_id
      LEFT JOIN public.sales_order_lines sol
        ON sol.id = jc.source_so_line_id AND sol.deleted_at IS NULL
      LEFT JOIN public.sales_orders so
        ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
      LEFT JOIN public.clients cli_so
        ON cli_so.id = so.client_id AND cli_so.deleted_at IS NULL
      LEFT JOIN public.job_work_order_lines jwl
        ON jwl.id = jc.source_jw_line_id AND jwl.deleted_at IS NULL
      LEFT JOIN public.job_work_orders jw
        ON jw.id = jwl.job_work_order_id AND jw.deleted_at IS NULL
      LEFT JOIN public.clients cli_jw
        ON cli_jw.id = jw.client_id AND cli_jw.deleted_at IS NULL
      WHERE jc.id = ${id}::uuid
    `);
    const row = (result as unknown as Array<Record<string, unknown>>)[0];
    if (!row) throw new NotFoundError('Job Card not found. It may have been moved to Trash.');
    const jc = toListItem(row);
    const routeCardId = (row['routeCardId'] as string | null) ?? null;
    const routeCardSync = await readRouteCardSync(
      tx,
      companyId,
      user,
      {
        id,
        builtRevision: jc.routeCardBuiltRevision,
        notSent: jc.routeCardNotSent,
        noticeClosed: row['routeCardNoticeClosedAt'] != null,
        cancelled: jc.cancelledAt !== null,
        itemRevisionId: jc.itemRevisionId,
      },
      routeCardId && jc.routeCardCode !== null && jc.routeCardRevision !== null
        ? {
            id: routeCardId,
            code: jc.routeCardCode,
            currentRevision: jc.routeCardRevision,
            approvalStatus: row['routeCardApprovalStatus'] as string,
            itemRevisionId: (row['routeCardItemRevisionId'] as string | null) ?? null,
          }
        : null,
    );
    return { ...jc, routeCardSync };
  });
}

/** ADR-282 — POST /job-cards/:id/send-to-route-card. The same right as saving a
 *  Job Card edit, the same answer as PATCH: the card + the write-back. */
export async function sendJobCardToRouteCard(
  id: string,
  user: AuthContext,
): Promise<JobCardSaveResult> {
  await requireFormAccess(user, 'jc_create', 'edit');
  const companyId = requireCompany(user);
  const routeCardWriteBack = await withUserContext(user, (tx) =>
    sendToRouteCardTx(tx, id, companyId, user),
  );
  return { ...(await getJobCard(id, user)), routeCardWriteBack };
}

/** ADR-364 — POST /job-cards/:id/close-route-card-notice. The same right as saving
 *  a Job Card edit; answers with the card. The Route Card is not touched. */
export async function closeRouteCardNotice(
  id: string,
  user: AuthContext,
): Promise<JobCardListItem> {
  await requireFormAccess(user, 'jc_create', 'edit');
  const companyId = requireCompany(user);
  await withUserContext(user, (tx) => closeRouteCardNoticeTx(tx, id, companyId, user));
  return getJobCard(id, user);
}

// ─── Mappers ──────────────────────────────────────────────────────────────

function dateLike(v: unknown): string {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v);
}

function tsLike(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

function buildSourceLink(r: Record<string, unknown>): JobCardSourceLink | null {
  if (r['soLineId']) {
    return {
      type: 'so',
      salesOrderId: r['soId'] as string,
      salesOrderLineId: r['soLineId'] as string,
      code: r['soCode'] as string,
      internalSoNo: (r['soInternalNo'] as string | null) ?? null,
      lineNo: Number(r['soLineNo']),
      partName: (r['soPartName'] as string | null) ?? null,
    };
  }
  if (r['jwLineId']) {
    return {
      type: 'jw',
      jobWorkOrderId: r['jwId'] as string,
      jobWorkOrderLineId: r['jwLineId'] as string,
      code: r['jwCode'] as string,
      lineNo: Number(r['jwLineNo']),
      partName: (r['jwPartName'] as string | null) ?? null,
    };
  }
  return null;
}

/** The "childJobCards" json_agg arrives already parsed (an array, as the
 *  machines aggregate does below); recovery_kind is narrowed to the enum. */
function toChildJobCards(v: unknown): JobCardListItem['childJobCards'] {
  const rows = (v as Array<{ id: string; code: string; recoveryKind: string | null }> | null) ?? [];
  return rows.map((c) => ({
    id: c.id,
    code: c.code,
    recoveryKind:
      c.recoveryKind === 'rework' || c.recoveryKind === 'repair' ? c.recoveryKind : null,
  }));
}

function toListItem(r: Record<string, unknown>): JobCardListItem {
  // ADR-203: customer-material panel. Only a JW-sourced card has customer
  // material; an own-material (SO-sourced or standalone) card reports null.
  // Figures come from JC_CUSTOMER_MATERIAL_SELECT (documents, keyed on the JWSO
  // line id). Customer material is 1 piece per part (owner D1), so Needed is
  // simply this card's qty.
  const jwLineId = (r['jwLineId'] as string | null) ?? null;
  const rmQtyPerPiece = r['rmQtyPerPiece'] == null ? null : Number(r['rmQtyPerPiece']);
  const orderQty = Number(r['orderQty']);
  const lineAccepted = Number(r['cmLineAccepted'] ?? 0);
  const lineIssued = Number(r['cmLineIssued'] ?? 0);
  const lineReturned = Number(r['cmLineReturned'] ?? 0);
  const jcIssued = Number(r['cmJcIssued'] ?? 0);
  const jcReturnedToStore = Number(r['cmJcReturnedToStore'] ?? 0);
  const jcUsed = Number(r['cmJcUsed'] ?? 0);
  const customerMaterialView: JcCustomerMaterial | null = jwLineId
    ? {
        needed: orderQty,
        received: Math.max(0, lineAccepted),
        issued: Math.max(0, lineIssued),
        returned: Math.max(0, lineReturned),
        // The TRUE net — equals the line's register balance.
        balance: lineAccepted - lineIssued - lineReturned,
        issuedToJcQty: jcIssued,
        returnedToStoreQty: jcReturnedToStore,
        usedQty: Math.max(0, jcUsed),
        onJcQty: Math.max(0, jcIssued - jcReturnedToStore - jcUsed),
      }
    : null;
  // Widened on purpose: the four per-JC fields ride along in the response; the
  // shared contract only names the first five (see JcCustomerMaterial).
  const customerMaterial: JobCardListItem['customerMaterial'] = customerMaterialView;
  return {
    id: r['id'] as string,
    companyId: r['companyId'] as string,
    code: r['code'] as string,
    jcDate: dateLike(r['jcDate']),
    itemId: r['itemId'] as string,
    itemCode: (r['itemCode'] as string | null) ?? '',
    // Null is a real answer here (JW-sourced, standalone, or an SO line since
    // deleted), so it is passed through rather than coerced to a blank string —
    // the UI needs to tell "no revision" apart from an empty one.
    itemRevision: (r['itemRevision'] as string | null) ?? null,
    // Drawing Rev register — the card's own Item + Rev (null = old card / Buy).
    itemRevisionId: (r['itemRevisionId'] as string | null) ?? null,
    drawingRev: (r['drawingRev'] as string | null) ?? null,
    drawingNo: (r['drawingNo'] as string | null) ?? null,
    itemName: (r['itemName'] as string | null) ?? '',
    orderQty: Number(r['orderQty']),
    priority: r['priority'] as JobCardListItem['priority'],
    dueDate: r['dueDate'] != null ? dateLike(r['dueDate']) : null,
    drawingFilePath: (r['drawingFilePath'] as string | null) ?? null,
    // ADR-289 — warning only: a make item card with no Drawing Rev.
    drawingRevMissing: r['drawingRevMissing'] === true,
    // Item Master product image (0136) — the thumbnail next to code · name.
    itemImagePath: (r['itemImagePath'] as string | null) ?? null,
    remarks: (r['remarks'] as string | null) ?? null,
    closedAt: r['closedAt'] != null ? tsLike(r['closedAt']) : null,
    cancelReason: (r['cancelReason'] as string | null) ?? null,
    cancelledAt: r['cancelledAt'] != null ? tsLike(r['cancelledAt']) : null,
    recoveryKind: (r['recoveryKind'] as JobCardListItem['recoveryKind']) ?? null,
    parentJobCardId: (r['parentJobCardId'] as string | null) ?? null,
    parentJobCardCode: (r['parentJobCardCode'] as string | null) ?? null,
    originOpSeq: r['originOpSeq'] != null ? Number(r['originOpSeq']) : null,
    parentNcId: (r['parentNcId'] as string | null) ?? null,
    parentNcCode: (r['parentNcCode'] as string | null) ?? null,
    productionOrderId: (r['productionOrderId'] as string | null) ?? null,
    productionOrderCode: (r['productionOrderCode'] as string | null) ?? null,
    // The plan's Customer Dispatch Date (migration 0137) — already ::text in SQL.
    customerDispatchDate: (r['customerDispatchDate'] as string | null) ?? null,
    childJobCards: toChildJobCards(r['childJobCards']),
    // Tier A: parent NC source context (WI2), derived from the parent NC.
    parentOpName: (r['parentOpName'] as string | null) ?? null,
    parentMachineCode: (r['parentMachineCode'] as string | null) ?? null,
    parentRejectedQty: r['parentRejectedQty'] != null ? Number(r['parentRejectedQty']) : null,
    computedStatus: r['computedStatus'] as JobCardListItem['computedStatus'],
    totalOps: Number(r['totalOps'] ?? 0),
    doneOps: Number(r['doneOps'] ?? 0),
    qcPendingOps: Number(r['qcPendingOps'] ?? 0),
    sourceLink: buildSourceLink(r),
    customerName: (r['customerName'] as string | null) ?? null,
    clientPoLineNo: (r['clientPoLineNo'] as string | null) ?? null,
    routeCardCode: (r['routeCardCode'] as string | null) ?? null,
    routeCardRevision: r['routeCardRevision'] != null ? Number(r['routeCardRevision']) : null,
    routeCardBuiltRevision:
      r['routeCardBuiltRevision'] != null ? Number(r['routeCardBuiltRevision']) : null,
    routeCardNotSent: r['routeCardNotSent'] === true,
    rawMaterialGradeText: (r['rawMaterialGradeText'] as string | null) ?? null,
    rawMaterialSizeText: (r['rawMaterialSizeText'] as string | null) ?? null,
    rawMaterialItemId: (r['rawMaterialItemId'] as string | null) ?? null,
    rawMaterialItemCode: (r['rawMaterialItemCode'] as string | null) ?? null,
    rmQtyPerPiece,
    customerMaterial,
    lastOpCompletedQty: Number(r['lastOpCompletedQty'] ?? 0),
    runningCount: Number(r['runningCount'] ?? 0),
    createdAt: tsLike(r['createdAt']),
    createdByName: (r['createdByName'] as string | null) ?? null,
    createdBy: r['createdBy'] as string,
    updatedAt: tsLike(r['updatedAt']),
    updatedBy: r['updatedBy'] as string,
  };
}

// ─── Cascade source options (parity: CASCADE.allOpenOrders + orderBalance) ──

/** Maps one SO/JW line row (shape shared by listJobCardSourceOptions and
 *  resolveLinkedSource) into a JobCardSourceOption. */
function toSourceOption(r: Record<string, unknown>): JobCardSourceOption {
  const orderQty = Number(r['orderQty'] ?? 0);
  const inJc = Number(r['inJc'] ?? 0);
  return {
    type: r['type'] as 'so' | 'jw',
    orderId: r['orderId'] as string,
    lineId: r['lineId'] as string,
    code: r['code'] as string,
    internalSoNo: (r['internalSoNo'] as string | null) ?? null,
    lineNo: Number(r['lineNo'] ?? 0),
    partName: (r['partName'] as string | null) ?? null,
    itemCode: (r['itemCode'] as string | null) ?? null,
    itemRevision: (r['itemRevision'] as string | null) ?? null,
    itemId: (r['itemId'] as string | null) ?? null,
    customerName: (r['customerName'] as string | null) ?? null,
    orderQty,
    dueDate: r['dueDate'] != null ? dateLike(r['dueDate']) : null,
    clientPoLineNo: (r['clientPoLineNo'] as string | null) ?? null,
    inJc,
    remaining: Math.max(0, orderQty - inJc),
  };
}

/** Resolves the JC's currently-linked SO/JW line into a full option EVEN when
 *  the parent order is closed (ISSUE-170 / legacy editJC L5947-50). Unlike
 *  listJobCardSourceOptions there is no `status != 'closed'` filter. Every
 *  joined table is soft-delete filtered. */
async function resolveLinkedSource(
  tx: DbTransaction,
  companyId: string,
  kind: 'so' | 'jw',
  lineId: string,
): Promise<JobCardSourceOption | null> {
  const rows = (kind === 'so'
    ? await tx.execute(sql`
          SELECT 'so' AS type, so.id AS "orderId", sol.id AS "lineId", so.code,
            so.internal_so_no AS "internalSoNo",
            sol.line_no AS "lineNo", sol.part_name AS "partName",
            COALESCE(i.code, sol.item_code_text) AS "itemCode",
            sol.revision::text AS "itemRevision",
            sol.item_id AS "itemId",
            COALESCE(cli.name, so.customer_name) AS "customerName",
            sol.order_qty AS "orderQty", sol.due_date AS "dueDate",
            sol.client_po_line_no AS "clientPoLineNo",
            -- "Already in JCs" excludes rework/repair children, exactly as
            -- assertLineBalance does — they re-make pieces the parent card
            -- already covers (QC-NC audit 2026-09-21, gap 3).
            COALESCE((SELECT SUM(${jcEffectiveQtySql('jc')}) FROM public.job_cards jc
              WHERE jc.source_so_line_id = sol.id AND jc.deleted_at IS NULL
                AND jc.recovery_kind IS NULL), 0)::int AS "inJc"
          FROM public.sales_order_lines sol
          JOIN public.sales_orders so ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
          LEFT JOIN public.items i ON i.id = sol.item_id AND i.deleted_at IS NULL
          LEFT JOIN public.clients cli ON cli.id = so.client_id AND cli.deleted_at IS NULL
          WHERE sol.id = ${lineId}::uuid AND sol.company_id = ${companyId}::uuid AND sol.deleted_at IS NULL
          LIMIT 1
        `)
    : await tx.execute(sql`
          SELECT 'jw' AS type, jw.id AS "orderId", jwl.id AS "lineId", jw.code,
            jwl.line_no AS "lineNo", jwl.part_name AS "partName",
            COALESCE(i.code, jwl.item_code_text) AS "itemCode",
            jwl.revision::text AS "itemRevision",
            jwl.item_id AS "itemId",
            COALESCE(cli.name, jw.customer_name) AS "customerName",
            jwl.order_qty AS "orderQty", jwl.due_date AS "dueDate",
            -- ADR-236: a JWSO line carries the customer's PO line no. too.
            jwl.client_po_line_no AS "clientPoLineNo",
            COALESCE((SELECT SUM(jc.order_qty) FROM public.job_cards jc
              WHERE jc.source_jw_line_id = jwl.id AND jc.deleted_at IS NULL
                AND jc.recovery_kind IS NULL), 0)::int AS "inJc"
          FROM public.job_work_order_lines jwl
          JOIN public.job_work_orders jw ON jw.id = jwl.job_work_order_id AND jw.deleted_at IS NULL
          LEFT JOIN public.items i ON i.id = jwl.item_id AND i.deleted_at IS NULL
          LEFT JOIN public.clients cli ON cli.id = jw.client_id AND cli.deleted_at IS NULL
          WHERE jwl.id = ${lineId}::uuid AND jwl.company_id = ${companyId}::uuid AND jwl.deleted_at IS NULL
          LIMIT 1
        `)) as unknown as Array<Record<string, unknown>>;
  const r = rows[0];
  return r ? toSourceOption(r) : null;
}

export async function listJobCardSourceOptions(user: AuthContext): Promise<JobCardSourceOption[]> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const result = (await tx.execute(sql`
      SELECT 'so' AS type, so.id AS "orderId", sol.id AS "lineId", so.code,
        so.internal_so_no AS "internalSoNo",
        sol.line_no AS "lineNo", sol.part_name AS "partName",
        COALESCE(i.code, sol.item_code_text) AS "itemCode",
        sol.revision::text AS "itemRevision",
        COALESCE(cli.name, so.customer_name) AS "customerName",
        sol.order_qty AS "orderQty", sol.due_date AS "dueDate",
        sol.client_po_line_no AS "clientPoLineNo",
        COALESCE((SELECT SUM(${jcEffectiveQtySql('jc')}) FROM public.job_cards jc
          WHERE jc.source_so_line_id = sol.id AND jc.deleted_at IS NULL
            AND jc.recovery_kind IS NULL), 0)::int AS "inJc",
        sol.item_id AS "itemId"
      FROM public.sales_order_lines sol
      JOIN public.sales_orders so ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
      LEFT JOIN public.items i ON i.id = sol.item_id
      LEFT JOIN public.clients cli ON cli.id = so.client_id
      WHERE sol.company_id = ${companyId}::uuid AND sol.deleted_at IS NULL AND so.status != 'closed'
      UNION ALL
      SELECT 'jw' AS type, jw.id, jwl.id, jw.code, NULL, jwl.line_no, jwl.part_name,
        COALESCE(i2.code, jwl.item_code_text),
        jwl.revision::text,
        COALESCE(cli2.name, jw.customer_name),
        jwl.order_qty, jwl.due_date, jwl.client_po_line_no, -- POL (ADR-236)
        COALESCE((SELECT SUM(jc.order_qty) FROM public.job_cards jc
          WHERE jc.source_jw_line_id = jwl.id AND jc.deleted_at IS NULL
            AND jc.recovery_kind IS NULL), 0)::int,
        jwl.item_id
      FROM public.job_work_order_lines jwl
      JOIN public.job_work_orders jw ON jw.id = jwl.job_work_order_id AND jw.deleted_at IS NULL
      LEFT JOIN public.items i2 ON i2.id = jwl.item_id
      LEFT JOIN public.clients cli2 ON cli2.id = jw.client_id
      -- ADR-203: a Job Card can only be raised on an OPEN, not short-closed
      -- line of an OPEN JWSO (the same rule createJobCard enforces).
      WHERE jwl.company_id = ${companyId}::uuid AND jwl.deleted_at IS NULL
        AND jw.status::text = 'open'
        AND jwl.status::text = 'open' AND jwl.short_closed_at IS NULL
      ORDER BY type, code, "lineNo"
    `)) as unknown as Array<Record<string, unknown>>;

    return result.map(toSourceOption);
  });
}

// ─── Edit model (repopulates the modal — full op detail + qc docs) ──────────

export async function getJobCardEditModel(
  id: string,
  user: AuthContext,
): Promise<JobCardEditModel> {
  const companyId = requireCompany(user);
  // Money hidden below L3 in Production: null the per-op outsource cost for a
  // caller who may not see prices (mirrors machines' hour-rate mask).
  const showMoney = await canSeeFormPrice(user, 'jc_create');
  return withUserContext(user, async (tx) => {
    const headRows = (await tx.execute(sql`
      SELECT jc.id, jc.code, jc.jc_date AS "jcDate",
        -- §20.4 / ADR-226 — the version this form is loading. The edit screen
        -- sends it straight back as expectedUpdatedAt, and updateJobCardTx
        -- refuses a save made on top of someone else's newer edit. (No
        -- backquotes in here: this SQL lives inside a template literal.)
        jc.updated_at AS "updatedAt",
        jc.source_so_line_id AS "sourceSoLineId", jc.source_jw_line_id AS "sourceJwLineId",
        jc.order_qty AS "orderQty", jc.priority, jc.due_date AS "dueDate",
        jc.drawing_file_path AS "drawingFilePath", jc.remarks AS "remarks", i.code AS "itemCode",
        -- ADR-289 (warning only): a MAKE item card with no Drawing Rev.
        (jc.item_revision_id IS NULL AND EXISTS (
          SELECT 1 FROM public.items mi
          WHERE mi.id = jc.item_id AND mi.procurement_type = 'make')) AS "drawingRevMissing",
        jc.raw_material_grade_id AS "rawMaterialGradeId",
        jc.raw_material_grade_text AS "rawMaterialGradeText",
        jc.raw_material_size_id AS "rawMaterialSizeId",
        jc.raw_material_size_text AS "rawMaterialSizeText",
        -- ADR-193 phase 3a: RM item + qty per piece (code joined live).
        jc.raw_material_item_id AS "rawMaterialItemId",
        (SELECT rmi.code FROM public.items rmi
          WHERE rmi.id = jc.raw_material_item_id) AS "rawMaterialItemCode",
        jc.rm_qty_per_piece AS "rmQtyPerPiece",
        -- THE ORDER'S drawing, resolved LIVE from the line this card was raised
        -- from — never copied onto the card. A copy would freeze whatever file
        -- was current the day the card was raised, so the shop floor would go on
        -- reading a superseded drawing the moment sales uploaded a corrected
        -- one. Joining on every read is what makes the card show the drawing the
        -- order is ACTUALLY against.
        --
        -- Two separate columns, no COALESCE between them: a card has at most one
        -- source, so at most one is ever non-null, and keeping them apart lets
        -- the screen say WHICH document the file it is showing came from. A
        -- COALESCE would hand back a path with no way to label it.
        --
        -- jc.drawing_file_path above is untouched and still means something
        -- different: a file somebody attached to THIS card.
        -- ::text on both revisions for the same reason the JC list casts
        -- sol.revision: the contract types it as a string, and on a database
        -- that has not had migration 0119 the SO column is still an integer and
        -- would arrive as a number wearing a string type. No-op once 0119/0120
        -- are in, and it keeps the two sources the same shape.
        --
        sol.drawing_file_path AS "soLineDrawingFilePath",
        sol.revision::text    AS "soLineRevision",
        jwl.drawing_file_path AS "jwLineDrawingFilePath",
        jwl.revision::text    AS "jwLineRevision",
        -- Drawing Rev register (owner 2026-10-31): the card's OWN Item + Rev
        -- (ABC/1) drawing, in its own field — a split line can have JC-1 at
        -- ABC/1 and JC-2 at ABC/2. A finished card shows the file that was
        -- current when it finished (latest history row at or before that time,
        -- else the register's current file). The screen reads it before the
        -- SO / JW line file; the line slots keep the line's true values.
        jrev.file_path AS "revisionDrawingFilePath",
        jir.rev        AS "revisionRev",
        -- Last fallback: the item master's own drawing. Covers a hand-raised
        -- card with no source line at all, and a JWSO line that predates
        -- migration 0120 and so never had a file to carry.
        i.drawing_file_path   AS "itemDrawingFilePath",
        -- Item Master product image (0136) for the status-page header thumbnail.
        i.image_path          AS "itemImagePath"
      FROM public.job_cards jc
      LEFT JOIN public.items i ON i.id = jc.item_id
      -- Soft deletes respected exactly as the JC list queries above do it: a
      -- deleted line is a line that no longer exists, and its drawing goes with
      -- it rather than lingering on the card.
      LEFT JOIN public.sales_order_lines sol
        ON sol.id = jc.source_so_line_id AND sol.deleted_at IS NULL
      LEFT JOIN public.job_work_order_lines jwl
        ON jwl.id = jc.source_jw_line_id AND jwl.deleted_at IS NULL
      LEFT JOIN public.item_revisions jir
        ON jir.id = jc.item_revision_id AND jir.deleted_at IS NULL
      LEFT JOIN public.v_jc_status jst ON jst.job_card_id = jc.id
      -- When the card finished: closed_at, else (complete, not yet closed) its
      -- last op log. Null while the card is still running.
      LEFT JOIN LATERAL (
        SELECT COALESCE(jc.closed_at,
          CASE WHEN jst.computed_status IN ('complete', 'closed') THEN (
            SELECT MAX(ol.created_at) FROM public.op_log ol
            JOIN public.jc_ops jo ON jo.id = ol.jc_op_id
            WHERE jo.job_card_id = jc.id) END) AS finished_at
      ) jfin ON TRUE
      LEFT JOIN LATERAL (
        SELECT CASE WHEN jir.id IS NULL THEN NULL
          WHEN jfin.finished_at IS NULL THEN jir.drawing_file_path
          ELSE COALESCE((
            SELECT d.drawing_file_path FROM public.item_revision_drawings d
            WHERE d.item_revision_id = jir.id AND d.deleted_at IS NULL
              AND d.created_at <= jfin.finished_at
            ORDER BY d.created_at DESC LIMIT 1), jir.drawing_file_path) END AS file_path
      ) jrev ON TRUE
      WHERE jc.id = ${id}::uuid AND jc.company_id = ${companyId}::uuid AND jc.deleted_at IS NULL
      LIMIT 1
    `)) as unknown as Array<Record<string, unknown>>;
    const h = headRows[0];
    if (!h) throw new NotFoundError('Job Card not found. It may have been moved to Trash.');

    const opRows = (await tx.execute(sql`
      SELECT o.id, o.op_seq AS "opSeq",
        COALESCE(m.code, o.machine_code_text) AS "machineCode",
        -- DISPLAY-ONLY group the op's machine is filed under, mirroring Route
        -- Card (route-cards/service.ts ~L401): derived live from
        -- machines.machine_group_id, never stored on the op. The double left
        -- join returns null naturally for an op with no machine (OSP/QC, or a
        -- free-typed machine_code_text) and for a machine that is under no
        -- group — so it is deliberately NOT COALESCEd onto machine_code_text.
        mg.code AS "machineGroupCode",
        o.operation, o.op_type AS "opType", o.cycle_time_min AS "cycleTimeMin",
        o.program, o.tool_no AS "toolNo", o.tool_details AS "toolDetails",
        o.qc_required AS "qcRequired",
        COALESCE(v.code, o.outsource_vendor_text) AS "outsourceVendorCode",
        o.outsource_cost AS "outsourceCost",
        ${OP_STARTED_SQL} AS "hasStarted",
        -- Qty cleared but not yet consumed downstream (drives the JC form's
        -- "Outsource balance" action). 0 when the op has no status-view row.
        COALESCE(vos.available, 0)::int AS "available",
        -- Read-only per-op live progress for the JC edit form's op summary
        -- (mirrors the JC Status page). 0 / 'waiting' when no status-view row.
        COALESCE(vos.input_avail, 0)::int AS "inputAvail",
        -- QC op: done = qty accepted at inspection (it never gets a complete
        -- log). Same rule as the op-entry list and the JC Operations board.
        COALESCE(CASE WHEN o.op_type = 'qc' THEN vos.qc_accepted_qty
                      ELSE vos.completed_qty END, 0)::int AS "completedQty",
        COALESCE(vos.qc_accepted_qty, 0)::int AS "qcAcceptedQty",
        COALESCE(vos.computed_status, 'waiting') AS "computedStatus"
      FROM public.jc_ops o
      LEFT JOIN public.machines m ON m.id = o.machine_id
      LEFT JOIN public.machine_groups mg ON mg.id = m.machine_group_id
      LEFT JOIN public.vendors v ON v.id = o.outsource_vendor_id
      LEFT JOIN public.v_jc_op_status vos ON vos.jc_op_id = o.id
      WHERE o.job_card_id = ${id}::uuid AND o.deleted_at IS NULL
      ORDER BY o.op_seq
    `)) as unknown as Array<Record<string, unknown>>;

    const docRows = (await tx.execute(sql`
      SELECT id, doc_type AS "docType", file_name AS "fileName",
        storage_path AS "storagePath", file_size AS "fileSize"
      FROM public.file_registry
      WHERE job_card_id = ${id}::uuid AND category = 'qc-docs' AND deleted_at IS NULL
      ORDER BY created_at
    `)) as unknown as Array<Record<string, unknown>>;

    // ISSUE-170: resolve the linked source line as a full option even when the
    // parent order is closed (source-options lists only open lines).
    const soLineId = (h['sourceSoLineId'] as string | null) ?? null;
    const jwLineId = (h['sourceJwLineId'] as string | null) ?? null;
    const linkedSourceOption = soLineId
      ? await resolveLinkedSource(tx, companyId, 'so', soLineId)
      : jwLineId
        ? await resolveLinkedSource(tx, companyId, 'jw', jwLineId)
        : null;

    return {
      id: h['id'] as string,
      code: h['code'] as string,
      // tsLike, not dateLike: this is a full instant the save compares to the
      // millisecond, and dateLike would cut it back to a bare date and make
      // every save look like a conflict.
      updatedAt: tsLike(h['updatedAt']),
      jcDate: dateLike(h['jcDate']),
      sourceSoLineId: (h['sourceSoLineId'] as string | null) ?? null,
      sourceJwLineId: (h['sourceJwLineId'] as string | null) ?? null,
      itemCode: (h['itemCode'] as string | null) ?? '',
      orderQty: Number(h['orderQty'] ?? 0),
      priority: h['priority'] as JobCardEditModel['priority'],
      dueDate: h['dueDate'] != null ? dateLike(h['dueDate']) : null,
      drawingFilePath: (h['drawingFilePath'] as string | null) ?? null,
      // ADR-289 — warning only: a make item card with no Drawing Rev.
      drawingRevMissing: h['drawingRevMissing'] === true,
      // The order's drawing, live from the source line (see the joins above).
      // At most one of the two line paths is ever set; the screen picks the
      // order it prefers and labels which file it is showing.
      soLineDrawingFilePath: (h['soLineDrawingFilePath'] as string | null) ?? null,
      revisionDrawingFilePath: (h['revisionDrawingFilePath'] as string | null) ?? null,
      revisionLabel: h['revisionRev']
        ? itemRevLabel((h['itemCode'] as string | null) ?? '', h['revisionRev'] as string)
        : null,
      jwLineDrawingFilePath: (h['jwLineDrawingFilePath'] as string | null) ?? null,
      itemDrawingFilePath: (h['itemDrawingFilePath'] as string | null) ?? null,
      itemImagePath: (h['itemImagePath'] as string | null) ?? null,
      soLineRevision: (h['soLineRevision'] as string | null) ?? null,
      jwLineRevision: (h['jwLineRevision'] as string | null) ?? null,
      remarks: (h['remarks'] as string | null) ?? null,
      rawMaterialGradeId: (h['rawMaterialGradeId'] as string | null) ?? null,
      rawMaterialGradeText: (h['rawMaterialGradeText'] as string | null) ?? null,
      rawMaterialSizeId: (h['rawMaterialSizeId'] as string | null) ?? null,
      rawMaterialSizeText: (h['rawMaterialSizeText'] as string | null) ?? null,
      rawMaterialItemId: (h['rawMaterialItemId'] as string | null) ?? null,
      rawMaterialItemCode: (h['rawMaterialItemCode'] as string | null) ?? null,
      rmQtyPerPiece: h['rmQtyPerPiece'] == null ? null : Number(h['rmQtyPerPiece']),
      ops: opRows.map((o) => ({
        id: o['id'] as string,
        opSeq: Number(o['opSeq'] ?? 0),
        machineCode: (o['machineCode'] as string | null) ?? null,
        // DISPLAY-ONLY derived group (see the op query's left join); null for
        // OSP/QC ops, ops with no machine, and machines under no group.
        machineGroupCode: (o['machineGroupCode'] as string | null) ?? null,
        operation: (o['operation'] as string | null) ?? '',
        opType: o['opType'] as JobCardEditModel['ops'][number]['opType'],
        cycleTimeMin: Number(o['cycleTimeMin'] ?? 0),
        program: (o['program'] as string | null) ?? null,
        toolNo: (o['toolNo'] as string | null) ?? null,
        toolDetails: (o['toolDetails'] as string | null) ?? null,
        qcRequired: Boolean(o['qcRequired']),
        outsourceVendorCode: (o['outsourceVendorCode'] as string | null) ?? null,
        outsourceCost: showMoney ? Number(o['outsourceCost'] ?? 0) : null,
        hasStarted: Boolean(o['hasStarted']),
        available: Number(o['available'] ?? 0),
        inputAvail: Number(o['inputAvail'] ?? 0),
        completedQty: Number(o['completedQty'] ?? 0),
        qcAcceptedQty: Number(o['qcAcceptedQty'] ?? 0),
        computedStatus: (o['computedStatus'] as string | null) ?? 'waiting',
      })),
      qcDocs: docRows.map((d) => ({
        id: d['id'] as string,
        docType: (d['docType'] as string | null) ?? 'Other',
        fileName: (d['fileName'] as string | null) ?? '',
        storagePath: (d['storagePath'] as string | null) ?? '',
        fileSize: d['fileSize'] != null ? Number(d['fileSize']) : null,
      })),
      linkedSourceOption,
    };
  });
}

// ─── JC Status extras (parity: viewJCStatus L11020) ─────────────────────────
// QC documents (L11250-57), per-op machine name + tool details (L11049/L11230),
// and the merged completion feed (op_log ∪ NC ∪ NC-disposition ∪ OSP activity,
// L11091-11134) with a REAL server total (ISSUE-174). All over existing tables.

/** op_log rows fetched for the feed are capped so a JC with a very long
 *  production history doesn't ship an unbounded payload; the TOTAL is still an
 *  exact server COUNT (legacy fetched all; we cap the list but never the count). */
const COMPLETION_LOG_OPLOG_CAP = 300;

/** The Status page payload plus the per-op purchase order links (0118).
 *
 *  Additive: `JobCardStatusExtras` is the frozen shared contract and carries no
 *  slot for the links yet, so the extra key is declared here rather than by
 *  editing the shared package. Element shape is the shared
 *  `jcOpPoLinkViewSchema`, so the screen and the API agree on the field names. */
export interface JobCardStatusExtrasWithPoLinks extends JobCardStatusExtras {
  /** One entry per op that has at least one live PO link, in op_seq order. Ops
   *  with no outsourcing are omitted rather than sent as empty arrays. */
  opPoLinks: Array<{ jcOpId: string; links: JcOpPoLinkView[] }>;
}

export async function getJobCardStatusExtras(
  id: string,
  user: AuthContext,
): Promise<JobCardStatusExtrasWithPoLinks> {
  const companyId = requireCompany(user);
  // The link's rate is a PURCHASE ORDER rate, so it is gated by the purchase
  // order form's price permission — not the job card's. A viewer who may not
  // see PO money gets the link with `rate: null`, exactly as the PO list does.
  const showPoMoney = await canSeeFormPrice(user, 'po_create');
  return withUserContext(user, async (tx) => {
    // ADR-235 — a Cancelled card still opens (read-only) with the ops cancelled
    // with it (their deleted_at equals the card's); a trashed card 404s.
    const jcRows = (await tx.execute(sql`
      SELECT jc.code, jc.cancelled_at IS NOT NULL AS "isCancelled" FROM public.job_cards jc
      WHERE jc.id = ${id}::uuid AND jc.company_id = ${companyId}::uuid
        AND (jc.deleted_at IS NULL OR jc.cancelled_at IS NOT NULL)
      LIMIT 1
    `)) as unknown as Array<{ code: string; isCancelled: boolean }>;
    const jcRow = jcRows[0];
    if (!jcRow) throw new NotFoundError('Job Card not found. It may have been moved to Trash.');
    const opScope = jcRow.isCancelled
      ? sql`o.deleted_at = (SELECT c.deleted_at FROM public.job_cards c WHERE c.id = ${id}::uuid)`
      : sql`o.deleted_at IS NULL`;
    const jcCode = jcRow.code;
    const jcLike = `%${jcCode}%`;

    // 1. QC documents (file_registry qc-docs — same source the JC modal writes).
    const docRows = (await tx.execute(sql`
      SELECT id, doc_type AS "docType", file_name AS "fileName",
        storage_path AS "storagePath", file_size AS "fileSize",
        to_char(created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "uploadDate"
      FROM public.file_registry
      WHERE job_card_id = ${id}::uuid AND category = 'qc-docs'
        AND company_id = ${companyId}::uuid AND deleted_at IS NULL
      ORDER BY created_at
    `)) as unknown as Array<Record<string, unknown>>;
    const qcDocs: JobCardStatusQcDoc[] = docRows.map((d) => ({
      id: d['id'] as string,
      docType: (d['docType'] as string | null) ?? 'Other',
      docName: null,
      fileName: (d['fileName'] as string | null) ?? '',
      storagePath: (d['storagePath'] as string | null) ?? '',
      fileSize: d['fileSize'] != null ? Number(d['fileSize']) : null,
      uploadDate: (d['uploadDate'] as string | null) ?? null,
    }));

    // 2. Per-op machine name + tool_details.
    const opRows = (await tx.execute(sql`
      SELECT o.id AS "jcOpId", o.tool_details AS "toolDetails", m.name AS "machineName",
        -- Who actually made the completed qty, per machine (0095 / ADR-126).
        -- m.name above is the op's CURRENT machine — where the REMAINING qty
        -- runs — so on a re-routed op it names a machine that may have produced
        -- nothing. This is the honest breakdown.
        COALESCE(mo.machines, '[]'::json) AS "machines"
      FROM public.jc_ops o
      LEFT JOIN public.machines m ON m.id = o.machine_id AND m.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT json_agg(
                 json_build_object('machineCode', v.machine_code, 'qty', v.completed_qty)
                 ORDER BY v.completed_qty DESC, v.machine_code
               ) AS machines
        FROM public.v_op_machine_output v
        WHERE v.jc_op_id = o.id
      ) mo ON true
      WHERE o.job_card_id = ${id}::uuid AND ${opScope}
      ORDER BY o.op_seq
    `)) as unknown as Array<Record<string, unknown>>;
    // ADR-291 — hold state per op (lib/jc-op-hold.ts is the one reader/writer).
    const holds = await readOpHolds(
      tx,
      companyId,
      opRows.map((o) => o['jcOpId'] as string),
    );
    const opExtras: JobCardStatusOpExtra[] = opRows.map((o) => ({
      ...(holds.get(o['jcOpId'] as string) ?? {
        holdReason: null,
        heldAt: null,
        holdEcrCode: null,
        holdEcrId: null,
      }),
      jcOpId: o['jcOpId'] as string,
      machineName: (o['machineName'] as string | null) ?? null,
      toolDetails: (o['toolDetails'] as string | null) ?? null,
      machines: ((o['machines'] as Array<{ machineCode: string; qty: unknown }> | null) ?? []).map(
        (v) => ({ machineCode: String(v.machineCode), qty: Number(v.qty ?? 0) }),
      ),
    }));

    // 3. Completion feed sources (all JC-scoped, soft-delete filtered on
    //    jc_ops / nc_register; op_log has no deleted_at column).
    const opLogRows = (await tx.execute(sql`
      SELECT ol.id, ol.log_type AS "logType", ol.log_date AS "logDate",
        ol.start_time AS "startTime", ol.shift, ol.qty, ol.reject_qty AS "rejectQty",
        ol.remarks, ol.operator_name AS "operatorName",
        o.op_seq AS "opSeq", o.operation,
        -- The machine that made THIS entry (0095), not the op's current one.
        -- These rows ARE op_log rows, so joining o.machine_id made a 12-Aug
        -- start on CNC-01 render "on CNC-03" the moment the op was re-routed.
        -- COALESCE keeps pre-0095 and text-only rows attributed. Same shape as
        -- daily-report/service.ts:57-58.
        COALESCE(m.code, ol.machine_code_text, o.machine_code_text) AS "machineCode",
        -- The PLAN beside the ACTUAL above (ADR-164): the op's own machine, or
        -- its text snapshot when no FK resolved -- never the 'QC' type label.
        COALESCE(pm.code, NULLIF(o.machine_code_text, 'QC')) AS "plannedMachineCode"
      FROM public.op_log ol
      JOIN public.jc_ops o ON o.id = ol.jc_op_id AND ${opScope}
      LEFT JOIN public.machines m
        ON m.id = COALESCE(ol.machine_id, o.machine_id) AND m.deleted_at IS NULL
      LEFT JOIN public.machines pm ON pm.id = o.machine_id
      WHERE o.job_card_id = ${id}::uuid AND ol.company_id = ${companyId}::uuid
      ORDER BY ol.log_date DESC, ol.start_time DESC NULLS LAST, ol.created_at DESC
      LIMIT ${COMPLETION_LOG_OPLOG_CAP}
    `)) as unknown as Array<Record<string, unknown>>;

    const ncRows = (await tx.execute(sql`
      SELECT nc.id, nc.code AS "ncNo", nc.nc_date AS "ncDate", nc.op_seq AS "opSeq",
        nc.reason_category AS "reasonCategory", nc.reason,
        nc.rejected_qty AS "rejectedQty", nc.disposition,
        nc.disposition_date AS "dispositionDate", nc.disposition_by_text AS "dispositionBy",
        nc.rework_op_seq AS "reworkOpSeq", nc.operator_text AS "operatorText",
        to_char(nc.time_logged AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS "ncTime"
      FROM public.nc_register nc
      WHERE nc.job_card_id = ${id}::uuid AND nc.company_id = ${companyId}::uuid
        AND nc.deleted_at IS NULL
      ORDER BY nc.nc_date DESC
    `)) as unknown as Array<Record<string, unknown>>;

    // OSP activity: CREATE of an OSP Auto PR/PO referencing this JC. Both the
    // PurchaseRequest and PurchaseOrder activity details carry the JC code + "OSP"
    // (the PO linkage is a new-ERP enhancement beyond legacy — osp-cascade.ts:303),
    // so both PR and PO events link into this feed via `detail ILIKE '%<jc.code>%'`.
    const actRows = (await tx.execute(sql`
      SELECT a.id, a.entity, a.detail,
        to_char(a.ts AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS "actDate",
        to_char(a.ts AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') AS "actTime"
      FROM public.activity_log a
      WHERE a.company_id = ${companyId}::uuid
        AND a.entity IN ('PurchaseRequest', 'PurchaseOrder')
        AND a.detail ILIKE ${jcLike}
        AND a.detail ILIKE '%OSP%'
      ORDER BY a.ts DESC
    `)) as unknown as Array<Record<string, unknown>>;

    // 4. Exact total (legacy `_allEvents.length`) — independent of the op_log cap.
    const countRows = (await tx.execute(sql`
      SELECT
        (SELECT COUNT(*) FROM public.op_log ol
           JOIN public.jc_ops o ON o.id = ol.jc_op_id AND o.deleted_at IS NULL
           WHERE o.job_card_id = ${id}::uuid AND ol.company_id = ${companyId}::uuid)::int AS oplog,
        (SELECT COUNT(*) FROM public.nc_register nc
           WHERE nc.job_card_id = ${id}::uuid AND nc.company_id = ${companyId}::uuid
             AND nc.deleted_at IS NULL)::int AS nc,
        (SELECT COUNT(*) FROM public.nc_register nc
           WHERE nc.job_card_id = ${id}::uuid AND nc.company_id = ${companyId}::uuid
             AND nc.deleted_at IS NULL AND nc.disposition IS NOT NULL)::int AS ncdisp,
        (SELECT COUNT(*) FROM public.activity_log a
           WHERE a.company_id = ${companyId}::uuid
             AND a.entity IN ('PurchaseRequest', 'PurchaseOrder')
             AND a.detail ILIKE ${jcLike} AND a.detail ILIKE '%OSP%')::int AS osp
    `)) as unknown as Array<{ oplog: number; nc: number; ncdisp: number; osp: number }>;
    const c = countRows[0] ?? { oplog: 0, nc: 0, ncdisp: 0, osp: 0 };
    const total = Number(c.oplog) + Number(c.nc) + Number(c.ncdisp) + Number(c.osp);

    // 5. Build the merged, structured feed (presentation stays on the client).
    const events: JobCardCompletionEvent[] = [];
    const nz = (v: unknown): number => Number(v ?? 0);

    for (const l of opLogRows) {
      const date = dateLike(l['logDate']);
      const time = l['startTime'] != null ? String(l['startTime']).slice(0, 5) : null;
      events.push({
        id: l['id'] as string,
        kind: 'op',
        date,
        time,
        sortKey: `${date}T${time ?? '99:99'}`,
        logType: l['logType'] as JobCardCompletionEvent['logType'],
        opSeq: l['opSeq'] != null ? Number(l['opSeq']) : null,
        operation: (l['operation'] as string | null) ?? null,
        machineCode: (l['machineCode'] as string | null) ?? null,
        plannedMachineCode: (l['plannedMachineCode'] as string | null) ?? null,
        operatorName: (l['operatorName'] as string | null) ?? null,
        shift: (l['shift'] as string | null) ?? null,
        qty: nz(l['qty']),
        rejectQty: nz(l['rejectQty']),
        remarks: (l['remarks'] as string | null) ?? null,
        ncNo: null,
        reasonCategory: null,
        reason: null,
        disposition: null,
        dispositionBy: null,
        reworkOpSeq: null,
        rejectedQty: null,
        operatorText: null,
        ospCategory: null,
        detail: null,
      });
    }

    for (const nc of ncRows) {
      const date = dateLike(nc['ncDate']);
      const time = (nc['ncTime'] as string | null) ?? null;
      const rejectedQty = nz(nc['rejectedQty']);
      const disposition = (nc['disposition'] as string | null) ?? null;
      events.push({
        id: nc['id'] as string,
        kind: 'nc',
        date,
        time,
        sortKey: `${date}T${time ?? '99:99'}`,
        logType: null,
        opSeq: nc['opSeq'] != null ? Number(nc['opSeq']) : null,
        operation: null,
        machineCode: null,
        plannedMachineCode: null,
        operatorName: null,
        shift: null,
        qty: null,
        rejectQty: null,
        remarks: null,
        ncNo: (nc['ncNo'] as string | null) ?? null,
        reasonCategory: (nc['reasonCategory'] as string | null) ?? null,
        reason: (nc['reason'] as string | null) ?? null,
        disposition,
        dispositionBy: (nc['dispositionBy'] as string | null) ?? null,
        reworkOpSeq: nc['reworkOpSeq'] != null ? Number(nc['reworkOpSeq']) : null,
        rejectedQty,
        operatorText: (nc['operatorText'] as string | null) ?? null,
        ospCategory: null,
        detail: null,
      });
      if (disposition) {
        const dDate = dateLike(nc['dispositionDate'] ?? nc['ncDate']);
        events.push({
          id: `${nc['id'] as string}:disp`,
          kind: 'nc-disposition',
          date: dDate,
          time: null,
          sortKey: `${dDate}T99:98`,
          logType: null,
          opSeq: null,
          operation: null,
          machineCode: null,
          plannedMachineCode: null,
          operatorName: null,
          shift: null,
          qty: null,
          rejectQty: null,
          remarks: null,
          ncNo: (nc['ncNo'] as string | null) ?? null,
          reasonCategory: null,
          reason: null,
          disposition,
          dispositionBy: (nc['dispositionBy'] as string | null) ?? null,
          reworkOpSeq: nc['reworkOpSeq'] != null ? Number(nc['reworkOpSeq']) : null,
          rejectedQty,
          operatorText: null,
          ospCategory: null,
          detail: null,
        });
      }
    }

    for (const a of actRows) {
      const date = (a['actDate'] as string | null) ?? '';
      const time = (a['actTime'] as string | null) ?? null;
      events.push({
        id: a['id'] as string,
        kind: 'osp',
        date,
        time,
        sortKey: `${date}T${time ?? '99:99'}`,
        logType: null,
        opSeq: null,
        operation: null,
        machineCode: null,
        plannedMachineCode: null,
        operatorName: null,
        shift: null,
        qty: null,
        rejectQty: null,
        remarks: null,
        ncNo: null,
        reasonCategory: null,
        reason: null,
        disposition: null,
        dispositionBy: null,
        reworkOpSeq: null,
        rejectedQty: null,
        operatorText: null,
        ospCategory: a['entity'] === 'PurchaseRequest' ? 'Purchase Request' : 'Purchase Order',
        detail: (a['detail'] as string | null) ?? null,
      });
    }

    // Latest first (legacy L11134).
    events.sort((x, y) => y.sortKey.localeCompare(x.sortKey));

    // ADR-103 — client material still workable on this JC. Only for gated,
    // JWSO-sourced Job Cards; null everywhere else so the UI hides the tile.
    const rmRows = (await tx.execute(sql`
      WITH jc AS (
        SELECT j.id, j.client_material_gate AS gated, jwo.code AS jw_code
        FROM public.job_cards j
        JOIN public.job_work_order_lines jwl
          ON jwl.id = j.source_jw_line_id AND jwl.deleted_at IS NULL
        JOIN public.job_work_orders jwo ON jwo.id = jwl.job_work_order_id
        WHERE j.id = ${id}::uuid AND j.company_id = ${companyId}::uuid
      ),
      first_op AS (
        SELECT o.id, o.outsource_sent_qty FROM public.jc_ops o
        WHERE o.job_card_id = ${id}::uuid AND o.deleted_at IS NULL
        ORDER BY o.op_seq LIMIT 1
      )
      SELECT
        jc.jw_code AS "jwCode",
        -- ADR-203: issued is net of pieces returned to store; consumed counts
        -- good + rejected (ADR-183) on 'complete' rows, never an NC re-injection
        -- (the same figures as the JC customer-material panel).
        COALESCE((SELECT SUM(mi.qty - mi.returned_to_store_qty) FROM public.party_material_issues mi
                  WHERE mi.job_card_id = jc.id AND mi.deleted_at IS NULL), 0)::int AS "issued",
        -- ADR-208: pieces sent OUT from the first op are consumed as well — the
        -- OSP Outward DC is stock-neutral (ADR-067) and only bumps this column,
        -- and an outsourced op can never carry a 'complete' op_log row. Without
        -- it this chip invited work on pieces that are not in the building.
        -- Same term as jcMaterial().used and the panel's "cmJcUsed".
        (COALESCE((SELECT SUM(l.qty + l.reject_qty) FROM public.op_log l
                  WHERE l.jc_op_id = (SELECT id FROM first_op)
                    AND l.log_type = 'complete'
                    AND l.log_no NOT LIKE '%LOG-NC-%'), 0)
         + COALESCE((SELECT outsource_sent_qty FROM first_op), 0))::int AS "consumed"
      FROM jc
      WHERE jc.gated = true
    `)) as unknown as Array<{ jwCode: string | null; issued: number; consumed: number }>;
    const rm = rmRows[0];
    const rmAvailable = rm
      ? {
          issuedQty: Number(rm.issued),
          consumedQty: Number(rm.consumed),
          availableQty: Math.max(0, Number(rm.issued) - Number(rm.consumed)),
          jwCode: rm.jwCode ?? null,
        }
      : null;

    // 5. Per-op purchase order links (0118, ADR-152 phase 4). An outsourced op
    //    may now be covered by SEVERAL purchase orders, and the op's outsourced
    //    quantity is the SUM of these links — so the screen has to be able to
    //    show them all, or a part-ordered operation looks under-sent for no
    //    visible reason. One query for the whole job card, grouped below: no
    //    per-op round trip.
    const poLinkRows = (await tx.execute(sql`
      SELECT l.jc_op_id AS "jcOpId", l.qty,
        l.purchase_order_line_id AS "purchaseOrderLineId",
        po.id AS "purchaseOrderId", po.code AS "poCode", po.status AS "poStatus",
        pol.line_no AS "poLineNo", pol.rate
      FROM public.jc_op_po_lines l
      JOIN public.jc_ops o ON o.id = l.jc_op_id AND o.deleted_at IS NULL
      JOIN public.purchase_order_lines pol
        ON pol.id = l.purchase_order_line_id AND pol.deleted_at IS NULL
      JOIN public.purchase_orders po
        ON po.id = pol.purchase_order_id AND po.deleted_at IS NULL
      WHERE o.job_card_id = ${id}::uuid
        AND l.company_id = ${companyId}::uuid
        AND l.deleted_at IS NULL
      ORDER BY o.op_seq, po.code, pol.line_no
    `)) as unknown as Array<Record<string, unknown>>;
    const linksByOp = new Map<string, JcOpPoLinkView[]>();
    for (const r of poLinkRows) {
      const jcOpId = r['jcOpId'] as string;
      const list = linksByOp.get(jcOpId) ?? [];
      list.push({
        purchaseOrderLineId: r['purchaseOrderLineId'] as string,
        purchaseOrderId: r['purchaseOrderId'] as string,
        poCode: (r['poCode'] as string | null) ?? '',
        poLineNo: Number(r['poLineNo'] ?? 1),
        rate: showPoMoney ? String(r['rate'] ?? '0') : null,
        qty: Number(r['qty'] ?? 0),
        poStatus: (r['poStatus'] as string | null) ?? '',
      });
      linksByOp.set(jcOpId, list);
    }
    const opPoLinks = [...linksByOp.entries()].map(([jcOpId, links]) => ({ jcOpId, links }));

    return {
      qcDocs,
      opExtras,
      rmAvailable,
      opPoLinks,
      completionLog: { events, total, truncated: total > events.length },
    };
  });
}

// ─── Writes (parity: addJC L6020 / editJC L6076 / delJC L10955) ─────────────

const NUM = (v: number): string => String(v);

/** Next JC code in the IN-JC-YY-##### series (YY = 2-digit year), scoped to the
 *  company and reset per year — e.g. IN-JC-26-00001. Exported so the plans module
 *  uses the same series when a plan is executed into a Job Card. Only same-year
 *  IN-JC-YY-##### codes count toward the sequence, so legacy JC-PLN-… and the old
 *  yearless IN-JC-##### codes never corrupt the next number. */
export async function nextJcCode(tx: DbTransaction, companyId: string): Promise<string> {
  // S2: queue behind any other save numbering this series (lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'job_cards');
  const yy = new Date().toISOString().slice(2, 4);
  const prefix = `IN-JC-${yy}-`;
  const rows = await tx
    .select({ code: jobCards.code })
    .from(jobCards)
    .where(and(eq(jobCards.companyId, companyId), like(jobCards.code, `${prefix}%`)));
  const re = new RegExp(`^IN-JC-${yy}-(\\d+)$`, 'i');
  let max = 0;
  for (const r of rows) {
    const m = (r.code || '').match(re);
    const n = m ? Number(m[1]) : 0;
    if (n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(5, '0')}`;
}

/** Preview the next IN-JC-YY-##### for the create form (visible before save).
 *  Reuses the year-scoped generator so the preview matches the assigned code. */
export async function getNextJcCode(user: AuthContext): Promise<{ code: string }> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => ({ code: await nextJcCode(tx, companyId) }));
}

async function resolveItem(
  tx: DbTransaction,
  itemCode: string,
  companyId: string,
): Promise<{ id: string; code: string }> {
  const rows = await tx
    .select({ id: items.id, code: items.code })
    .from(items)
    .where(and(eq(items.companyId, companyId), eq(items.code, itemCode), isNull(items.deletedAt)))
    .limit(1);
  if (!rows[0]) throw new ValidationError(`Item "${itemCode}" not found in Item Master`);
  return rows[0];
}

async function resolveCodeMap(
  tx: DbTransaction,
  table: typeof machines | typeof vendors,
  codes: string[],
  companyId: string,
  label: string,
): Promise<Map<string, string>> {
  const uniq = [...new Set(codes.filter(Boolean))];
  if (uniq.length === 0) return new Map();
  const rows = await tx
    .select({ id: table.id, code: table.code })
    .from(table)
    .where(and(eq(table.companyId, companyId), inArray(table.code, uniq), isNull(table.deletedAt)));
  const map = new Map(rows.map((r) => [r.code, r.id]));
  for (const c of uniq) {
    if (!map.has(c)) throw new ValidationError(`${label} "${c}" in operations not found`);
  }
  return map;
}

/** Raw material for a hand-raised / hand-edited Job Card (migration 0106).
 *
 *  Two independent optional masters (Grade and Size). Each side stores an FK
 *  AND a text snapshot; the snapshot is what the JC header and the printed JC
 *  show, so the JC keeps reading the same grade/size after the master row is
 *  renamed or removed.
 *
 *  When an id is sent it is resolved against the company's live master (a
 *  stale or foreign id is refused rather than stored) and the snapshot is
 *  written from the master's current name — the payload's text is only a
 *  fallback. When only text is sent the JC is text-only, which is how a plan
 *  raised before the masters existed still edits cleanly.
 */
async function resolveJcRawMaterial(
  tx: DbTransaction,
  companyId: string,
  input: JobCardWriteInput,
  /** ADR-193 phase 3a — the card's stored RM item pair, on edit. A field the
   *  payload leaves out (undefined) keeps its stored value; null clears it. On
   *  create there is nothing stored, so left out means not set. */
  storedRmItem?: { rawMaterialItemId: string | null; rmQtyPerPiece: number | null },
): Promise<{
  rawMaterialGradeId: string | null;
  rawMaterialGradeText: string | null;
  rawMaterialSizeId: string | null;
  rawMaterialSizeText: string | null;
  rawMaterialItemId: string | null;
  rmQtyPerPiece: number | null;
  /** True only when the payload itself carried the pair (the web JC form does
   *  not) — only then is it re-validated and allowed onto the Route Card. */
  rmSent: boolean;
}> {
  const gradeId = input.rawMaterialGradeId ?? null;
  const sizeId = input.rawMaterialSizeId ?? null;
  let gradeText = input.rawMaterialGradeText?.trim() || null;
  let sizeText = input.rawMaterialSizeText?.trim() || null;

  if (gradeId) {
    const rows = await tx
      .select({ name: materialGrades.name })
      .from(materialGrades)
      .where(
        and(
          eq(materialGrades.id, gradeId),
          eq(materialGrades.companyId, companyId),
          isNull(materialGrades.deletedAt),
        ),
      )
      .limit(1);
    if (!rows[0]) throw new ValidationError('Raw material grade not found in the Grade master');
    gradeText = rows[0].name;
  }

  if (sizeId) {
    const rows = await tx
      .select({ name: materialSizes.name })
      .from(materialSizes)
      .where(
        and(
          eq(materialSizes.id, sizeId),
          eq(materialSizes.companyId, companyId),
          isNull(materialSizes.deletedAt),
        ),
      )
      .limit(1);
    if (!rows[0]) throw new ValidationError('Raw material size not found in the Size master');
    sizeText = rows[0].name;
  }

  // ADR-193 phase 3a — RM item + qty per piece. Validated only when the
  // payload sends it; an omitted pair keeps the stored one untouched, even if
  // that item was later deleted or retyped (review M2 — the JC form has no
  // field to fix it, so re-validating would block every edit of the card).
  const rmSent = input.rawMaterialItemId !== undefined || input.rmQtyPerPiece !== undefined;
  const rmItem = rmSent
    ? await resolveRmItem(tx, companyId, {
        rawMaterialItemId:
          input.rawMaterialItemId !== undefined
            ? input.rawMaterialItemId
            : (storedRmItem?.rawMaterialItemId ?? null),
        rmQtyPerPiece:
          input.rmQtyPerPiece !== undefined
            ? input.rmQtyPerPiece
            : (storedRmItem?.rmQtyPerPiece ?? null),
      })
    : {
        rawMaterialItemId: storedRmItem?.rawMaterialItemId ?? null,
        rmQtyPerPiece: storedRmItem?.rmQtyPerPiece ?? null,
      };

  return {
    rawMaterialGradeId: gradeId,
    rawMaterialGradeText: gradeText,
    rawMaterialSizeId: sizeId,
    rawMaterialSizeText: sizeText,
    ...rmItem,
    rmSent,
  };
}

type ResolvedOpType = 'process' | 'qc' | 'outsource';

/** How many of `itemId` this SO line needs, when the line drives a BOM and the
 *  item is one of its components. Null when neither is true — the caller then
 *  falls back to the plain line-balance rule.
 *
 *  The BOM lives in one of two places: on the LINE for assembly lines, or on
 *  the equipment SO's HEADER (a text column, hence the uuid guard — it holds
 *  legacy non-uuid values that would make a bare cast throw). Same resolution
 *  as so-planning and customer-dispatches. */
async function loadBomComponentBudget(
  tx: DbTransaction,
  companyId: string,
  soLineId: string,
  itemId: string,
): Promise<{ childCode: string; qtyPerSet: number; required: number } | null> {
  const rows = (await tx.execute(sql`
    SELECT i.code AS child_code,
           bml.qty_per_set::float8 AS qty_per_set,
           CEIL(bml.qty_per_set * sol.order_qty)::int AS required
    FROM public.sales_order_lines sol
    JOIN public.sales_orders so ON so.id = sol.sales_order_id
    JOIN public.bom_master_lines bml
      ON bml.bom_master_id = COALESCE(
           sol.source_bom_master_id,
           CASE WHEN so.type = 'equipment'
                 AND so.bom_master_id::text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
                THEN so.bom_master_id::uuid END)
     AND bml.company_id = sol.company_id
     AND bml.deleted_at IS NULL
    JOIN public.items i ON i.id = bml.child_item_id
    WHERE sol.id = ${soLineId}::uuid
      AND sol.company_id = ${companyId}::uuid
      AND bml.child_item_id = ${itemId}::uuid
    LIMIT 1
  `)) as unknown as Array<{ child_code: string; qty_per_set: number; required: number }>;
  const r = rows[0];
  if (!r) return null;
  return {
    childCode: r.child_code,
    qtyPerSet: Number(r.qty_per_set),
    required: Math.max(1, Number(r.required)),
  };
}

/** Validates qty vs the linked SO/JW line balance (legacy CASCADE.orderBalance).
 *  remaining = line.order_qty − Σ(other active JCs' order_qty on that line). */
async function assertLineBalance(
  tx: DbTransaction,
  input: JobCardWriteInput,
  companyId: string,
  excludeJcId: string | null,
  itemId: string | null,
  opts: { recoveryKind?: string | null } = {},
): Promise<void> {
  // A rework/repair child re-makes pieces the PARENT already claimed against
  // this line (design §4), so it must neither be budgeted against the line
  // (its cap is the NC's open qty — see updateJobCard) nor counted as a
  // second claim when the parent or a sibling is edited. Counting it did
  // both: the child could not be saved at all, and once it existed the parent
  // reported "Remaining: 0" for pieces it had already been given.
  if (opts.recoveryKind) return;
  const check = async (
    lineTable: typeof salesOrderLines | typeof jobWorkOrderLines,
    fkCol: typeof jobCards.sourceSoLineId | typeof jobCards.sourceJwLineId,
    lineId: string,
  ): Promise<void> => {
    // ADR-203 — a JWSO line is read under its row lock (FOR UPDATE) so the
    // "already on JCs" sum below cannot race another create / edit on the
    // same line. SO lines keep the plain read: their cards are made from
    // Planning, which owns its own locking order.
    const line =
      lineTable === jobWorkOrderLines
        ? { oq: (await lockJwLine(tx, companyId, lineId)).orderQty }
        : (
            await tx
              .select({ oq: lineTable.orderQty })
              .from(lineTable)
              .where(
                and(
                  eq(lineTable.id, lineId),
                  eq(lineTable.companyId, companyId),
                  isNull(lineTable.deletedAt),
                ),
              )
              .limit(1)
          )[0];
    if (!line) throw new ValidationError('The SO / JWSO line was not found. Pick the line again.');
    // ADR-235 — a NEW card on an SO line: lock the line (its own statement;
    // the SO cancel locks header → lines, so a create racing it queues here),
    // then read the header status fresh and refuse a draft / cancelled order.
    // Edits keep the plain read above (Planning owns that locking order).
    if (lineTable === salesOrderLines && excludeJcId === null) {
      await tx.execute(sql`
        SELECT 1 FROM public.sales_order_lines
        WHERE id = ${lineId}::uuid AND company_id = ${companyId}::uuid
        FOR UPDATE
      `);
      const soRows = (await tx.execute(sql`
        SELECT so.status::text AS status, so.code
        FROM public.sales_order_lines sol
        JOIN public.sales_orders so ON so.id = sol.sales_order_id
        WHERE sol.id = ${lineId}::uuid
      `)) as unknown as Array<{ status: string; code: string }>;
      if (soRows[0])
        assertSoAcceptsWork(soRows[0].status, soRows[0].code, 'it cannot take a Job Card');
    }

    // A BOM line's child job cards ALL hang off the parent SO line but are for
    // DIFFERENT items, each needing its own qtyPerSet × parent qty. Summing
    // them against the parent's order qty is the same category error as adding
    // 5 of ITEM-1 to 4 of ITEM-2 and calling it 9: a 1-unit parent with three
    // children reported "Ordered: 1 | Already in JCs: 3 | Remaining: 0", so
    // every child job card became uneditable and no further child could be
    // added. When the line drives a BOM, budget PER COMPONENT instead.
    const bomLine = itemId ? await loadBomComponentBudget(tx, companyId, lineId, itemId) : null;
    if (bomLine) {
      const sumRows = await tx
        .select({ s: sql<number>`COALESCE(SUM(${jobCards.orderQty}), 0)::int` })
        .from(jobCards)
        .where(
          and(
            eq(fkCol, lineId),
            eq(jobCards.itemId, itemId!),
            isNull(jobCards.deletedAt),
            isNull(jobCards.recoveryKind),
            excludeJcId ? sql`${jobCards.id} != ${excludeJcId}::uuid` : sql`TRUE`,
          ),
        );
      const inJC = Number(sumRows[0]?.s ?? 0);
      const remaining = Math.max(0, bomLine.required - inJC);
      if (input.orderQty > remaining) {
        throw new ValidationError(
          `JC Qty (${input.orderQty}) for ${bomLine.childCode} cannot be more than Pending ` +
            `(${remaining}) on the BOM.`,
        );
      }
      return;
    }

    // ADR-185 — an SO line's "already on JCs" is the same JC Qty the SO screens
    // state (lib/jc-effective-qty.ts: a stopped order's card counts what it
    // credited). No double claim with the plan's Pending is possible: a card
    // on an SO line is only ever MADE from Planning (createJobCard refuses a
    // manual one), so this check runs on an edit, with the card itself left
    // out. JW lines keep the literal card qty.
    const cardQty =
      lineTable === salesOrderLines
        ? sql<number>`COALESCE(SUM(${jcEffectiveQtySql('"job_cards"')}), 0)::int`
        : sql<number>`COALESCE(SUM(${jobCards.orderQty}), 0)::int`;
    const sumRows = await tx
      .select({ s: cardQty })
      .from(jobCards)
      .where(
        and(
          eq(fkCol, lineId),
          isNull(jobCards.deletedAt),
          isNull(jobCards.recoveryKind),
          excludeJcId ? sql`${jobCards.id} != ${excludeJcId}::uuid` : sql`TRUE`,
        ),
      );
    const inJC = Number(sumRows[0]?.s ?? 0);
    const remaining = Math.max(0, line.oq - inJC);
    if (input.orderQty > remaining) {
      throw new ValidationError(
        `JC Qty (${input.orderQty}) cannot be more than Pending (${remaining}). ` +
          `Order Qty ${line.oq}, already on JCs ${inJC}.`,
      );
    }
  };
  if (input.sourceSoLineId)
    await check(salesOrderLines, jobCards.sourceSoLineId, input.sourceSoLineId);
  else if (input.sourceJwLineId)
    await check(jobWorkOrderLines, jobCards.sourceJwLineId, input.sourceJwLineId);
}

/** Rule B (ADR-069): a JC must end with a QC op so finished goods pass a QC
 *  gate and get credited to stock (qc_accept fires only on the last op). When
 *  the caller's last op isn't QC, append a default "Final Inspection" QC stage
 *  (DEFAULT_FINAL_QC_OP). Idempotent on edit: once the JC ends with that op it
 *  is re-submitted as the last op and no new one is added. */
function withTerminalQcOp(
  ops: JcOpInput[],
  opts: { recoveryKind?: string | null } = {},
): JcOpInput[] {
  if (!needsDefaultQcOp(ops, opts)) return ops;
  return [
    ...ops,
    {
      operation: DEFAULT_FINAL_QC_OP,
      opType: 'qc',
      cycleTimeMin: 0,
      qcRequired: true,
      outsourceCost: 0,
    },
  ];
}

/** Validate ops (legacy addJC op validations), returning the type per op. */
function validateOps(ops: JcOpInput[]): ResolvedOpType[] {
  return ops.map((o, i) => {
    const t = o.opType;
    if (t === 'process' && (!o.machineCode || !o.operation)) {
      throw new ValidationError(`Row #${i + 1}: Machine and Operation are required.`);
    }
    if (t === 'qc' && !o.operation) {
      throw new ValidationError(`Row #${i + 1}: QC Process is required.`);
    }
    if (t === 'outsource' && !o.outsourceVendorCode) {
      throw new ValidationError(`Row #${i + 1}: Vendor is required for an OSP operation.`);
    }
    return t;
  });
}

/** Builds the jc_ops insert rows for a JC, resolving machine/vendor codes. */
function buildOpRows(
  ops: JcOpInput[],
  types: ResolvedOpType[],
  ctx: { companyId: string; jobCardId: string; userId: string },
  machineMap: Map<string, string>,
  vendorMap: Map<string, string>,
): (typeof jcOps.$inferInsert)[] {
  return ops.map((o, i) => {
    const t = types[i]!;
    return {
      companyId: ctx.companyId,
      jobCardId: ctx.jobCardId,
      opSeq: i + 1,
      machineId: t === 'process' ? (machineMap.get(o.machineCode ?? '') ?? null) : null,
      machineCodeText: t === 'process' ? (o.machineCode ?? null) : t === 'qc' ? 'QC' : null,
      operation: o.operation,
      opType: t,
      cycleTimeMin: NUM(o.cycleTimeMin || 0),
      program: o.program ?? null,
      toolNo: o.toolNo ?? null,
      toolDetails: o.toolDetails ?? null,
      qcRequired: t === 'qc' ? true : Boolean(o.qcRequired),
      outsourceVendorId:
        t === 'outsource' ? (vendorMap.get(o.outsourceVendorCode ?? '') ?? null) : null,
      outsourceVendorText: t === 'outsource' ? (o.outsourceVendorCode ?? null) : null,
      outsourceCost: NUM(t === 'outsource' ? o.outsourceCost || 0 : 0),
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    } satisfies typeof jcOps.$inferInsert;
  });
}

async function registerQcDocs(
  tx: DbTransaction,
  input: JobCardWriteInput,
  ctx: { companyId: string; jobCardId: string; jcCode: string; userId: string },
): Promise<void> {
  if (input.qcDocs.length === 0) return;
  await tx.insert(fileRegistry).values(
    input.qcDocs.map((d) => ({
      companyId: ctx.companyId,
      jobCardId: ctx.jobCardId,
      jcCodeText: ctx.jcCode,
      category: 'qc-docs',
      docType: d.docType,
      fileName: d.fileName,
      storagePath: d.storagePath,
      fileSize: d.fileSize ?? null,
      status: 'active',
      createdBy: ctx.userId,
      updatedBy: ctx.userId,
    })),
  );
}

/** Auto-raise a JW_OSP purchase request for every outsource op on the card
 *  that is not yet linked to a PR, so an op typed OSP behaves exactly like one
 *  created via Plan execute (executeManufacture raises the same PR). Re-queries
 *  the persisted op ids. The `outsource_pr_id IS NULL AND outsource_status IS
 *  NULL` filter is the duplicate guard: a committed op already carries these,
 *  so it is never re-raised (the edit path's lock guard also blocks retyping
 *  one). Runs in the caller's tx. Returns the PR codes it raised.
 *
 *  Shared by updateJobCard (where it was born) and createJobCard (G9d, gap
 *  report 2026-09-16): a JW-only card created with an OSP op used to sit with
 *  `outsource_status = NULL` and no PR until somebody edited it. */
async function autoRaiseOspPrs(
  tx: DbTransaction,
  args: {
    companyId: string;
    jobCardId: string;
    jcCode: string;
    jcDate: string;
    orderQty: number;
    item: { id: string; code: string };
    sourceSoLineId: string | null;
    /** Printed in the PR remark: 'JC edit' | 'JC create'. */
    origin: string;
    userId: string;
  },
): Promise<string[]> {
  const raisedPrCodes: string[] = [];
  if (args.orderQty <= 0) return raisedPrCodes; // PR qty must be > 0 (DB check constraint)
  const opsNeedingPr = await tx
    .select({
      id: jcOps.id,
      operation: jcOps.operation,
      outsourceVendorId: jcOps.outsourceVendorId,
      outsourceVendorText: jcOps.outsourceVendorText,
      outsourceCost: jcOps.outsourceCost,
    })
    .from(jcOps)
    .where(
      and(
        eq(jcOps.jobCardId, args.jobCardId),
        eq(jcOps.opType, 'outsource'),
        isNull(jcOps.deletedAt),
        isNull(jcOps.outsourcePrId),
        isNull(jcOps.outsourceStatus),
      ),
    )
    .orderBy(asc(jcOps.opSeq));
  for (const op of opsNeedingPr) {
    const prCode = await nextSeriesCode(tx, 'pr', args.companyId, 'IN-JWPR-');
    const prRows = await tx
      .insert(purchaseRequests)
      .values({
        companyId: args.companyId,
        code: prCode,
        prDate: args.jcDate,
        status: 'open',
        prType: 'jw_osp',
        vendorId: op.outsourceVendorId ?? null,
        // PR needs a vendor id OR text; flag "decide at PO time" when neither.
        vendorCodeText: op.outsourceVendorId ? null : (op.outsourceVendorText ?? OSP_VENDOR_TBD),
        itemId: args.item.id,
        itemCodeText: args.item.code,
        qty: args.orderQty,
        estCost: op.outsourceCost ?? '0',
        sourceJcOpId: op.id,
        sourceSoLineId: args.sourceSoLineId,
        operation: op.operation,
        remarks: `Auto OSP PR on ${args.origin} — op "${op.operation}" (${args.jcCode})`,
        createdBy: args.userId,
        updatedBy: args.userId,
      })
      .returning({ id: purchaseRequests.id });
    const prId = prRows[0]!.id;
    raisedPrCodes.push(prCode);
    await tx
      .update(jcOps)
      .set({ outsourcePrId: prId, outsourceStatus: 'pr_raised', updatedBy: args.userId })
      .where(eq(jcOps.id, op.id));
  }
  return raisedPrCodes;
}

/** Drawing Rev register (owner 2026-10-31): the Item + Rev of the SO / JWSO
 *  line a card is raised against — only when the card is for the line's OWN
 *  item (a different item has no Rev from this line). Null otherwise. */
async function sourceLineItemRevisionId(
  tx: DbTransaction,
  companyId: string,
  soLineId: string | null | undefined,
  jwLineId: string | null | undefined,
  itemId: string,
): Promise<string | null> {
  if (!soLineId && !jwLineId) return null;
  const rows = (await tx.execute(sql`
    SELECT COALESCE(
      (SELECT sol.item_revision_id FROM public.sales_order_lines sol
        WHERE sol.id = ${soLineId ?? null}::uuid AND sol.company_id = ${companyId}::uuid
          AND sol.item_id = ${itemId}::uuid),
      (SELECT jwl.item_revision_id FROM public.job_work_order_lines jwl
        WHERE jwl.id = ${jwLineId ?? null}::uuid AND jwl.company_id = ${companyId}::uuid
          AND jwl.item_id = ${itemId}::uuid)
    ) AS "itemRevisionId"
  `)) as unknown as Array<{ itemRevisionId: string | null }>;
  return rows[0]?.itemRevisionId ?? null;
}

/** ADR-289 — a Job Card that has a Drawing Rev reads its drawing from the Rev
 *  record (getJobCardEditModel revisionDrawingFilePath), so a NEW, different
 *  file may not be written onto the card itself. A null path (the create form
 *  sends null for such a card) and the saved path sent back unchanged (the
 *  edit form) are not uploads and pass. A card with no Rev is unchanged. */
async function assertNoDirectJcDrawing(
  tx: DbTransaction,
  itemRevisionId: string | null,
  itemCode: string,
  newPath: string | null | undefined,
  savedPath: string | null,
): Promise<void> {
  if (!itemRevisionId || !newPath || newPath === savedPath) return;
  const rows = (await tx.execute(sql`
    SELECT rev FROM public.item_revisions WHERE id = ${itemRevisionId}::uuid
  `)) as unknown as Array<{ rev: string }>;
  const label = itemRevLabel(itemCode, rows[0]?.rev ?? '');
  throw new ValidationError(
    `This Job Card's drawing comes from ${label}. Replace it from the Drawing Rev record.`,
  );
}

export async function createJobCard(
  input: JobCardWriteInput,
  user: AuthContext,
): Promise<JobCardSaveResult> {
  // Tier gate (was requireWriteRole, which only knew admin/manager). L2 Data
  // Entry and up in Production can raise a Job Card; L1 Viewer cannot.
  await requireFormAccess(user, 'jc_create', 'entry');
  const companyId = requireCompany(user);

  // Governance: direct Job Cards are disabled. SO/item Job Cards must originate
  // from a Plan (Planning → execute). Manual creation is permitted only for
  // Job Work (JW) orders, until JW is supported in Planning. Plan execution,
  // NC rework and BOM cascade insert JCs internally and bypass this entry point.
  if (!input.sourceJwLineId) {
    throw new ValidationError(
      'Create Job Cards from Planning. Manual Job Cards are allowed only for JWSO.',
    );
  }

  let routeCardWriteBack: JcRouteCardWriteBack | null = null;
  const newId = await withUserContext(user, async (tx) => {
    const item = await resolveItem(tx, input.itemCode, companyId);
    await assertItemIsJwLineItem(tx, companyId, input.sourceJwLineId!, item);
    // ADR-203 — lock the JWSO line FIRST, then refuse a short-closed / closed
    // line or a cancelled JWSO, so the balance sum below runs under the lock
    // and two creates on the same line cannot both pass (CLAUDE.md §20.3).
    const jwLine = await lockJwLine(tx, companyId, input.sourceJwLineId!);
    assertJwLineOpenForWork(jwLine, 'raise a Job Card');
    await assertLineBalance(tx, input, companyId, null, item.id);

    // Routing rule: a QC op may not sit directly after an OSP op. Checked on
    // the USER's ops, before the terminal QC is appended. A manual create is
    // never a rework/repair child, so no exemption applies here.
    assertNoQcDirectlyAfterOutsource(input.ops);
    const ops = withTerminalQcOp(input.ops);
    const types = validateOps(ops);
    const machineMap = await resolveCodeMap(
      tx,
      machines,
      ops.filter((_, i) => types[i] === 'process').map((o) => o.machineCode ?? ''),
      companyId,
      'Machine',
    );
    const vendorMap = await resolveCodeMap(
      tx,
      vendors,
      ops.filter((_, i) => types[i] === 'outsource').map((o) => o.outsourceVendorCode ?? ''),
      companyId,
      'Vendor',
    );

    // Raw material (0106): resolve the master FKs and take the text snapshots
    // before the insert, so a bad grade/size id fails the whole create rather
    // than leaving a JC with a dangling reference.
    const rawMaterial = await resolveJcRawMaterial(tx, companyId, input);
    // Drawing Rev register — the card is for the JWSO line's Item + Rev.
    const itemRevisionId = await sourceLineItemRevisionId(
      tx,
      companyId,
      input.sourceSoLineId,
      input.sourceJwLineId,
      item.id,
    );
    // ADR-290 Step 3 — a new Job Card only on a released (or old) Rev.
    await assertRevReleasedForWork(tx, companyId, itemRevisionId);
    // ADR-292 — Drawing Rev strict switch: a MAKE item needs a Rev.
    await assertMakeItemHasRev(tx, companyId, item.id, itemRevisionId);
    await assertNoDirectJcDrawing(tx, itemRevisionId, item.code, input.drawingFilePath, null);
    // ADR-320 — never dated before the SO it is raised from.
    await assertJcDateNotBeforeSo(tx, companyId, input.jcDate, input.sourceSoLineId);

    const code = await nextJcCode(tx, companyId);
    const [jc] = await tx
      .insert(jobCards)
      .values({
        companyId,
        code,
        jcDate: input.jcDate,
        itemId: item.id,
        orderQty: input.orderQty,
        priority: input.priority,
        dueDate: input.dueDate ?? null,
        drawingFilePath: input.drawingFilePath ?? null,
        remarks: input.remarks ?? null,
        sourceSoLineId: input.sourceSoLineId ?? null,
        sourceJwLineId: input.sourceJwLineId ?? null,
        itemRevisionId,
        ...rawMaterial,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning({ id: jobCards.id });
    const jobCardId = jc!.id;

    let raisedPrCodes: string[] = [];
    if (ops.length > 0) {
      await tx
        .insert(jcOps)
        .values(
          buildOpRows(ops, types, { companyId, jobCardId, userId: user.id }, machineMap, vendorMap),
        );
      // G9d: a JW card born with an OSP op gets its purchase request NOW, in
      // the same tx, instead of waiting for the first edit to trigger it.
      raisedPrCodes = await autoRaiseOspPrs(tx, {
        companyId,
        jobCardId,
        jcCode: code,
        jcDate: input.jcDate,
        orderQty: input.orderQty,
        item,
        sourceSoLineId: input.sourceSoLineId ?? null,
        origin: 'JC create',
        userId: user.id,
      });
      // ADR-051 write half: remember this item's routing so the next plan for
      // the same item can load it back. Same transaction as the JC — a failure
      // here rolls the Job Card back too. Deliberately fed `input.ops` (what
      // the user entered), never the appended terminal QC op. What it wrote is
      // handed back so the screen says so (no silent write-back).
      // ADR-218: the ROUTING is still remembered here, but the raw material is
      // NOT — this path can only fill a blank half on the card, never replace
      // what it already holds. The card is the author; this is not.
      routeCardWriteBack = await saveRouteCardForItem(
        tx,
        companyId,
        item.id,
        toRouteCardOps(input.ops, types.slice(0, input.ops.length), machineMap, vendorMap),
        user,
        code,
        rawMaterial,
        // Drawing Rev register — write back to THIS Item + Rev's card.
        itemRevisionId,
        jobCardId,
      );
      // ADR-282 — the card and Rev this Job Card is built on.
      await recordRouteCardOutcome(tx, jobCardId, routeCardWriteBack, {
        companyId,
        itemId: item.id,
        itemRevisionId,
        userId: user.id,
      });
    }
    await registerQcDocs(tx, input, { companyId, jobCardId, jcCode: code, userId: user.id });

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'JobCard',
        entityId: jobCardId,
        qty: input.orderQty,
        detail: `Created ${code} — ${item.code} x ${input.orderQty}${
          raisedPrCodes.length ? ` · raised OSP PR ${raisedPrCodes.join(', ')}` : ''
        }`,
        refId: code,
      },
      companyId,
      user,
    );
    return jobCardId;
  });

  return { ...(await getJobCard(newId, user)), routeCardWriteBack };
}

/** A hand-raised JWSO Job Card makes the JWSO line's item — never another one
 *  typed over it (2026-09-28 form audit). A line with no master item (legacy
 *  text-only line) leaves the pick to the user. */
async function assertItemIsJwLineItem(
  tx: DbTransaction,
  companyId: string,
  jwLineId: string,
  item: { id: string; code: string },
): Promise<void> {
  const line = (
    await tx
      .select({ itemId: jobWorkOrderLines.itemId, lineCode: items.code })
      .from(jobWorkOrderLines)
      .leftJoin(items, eq(items.id, jobWorkOrderLines.itemId))
      .where(
        and(
          eq(jobWorkOrderLines.id, jwLineId),
          eq(jobWorkOrderLines.companyId, companyId),
          isNull(jobWorkOrderLines.deletedAt),
        ),
      )
      .limit(1)
  )[0];
  if (line?.itemId && line.itemId !== item.id) {
    throw new ValidationError(
      `This JWSO line is for item ${line.lineCode ?? 'another item'}; a Job Card on it must make that item, not ${item.code}.`,
    );
  }
}

/** True when op `o` has started: a running session, or logged qty that does not
 *  net to zero. Counting any op_log row kept an op locked for ever after its
 *  entries were reversed, because a reversal is itself a row (IN-JC-26-00122). */
const OP_STARTED_SQL = sql`(
  EXISTS (SELECT 1 FROM public.running_ops ro WHERE ro.jc_op_id = o.id AND ro.status = 'running')
  OR EXISTS (
    SELECT 1 FROM public.op_log ol
    WHERE ol.jc_op_id = o.id AND ol.log_type <> 'start'
    GROUP BY ol.log_type
    HAVING SUM(ol.qty) <> 0 OR SUM(ol.reject_qty) <> 0
  )
)`;

/** ids of this JC's active ops that have started (OP_STARTED_SQL). Such ops
 *  can't be removed or retyped. */
async function startedOpIds(tx: DbTransaction, jobCardId: string): Promise<Set<string>> {
  const rows = (await tx.execute(sql`
    SELECT o.id::text AS id
    FROM public.jc_ops o
    WHERE o.job_card_id = ${jobCardId}::uuid
      AND o.deleted_at IS NULL
      AND ${OP_STARTED_SQL}
  `)) as unknown as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

/** ids of this JC's active ops with an OPEN in-house machine session
 *  (`running_ops.status='running'` and not the OSP lane). Their in-progress
 *  pieces are not in op_log yet, so the machine they were made on is not
 *  recorded anywhere until the session is stopped — see ADR-084. */
async function runningOpIds(tx: DbTransaction, jobCardId: string): Promise<Set<string>> {
  const rows = (await tx.execute(sql`
    SELECT o.id::text AS id
    FROM public.jc_ops o
    WHERE o.job_card_id = ${jobCardId}::uuid
      AND o.deleted_at IS NULL
      AND EXISTS (
        SELECT 1 FROM public.running_ops ro
        WHERE ro.jc_op_id = o.id AND ro.status = 'running' AND ro.is_osp = false
      )
  `)) as unknown as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

/** One live operation as the edit-approval path sees it (ADR-220): its stored
 *  values plus the four facts that decide whether it may still change. */
export interface JcOpEditRow {
  id: string;
  opSeq: number;
  operation: string;
  opType: string;
  machineCode: string | null;
  outsourceVendorCode: string | null;
  cycleTimeMin: number;
  program: string | null;
  toolNo: string | null;
  toolDetails: string | null;
  qcRequired: boolean;
  outsourceCost: number;
  /** OP_STARTED_SQL or a running session — the writer's "logged work". */
  started: boolean;
  /** PR / PO / DC paperwork points at it (isJcOpCommitted). */
  committed: boolean;
  /** pieces have gone out on a Delivery Challan (isJcOpDispatched). */
  dispatched: boolean;
  /** a live non-conformance is raised against it. */
  hasNc: boolean;
}

/** Eligible for an attribute change = not started and not committed. */
export const jcOpEditable = (o: Pick<JcOpEditRow, 'started' | 'committed'>): boolean =>
  !o.started && !o.committed;
/** Eligible for removal = editable AND no non-conformance against it. */
export const jcOpRemovable = (o: JcOpEditRow): boolean => jcOpEditable(o) && !o.hasNc;

/** ids of this JC's active ops with a live outsource PR raised for them. One op
 *  can have several; outsource_pr_id holds only the newest, and is blanked when
 *  that one is cancelled while an older one still stands. */
async function livePrOpIds(tx: DbTransaction, jobCardId: string): Promise<Set<string>> {
  const rows = (await tx.execute(sql`
    SELECT o.id::text AS id
    FROM public.jc_ops o
    WHERE o.job_card_id = ${jobCardId}::uuid
      AND o.deleted_at IS NULL
      AND EXISTS (SELECT 1 FROM public.purchase_requests WHERE ${liveOspPrForOpSql(sql`o.id`)})
  `)) as unknown as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

/** Locks the card's live operations, ascending id: the order every other writer
 *  of a card's operations uses (LOCK ORDER, lib/jc-op-hold.ts). */
async function lockJcOps(tx: DbTransaction, jobCardId: string): Promise<void> {
  await tx.execute(sql`
    SELECT 1 FROM public.jc_ops
    WHERE job_card_id = ${jobCardId}::uuid AND deleted_at IS NULL
    ORDER BY id
    FOR UPDATE
  `);
}

/**
 * The Job Card's live operations with their eligibility, in op_seq order.
 * ADR-220: ONE loader for the staging pre-check (updateJobCardOrStage) and the
 * edit-approval entry (loadForDiff), so both decide eligibility the same way.
 * `lock` takes `jc_ops ... FOR UPDATE` (only the jc_ops rows — not the joined
 * purchase_requests) for loadForDiff, which must hold them from the moment the
 * diff is derived until applyEdit has written.
 * Started-ness reuses startedOpIds — never a second query for the same fact.
 */
export async function loadJcOpsForEdit(
  tx: DbTransaction,
  companyId: string,
  jobCardId: string,
  opts: { lock?: boolean } = {},
): Promise<JcOpEditRow[]> {
  if (opts.lock) await lockJcOps(tx, jobCardId);
  const rows = await tx
    .select({
      id: jcOps.id,
      opSeq: jcOps.opSeq,
      operation: jcOps.operation,
      opType: jcOps.opType,
      machineCodeText: jcOps.machineCodeText,
      outsourceVendorText: jcOps.outsourceVendorText,
      cycleTimeMin: jcOps.cycleTimeMin,
      program: jcOps.program,
      toolNo: jcOps.toolNo,
      toolDetails: jcOps.toolDetails,
      qcRequired: jcOps.qcRequired,
      outsourceCost: jcOps.outsourceCost,
      outsourceStatus: jcOps.outsourceStatus,
      outsourcePrId: jcOps.outsourcePrId,
      outsourcePoLineId: jcOps.outsourcePoLineId,
      outsourceSentQty: jcOps.outsourceSentQty,
      outsourceReturnedQty: jcOps.outsourceReturnedQty,
      prStatus: purchaseRequests.status,
      prDeletedAt: purchaseRequests.deletedAt,
    })
    .from(jcOps)
    .leftJoin(purchaseRequests, eq(purchaseRequests.id, jcOps.outsourcePrId))
    .where(
      and(eq(jcOps.jobCardId, jobCardId), eq(jcOps.companyId, companyId), isNull(jcOps.deletedAt)),
    )
    .orderBy(asc(jcOps.opSeq));
  if (rows.length === 0) return [];
  const started = await startedOpIds(tx, jobCardId);
  const withLivePr = await livePrOpIds(tx, jobCardId);
  const ncRows = await tx
    .select({ jcOpId: ncRegister.jcOpId })
    .from(ncRegister)
    .where(
      and(
        eq(ncRegister.companyId, companyId),
        inArray(
          ncRegister.jcOpId,
          rows.map((r) => r.id),
        ),
        isNull(ncRegister.deletedAt),
        ne(ncRegister.status, 'cancelled'),
      ),
    );
  const withNc = new Set(ncRows.map((r) => r.jcOpId));
  return rows.map((r) => ({
    id: r.id,
    opSeq: r.opSeq,
    operation: r.operation,
    opType: r.opType,
    machineCode: r.machineCodeText,
    outsourceVendorCode: r.outsourceVendorText,
    cycleTimeMin: Number(r.cycleTimeMin ?? 0),
    program: r.program,
    toolNo: r.toolNo,
    toolDetails: r.toolDetails,
    qcRequired: Boolean(r.qcRequired),
    outsourceCost: Number(r.outsourceCost ?? 0),
    started: started.has(r.id),
    committed: isJcOpCommitted(r) || withLivePr.has(r.id),
    dispatched: isJcOpDispatched(r),
    hasNc: withNc.has(r.id),
  }));
}

/** The one wording for a routing that has moved the system's own Final
 *  Inspection out of last place. Thrown from exactly one place —
 *  assertTerminalQcUnchanged — which BOTH save paths call: the writer
 *  (updateJobCardTx, every save) and the staging pre-check
 *  (updateJobCardOrStage, a save that is going for approval). Exported because
 *  the unit tests assert on it. */
export const TERMINAL_QC_DISPLACED_MESSAGE =
  'Final Inspection must stay the last operation. Move it back to the end, or remove the operation after it.';

/** Its sibling, for the routing that DROPS the card's own Final Inspection row
 *  and sends a brand-new Final Inspection in its place. Separate wording because
 *  "cannot be removed" would read as untrue to whoever sent it — there IS a
 *  Final Inspection in their payload; it is simply not the card's one, and
 *  swapping it loses everything that inspection has already logged. Thrown from
 *  assertTerminalQcUnchanged, so both save paths refuse it. Exported because the
 *  unit tests assert on it. */
export const TERMINAL_QC_REPLACED_MESSAGE =
  'Final Inspection is added by the system and cannot be replaced with a new one. Send the Job Card’s own Final Inspection back with it.';

/** THE TWO WORDINGS for a routing that cannot be saved, used by BOTH paths —
 *  the staging pre-check (assertJcOpsStageable, gate on) and the writer
 *  (updateJobCardTx, every save). Single-sourced on purpose: they used to be two
 *  separate strings written at two different places, so the SAME action was
 *  refused in different words depending on whether the company's Document Edit
 *  Approval gate was on, and a person who had deleted every operation was told
 *  about a Final Inspection their card never had.
 *
 *  Which one applies:
 *   - the payload has NO operations at all → the empty-routing wording;
 *   - the payload HAS operations but the edit would take the card's last
 *     work-doing operation away → the production-operation wording (grandfathered:
 *     see jcEditRemovesLastProductionOp). */
export const jcEmptyRoutingMessage = (code: string): string =>
  `${code} must keep at least one operation — it cannot be saved with an empty routing.`;
export const jcNoProductionOpMessage = (code: string): string =>
  `${code} must keep at least one production operation — a routing of only inspection steps cannot be saved.`;

/** An operation that actually DOES the work: machining in house (`process`) or
 *  at a vendor (`outsource`). A QC step inspects work, it does not perform it.
 *
 *  ADR-227 — this is the real meaning of "the card still has a routing". The
 *  check it feeds used to count "operations that are not the generated Final
 *  Inspection", which a person could satisfy by deleting every real operation
 *  and adding any OTHER QC step (DIR, MIR, TPI): the card saved as DIR + Final
 *  Inspection with nothing producing anything, and a QC accept on the last op
 *  then credits finished stock for work that was never logged.
 *
 *  A routing that is entirely OUTSOURCE (send out, receive back) is production —
 *  the vendor does the work — and stays legal, as does any mix of production and
 *  QC steps. Exported for its unit tests. */
export const jcHasProductionOp = (ops: readonly { opType: string }[]): boolean =>
  ops.some((o) => o.opType === 'process' || o.opType === 'outsource');

/**
 * ADR-227 — THE GRANDFATHERED FORM of the rule above, and the ONLY form either
 * save path may use. True when this edit would CREATE the harmful state: the
 * STORED routing has an operation that does work and the SUBMITTED routing has
 * none.
 *
 * Why it is conditional, not absolute. Job Cards already exist whose whole
 * routing is a single QC step (measured 2026-10-09: IN-JC-26-00029 and
 * IN-JC-26-00030 on the test stack, neither a rework child; none on production).
 * An absolute "a routing must contain production" refuses EVERY save on those
 * cards — including a Remarks or Due Date change, because the Job Card form always
 * posts the whole routing back. That blocks someone's work and protects nothing:
 * the state is already saved, and refusing the edit does not undo it.
 *
 * So the rule reads: do not let an edit TAKE the last production operation out.
 * Exactly the shape the OSP → QC rule already uses (grandfatheredOspQcPairs) —
 * an adjacency already saved on the card stays editable, a new one is refused.
 *
 * ONE helper, called by BOTH the writer (updateJobCardTx) and the staging
 * pre-check (assertJcOpsStageable), so the gate being on or off can never change
 * the answer. The generated Final Inspection is a QC step, so it makes no
 * difference to either side whether it is still in the list when this is asked.
 */
export const jcEditRemovesLastProductionOp = (
  storedOps: readonly { opType: string }[],
  proposedOps: readonly { opType: string }[],
): boolean => jcHasProductionOp(storedOps) && !jcHasProductionOp(proposedOps);

/**
 * ADR-227 — THE WORST ROUTING THE APPROVER CAN BUILD OUT OF THIS PROPOSAL: the
 * submitted routing with every ADDED operation stripped out, and everything else
 * — removals, retypes, attribute edits — left applied.
 *
 * WHY STAGING MUST JUDGE THIS AND NOT THE PROPOSAL. Approval is BOX BY BOX: the
 * approver may approve the removal of an operation and reject the addition that
 * was meant to replace it. So the contract a staged edit has to satisfy is not
 * "the whole proposal is a saveable routing" — it is "EVERY approvable subset of
 * it is". A proposal must therefore never DEPEND on an added operation to satisfy
 * a routing rule, because that one box can be rejected on its own while the
 * removal or retype beside it is approved.
 *
 * Rejecting every add and approving everything else is the worst such subset for
 * the three rules that use this helper, and it is a decision the approver can
 * really take:
 *   - an add can only ADD a production operation, so dropping the adds is the
 *     emptiest, least-production routing available;
 *   - an op in the payload that is NOT in this subset is, by definition, one the
 *     approver may leave out.
 * Rejecting a removal or a retype instead only puts a STORED operation back as it
 * is stored — an adjacency the card already has, which the OSP → QC rule
 * grandfathers anyway.
 *
 * HOW: an added operation has no id (the browser posts a new row without one),
 * and a kept one always carries the stored row's id. So "strip the adds" is
 * exactly "keep only the ops that carry an id" — no diffing against the stored
 * routing, nothing to keep in step with it. The generated Final Inspection comes
 * back from the Edit page WITH its id, so it survives into the subset and the
 * callers strip it with the same withoutOpId / stripStaleGeneratedTerminalQc they
 * use on the full payload.
 *
 * ONE helper, THREE call sites in assertJcOpsStageable (empty routing, the
 * production-operation rule, OSP → QC), so the three cannot drift apart on what
 * "the worst case" means. STAGING ONLY — the writer judges the routing it is
 * actually about to write, which with the gate off IS the whole proposal.
 */
export const worstApprovableSubset = <T extends { id?: string | null | undefined }>(
  proposedAll: readonly T[],
): T[] => proposedAll.filter((p) => Boolean(p.id));

/** The one wording for a routing that would RE-NUMBER a Final Inspection that
 *  has already inspected pieces. Thrown from the staging pre-check
 *  (assertJcOpsStageable) so the change never becomes an approval box the
 *  approver cannot clear — see the note there. It now covers ANY added or
 *  removed operation, even when one add and one removal balance the count,
 *  because approval is box by box and the approver may take only one of them;
 *  the words "added or removed before it" say exactly that. Exported because the
 *  unit tests assert on it. */
export const TERMINAL_QC_STARTED_RESEQUENCED_MESSAGE =
  'Final Inspection has already inspected some pieces, so an operation can no longer be added or removed before it — that would move Final Inspection. Raise a rework Job Card for the extra work instead.';

/** Its sibling: the same inspection, this time DROPPED from the routing
 *  altogether. A separate wording because nothing is being re-numbered — the
 *  inspection itself is going, and "added or removed before it" would read as
 *  nonsense. Also from the staging pre-check only. */
export const TERMINAL_QC_STARTED_REMOVED_MESSAGE =
  'Final Inspection has already inspected some pieces, so it can no longer be removed from this Job Card. Undo the change to the last operation, or raise a rework Job Card for the extra work instead.';

/**
 * ADR-227 — the three things that may NOT happen to the system's own terminal
 * "Final Inspection" (ADR-069 Rule B), decided on the raw proposed routing.
 *
 * Pure: no database, no ids invented. `storedTerminal` is the op the STORED
 * routing ends with when it is the generated one (terminalQcOp on rows ordered
 * by op_seq) — the ONLY handle that tells the system's own Final Inspection
 * apart from one a person placed mid-route, since the two are identical by name
 * and by type. A null `storedTerminal` means this card has no generated op to
 * protect and nothing here applies.
 *
 * It must be asked BEFORE the routing is stripped for comparison and OUTSIDE
 * any "did the operations change?" gate. That gate strips this very op from both
 * lists, so an edit that touches ONLY the Final Inspection compares equal — the
 * person was told "Nothing changed to approve" and the change was dropped. The
 * order is therefore: decide the Final Inspection first, then strip it, then
 * compare the rest.
 *
 * The three refusals:
 *   - present, same id, RENAMED or RETYPED → it gets no approval box of its own
 *     (the writer re-derives it), so without this the change was silently
 *     thrown away;
 *   - present, same id, but NOT LAST → the displaced routing. This is the state
 *     that produced TWO Final Inspections on IN-JC-26-00025: an op added after
 *     the generated one made the routing end in `process` again and the writer
 *     appended a second one. Refusing the state is the fix; suppressing the
 *     append would stop a card that really does end on machining from ever
 *     crediting its finished pieces to stock;
 *   - ABSENT while Rule B would still put one there → the person deleted the row
 *     by hand. Refuse.
 *
 * ABSENT and not needed is LEGITIMATE and returns cleanly: the routing now ends
 * at an outsource step (credited when the work comes back — ADR-179) or at
 * another QC step, so the browser stops sending the stale op
 * (stripStaleGeneratedTerminalQc) and the writer soft-deletes it.
 *
 * `recoveryKind` is threaded straight into Rule B, so a rework / repair child —
 * which ALWAYS ends with an inspection (interlock 3) — refuses the removal
 * whatever its last op is.
 *
 * TWO CALL SITES, ONE RULE — and both are required:
 *   - `updateJobCardTx` (the writer) — reached by EVERY save: a direct edit with
 *     the approval gate off, and the approval apply path
 *     (jobcard-edit-registry.applyEdit) too. It passes `userOps`, the list after
 *     stripStaleGeneratedTerminalQc, i.e. exactly what it is about to write.
 *   - `updateJobCardOrStage` (the staging pre-check) — must refuse BEFORE the
 *     edit is staged, so a change the writer would reject at approval time never
 *     becomes an approval box the approver cannot act on.
 * Living in only one of them is the hole this closed: with the gate off a rename
 * was accepted and a hand-deletion was silently undone, so the same user action
 * errored for one company and persisted for another. The function is pure and
 * idempotent — being called on both paths costs nothing.
 */
export function assertTerminalQcUnchanged(
  storedTerminal: { id: string } | null | undefined,
  proposedAll: readonly JcOpInput[],
  opts: { recoveryKind?: string | null } = {},
): void {
  const terminalId = storedTerminal?.id ?? null;
  if (!terminalId) return;
  const at = proposedAll.findIndex((p) => p.id === terminalId);
  if (at === -1) {
    // Gone from the payload. `proposedAll` IS the routing without it, so Rule B
    // is asked exactly the question the writer would ask on save: would it put a
    // Final Inspection here? Yes = the row was deleted by hand.
    if (needsDefaultQcOp(proposedAll, opts)) {
      throw new ValidationError(
        'Final Inspection is added by the system and cannot be removed here.',
      );
    }
    // ADR-227 — THE SAME HAND-REMOVAL, DRESSED UP AS A REPLACEMENT. Rule B above
    // only sees "would the writer put a Final Inspection here?", and a payload
    // that drops the stored row's id but keeps a Final-Inspection-named `qc` op
    // answers NO: the routing already ends in `qc`, so needsDefaultQcOp returns
    // false and the check passed. The writer then inserted the id-less row and
    // soft-deleted the stored one — the stored inspection, with whatever it has
    // already logged, replaced by a brand-new row with a NEW id. That is exactly
    // the hole the note above says is closed, so close it: an id-less Final
    // Inspection in a payload that no longer carries the stored one is a removal,
    // whatever else is in the payload.
    //
    // The Edit screen cannot produce this (its rows always carry their ids), so
    // nothing a person does in the browser is refused by it. Any other API client
    // can, which is the only reason it is worth a guard.
    if (proposedAll.some((p) => !p.id && isGeneratedTerminalQcOp(p))) {
      throw new ValidationError(TERMINAL_QC_REPLACED_MESSAGE);
    }
    return;
  }
  if (!isGeneratedTerminalQcOp(proposedAll[at]!)) {
    throw new ValidationError(
      'Final Inspection is added by the system and cannot be renamed here.',
    );
  }
  if (at !== proposedAll.length - 1) throw new ValidationError(TERMINAL_QC_DISPLACED_MESSAGE);
}

/**
 * ADR-220 — the staging pre-check. Called by updateJobCardOrStage when the
 * gate is on and the operations differ from what is stored. It throws for every
 * change that could not be represented as an approvable box, or that the writer
 * would refuse at approval time: an un-approvable change must never become a box,
 * because a business error thrown later inside applyEdit rolls back the whole
 * approval and shows the approver an error they cannot act on.
 *
 * Both lists are compared WITHOUT the generated terminal QC op (it has no
 * durable id and is re-derived by the writer — see withoutOpId).
 *
 * ADR-227 — WHICH op that is, is decided by IDENTITY: the id is read once from
 * the STORED routing (where the generated Final Inspection really is last) and
 * both lists are stripped with that one id. Stripping each list by position took
 * different operations out of each as soon as the person added an operation
 * after the Final Inspection, and the comparison then reported "the operations
 * changed while you were editing" on a perfectly ordinary edit.
 */
/* Exported for its unit tests (service.jc-ops-stageable.test.ts) — the refusals
 * below are the only thing standing between a silently-dropped operation change
 * and the person being told their edit went for approval. */
export function assertJcOpsStageable(
  code: string,
  currentAll: readonly JcOpEditRow[],
  proposedAll: readonly JcOpInput[],
  showMoney: boolean,
  opts: { recoveryKind?: string | null } = {},
): void {
  // The system's own Final Inspection, by id, from the STORED routing.
  const terminal = terminalQcOp(currentAll) ?? null;
  const terminalId = terminal?.id ?? null;
  // Decided FIRST, before either list is stripped. updateJobCardOrStage also
  // asks this directly (outside its "did the operations change?" gate, which
  // strips this very op and so cannot see a change that touches only it); the
  // call here keeps a direct call to this function just as safe, and means there
  // is only ever ONE copy of the rule.
  assertTerminalQcUnchanged(terminal, proposedAll, opts);
  const current = withoutOpId(currentAll, terminalId);
  const proposed = withoutOpId(proposedAll, terminalId);
  // ADR-227 — the routing the approver is left with if every ADDED operation is
  // rejected and everything else approved. Three rules below are asked of THIS
  // list as well as of the proposal — see worstApprovableSubset for why one box
  // being rejectable on its own makes that the only honest question.
  const worstAll = worstApprovableSubset(proposedAll);
  const worst = withoutOpId(worstAll, terminalId);
  // ADR-227 — the SAME two refusals the writer runs, in the SAME words and
  // through the SAME helper (both messages live in one place above), so the gate
  // being on or off never changes what a person is told.
  //
  // The production rule is GRANDFATHERED: it refuses the edit that TAKES the last
  // work-doing operation out, not every routing that happens to lack one. A card
  // that is already saved as a single QC step stays editable (header included) —
  // see jcEditRemovesLastProductionOp.
  //
  // Decided on the RAW payload for "empty", because `proposed` cannot tell
  // "nothing was submitted" from "only the Final Inspection was submitted" — and
  // those are two different messages: a person who deleted everything on a card
  // that has no generated inspection must not be told about an inspection that
  // was never there.
  //
  // Asked of the PROPOSAL here, and again of the worst approvable subset further
  // down (after the started-inspection rules, which name a more specific reason
  // for the same refusal and must keep their wording).
  if (proposedAll.length === 0) throw new ValidationError(jcEmptyRoutingMessage(code));
  if (jcEditRemovesLastProductionOp(current, proposed)) {
    throw new ValidationError(jcNoProductionOpMessage(code));
  }
  // ADR-227 — THE GENERATED FINAL INSPECTION MOVES WHEN THE COUNT IN FRONT OF IT
  // CHANGES. Its op_seq is always "(number of operations before it) + 1" (the
  // writer renumbers every kept op to its position in the payload), so ADDING or
  // REMOVING any operation ahead of it re-sequences it — and once it has logged
  // work the writer refuses that outright ("Cannot move Op N — it already has
  // logged work"). A business error thrown inside applyEdit rolls back the WHOLE
  // approval, so the approver is left with an error they cannot act on: exactly
  // what the contract above forbids. Refused HERE instead, so it never becomes
  // a box.
  //
  // ASKED PER-CHANGE, NOT PER-PROPOSAL — the point the count test missed.
  // Approval is BOX BY BOX: the approver may approve the removal and reject the
  // addition, and applyEdit then builds a routing one operation SHORTER than the
  // proposal. So it is not enough for the whole proposal to keep the count; EVERY
  // APPROVABLE SUBSET of it must. Any single add, and any single removal, changes
  // the count of operations in front of the inspection in some subset — which is
  // why the rule is now simply "no add and no removal", regardless of whether the
  // counts happen to balance. The count test passed a remove-one-and-add-one edit,
  // the approver approved only the removal, and the writer threw
  // "Cannot move Op N — it already has logged work" INSIDE applyEdit: the whole
  // decision rolled back, the request stayed pending, and the only way out was to
  // reject everything.
  //
  // Both lists are the already-stripped ones: `current` IS the stored routing
  // without the Final Inspection (which is stored LAST, by definition of
  // terminalQcOp), i.e. the operations before it; `proposed` is the same for the
  // submitted routing. An op with NO id is an addition. An op in `current` that
  // the payload no longer carries is a removal. An op posted with an id that is
  // not in the stored routing is neither — that is a stale Edit page, diagnosed
  // by the ConflictError just below, and it is deliberately not called an add.
  //
  // ATTRIBUTE EDITS IN FRONT OF IT STAY LEGAL — machine, cycle time, program,
  // tool, QC flag, vendor, cost. They are the case people actually need, they get
  // one box each, and no subset of them moves anything.
  //
  // Only when it has STARTED — an un-started Final Inspection (the normal case)
  // is simply re-numbered on save, which is why adding an operation stayed legal
  // before any QC log existed. The browser also hides "+ Add Op" for a started
  // inspection, but an Edit page opened BEFORE the QC log was entered carries a
  // stale answer, so the server is the only guard that can be trusted.
  //
  // ASKED FIRST, the absence: a Final Inspection that has already passed pieces
  // cannot be DROPPED either. assertTerminalQcUnchanged above lets it go when
  // Rule B would no longer put one there (the last real op was retyped to
  // outsource — ADR-179), and that IS legitimate while the inspection is
  // un-started. Once it has logged work the writer refuses the very same payload
  // ("Cannot remove Op N — it already has logged work"), so staging it would
  // again hand the approver an error they cannot clear. Decided on `proposedAll`,
  // before the strip, because `proposed` cannot tell "absent" from "stripped".
  if (terminal?.started && !proposedAll.some((p) => p.id === terminalId)) {
    throw new ValidationError(TERMINAL_QC_STARTED_REMOVED_MESSAGE);
  }
  if (terminal?.started) {
    const keptIds = new Set(proposed.map((p) => p.id).filter((x): x is string => Boolean(x)));
    const addsAnOp = proposed.some((p) => !p.id);
    const removesAnOp = current.some((c) => !keptIds.has(c.id));
    if (addsAnOp || removesAnOp) {
      throw new ValidationError(TERMINAL_QC_STARTED_RESEQUENCED_MESSAGE);
    }
  }
  // ADR-227 — THE SAME TWO REFUSALS, NOW ASKED OF THE WORST APPROVABLE SUBSET:
  // the proposal with every ADDED operation rejected and every removal, retype
  // and attribute change approved (worstApprovableSubset). The proposal passing
  // is not enough, because the approver takes the boxes ONE AT A TIME.
  //
  // THE DEFECT THIS CLOSES. Stored routing: Turning (process, not started) +
  // Final Inspection. The edit removes Turning and adds a new process op in its
  // place. The whole proposal still does work, so both boxes were staged — and
  // the approver, within their rights, approved the REMOVAL and rejected the ADD.
  // applyEdit then built a routing of Final Inspection alone, the writer threw
  // "must keep at least one production operation" INSIDE applyEdit, the whole
  // decision rolled back, the request stayed pending, and the only way out was to
  // reject everything. Refused here instead, so it never becomes a box. Same
  // shape for the empty routing: approve two removals out of a
  // remove-remove-add proposal and nothing is left at all.
  //
  // IN THE WRITER'S OWN ORDER — empty first, then production — so the person is
  // told exactly what the approver would have been told, and the two questions
  // stay SEPARATE (a genuinely empty payload keeps its own message above).
  //
  // Only when the card HAS stored operations, mirroring the writer's
  // `existing.length > 0` guard: adding the FIRST operation to a card saved with
  // an empty routing is legitimate (createJobCard allows one and v_jc_status
  // reports 'no_ops'), and such an edit is ALL adds, so its subset is empty by
  // definition. The production rule needs no such guard — a stored routing with
  // no production operation can never "lose" one.
  //
  // Asked AFTER the started-inspection rules above on purpose: for a started
  // Final Inspection those name the real reason (it has already inspected pieces,
  // raise a rework Job Card) and that is the more useful thing to read.
  if (currentAll.length > 0 && worstAll.length === 0) {
    throw new ValidationError(jcEmptyRoutingMessage(code));
  }
  if (jcEditRemovesLastProductionOp(current, worst)) {
    throw new ValidationError(jcNoProductionOpMessage(code));
  }
  const curById = new Map(current.map((c) => [c.id, c]));
  for (const p of proposed) {
    if (p.id && !curById.has(p.id)) {
      throw new ConflictError(
        `${code}'s operations changed while you were editing — reload the Job Card and make the change again.`,
      );
    }
  }
  // The same routing rules a direct save runs (Machine / QC Process / Vendor
  // required), so the approver is never asked about a routing that cannot save.
  validateOps(proposed as JcOpInput[]);
  // ... and the OSP → QC rule, which the writer runs and this check did not: a
  // non-TPI QC op directly after an outsource step would be refused at approval
  // (assertNoQcDirectlyAfterOutsource in updateJobCardTx), rolling back the whole
  // approval and leaving the approver an error they cannot clear — the same class
  // as the refusals above.
  //
  // THE SAME HELPER, THE SAME INPUTS, so the two can never drift:
  //  - the list: the FULL submitted routing after stripStaleGeneratedTerminalQc,
  //    exactly what the writer feeds it (`userOps` there). It must NOT be the
  //    terminal-stripped `proposed`, and it must NOT be the raw payload either:
  //    when the last real op has just been retyped to outsource, the writer DROPS
  //    the now-stale generated Final Inspection, so the pair it would judge never
  //    exists. Checking the raw payload would refuse a save the writer accepts —
  //    stricter than the writer, which blocks legitimate work;
  //  - the grandfathered pairs: grandfatheredOspQcPairs over the STORED routing,
  //    the same rows the writer passes (`existing`). It sorts by op_seq itself, so
  //    `currentAll` — the loader's rows, which carry id / opSeq / opType — is the
  //    same input. This is what keeps an old Job Card that already has an
  //    OSP → QC pair editable;
  //  - the exemption: a rework / repair child, where the server appends the
  //    terminal QC after an outsource-last routing itself (ADR-069 / ADR-161).
  //
  // ASKED TWICE, OF TWO ROUTINGS, because either one can be what the approver
  // ends up applying and the writer refuses both:
  //  - the FULL proposal — an ADDED qc op straight after an outsource step is
  //    only visible here, and the approver may well approve that add;
  //  - the WORST APPROVABLE SUBSET — every add rejected, every removal and retype
  //    approved. This is the case the full proposal hides: retype an op to
  //    outsource AND add a machining op between it and the QC step that follows,
  //    and the proposal reads clean while approving the retype alone leaves
  //    OSP → QC. See worstApprovableSubset.
  // Same helper, same grandfathered pairs, same strip for both, so they cannot
  // answer differently about the same adjacency.
  if (!opts.recoveryKind) {
    const startedIds = new Set(currentAll.filter((c) => c.started).map((c) => c.id));
    const grandfathered = grandfatheredOspQcPairs(currentAll);
    const assertOspQcOk = (list: readonly JcOpInput[]): void => {
      const userOps = stripStaleGeneratedTerminalQc(list, {
        recoveryKind: opts.recoveryKind ?? null,
        isStarted: (o) => !!o.id && startedIds.has(o.id),
      });
      assertNoQcDirectlyAfterOutsource(userOps, grandfathered);
    };
    assertOspQcOk(proposedAll);
    assertOspQcOk(worstAll);
  }

  const proposedIds = new Set(proposed.map((p) => p.id).filter((x): x is string => Boolean(x)));
  // Re-ordering has no box of its own; refuse it rather than drop it.
  const keptCurrent = current.filter((c) => proposedIds.has(c.id)).map((c) => c.id);
  const keptProposed = proposed.map((p) => p.id).filter((x): x is string => Boolean(x));
  if (keptCurrent.some((id, i) => id !== keptProposed[i])) {
    throw new ValidationError(
      'Changing the order of operations cannot go for approval. Remove the operation and add it again where you want it, or turn Document Edit Approval off.',
    );
  }
  for (const c of current) {
    if (proposedIds.has(c.id)) continue;
    if (!jcOpEditable(c)) {
      throw new ValidationError(`Cannot remove ${jcLockedOpSubject(c.opSeq, c.started)}.`);
    }
    if (c.hasNc) {
      throw new ValidationError(
        `Cannot remove Op ${opSrNo(c.opSeq)} — a Non-Conformance is raised against it.`,
      );
    }
  }
  proposed.forEach((p) => {
    const c = p.id ? curById.get(p.id) : undefined;
    if (!c || jcOpEditable(c)) return;
    const subject = jcLockedOpSubject(c.opSeq, c.started);
    const before = jcOpAttrSnapshot(c);
    const after = jcOpAttrSnapshot(p);
    // A caller who cannot see the cost posts a blinded 0 — never read as a change.
    if (
      JC_OP_EDIT_ATTRS.some(
        (a) =>
          jcOpAttrApplies(a, p.opType) &&
          (a !== 'outsourceCost' || showMoney) &&
          before[a] !== after[a],
      )
    ) {
      throw new ValidationError(`Cannot change ${subject}.`);
    }
    // An earlier removal / insertion shifts it — refused or not by the writer's rule.
    const moveRefusal = jcOpMoveRefusal(c.id, current, proposed);
    if (moveRefusal) throw new ValidationError(moveRefusal);
  });
}

/** Header fields the Job Card form edits, with their screen labels (NAMING). */
export const JC_EDIT_FIELDS = [
  { key: 'jcDate', label: 'JC Date' },
  { key: 'itemCode', label: 'Item Code' },
  { key: 'orderQty', label: 'JC Qty' },
  { key: 'priority', label: 'Priority' },
  { key: 'dueDate', label: 'Due Date' },
  { key: 'remarks', label: 'Remarks' },
  { key: 'drawingFilePath', label: 'Drawing' },
] as const;

export async function updateJobCard(
  id: string,
  input: JobCardUpdateInput,
  user: AuthContext,
): Promise<JobCardSaveResult> {
  // Changing a saved record is `edit`, so L2 (create-only) is correctly refused.
  // The access check stays in this PUBLIC wrapper, not the tx body, so the
  // edit-approval engine's applyEdit can replay an approved edit through
  // updateJobCardTx for an approver who holds `approve` but not `edit` (mirrors
  // updatePlan / updatePurchaseOrder).
  await requireFormAccess(user, 'jc_create', 'edit');
  const routeCardWriteBack = await withUserContext(user, (tx) =>
    updateJobCardTx(tx, id, input, user),
  );
  return { ...(await getJobCard(id, user)), routeCardWriteBack };
}

/**
 * ADR-249 Step B1 — the Job Card HEADER guards, in the writer's own order:
 * the ADR-182 short-closed Production Order freeze, the rework/repair NC
 * open-qty cap, the item code must exist, the ADR-185 freezes (item fixed once
 * production is logged, a Production Order's card keeps the order's qty, qty
 * never below what is completed), the ADR-203 customer-material floor, and the
 * SO / JWSO line balance. Moved out of updateJobCardTx VERBATIM so the staging
 * pre-check (updateJobCardOrStage) asks exactly the same questions: since
 * Step B1 a COMPLETE or CLOSED card's edit also goes for approval, and those
 * are the cards where "JC Qty below completed" and "item already has
 * production logged" bite. Returns the resolved item the writer saves.
 */
export async function assertJcHeaderEditAllowed(
  tx: DbTransaction,
  companyId: string,
  id: string,
  head: {
    code: string;
    recoveryKind: string | null;
    parentNcId: string | null;
    itemId: string | null;
    orderQty: number;
    productionOrderId: string | null;
  },
  input: JobCardUpdateInput,
): Promise<{ id: string; code: string }> {
  // ADR-182 — a short-closed Production Order's card is frozen: it records
  // what really happened before the order was stopped and must not be edited.
  await assertProductionOrderNotShortClosed(tx, id);

  // Interlock 2 on the child (design §4): a recovery card can only ever
  // cover the pieces its NC still has open — rejected less what recovery
  // has already cleared or failed. More than that would be inventing pieces
  // the NC never rejected, and the NC could then close with the child still
  // owing work.
  if (head.recoveryKind && head.parentNcId) {
    const ncRows = await tx
      .select({
        rejectedQty: ncRegister.rejectedQty,
        clearedQty: ncRegister.clearedQty,
        failedQty: ncRegister.failedQty,
      })
      .from(ncRegister)
      .where(and(eq(ncRegister.id, head.parentNcId), eq(ncRegister.companyId, companyId)))
      .limit(1);
    const nc = ncRows[0];
    if (nc) {
      const openQty = Number(nc.rejectedQty) - Number(nc.clearedQty) - Number(nc.failedQty);
      if (input.orderQty > openQty) {
        throw new ValidationError(
          `JC Qty (${input.orderQty}) cannot be more than the NC's open qty (${openQty}).`,
        );
      }
    }
  }

  const item = await resolveItem(tx, input.itemCode, companyId);

  // ADR-185 — a card's item and qty are facts every other screen repeats
  // (the order, the plan, the SO line's JC Qty), so they freeze once work
  // exists:
  //   - the item cannot change after any production / QC log is on the card;
  //   - a Production Order's card keeps the ORDER's qty (change the order);
  //   - no card may drop below what an operation has already completed.
  const workRows = (await tx.execute(sql`
    SELECT COUNT(l.id)::int AS logs,
           COALESCE(MAX(vos.completed_qty), 0)::int AS done,
           (SELECT po.order_qty FROM public.production_orders po
            WHERE po.id = ${head.productionOrderId ?? null}::uuid AND po.deleted_at IS NULL) AS po_qty,
           (SELECT po.code FROM public.production_orders po
            WHERE po.id = ${head.productionOrderId ?? null}::uuid AND po.deleted_at IS NULL) AS po_code
    FROM public.jc_ops o
    LEFT JOIN public.op_log l ON l.jc_op_id = o.id
    LEFT JOIN public.v_jc_op_status vos ON vos.jc_op_id = o.id
    WHERE o.job_card_id = ${id}::uuid AND o.deleted_at IS NULL
  `)) as unknown as Array<{
    logs: number;
    done: number;
    po_qty: number | null;
    po_code: string | null;
  }>;
  const work = workRows[0];
  if (work && Number(work.logs) > 0 && (item.id ?? null) !== (head.itemId ?? null)) {
    throw new ValidationError(
      `${head.code} already has production logged — its item cannot be changed. Raise a new card for the other item.`,
    );
  }
  // Only a CHANGE of qty is refused: a card whose qty already differs from
  // its order (edited before this rule) still saves unchanged.
  if (
    work?.po_qty != null &&
    input.orderQty !== head.orderQty &&
    input.orderQty !== Number(work.po_qty)
  ) {
    throw new ValidationError(
      `${head.code} belongs to Production Order ${work.po_code ?? ''} — its JC Qty is the order's qty (${work.po_qty}).`,
    );
  }
  if (work && input.orderQty < Number(work.done)) {
    throw new ValidationError(
      `JC Qty (${input.orderQty}) cannot be less than what is already completed on ${head.code} (${work.done}).`,
    );
  }
  // ADR-203 — nor below the customer material still issued to it (issued −
  // returned to store): 1 piece per part, so a smaller card would hold
  // material it can never use. Floor = max(completed, issued net).
  if (input.orderQty !== head.orderQty) {
    const issuedRows = (await tx.execute(sql`
      SELECT COALESCE(SUM(qty - returned_to_store_qty), 0)::int AS "net"
      FROM public.party_material_issues
      WHERE job_card_id = ${id}::uuid AND company_id = ${companyId}::uuid AND deleted_at IS NULL
    `)) as unknown as Array<{ net: number }>;
    const issuedNet = Number(issuedRows[0]?.net ?? 0);
    if (input.orderQty < issuedNet) {
      throw new ValidationError(
        `JC Qty (${input.orderQty}) cannot be less than the customer material issued to ${head.code} ` +
          `(${issuedNet}, after returns to store). Return the spare pieces to store first.`,
      );
    }
  }

  await assertLineBalance(tx, input, companyId, id, item.id, { recoveryKind: head.recoveryKind });
  return item;
}

/**
 * The body of a Job Card edit, inside a caller-supplied transaction. Called by
 * updateJobCard (which opens the tx) and by the edit-approval engine's applyEdit
 * (which already holds one, plus the job_cards row FOR UPDATE lock taken in
 * jobCardEditRegistryEntry.loadForDiff).
 *
 * ADR-226 / §20.4 — the direct path now has its own guard: the caller sends the
 * `updatedAt` its form loaded and a save over someone else's newer edit is
 * refused 409 `edit_conflict`. It is a CONDITIONAL UPDATE, not a row lock,
 * because this path must not take a `job_cards` lock (see the ADR-220 lock-order
 * note further down). The engine's replay sends no token and keeps relying on
 * the lock it already holds. Every
 * existing business guard is preserved verbatim: the short-closed PO freeze, the
 * NC open-qty cap, item-frozen-after-logs, qty-vs-PO, qty >= completed, the
 * customer-material floor, line balance, the locked-op guards and the
 * complete/closed routing freeze. The caller performs the `edit` / `approve`
 * access check.
 */
export async function updateJobCardTx(
  tx: DbTransaction,
  id: string,
  input: JobCardUpdateInput,
  user: AuthContext,
): Promise<JcRouteCardWriteBack | null> {
  const companyId = requireCompany(user);
  // Money-in rule (mirrors machines.updateMachine): a caller who cannot SEE the
  // outsource cost cannot SET it — their blinded form posts 0, so we keep the
  // stored value instead of letting it zero a cost they were never shown.
  const showMoney = await canSeeFormPrice(user, 'jc_create');
  let routeCardWriteBack: JcRouteCardWriteBack | null = null;
  const headRows = await tx
    .select({
      code: jobCards.code,
      sourceSoLineId: jobCards.sourceSoLineId,
      sourceJwLineId: jobCards.sourceJwLineId,
      closedAt: jobCards.closedAt,
      // Rework / repair child (design §4): drives the always-on terminal QC
      // and the NC-qty cap below.
      recoveryKind: jobCards.recoveryKind,
      parentNcId: jobCards.parentNcId,
      // ADR-185 — what the card is for and how many, as stored, so the
      // freeze below can tell a real change from a re-save.
      itemId: jobCards.itemId,
      // Drawing Rev register — kept while the item is unchanged.
      itemRevisionId: jobCards.itemRevisionId,
      routeCardNotSent: jobCards.routeCardNotSent,
      orderQty: jobCards.orderQty,
      productionOrderId: jobCards.productionOrderId,
      // ADR-193 phase 3a — kept when the edit payload leaves them out.
      rawMaterialItemId: jobCards.rawMaterialItemId,
      rmQtyPerPiece: jobCards.rmQtyPerPiece,
      // ADR-197 — the before image of every header field the form edits.
      jcDate: jobCards.jcDate,
      priority: jobCards.priority,
      dueDate: jobCards.dueDate,
      remarks: jobCards.remarks,
      drawingFilePath: jobCards.drawingFilePath,
      // ADR-226 — the version this row is at now, and who put it there, for the
      // edit-conflict refusal below.
      updatedAt: jobCards.updatedAt,
      updatedBy: jobCards.updatedBy,
      itemCode: sql<
        string | null
      >`(SELECT i.code FROM public.items i WHERE i.id = ${jobCards.itemId})`,
    })
    .from(jobCards)
    .where(and(eq(jobCards.id, id), eq(jobCards.companyId, companyId), isNull(jobCards.deletedAt)))
    .limit(1);
  // ADR-220 LOCK ORDER — deliberately NO `job_cards` FOR UPDATE here. ADR-220
  // first added one so this path matched the approval entry. Reverted: op-entry
  // holds a key-share on jc_ops (the op_log FK) and THEN updates job_cards in
  // finishJc, so locking job_cards first here is the opposite order and can
  // deadlock (40P01) when someone completes an operation while another user
  // saves the same card. This path writes jc_ops first, which agrees with
  // op-entry; since ADR-249 the approval entry's loadForDiff locks jc_ops first
  // too. Never flip this one.
  const head = headRows[0];
  if (!head) throw new NotFoundError('Job Card not found. It may have been moved to Trash.');
  // ADR-235 — no change while a Cancel Request waits on this card (the
  // approval replay of a staged edit runs through here too).
  await assertJobCardNotPendingCancel(tx, id);
  // ADR-226 / §20.4 — refuse the save if someone else changed this card after the
  // form loaded it, and say who. This read is NOT locked (see the note above), so
  // this check alone is not atomic: it is the EARLY refusal, which stops the
  // writes below from running at all and gives the user the readable notice. The
  // header UPDATE at step 4 repeats the test as a conditional UPDATE, which is
  // the part that actually closes the race. The name lookup runs only on the
  // refusal path, so a normal save pays nothing for it.
  if (editConflicts(head.updatedAt, input.expectedUpdatedAt)) {
    assertUnchangedSinceOpened(
      head.updatedAt,
      input.expectedUpdatedAt,
      await rowChangedByName(tx, head.updatedBy),
    );
  }
  // ADR-249 Step B1 — the header guards live in ONE helper, called here (every
  // save, the approval replay included) AND by the staging pre-check in
  // updateJobCardOrStage, so an edit the writer would refuse never stages.
  const item = await assertJcHeaderEditAllowed(tx, companyId, id, head, input);
  // §20.3 — lock the ops before reading what locks them: a machine start, log
  // entry or Delivery Challan that committed first is seen below, a later one
  // waits. Only jc_ops, never job_cards (LOCK ORDER note above).
  await lockJcOps(tx, id);
  // The generated terminal QC op comes back on edit with an id. If the person
  // has since retyped an op to OSP, that op is stale (Rule B never gates an
  // outsource JC with a terminal QC) — drop it before anything else looks at
  // the routing, or the "no QC directly after OSP" rule below would blame an
  // op nobody entered. `userOps` is the routing as the person meant it.
  const started = await startedOpIds(tx, id);
  const userOps = stripStaleGeneratedTerminalQc(input.ops, {
    recoveryKind: head.recoveryKind,
    isStarted: (o) => !!o.id && started.has(o.id),
  });

  // Existing ops + which are locked. An op is locked when it has started
  // (OP_STARTED_SQL) OR — for an outsource op — it is already committed
  // to a PR/PO/DC. A locked op can't be removed or retyped; whether its number
  // may change is jcOpMoveRefusal's answer.
  // Read HERE, before the ADR-227 check below, because that check needs the SAME
  // stored jc_ops rows: one read of this table per save, not two.
  const existing = await tx
    .select({
      id: jcOps.id,
      opType: jcOps.opType,
      opSeq: jcOps.opSeq,
      machineCodeText: jcOps.machineCodeText,
      // Routing detail — read so the route-card auto-save below can tell a
      // real routing change from an edit that only touched the header.
      operation: jcOps.operation,
      cycleTimeMin: jcOps.cycleTimeMin,
      program: jcOps.program,
      toolNo: jcOps.toolNo,
      toolDetails: jcOps.toolDetails,
      qcRequired: jcOps.qcRequired,
      outsourceVendorText: jcOps.outsourceVendorText,
      outsourceStatus: jcOps.outsourceStatus,
      outsourcePrId: jcOps.outsourcePrId,
      outsourcePoLineId: jcOps.outsourcePoLineId,
      outsourceCost: jcOps.outsourceCost,
      outsourceSentQty: jcOps.outsourceSentQty,
      outsourceReturnedQty: jcOps.outsourceReturnedQty,
      prStatus: purchaseRequests.status,
      prDeletedAt: purchaseRequests.deletedAt,
    })
    .from(jcOps)
    .leftJoin(purchaseRequests, eq(purchaseRequests.id, jcOps.outsourcePrId))
    .where(and(eq(jcOps.jobCardId, id), eq(jcOps.companyId, companyId), isNull(jcOps.deletedAt)));
  // ADR-227 — the system's own Final Inspection may not be renamed/retyped,
  // removed by hand, or moved out of last place. Nothing else is a routing this
  // system can save.
  //
  // THE DEFECT THIS CLOSES (live, JC IN-JC-26-00025): a payload put the
  // generated Final Inspection mid-route with a machining op after it, so the
  // routing ended in `process` again and withTerminalQcOp below appended a
  // SECOND Final Inspection, stranding the first one in the middle. The state is
  // refused here rather than the append being suppressed: a card that genuinely
  // ends on a machining step MUST still get its terminal QC, or qc_accept never
  // fires on the last op and the finished pieces are never credited to stock.
  //
  // ONE FUNCTION, BOTH SAVE PATHS. assertTerminalQcUnchanged is called here —
  // the writer, which every save reaches (gate off, and the approval apply path
  // too) — and again in updateJobCardOrStage, which must refuse BEFORE staging so
  // an un-approvable edit never becomes an approval box. It used to live only in
  // the staging pre-check, which returns early when the gate is off, so with the
  // gate off a RENAME was accepted (still last, still 'qc', so the displacement
  // check passed) and the card lost its ADR-227 protection for good, and a
  // hand-DELETE was silently undone by re-appending a row with a NEW id. The
  // function is pure and idempotent, so being asked twice is free.
  //
  // Identity, never name: the op is matched on the id the STORED routing ends
  // with, so a "Final Inspection" a person deliberately placed mid-route (same
  // name, same type, different row) is an ordinary operation and is not caught.
  // `userOps` — the list that actually feeds the writer, AFTER
  // stripStaleGeneratedTerminalQc — is what gets checked, so an op legitimately
  // dropped because the routing now ends at an outsource step reads as "absent
  // and not needed" (allowed), not as a hand-removal.
  //
  // ORDER MATTERS: terminalQcOp() reads the LAST element, so it must be given the
  // stored routing in op_seq order. `existing` above is read WITHOUT an ORDER BY
  // (the ADR-220 note below depends on that), so sort a COPY here — explicitly,
  // because leaning on whatever order Postgres happened to return would be a
  // latent bug the day the plan changes. `existing` itself is left untouched.
  const storedOpsBySeq = [...existing].sort((a, b) => a.opSeq - b.opSeq);
  const storedTerminalQc = terminalQcOp(storedOpsBySeq) ?? null;
  assertTerminalQcUnchanged(storedTerminalQc, userOps, {
    recoveryKind: head.recoveryKind,
  });
  const ops = withTerminalQcOp(userOps, { recoveryKind: head.recoveryKind });
  const types = validateOps(ops);
  const machineMap = await resolveCodeMap(
    tx,
    machines,
    ops.filter((_, i) => types[i] === 'process').map((o) => o.machineCode ?? ''),
    companyId,
    'Machine',
  );
  const vendorMap = await resolveCodeMap(
    tx,
    vendors,
    ops.filter((_, i) => types[i] === 'outsource').map((o) => o.outsourceVendorCode ?? ''),
    companyId,
    'Vendor',
  );

  const existingById = new Map(existing.map((o) => [o.id, o]));
  // ADR-220 — a save must not EMPTY a routing that had operations (an approved
  // edit that removed every box could otherwise leave a card with none). Only
  // when the card HAS operations: a card created with an empty routing is legal
  // (createJobCard allows it and v_jc_status reports 'no_ops'), and refusing
  // here blocked header-only edits on those cards — the regression this fixes.
  // ADR-227 — TWO QUESTIONS, TWO WORDINGS, and the same two the staging
  // pre-check asks (jcEmptyRoutingMessage / jcNoProductionOpMessage are declared
  // once and used by both, so the gate being on or off never changes what the
  // person is told).
  //
  // 1. NOTHING SUBMITTED → the empty-routing wording. Asked on `userOps`, which
  //    is empty only when the payload itself was: stripStaleGeneratedTerminalQc
  //    drops the trailing Final Inspection only when an OUTSOURCE op sits in
  //    front of it, so it can never empty a non-empty payload.
  //
  // 2. THE EDIT TAKES THE LAST WORK-DOING OPERATION OUT → the production-operation
  //    wording. It used to be "at least one op that is not the generated Final
  //    Inspection", which is not the same thing: deleting every real operation and
  //    adding any OTHER QC step (DIR, MIR…) passed, and the card saved as DIR +
  //    Final Inspection with nothing producing anything — then a QC accept on the
  //    last op credits finished stock for work that was never logged.
  //    jcEditRemovesLastProductionOp asks the real question of BOTH routings: did
  //    the stored one do work, and does the submitted one still? An all-outsource
  //    routing (send out, receive back) is production and stays legal — and a card
  //    whose stored routing ALREADY had no production operation stays editable,
  //    header included, because refusing its every save protects nothing (see the
  //    helper's note; two such cards exist on the test stack).
  //
  // Both only when the card HAS operations (see the ADR-220 note above). The
  // generated Final Inspection is a QC step, so it cannot satisfy (2) whether it
  // is counted or not; `realUserOps` is kept as the honest "the person's real
  // operations" list. `storedTerminalQc` above is read from the rows sorted by
  // op_seq, which is what makes telling the generated op from a real one cheap.
  const realUserOps = withoutOpId(userOps, storedTerminalQc?.id ?? null);
  if (existing.length > 0) {
    if (userOps.length === 0) throw new ValidationError(jcEmptyRoutingMessage(head.code));
    if (jcEditRemovesLastProductionOp(existing, realUserOps)) {
      throw new ValidationError(jcNoProductionOpMessage(head.code));
    }
  }
  // Routing rule: a QC op may not sit directly after an OSP op. Checked on
  // the USER's ops (input.ops, never the list with the appended terminal QC).
  // Rework/repair children are exempt (the server itself appends the terminal
  // QC after an outsource-last routing there). Pairs already saved side by
  // side on this JC are grandfathered so old JCs stay editable.
  if (!head.recoveryKind) {
    assertNoQcDirectlyAfterOutsource(userOps, grandfatheredOspQcPairs(existing));
  }
  const running = await runningOpIds(tx, id);
  // Committed = outsource op whose PR/PO/DC paperwork already points at it;
  // removing/retyping it would orphan that paperwork.
  //
  // ADR-101: only LIVE paperwork commits an op. Cancelling the PR is exactly
  // how a user frees a mistaken outsource op, so a `pr_raised` stamp whose PR
  // was later cancelled (or soft-deleted) is stale and must not keep the op
  // frozen. Real commitments still latch: a PO line pointing at the op, or a
  // status past PO issue (material has physically moved to the vendor).
  // ADR-220 — the ONE definition of "committed" lives in jc-op-edit.ts (shared
  // with the edit-approval entry's eligibility test).
  const committed = await livePrOpIds(tx, id);
  for (const o of existing) if (isJcOpCommitted(o)) committed.add(o.id);
  // `ops` may carry an appended Final Inspection QC op (no id) — harmless for payloadIds
  // (id-filtered) but the upsert loop below must iterate `ops` so it lands.
  const payloadIds = new Set(ops.map((o) => o.id).filter((x): x is string => Boolean(x)));

  // Freeze guard: once the JC is complete/closed, its routing is frozen — no
  // add / remove / reorder / retype (mirrors the PO/JWSO status-immutable rule).
  // ADR-249 Step B1 — the condition (jobCardIsFinished), the test
  // (jcFinishedRoutingChanged) and the wording are shared with the staging
  // pre-check in updateJobCardOrStage, which must refuse the same change BEFORE
  // it stages now that a finished card's edit goes for approval.
  const statusRows = (await tx.execute(sql`
    SELECT COALESCE(computed_status, 'no_ops') AS s
    FROM public.v_jc_status WHERE job_card_id = ${id}::uuid
  `)) as unknown as Array<{ s: string }>;
  const computedStatus = statusRows[0]?.s ?? 'no_ops';
  if (
    jobCardIsFinished({ closedAt: head.closedAt, status: computedStatus }) &&
    jcFinishedRoutingChanged(existing, ops)
  ) {
    throw new ValidationError(JC_FINISHED_OPS_FROZEN_MESSAGE);
  }

  // Machine swaps made through THIS form, collected for the activity log.
  // Before 0095 the form could not change a started op's machine at all, so
  // there was nothing to record; now it can, and a swap that leaves only the
  // generic "Updated <JC>" line is untraceable (ADR-125).
  const machineSwaps: string[] = [];
  // ADR-197 — before → after of the routing, per op: machine / vendor /
  // operation on a kept op, and ops added or removed.
  const opChanges: ActivityChange[] = [];

  // Guard: a locked op may not be removed or retyped, and moves only as
  // jcOpMoveRefusal allows (freely until a Delivery Challan is made for it). `started` wins over `committed` so its (logged-work)
  // message shows when both apply.
  const moveRows = storedOpsBySeq.map((o) => ({
    id: o.id,
    opSeq: o.opSeq,
    started: started.has(o.id),
    dispatched: isJcOpDispatched(o),
  }));
  for (const ex of existing) {
    const isStarted = started.has(ex.id);
    const isCommitted = committed.has(ex.id);
    if (!isStarted && !isCommitted) continue;
    const subject = jcLockedOpSubject(ex.opSeq, isStarted);
    if (!payloadIds.has(ex.id)) {
      throw new ValidationError(`Cannot remove ${subject}.`);
    }
    const inPayload = ops.find((o) => o.id === ex.id);
    if (inPayload && inPayload.opType !== ex.opType) {
      throw new ValidationError(`Cannot change the type of ${subject}.`);
    }
    const moveRefusal = jcOpMoveRefusal(ex.id, moveRows, ops);
    if (moveRefusal) throw new ValidationError(moveRefusal);
    // Machine change on a started op is ALLOWED. Since migration 0095 each
    // op_log row permanently carries the machine that produced its qty, so
    // `jc_ops.machine_id` no longer owns the history — it only says which
    // machine runs the REMAINING qty (50 pcs on CNC-01, balance on CNC-02,
    // both kept). The one case still blocked matches changeJcOpMachine and
    // ADR-084: an OPEN in-house session's pieces reach op_log — with their
    // machine stamped — only when the session is stopped, so the machine must
    // not move out from under it. Only process ops carry a machine.
    if (
      running.has(ex.id) &&
      inPayload &&
      inPayload.opType === 'process' &&
      (inPayload.machineCode ?? '') !== (ex.machineCodeText ?? '')
    ) {
      throw new ValidationError('Stop Operation first, then change the machine.');
    }
    if (
      inPayload &&
      inPayload.opType === 'process' &&
      (inPayload.machineCode ?? '') !== (ex.machineCodeText ?? '')
    ) {
      // display rule — see opSrNo in @innovic/shared
      machineSwaps.push(
        `Op ${opSrNo(ex.opSeq)} ${ex.machineCodeText ?? '(none)'} → ${inPayload.machineCode || '(none)'}`,
      );
    }
  }

  for (let i = 0; i < ops.length; i += 1) {
    const o = ops[i]!;
    const t = types[i]!;
    const ex = o.id ? existingById.get(o.id) : undefined;
    const sr = opSrNo(i + 1);
    if (!ex) {
      opChanges.push({
        field: `op.${i + 1}`,
        label: `Op ${sr}`,
        before: null,
        after: o.operation,
      });
      continue;
    }
    if (t === 'process' && (ex.machineCodeText ?? '') !== (o.machineCode ?? '')) {
      opChanges.push({
        field: `op.${i + 1}.machine`,
        label: `Op ${sr} Machine`,
        before: ex.machineCodeText ?? null,
        after: o.machineCode || null,
      });
    }
    if (t === 'outsource' && (ex.outsourceVendorText ?? '') !== (o.outsourceVendorCode ?? '')) {
      opChanges.push({
        field: `op.${i + 1}.vendor`,
        label: `Op ${sr} Vendor`,
        before: ex.outsourceVendorText ?? null,
        after: o.outsourceVendorCode || null,
      });
    }
    if (ex.operation !== o.operation) {
      opChanges.push({
        field: `op.${i + 1}.operation`,
        label: `Op ${sr} Operation`,
        before: ex.operation,
        after: o.operation,
      });
    }
    if (ex.opType !== t) {
      opChanges.push({
        field: `op.${i + 1}.type`,
        label: `Op ${sr} Type`,
        before: ex.opType,
        after: t,
      });
    }
  }
  for (const ex of existing) {
    if (payloadIds.has(ex.id)) continue;
    opChanges.push({
      field: `op.removed.${ex.opSeq}`,
      label: `Op ${opSrNo(ex.opSeq)} (removed)`,
      before: ex.operation,
      after: null,
    });
  }
  // The kept operations in a new order: no line above names a pure move.
  const keptBefore = storedOpsBySeq.filter((o) => payloadIds.has(o.id));
  const keptAfter = ops.flatMap((o) => (o.id ? (existingById.get(o.id) ?? []) : []));
  if (keptBefore.some((o, i) => o.id !== keptAfter[i]?.id)) {
    const names = (list: typeof keptBefore): string => list.map((o) => o.operation).join(' → ');
    opChanges.push({
      field: 'op.order',
      label: 'Order of operations',
      before: names(keptBefore),
      after: names(keptAfter),
    });
  }

  const now = new Date();
  // 1. Soft-delete removed ops (all guaranteed un-started by the guard above).
  const removedIds = existing.filter((o) => !payloadIds.has(o.id)).map((o) => o.id);

  // Did the ROUTING actually change? Compared against the pre-edit rows read
  // above, so an edit that only touched the header (due date, remarks, qty)
  // leaves the item's route card completely alone.
  const opsChanged =
    removedIds.length > 0 ||
    ops.length !== existing.length ||
    ops.some((o, i) => {
      const ex = o.id ? existingById.get(o.id) : undefined;
      if (!ex) return true; // added op
      const t = types[i]!;
      const machineText = t === 'process' ? (o.machineCode ?? '') : t === 'qc' ? 'QC' : '';
      return (
        ex.opSeq !== i + 1 ||
        ex.opType !== t ||
        ex.operation !== o.operation ||
        Number(ex.cycleTimeMin) !== Number(o.cycleTimeMin || 0) ||
        (ex.machineCodeText ?? '') !== machineText ||
        (ex.program ?? '') !== (o.program ?? '') ||
        (ex.toolNo ?? '') !== (o.toolNo ?? '') ||
        (ex.toolDetails ?? '') !== (o.toolDetails ?? '') ||
        Boolean(ex.qcRequired) !== (t === 'qc' ? true : Boolean(o.qcRequired)) ||
        (ex.outsourceVendorText ?? '') !== (t === 'outsource' ? (o.outsourceVendorCode ?? '') : '')
      );
    });

  if (removedIds.length > 0) {
    // ADR-220 — an operation with a live non-conformance against it cannot go:
    // nc_register.jc_op_id is ON DELETE SET NULL, which never fires on a SOFT
    // delete, so the NC would be left pointing at a deleted row.
    const ncRows = await tx
      .select({ code: ncRegister.code, jcOpId: ncRegister.jcOpId })
      .from(ncRegister)
      .where(
        and(
          eq(ncRegister.companyId, companyId),
          inArray(ncRegister.jcOpId, removedIds),
          isNull(ncRegister.deletedAt),
          ne(ncRegister.status, 'cancelled'),
        ),
      )
      .limit(1);
    if (ncRows[0]) {
      const ex = existingById.get(ncRows[0].jcOpId!);
      throw new ValidationError(
        `Cannot remove Op ${ex ? opSrNo(ex.opSeq) : ''} — Non-Conformance ${ncRows[0].code} is raised against it.`,
      );
    }
    await tx
      .update(jcOps)
      // ADR-220 — stamp WHO removed it too (deleted_by), same helper as deleteJobCard.
      .set({ ...softDeleteStamp(user), deletedAt: now, updatedBy: user.id })
      .where(inArray(jcOps.id, removedIds));
  }
  // 2. Park kept ops' opSeq out of the 1..N range to avoid unique collisions
  //    while we renumber (jc_ops unique on (job_card_id, op_seq)).
  const keptIds = ops
    .map((o) => o.id)
    .filter((x): x is string => Boolean(x) && existingById.has(x!));
  if (keptIds.length > 0) {
    await tx
      .update(jcOps)
      .set({ opSeq: sql`${jcOps.opSeq} + 100000` })
      .where(inArray(jcOps.id, keptIds));
  }
  // 3. Upsert ops in payload order (final op_seq = index + 1). Iterates `ops`
  //    (not input.ops) so an appended Final Inspection QC op is inserted as the last op.
  for (let i = 0; i < ops.length; i += 1) {
    const o = ops[i]!;
    const t = types[i]!;
    // Preserve the stored cost when the editor cannot see money (see the
    // money-in note above); otherwise take the posted value.
    const postedCost = NUM(t === 'outsource' ? o.outsourceCost || 0 : 0);
    const exCost = o.id ? existingById.get(o.id)?.outsourceCost : undefined;
    const outsourceCostVal = showMoney || exCost == null ? postedCost : NUM(Number(exCost) || 0);
    const vals = {
      machineId: t === 'process' ? (machineMap.get(o.machineCode ?? '') ?? null) : null,
      machineCodeText: t === 'process' ? (o.machineCode ?? null) : t === 'qc' ? 'QC' : null,
      operation: o.operation,
      opType: t,
      cycleTimeMin: NUM(o.cycleTimeMin || 0),
      program: o.program ?? null,
      toolNo: o.toolNo ?? null,
      toolDetails: o.toolDetails ?? null,
      qcRequired: t === 'qc' ? true : Boolean(o.qcRequired),
      outsourceVendorId:
        t === 'outsource' ? (vendorMap.get(o.outsourceVendorCode ?? '') ?? null) : null,
      outsourceVendorText: t === 'outsource' ? (o.outsourceVendorCode ?? null) : null,
      outsourceCost: outsourceCostVal,
      updatedBy: user.id,
      updatedAt: now,
    };
    if (o.id && existingById.has(o.id)) {
      await tx
        .update(jcOps)
        .set({ ...vals, opSeq: i + 1 })
        .where(eq(jcOps.id, o.id));
    } else {
      await tx.insert(jcOps).values({
        companyId,
        jobCardId: id,
        opSeq: i + 1,
        ...vals,
        createdBy: user.id,
      });
    }
  }

  // 3b. Auto-raise a JW_OSP purchase request for every op that is now
  //     outsource but not yet linked to a PR (see autoRaiseOspPrs).
  const raisedPrCodes = await autoRaiseOspPrs(tx, {
    companyId,
    jobCardId: id,
    jcCode: head.code,
    jcDate: input.jcDate,
    orderQty: input.orderQty,
    item,
    sourceSoLineId: head.sourceSoLineId,
    origin: 'JC edit',
    userId: user.id,
  });

  // 4. Header.
  // Resolved once, up here: the header write below AND the route-card
  // auto-save at step 6 both need it, and resolving it twice would run the
  // master lookups twice for the same answer.
  const rawMaterial = await resolveJcRawMaterial(tx, companyId, input, {
    rawMaterialItemId: head.rawMaterialItemId,
    rmQtyPerPiece: head.rmQtyPerPiece,
  });
  // Drawing Rev register — same item keeps its Rev; a re-picked item takes the
  // source line's Rev when it is that line's item, else none.
  const itemRevisionId =
    item.id === head.itemId
      ? (head.itemRevisionId ?? null)
      : await sourceLineItemRevisionId(
          tx,
          companyId,
          head.sourceSoLineId,
          head.sourceJwLineId,
          item.id,
        );
  // ADR-290 Step 3 — a re-picked item's Rev must allow work (the same item
  // keeps the Rev the card already has).
  if (item.id !== head.itemId) await assertRevReleasedForWork(tx, companyId, itemRevisionId);
  // ADR-320 / §26.8 — an edited JC Date is never before its SO (only when it changes,
  // so an old out-of-order card still saves its other edits).
  if (input.jcDate !== head.jcDate) {
    await assertJcDateNotBeforeSo(tx, companyId, input.jcDate, head.sourceSoLineId);
  }
  await assertNoDirectJcDrawing(
    tx,
    itemRevisionId,
    item.code,
    input.drawingFilePath,
    head.drawingFilePath ?? null,
  );
  // §20.2's shape, used here for §20.4: the version test rides ON the UPDATE's
  // WHERE instead of on a row lock, because this path must NOT lock job_cards
  // (the ADR-220 deadlock against Op Entry, explained at the head read above).
  // A second editor's UPDATE waits on the row, Postgres re-checks this WHERE
  // against the committed row, and it matches 0 rows — which we turn into the
  // same 409 the early check raises.
  //
  // date_trunc to MILLISECONDS on both sides is required, not cosmetic: the
  // job_cards_set_updated_at trigger writes updated_at from now(), which carries
  // microseconds, while the token the form loaded came back through a JS Date and
  // only carries milliseconds. A plain `=` would therefore refuse every single
  // save. (The JS helpers truncate the same way — see lib/edit-conflict.ts.)
  const expectedUpdatedAt = input.expectedUpdatedAt;
  const headerWhere =
    expectedUpdatedAt === undefined || expectedUpdatedAt === null || expectedUpdatedAt === ''
      ? eq(jobCards.id, id)
      : and(
          eq(jobCards.id, id),
          sql`date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', ${expectedUpdatedAt}::timestamptz)`,
        );
  const headerRowsWritten = await tx
    .update(jobCards)
    .set({
      jcDate: input.jcDate,
      itemId: item.id,
      orderQty: input.orderQty,
      priority: input.priority,
      dueDate: input.dueDate ?? null,
      drawingFilePath: input.drawingFilePath ?? null,
      remarks: input.remarks ?? null,
      // Source is IMMUTABLE on update: preserve the existing SO/JW line link
      // regardless of what the payload sends (an omitted source must NOT null
      // the link, and an edit must NOT re-point the JC at a different line).
      sourceSoLineId: head.sourceSoLineId,
      sourceJwLineId: head.sourceJwLineId,
      itemRevisionId,
      // Raw material: same resolve-then-snapshot rule as create. The form
      // always sends both sides, so clearing a picker clears the JC.
      // Hoisted above rather than resolved inline because the route-card
      // auto-save further down needs the same values.
      ...rawMaterial,
      updatedBy: user.id,
      updatedAt: now,
    })
    .where(headerWhere)
    .returning({ id: jobCards.id });
  if (headerRowsWritten.length === 0) {
    // Someone committed a change to this card while this save was running (it
    // got past the early check above, then waited on the row here). Re-read who
    // and when, and refuse with the same 409 — throwing rolls the whole
    // transaction back, including the operation writes at step 3.
    const fresh = await tx
      .select({ updatedAt: jobCards.updatedAt, updatedBy: jobCards.updatedBy })
      .from(jobCards)
      .where(eq(jobCards.id, id))
      .limit(1);
    const cur = fresh[0];
    if (!cur) throw new NotFoundError('Job Card not found. It may have been moved to Trash.');
    assertUnchangedSinceOpened(
      cur.updatedAt,
      expectedUpdatedAt,
      await rowChangedByName(tx, cur.updatedBy),
    );
    // The row did not move after all (so the 0 rows were not a version clash) —
    // the card has gone from under this save some other way. Never fall through
    // silently reporting success on a save that wrote no header.
    throw new ConflictError('This Job Card could not be saved — reload the page and try again.');
  }

  // 4b. ADR-340 — an op with pieces on QC Hold stays, with at least those pieces
  //     QC Pending (routing and JC Qty are both written by now; every op row is
  //     locked by the updates above).
  await assertJobCardQcHoldsFit(tx, companyId, id);

  // 5. QC docs — register any new ones (dedup by storage path). Removal of an
  //    existing doc is done via the file_registry/SO-Documents delete UI.
  if (input.qcDocs.length > 0) {
    const have = await tx
      .select({ p: fileRegistry.storagePath })
      .from(fileRegistry)
      .where(and(eq(fileRegistry.jobCardId, id), isNull(fileRegistry.deletedAt)));
    const havePaths = new Set(have.map((r) => r.p));
    const fresh = input.qcDocs.filter((d) => !havePaths.has(d.storagePath));
    await registerQcDocs(
      tx,
      { ...input, qcDocs: fresh },
      {
        companyId,
        jobCardId: id,
        jcCode: head.code,
        userId: user.id,
      },
    );
  }

  // 6. Route-card auto-save (ADR-051 write half) — only when the routing
  //    itself changed, and only from the ops the user submitted (the appended
  //    terminal QC op is filtered out inside saveRouteCardForItem). An op put on
  //    Outsource for this Job Card only holds the write back.
  if (opsChanged && userOps.length > 0) {
    const switchedToOutsource = userOps.flatMap((o, i) => {
      const ex = o.id ? existingById.get(o.id) : undefined;
      return ex?.opType === 'process' && types[i] === 'outsource' ? [ex.operation] : [];
    });
    routeCardWriteBack = await saveRouteCardForItem(
      tx,
      companyId,
      item.id,
      toRouteCardOps(userOps, types.slice(0, userOps.length), machineMap, vendorMap),
      user,
      head.code,
      // Review M1: an RM pair the form did not send (stored fallback) must
      // never overwrite the Route Card — only what the user sent may.
      rawMaterial.rmSent
        ? rawMaterial
        : { ...rawMaterial, rawMaterialItemId: null, rmQtyPerPiece: null },
      // Drawing Rev register — write back to THIS Item + Rev's card.
      itemRevisionId,
      id,
      { switchedToOutsource, alreadyHeld: head.routeCardNotSent },
    );
    // ADR-282 — here, not in the callers: the ADR-220 approval replay runs through
    // this function and discards what it returns.
    await recordRouteCardOutcome(tx, id, routeCardWriteBack, {
      companyId,
      itemId: item.id,
      itemRevisionId,
      userId: user.id,
    });
  } else if (item.id !== head.itemId) {
    // A re-picked item with the same routing: the stamp named the old item's card.
    await recordRouteCardOutcome(tx, id, null, {
      companyId,
      itemId: item.id,
      itemRevisionId,
      userId: user.id,
    });
  }

  const changes: ActivityChange[] = [
    ...diffFields(
      head,
      {
        jcDate: input.jcDate,
        itemCode: item.code,
        orderQty: input.orderQty,
        priority: input.priority,
        dueDate: input.dueDate ?? null,
        remarks: input.remarks ?? null,
        drawingFilePath: input.drawingFilePath ?? null,
      },
      JC_EDIT_FIELDS,
    ),
    ...opChanges,
  ];
  if (changes.length > 0 || raisedPrCodes.length > 0) {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'JobCard',
        entityId: id,
        changes,
        detail: `Updated ${head.code} — ${item.code} x ${input.orderQty}${
          raisedPrCodes.length ? ` · raised OSP PR ${raisedPrCodes.join(', ')}` : ''
        }${machineSwaps.length ? ` · machine changed: ${machineSwaps.join('; ')}` : ''}`,
        refId: head.code,
      },
      companyId,
      user,
    );
  }

  return routeCardWriteBack;
}

/**
 * True when the submitted operations ADD, REMOVE, re-sequence or change any op
 * versus what is stored on the Job Card. Mirrors planOpsChanged. It is
 * the decision "do the operations differ?" — ADR-220: a difference no longer
 * refuses outright, it is checked by assertJcOpsStageable and then staged as
 * one box per change. Compared by
 * position + id so a pure reorder is caught too. Machine is compared only for
 * process ops and vendor only for outsource ops (the stored *_text columns carry
 * a value only for that type), matching updateJobCardTx's own opsChanged check.
 */
/* Exported for its unit tests (service.jc-ops-stageable.test.ts). */
export function jcOpsChanged(
  current: ReadonlyArray<{
    id: string;
    operation: string | null;
    opType: string;
    cycleTimeMin: string | number | null;
    machineCodeText: string | null;
    program: string | null;
    toolNo: string | null;
    toolDetails: string | null;
    qcRequired: boolean | null;
    outsourceVendorText: string | null;
    /** ADR-220 — only read when `compareCost` (a caller who can see the cost). */
    outsourceCost?: string | number | null;
  }>,
  proposed: readonly JcOpInput[],
  compareCost = false,
): boolean {
  if (proposed.length !== current.length) return true;
  const norm = (v: string | null | undefined): string | null => (v == null || v === '' ? null : v);
  for (let i = 0; i < proposed.length; i += 1) {
    const p = proposed[i]!;
    const c = current[i];
    // No id = a new op; a different id at this position = added / removed /
    // re-sequenced. Either way the routing changed.
    if (!p.id || !c || c.id !== p.id) return true;
    if (norm(p.operation) !== norm(c.operation)) return true;
    if (p.opType !== c.opType) return true;
    if (Number(p.cycleTimeMin || 0) !== Number(c.cycleTimeMin ?? 0)) return true;
    if (norm(p.program) !== norm(c.program)) return true;
    if (norm(p.toolNo) !== norm(c.toolNo)) return true;
    if (norm(p.toolDetails) !== norm(c.toolDetails)) return true;
    if (Boolean(p.qcRequired) !== Boolean(c.qcRequired)) return true;
    const pMachine = p.opType === 'process' ? norm(p.machineCode) : null;
    const cMachine = c.opType === 'process' ? norm(c.machineCodeText) : null;
    if (pMachine !== cMachine) return true;
    const pVendor = p.opType === 'outsource' ? norm(p.outsourceVendorCode) : null;
    const cVendor = c.opType === 'outsource' ? norm(c.outsourceVendorText) : null;
    if (pVendor !== cVendor) return true;
    // ADR-220 — outsourceCost was the one attribute this check never looked at,
    // so a pure OSP cost change on a live card reported "staged" and was then
    // silently dropped by applyEdit. Compared only for an outsource op, and
    // only when the caller can see money (a blinded form posts 0).
    if (
      compareCost &&
      p.opType === 'outsource' &&
      Number(p.outsourceCost || 0) !== Number(c.outsourceCost ?? 0)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The Job Card edit entry point the HTTP route calls. Edit-approval (ADR-202):
 * when the company's gate is on, an edit to a LIVE Job Card — since ADR-249
 * Step B1 every card that is not deleted, complete and closed included — is
 * STAGED for per-change approval and a {staged:true, request} result is
 * returned; a gate-off company falls through to updateJobCard. Header fields AND operation changes (edit / remove / add,
 * ADR-220) are staged, one box per change; an operation change that could not be
 * approved (started, committed, has an NC, re-ordered…) is refused HERE by
 * assertJcOpsStageable, never staged and never silently dropped.
 */
export async function updateJobCardOrStage(
  id: string,
  input: JobCardUpdateInput,
  user: AuthContext,
): Promise<JobCardSaveResult | DocumentEditStagedResult> {
  await requireFormAccess(user, 'jc_create', 'edit');
  const companyId = requireCompany(user);

  // Engine imported dynamically to avoid a static import cycle with
  // jobcard-edit-registry (which imports updateJobCardTx from this file).
  const { requestDocumentEdit } = await import('../document-edits/service');
  // "Live" is jobCardEditRegistryEntry's own rule (ADR-249 Step B1: every card
  // not deleted — complete and closed cards go for approval too), decided by the
  // engine under its lock (jc_ops then job_cards — the writer's own order). The
  // checks below run under that same lock and must refuse whatever the writer
  // would refuse at approval, so nothing stages that cannot be applied.
  // ADR-226 — the staged route gets the same version check as the direct one.
  const request = await requestDocumentEdit(
    'JobCard',
    id,
    input,
    input.expectedUpdatedAt ?? null,
    user,
    async (tx, target) => {
      let stagedTerminalQcOpId: string | null | undefined;
      const headRows = await tx
        .select({
          code: jobCards.code,
          recoveryKind: jobCards.recoveryKind,
          parentNcId: jobCards.parentNcId,
          itemId: jobCards.itemId,
          orderQty: jobCards.orderQty,
          productionOrderId: jobCards.productionOrderId,
          rawMaterialItemId: jobCards.rawMaterialItemId,
          rmQtyPerPiece: jobCards.rmQtyPerPiece,
        })
        .from(jobCards)
        .where(and(eq(jobCards.id, id), eq(jobCards.companyId, companyId)))
        .limit(1);
      const head = headRows[0];
      if (!head) throw new NotFoundError('Job Card not found. It may have been moved to Trash.');
      // ADR-235 — nothing stages while a Cancel Request waits on this card.
      await assertJobCardNotPendingCancel(tx, id);
      // ADR-249 Step B1 — the writer's header guards, asked NOW through the very
      // helper updateJobCardTx calls (short-closed Production Order freeze, NC
      // open-qty cap, item code exists, item frozen once production is logged,
      // a Production Order's card keeps the order's qty, qty never below what is
      // completed or below the customer material issued, SO / JWSO line
      // balance). A complete / closed card now stages too, and those are the
      // cards these refusals bite on — staging one would only hand the approver
      // an error inside applyEdit that rolls the whole decision back.
      await assertJcHeaderEditAllowed(tx, companyId, id, head, input);
      // ADR-218 — the raw material the payload sends is checked NOW with the
      // writer's own resolver (grade / size must be on their masters, RM Item and
      // RM Qty per piece go together), so a change the approval could only refuse
      // is never staged. An omitted RM pair is not re-checked (review M2).
      await resolveJcRawMaterial(tx, companyId, input, {
        rawMaterialItemId: head.rawMaterialItemId,
        rmQtyPerPiece: head.rmQtyPerPiece,
      });
      // ADR-220 — operation changes now go for approval too, one box per change.
      // Whatever cannot be represented as a box (or that the writer would refuse
      // at approval) is refused HERE, so a box the approver cannot act on never
      // exists and nothing is ever silently dropped.
      if (input.ops !== undefined) {
        const currentAll = await loadJcOpsForEdit(tx, companyId, id);
        const showMoney = await canSeeFormPrice(user, 'jc_create');
        // ADR-227 — ONE id, read from the STORED routing, strips both lists, so
        // "did the operations change?" and the pre-check below can never disagree
        // about which operation the generated Final Inspection is.
        const terminal = terminalQcOp(currentAll) ?? null;
        // DECIDED FIRST, and deliberately OUTSIDE the jcOpsChanged gate below.
        // That gate compares both lists with this very op stripped out, so an edit
        // that touches ONLY the Final Inspection (renamed it, retyped it, deleted
        // its row, dragged an op after it) compares EQUAL — the person was told
        // "Nothing changed to approve" and the change was silently dropped. The
        // refusals must therefore run whenever a routing was submitted at all.
        assertTerminalQcUnchanged(terminal, input.ops, { recoveryKind: head.recoveryKind });
        // ADR-249 Step B1 — a complete / closed card's routing is frozen by the
        // writer (no add / remove / move / retype). Its edit now goes for
        // approval, so the same freeze is asked here, of the routing the writer
        // would write (the same strip + Final Inspection append), through the
        // same helper and in the same words. Attribute-only edits pass and
        // stage as boxes; every approvable subset of them is attribute-only too.
        if (target.doc['finished'] === true) {
          const startedIds = new Set(currentAll.filter((c) => c.started).map((c) => c.id));
          const userOps = stripStaleGeneratedTerminalQc(input.ops, {
            recoveryKind: head.recoveryKind,
            isStarted: (o) => !!o.id && startedIds.has(o.id),
          });
          const writtenOps = withTerminalQcOp(userOps, { recoveryKind: head.recoveryKind });
          if (jcFinishedRoutingChanged(currentAll, writtenOps)) {
            throw new ValidationError(JC_FINISHED_OPS_FROZEN_MESSAGE);
          }
        }
        const terminalId = terminal?.id ?? null;
        stagedTerminalQcOpId = terminalId;
        const current = withoutOpId(currentAll, terminalId);
        const proposed = withoutOpId(input.ops, terminalId);
        const asComparable = current.map((c) => ({
          id: c.id,
          operation: c.operation,
          opType: c.opType,
          cycleTimeMin: c.cycleTimeMin,
          machineCodeText: c.machineCode,
          program: c.program,
          toolNo: c.toolNo,
          toolDetails: c.toolDetails,
          qcRequired: c.qcRequired,
          outsourceVendorText: c.outsourceVendorCode,
          outsourceCost: c.outsourceCost,
        }));
        if (jcOpsChanged(asComparable, proposed, showMoney)) {
          assertJcOpsStageable(target.docCode, currentAll, input.ops, showMoney, {
            recoveryKind: head.recoveryKind,
          });
        }
      }
      // ADR-227 — the generated Final Inspection's id AS IT IS NOW rides WITH the
      // frozen payload (jsonb, so no schema change), so the approval strips the
      // payload with the id the payload actually carries (see
      // JC_STAGED_TERMINAL_QC_KEY). Only when a routing was submitted: a
      // header-only edit stages no operation box, keeps the payload exactly as
      // sent, and `undefined` is exactly what means "not carried".
      return stagedTerminalQcOpId === undefined
        ? undefined
        : withStagedTerminalQcOpId(input, stagedTerminalQcOpId);
    },
  );
  if (request) return { staged: true, request };

  return updateJobCard(id, input, user);
}

export async function deleteJobCard(
  id: string,
  user: AuthContext,
  reason: string | null = null,
): Promise<{ ok: true }> {
  // ADR-232 — deleting any record needs L6 Super Admin.
  await requireDeleteRight(user, 'Job Cards');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // ADR-235 — the cancel's own lock (jc_ops in id order, then the card) and
    // live re-check, so a delete and a cancel (or two deletes) queue here and
    // the second is refused instead of writing over the first.
    const head = await lockJobCardForCancel(tx, companyId, id, true);
    if (!head || head.cancelled) {
      throw new NotFoundError('Job Card not found. It may have been cancelled or moved to Trash.');
    }
    // ADR-235 — the SAME refusal rule as Cancel (jobCardCancelBlockers): no
    // production / QC entry, running op, OSP PR / PO / DC, NC, rework child,
    // Item / Tool / Party Material Issue, stock booking / credit, JW Return,
    // QC report / assignment, owning or short-closed Production Order
    // (ADR-182), live plan that made it. The old check here was only the
    // short-closed order and live party material issues (ADR-203), both of
    // which the rule still contains.
    await assertJobCardNotPendingCancel(tx, id);
    const blockers = await jobCardCancelBlockers(tx, companyId, id);
    // ADR-324: Cancel (not Delete) is the channel that puts a plan back to
    // Planned, so Delete still refuses a card a live plan made.
    const planRows = (await tx.execute(sql`
      SELECT code FROM public.plans
       WHERE jc_id = ${id}::uuid AND company_id = ${companyId}::uuid
         AND deleted_at IS NULL AND plan_status <> 'cancelled'
         AND NOT EXISTS (SELECT 1 FROM public.job_cards jc
                          WHERE jc.id = ${id}::uuid AND jc.production_order_id IS NOT NULL)
    `)) as unknown as Array<{ code: string }>;
    for (const p of planRows) {
      blockers.push({
        docLabel: 'Plan',
        docNo: p.code,
        href: null,
        reason: 'made this Job Card — use Cancel; the plan goes back to Planned',
      });
    }
    if (blockers.length > 0) {
      const list = blockers.map((b) => `${b.docLabel} ${b.docNo} (${b.reason})`).join('; ');
      throw new ValidationError(`${head.code} can't be deleted yet — clear these first: ${list}.`);
    }

    const now = new Date();
    // ADR-197 — deleted_by stamped with deleted_at (one stamp for card + ops).
    const stamp = { ...softDeleteStamp(user), deletedAt: now };
    const done = await tx
      .update(jobCards)
      .set({ ...stamp, updatedBy: user.id })
      .where(
        and(eq(jobCards.id, id), eq(jobCards.companyId, companyId), isNull(jobCards.deletedAt)),
      )
      .returning({ id: jobCards.id });
    if (done.length === 0) {
      throw new ConflictError(
        `${head.code} has just been cancelled or deleted by someone else. Refresh the page.`,
      );
    }
    // Soft-delete the ops too (op_log rows are preserved — FK is to jc_ops.id
    // which still exists; we never hard-delete to keep production history).
    await tx
      .update(jcOps)
      .set({ ...stamp, updatedBy: user.id })
      .where(and(eq(jcOps.jobCardId, id), eq(jcOps.companyId, companyId), isNull(jcOps.deletedAt)));

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Delete,
        entity: 'JobCard',
        entityId: id,
        reason,
        detail: `Deleted ${head.code}`,
        refId: head.code,
      },
      companyId,
      user,
    );
    return { ok: true };
  });
}

// ─── Related documents (read-only traceability) ──────────────────────────
//
// GET /job-cards/:id/related. Mirrors getSalesOrderRelated: a single
// withUserContext transaction, an existence check, then company-scoped +
// soft-delete-filtered subqueries feeding the shared traceability shape.
//
// Anchor: job_cards (code, jc_date). No status column — coarse status is
// derived from closed_at ('closed' if set else 'open').
//
// Upstream (source):
//   - job_cards.item_id            → items                               (item)
//   - job_cards.source_so_line_id  → sales_order_lines → sales_orders    (sales-order)
//   - job_cards.source_jw_line_id  → job_work_order_lines → job_work_orders (job-work-order)
//   - job_cards.parent_nc_id       → nc_register                         (rework source NC)
//
// Downstream (generated):
//   - nc_register.job_card_id = :id                                      (non-conformances)
//   - plans.jc_id = :id                                                  (planning)
//   - DISTINCT purchase_requests via this JC's jc_ops.outsource_pr_id    (OSP PRs)
//   - DISTINCT purchase_orders via jc_ops.outsource_po_line_id
//       → purchase_order_lines → purchase_order_id                       (OSP POs)
//   - DISTINCT delivery_challans via jc_ops.outsource_po_line_id
//       → delivery_challan_lines → delivery_challan_id                    (OSP DCs)
//   - DISTINCT goods_receipt_notes via jc_ops.outsource_po_line_id
//       → goods_receipt_note_lines → goods_receipt_note_id                (OSP GRNs)
export async function getJobCardRelated(
  id: string,
  user: AuthContext,
): Promise<DocumentTraceability> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // Confirm the JC is visible before gathering related docs; grab the source
    // FKs for the upstream links.
    const headers = await tx
      .select({
        id: jobCards.id,
        code: jobCards.code,
        jcDate: jobCards.jcDate,
        itemId: jobCards.itemId,
        productionOrderId: jobCards.productionOrderId,
        sourceSoLineId: jobCards.sourceSoLineId,
        sourceJwLineId: jobCards.sourceJwLineId,
        parentNcId: jobCards.parentNcId,
        parentJobCardId: jobCards.parentJobCardId,
        recoveryKind: jobCards.recoveryKind,
        originOpSeq: jobCards.originOpSeq,
      })
      .from(jobCards)
      .where(
        and(
          eq(jobCards.id, id),
          eq(jobCards.companyId, companyId),
          // ADR-235 — a Cancelled card's detail page still shows its links.
          sql`(${jobCards.deletedAt} IS NULL OR ${jobCards.cancelledAt} IS NOT NULL)`,
        ),
      )
      .limit(1);
    const header = headers[0];
    if (!header) throw new NotFoundError('Job Card not found. It may have been moved to Trash.');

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

    // ── Upstream: the Production Order that raised this card ────────────────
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
          eq(productionOrders.companyId, companyId),
          isNull(productionOrders.deletedAt),
          header.productionOrderId
            ? or(
                eq(productionOrders.jobCardId, id),
                eq(productionOrders.id, header.productionOrderId),
              )
            : eq(productionOrders.jobCardId, id),
        ),
      )
      .orderBy(desc(productionOrders.createdAt));

    // ── Upstream: source Sales Order (via source_so_line_id → line → header) ─
    const soRows = header.sourceSoLineId
      ? await tx
          .select({
            id: salesOrders.id,
            code: salesOrders.code,
            internalSoNo: salesOrders.internalSoNo,
            status: salesOrders.status,
            date: salesOrders.soDate,
          })
          .from(salesOrders)
          .innerJoin(salesOrderLines, eq(salesOrderLines.salesOrderId, salesOrders.id))
          .where(
            and(
              eq(salesOrderLines.id, header.sourceSoLineId),
              eq(salesOrders.companyId, companyId),
              isNull(salesOrders.deletedAt),
              isNull(salesOrderLines.deletedAt),
            ),
          )
          .limit(1)
      : [];
    const so = soRows[0] ?? null;

    // ── Upstream: source Job Work Order (via source_jw_line_id → line → hdr) ─
    const jwRows = header.sourceJwLineId
      ? await tx
          .select({
            id: jobWorkOrders.id,
            code: jobWorkOrders.code,
            status: jobWorkOrders.status,
            date: jobWorkOrders.jwDate,
          })
          .from(jobWorkOrders)
          .innerJoin(jobWorkOrderLines, eq(jobWorkOrderLines.jobWorkOrderId, jobWorkOrders.id))
          .where(
            and(
              eq(jobWorkOrderLines.id, header.sourceJwLineId),
              eq(jobWorkOrders.companyId, companyId),
              isNull(jobWorkOrders.deletedAt),
              isNull(jobWorkOrderLines.deletedAt),
            ),
          )
          .limit(1)
      : [];
    const jw = jwRows[0] ?? null;

    // ── Upstream: parent NC (this JC is a rework/fresh JC spawned by an NC) ──
    const parentNcRows = header.parentNcId
      ? await tx
          .select({
            id: ncRegister.id,
            code: ncRegister.code,
            status: ncRegister.status,
            date: ncRegister.ncDate,
          })
          .from(ncRegister)
          .where(
            and(
              eq(ncRegister.id, header.parentNcId),
              eq(ncRegister.companyId, companyId),
              isNull(ncRegister.deletedAt),
            ),
          )
          .limit(1)
      : [];
    const parentNc = parentNcRows[0] ?? null;

    // ── Upstream: parent job card (this JC is a rework/repair child, §4) ────
    // The status comes from v_jc_status like the JC list does: job_cards has
    // no status column of its own.
    const parentJcRows = header.parentJobCardId
      ? ((await tx.execute(sql`
          SELECT jc.id, jc.code, jc.jc_date AS "jcDate",
                 COALESCE(s.computed_status, 'no_ops') AS status
          FROM public.job_cards jc
          LEFT JOIN public.v_jc_status s ON s.job_card_id = jc.id
          WHERE jc.id = ${header.parentJobCardId}::uuid
            AND jc.company_id = ${companyId}::uuid
            AND jc.deleted_at IS NULL
          LIMIT 1
        `)) as unknown as Array<{ id: string; code: string; jcDate: unknown; status: string }>)
      : [];
    const parentJc = parentJcRows[0] ?? null;

    // ── Downstream: rework / repair children raised from this JC's NCs ──────
    // Every child hangs off parent_job_card_id, so this is one FK hop; the
    // label names the kind and the op the pieces came from so the card reads
    // "rework · Op 3" without opening the child.
    const childRows = (await tx.execute(sql`
      SELECT jc.id, jc.code, jc.jc_date AS "jcDate",
             COALESCE(s.computed_status, 'no_ops') AS status,
             jc.recovery_kind AS "recoveryKind", jc.origin_op_seq AS "originOpSeq"
      FROM public.job_cards jc
      LEFT JOIN public.v_jc_status s ON s.job_card_id = jc.id
      WHERE jc.parent_job_card_id = ${id}::uuid
        AND jc.company_id = ${companyId}::uuid
        AND jc.deleted_at IS NULL
      ORDER BY jc.jc_date DESC, jc.code DESC
    `)) as unknown as Array<{
      id: string;
      code: string;
      jcDate: unknown;
      status: string;
      recoveryKind: string | null;
      originOpSeq: number | null;
    }>;

    // ── Downstream: NCs raised against this JC ──────────────────────────────
    const ncRows = await tx
      .select({
        id: ncRegister.id,
        code: ncRegister.code,
        status: ncRegister.status,
        date: ncRegister.ncDate,
      })
      .from(ncRegister)
      .where(
        and(
          eq(ncRegister.jobCardId, id),
          eq(ncRegister.companyId, companyId),
          isNull(ncRegister.deletedAt),
        ),
      )
      .orderBy(desc(ncRegister.ncDate));

    // ── Downstream: plans linked to this JC ─────────────────────────────────
    const planRows = await tx
      .select({
        id: plans.id,
        code: plans.code,
        status: plans.planStatus,
        date: plans.planDate,
      })
      .from(plans)
      .where(and(eq(plans.jcId, id), eq(plans.companyId, companyId), isNull(plans.deletedAt)))
      .orderBy(desc(plans.planDate));

    // ── Downstream: OSP purchase requests reachable from this JC's ops ───────
    const prRows = await tx
      .selectDistinct({
        id: purchaseRequests.id,
        code: purchaseRequests.code,
        status: purchaseRequests.status,
        date: purchaseRequests.prDate,
      })
      .from(purchaseRequests)
      .innerJoin(jcOps, eq(jcOps.outsourcePrId, purchaseRequests.id))
      .where(
        and(
          eq(jcOps.jobCardId, id),
          isNull(jcOps.deletedAt),
          eq(purchaseRequests.companyId, companyId),
          isNull(purchaseRequests.deletedAt),
        ),
      )
      .orderBy(desc(purchaseRequests.prDate));

    // ── Downstream: OSP purchase orders via ops → PO line → PO header ───────
    const poRows = await tx
      .selectDistinct({
        id: purchaseOrders.id,
        code: purchaseOrders.code,
        status: purchaseOrders.status,
        date: purchaseOrders.poDate,
      })
      .from(purchaseOrders)
      .innerJoin(purchaseOrderLines, eq(purchaseOrderLines.purchaseOrderId, purchaseOrders.id))
      // 0118: an op may be covered by SEVERAL purchase orders, so the hop runs
      // through jc_op_po_lines. jc_ops.outsource_po_line_id would list only the
      // FIRST purchase order and quietly drop the rest off this trail.
      .innerJoin(
        jcOpPoLines,
        and(
          eq(jcOpPoLines.purchaseOrderLineId, purchaseOrderLines.id),
          eq(jcOpPoLines.companyId, companyId),
          isNull(jcOpPoLines.deletedAt),
        ),
      )
      .innerJoin(jcOps, eq(jcOps.id, jcOpPoLines.jcOpId))
      .where(
        and(
          eq(jcOps.jobCardId, id),
          isNull(jcOps.deletedAt),
          isNull(purchaseOrderLines.deletedAt),
          eq(purchaseOrders.companyId, companyId),
          isNull(purchaseOrders.deletedAt),
        ),
      )
      .orderBy(desc(purchaseOrders.poDate));

    // ── Downstream: OSP delivery challans (material sent OUT to the vendor) ──
    // Same hop as the OSP PO section above — jc_op_po_lines (0118) — so no new
    // relationship is invented: the DC line points at one of the very PO lines
    // the op was outsourced on.
    //
    // Cancelled challans are INCLUDED on purpose. This card is a document trail,
    // not a quantity calculation: a cancelled DC is a real document the user
    // raised, and its status column already says `cancelled`. IN-JC-26-00008
    // therefore shows all three of IN-DC-00002 (received), IN-DC-00006
    // (cancelled) and IN-DC-00007 (issued). Only soft-deleted rows drop out.
    const dcRows = await tx
      .selectDistinct({
        id: deliveryChallans.id,
        code: deliveryChallans.code,
        status: deliveryChallans.status,
        date: deliveryChallans.dcDate,
      })
      .from(deliveryChallans)
      .innerJoin(
        deliveryChallanLines,
        eq(deliveryChallanLines.deliveryChallanId, deliveryChallans.id),
      )
      .innerJoin(
        jcOpPoLines,
        and(
          eq(jcOpPoLines.purchaseOrderLineId, deliveryChallanLines.purchaseOrderLineId),
          eq(jcOpPoLines.companyId, companyId),
          isNull(jcOpPoLines.deletedAt),
        ),
      )
      .innerJoin(jcOps, eq(jcOps.id, jcOpPoLines.jcOpId))
      .where(
        and(
          eq(jcOps.jobCardId, id),
          isNull(jcOps.deletedAt),
          isNull(deliveryChallanLines.deletedAt),
          eq(deliveryChallans.companyId, companyId),
          isNull(deliveryChallans.deletedAt),
        ),
      )
      .orderBy(desc(deliveryChallans.dcDate));

    // ── Downstream: OSP goods receipts (material coming BACK from the vendor) ──
    // Reached the same way, via the GRN line's PO line. goods_receipt_notes has
    // no status column at all, so these rows carry a null status
    // (IN-GRN-00001 on IN-JC-26-00008, IN-GRN-00002 on IN-JC-26-00009).
    const grnRows = await tx
      .selectDistinct({
        id: goodsReceiptNotes.id,
        code: goodsReceiptNotes.code,
        date: goodsReceiptNotes.grnDate,
      })
      .from(goodsReceiptNotes)
      .innerJoin(
        goodsReceiptNoteLines,
        eq(goodsReceiptNoteLines.goodsReceiptNoteId, goodsReceiptNotes.id),
      )
      .innerJoin(
        jcOpPoLines,
        and(
          eq(jcOpPoLines.purchaseOrderLineId, goodsReceiptNoteLines.purchaseOrderLineId),
          eq(jcOpPoLines.companyId, companyId),
          isNull(jcOpPoLines.deletedAt),
        ),
      )
      .innerJoin(jcOps, eq(jcOps.id, jcOpPoLines.jcOpId))
      .where(
        and(
          eq(jcOps.jobCardId, id),
          isNull(jcOps.deletedAt),
          isNull(goodsReceiptNoteLines.deletedAt),
          eq(goodsReceiptNotes.companyId, companyId),
          isNull(goodsReceiptNotes.deletedAt),
        ),
      )
      .orderBy(desc(goodsReceiptNotes.grnDate));

    // The PO lines this card's ops are covered by: an OSP row names those lines,
    // not everything else on that PO, DC or GRN.
    const coveredPoLines = await tx
      .select({ id: jcOpPoLines.purchaseOrderLineId })
      .from(jcOpPoLines)
      .innerJoin(jcOps, eq(jcOps.id, jcOpPoLines.jcOpId))
      .where(
        and(
          eq(jcOps.jobCardId, id),
          isNull(jcOps.deletedAt),
          eq(jcOpPoLines.companyId, companyId),
          isNull(jcOpPoLines.deletedAt),
        ),
      );
    const coveredPoLineIds = coveredPoLines.map((r) => r.id);

    const jcItems = (await loadRelatedItems(tx, 'jobCard', [id])).get(id) ?? [];
    const proItems = await loadRelatedItems(
      tx,
      'productionOrder',
      proRows.map((r) => r.id),
    );
    const soItems = await loadRelatedItems(
      tx,
      'so',
      soRows.map((r) => r.id),
      { column: 'id', ids: [header.sourceSoLineId] },
    );
    const jwItems = await loadRelatedItems(
      tx,
      'jwo',
      jwRows.map((r) => r.id),
      { column: 'id', ids: [header.sourceJwLineId] },
    );
    const parentNcItems = await loadRelatedItems(
      tx,
      'nc',
      parentNcRows.map((r) => r.id),
    );
    const parentJcItems = await loadRelatedItems(
      tx,
      'jobCard',
      parentJcRows.map((r) => r.id),
    );
    const ncItems = await loadRelatedItems(
      tx,
      'nc',
      ncRows.map((r) => r.id),
    );
    const childItems = await loadRelatedItems(
      tx,
      'jobCard',
      childRows.map((r) => r.id),
    );
    const planItems = await loadRelatedItems(
      tx,
      'plan',
      planRows.map((r) => r.id),
    );
    const prItems = await loadRelatedItems(
      tx,
      'purchaseRequest',
      prRows.map((r) => r.id),
    );
    const poItems = await loadRelatedItems(
      tx,
      'purchaseOrder',
      poRows.map((r) => r.id),
      { column: 'id', ids: coveredPoLineIds },
    );
    const dcItems = await loadRelatedItems(
      tx,
      'deliveryChallan',
      dcRows.map((r) => r.id),
      { column: 'purchase_order_line_id', ids: coveredPoLineIds },
    );
    const grnItems = await loadRelatedItems(
      tx,
      'grn',
      grnRows.map((r) => r.id),
      { column: 'purchase_order_line_id', ids: coveredPoLineIds },
    );

    // ── Upstream sections (what this JC was built FROM) ─────────────────────
    const itemTab = itemSection('item', 'Item', '📦', jcItems);
    const proSection = section(
      'production-order',
      'Production Order',
      '⚙',
      'production-order',
      proRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: proItems },
    );
    const soSection = section(
      'sales-order',
      'Sales Order',
      '📄',
      'sales-order',
      // ADR-207 — the Internal SO No. rides in the row's secondary label.
      so
        ? [
            row(
              so.id,
              so.code,
              so.status,
              so.date,
              so.internalSoNo ? { label: so.internalSoNo } : undefined,
            ),
          ]
        : [],
      { items: soItems },
    );
    const jwSection = section(
      'job-work-order',
      'Job Work Order',
      '🛠',
      'job-work-order',
      jw ? [row(jw.id, jw.code, jw.status, jw.date)] : [],
      { items: jwItems },
    );
    const parentNcSection = section(
      'parent-nc',
      'Rework Source NC',
      '⚠',
      'nc',
      parentNc ? [row(parentNc.id, parentNc.code, parentNc.status, parentNc.date)] : [],
      { items: parentNcItems },
    );
    const parentJcSection = section(
      'parent-job-card',
      header.recoveryKind === 'repair' ? 'Repair of Job Card' : 'Rework of Job Card',
      '🔁',
      'job-card',
      parentJc
        ? [
            row(
              parentJc.id,
              parentJc.code,
              parentJc.status,
              parentJc.jcDate,
              header.originOpSeq != null
                ? { label: `Op ${opSrNo(header.originOpSeq)}` }
                : undefined,
            ),
          ]
        : [],
      { items: parentJcItems, labelHeading: 'Op' },
    );

    // ── Downstream sections (generated from this JC) ────────────────────────
    const ncSection = section(
      'nc',
      'Non-Conformances',
      '⚠',
      'nc',
      ncRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: ncItems },
    );
    const recoveryChildrenSection = section(
      'recovery-job-cards',
      'Rework / Repair Job Cards',
      '🔁',
      'job-card',
      childRows.map((r) => {
        const label = [r.recoveryKind, r.originOpSeq != null ? `Op ${opSrNo(r.originOpSeq)}` : null]
          .filter(Boolean)
          .join(' · ');
        return row(r.id, r.code, r.status, r.jcDate, label ? { label } : undefined);
      }),
      { items: childItems, labelHeading: 'Detail' },
    );
    const plansSection = section(
      'plans',
      'Planning',
      '🗂',
      'plan',
      planRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: planItems },
    );
    const ospPrSection = section(
      'osp-pr',
      'OSP Purchase Requests',
      '📝',
      'purchase-request',
      prRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: prItems },
    );
    const ospPoSection = section(
      'osp-po',
      'OSP Purchase Orders',
      '🧾',
      'purchase-order',
      poRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: poItems },
    );
    const ospDcSection = section(
      'osp-dc',
      'OSP Delivery Challans',
      '🚚',
      'delivery-challan',
      dcRows.map((r) => row(r.id, r.code, r.status, r.date)),
      { items: dcItems },
    );
    const ospGrnSection = section(
      'osp-grn',
      'OSP Goods Receipts',
      '📥',
      'grn',
      grnRows.map((r) => row(r.id, r.code, null, r.date)),
      { items: grnItems },
    );

    const upstream = [itemTab, proSection, soSection, jwSection, parentJcSection, parentNcSection];
    // Document order, matching the real workflow: PR raised, PO issued, material
    // sent out on a DC, material received back on a GRN. A recovery child sits
    // right after the NC that raised it.
    const downstream = [
      ncSection,
      recoveryChildrenSection,
      plansSection,
      ospPrSection,
      ospPoSection,
      ospDcSection,
      ospGrnSection,
    ];
    return {
      self: { module: 'job-cards', code: header.code },
      upstream,
      downstream,
      related: [],
      timeline: buildTimeline(
        {
          ts: toIsoDate(header.jcDate),
          label: 'Job Card created',
          code: header.code,
          routeKind: 'job-card',
          linkId: id,
          items: jcItems,
        },
        [...upstream, ...downstream],
      ),
    };
  });
}

// ─── Convenience: total count alone (currently only used for tests) ───────

export async function countJobCards(user: AuthContext): Promise<number> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const rows = await tx
      .select({ value: count() })
      .from(jobCards)
      .where(and(eq(jobCards.companyId, companyId), isNull(jobCards.deletedAt)));
    return rows[0]?.value ?? 0;
  });
}
