// Op Entry service — read jc_ops/op_log/running_ops; write op_log entries
// and running_ops sessions. All status values come from v_jc_op_status (the
// SQL mirror of legacy calcEngine, see ADR-011 #2).
//
// Validations land here per CLAUDE.md §6.2 ("every write goes through a
// service layer"). The two critical checks (cannot exceed planned qty,
// cannot skip required QC) read from v_jc_op_status, NOT from a recomputation:
//   - "qty <= available" uses v_jc_op_status.available
//   - "no submit when qc_pending" uses v_jc_op_status.computed_status
//
// ADR-011 #4 makes op_log immutable. ADR-127 narrows that to the numbers: a
// wrong log_date / start_time can be corrected via updateOpLogTiming, and the
// DB trigger op_log_timing_only_update (0097) refuses the write if any other
// column moved. There is still no way to change a qty and no deleteOpLog.
//
// Running-ops uniqueness is enforced at the DB layer via the partial unique
// indexes on (company_id, jc_op_id) where status='running' and on
// (machine_id) where status='running' and is_osp=false. The service catches
// the resulting unique-violation and returns a typed ConflictError.

import { ActivityAction, type ActivityChange, opSrNo, qcReportMandatory } from '@innovic/shared';
import { and, desc, eq, inArray, isNotNull, isNull, lt, ne, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  approvalConfig,
  items,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  machines,
  opLog,
  opLogTimeChangeRequests,
  qcDocuments,
  runningOps,
  salesOrderLines,
  users,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import {
  hasFormAccess,
  primeAccess,
  requireAnyFormAccess,
  requireFormAccess,
} from '../../lib/access';
import { diffFields } from '../../lib/audit-trail';
import { createdByNameSql } from '../../lib/created-by-sql';
import { isLastLiveOpSql } from '../../lib/jc-last-op-sql';
import { assertJcOpWorkable } from '../../lib/jc-op-hold';
import { nextOpLogNo } from '../../lib/op-log-no';
import { polOf, polSql } from '../../lib/pol';
import { drawingRevOf } from '../../lib/drawing-rev';
import { newReportSlotIds } from '../../lib/qc-entry-reports';
import { loadQcProcessReport } from '../../lib/qc-process-report';
import { assertCompanyStoragePath } from '../../lib/storage-path';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import {
  assertProductionOrderNotShortClosed,
  assertProductionOrderNotShortClosedForOp,
} from '../../lib/production-order-stop';
import { codeLabel, labelOf, OP_LOG_TYPE_LABEL } from '../../lib/status-labels';
import { changedByOtherError } from '../../lib/row-lock';
import { emitActivityLog } from '../activity-log/service';
import { assertJobCardNotPendingCancel } from '../job-cards/cancel';
import { qcDocumentValues, resolveUploadTarget } from '../qc-documents/upload-target';
import { placeQcHoldTx } from '../qc-holds/service';
import { jcOpRef, logWhen } from './audit';
import { assertFitsOpQcPending, lockLiveJcOp, openQcOpForEntry } from './qc-op-gate';
import { RUNNING_OPS_SELECT, toRunningOp } from './running-ops-read';
import { autoCreateNcFromQcReject } from '../nc-register/cascades';
import { onRecoveryJobCardQc } from '../nc-register/recovery';
import { autoCloseLinkedTasks } from '../tasks/service';
import { generateOspPrForOp } from './osp-cascade';
import { recoveryChildCreditsStock, tryApplyQcStockCascade } from './qc-stock-cascade';
import { cascadeJcCompleteUpChain, tryCascadeJcComplete } from './sales-cascade';
import type {
  DecideOpLogTimeChangeInput,
  GenerateOspPrInput,
  GenerateOspPrResult,
  JcOpEnriched,
  ListJcOpsQuery,
  ListOpLogQuery,
  ListOpLogTimeChangeRequestsQuery,
  ListOpMachineOutputQuery,
  ListRunningOpsQuery,
  OpLog,
  OpLogChangeStatus,
  OpLogTimeChangeRequest,
  OpMachineOutput,
  RunningOp,
  StartOpInput,
  StopOpInput,
  SubmitOpLogInput,
  SubmitQcLogInput,
  UpdateOpLogTimingInput,
  UpdateOpLogTimingResult,
} from './schema';

// Second handle on machines for the PLANNED machine (jc_ops.machine_id), so a
// query that already joins machines for the ACTUAL one (op_log / running_ops
// .machine_id) can name the plan beside it in the same SELECT (ADR-164).
const plannedMachine = alias(machines, 'planned_machine');
// The plan's live code, or the op's text snapshot when it never resolved an FK
// (ADR-012 #10) — never the literal 'QC', a type label not a machine (ISSUE-010).
const plannedMachineCodeSql = sql<
  string | null
>`COALESCE(${plannedMachine.code}, NULLIF(${jcOps.machineCodeText}, 'QC'))`;

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

// ─── Reads ────────────────────────────────────────────────────────────────

export async function listJcOpsEnriched(
  input: ListJcOpsQuery,
  user: AuthContext,
): Promise<JcOpEnriched[]> {
  const companyId = requireCompany(user);
  if (!input.jobCardId && !input.jobCardCode && !input.machineId) {
    throw new ValidationError('Please select a JC No. or a Machine.');
  }
  return withUserContext(user, async (tx) => {
    let filter: SQL;
    if (input.jobCardId) {
      filter = sql`jc.id = ${input.jobCardId}::uuid`;
    } else if (input.jobCardCode) {
      filter = sql`jc.code = ${input.jobCardCode}`;
    } else {
      // "By machine" must return every op this machine has anything to do with:
      //
      //  1. It RUNS here now — by the resolved FK, OR by machine_code_text for
      //     plan/route-sourced ops that never resolved an FK (ADR-012 #10
      //     fallback). Without the text arm those ops are invisible under every
      //     machine, permanently — the same hole job-queue already closes (see
      //     job-queue/service.ts: "they never appear in any machine queue even
      //     though the Job Card exists"). Done in SQL here, against the code we
      //     look up below.
      //
      //  2. It RAN here in the past — machine_id is where the REMAINING qty
      //     runs, so re-routing an op (CNC-1 → CNC-2 after 10 pcs) used to erase
      //     CNC-1's own production from its screen. Past production keeps its
      //     machine stamped on op_log (0095) and is aggregated per (op ×
      //     machine) in v_op_machine_output; the view COALESCEs the code, hence
      //     matching machine_code too for the text-only case.
      //
      // EXISTS, never a join: an op that is BOTH assigned here AND produced here
      // must come back once, not twice.
      const machineId = input.machineId!;
      const machineRows = await tx
        .select({ code: machines.code })
        .from(machines)
        .where(
          and(
            eq(machines.id, machineId),
            eq(machines.companyId, companyId),
            isNull(machines.deletedAt),
          ),
        )
        .limit(1);
      // No such machine in this company → no code to match on, so the filter
      // collapses to the FK arms and behaves exactly as it did before.
      const machineCode = machineRows[0]?.code ?? null;
      const assignedByCode = machineCode ? sql`OR o.machine_code_text = ${machineCode}` : sql``;
      const producedByCode = machineCode ? sql`OR v.machine_code = ${machineCode}` : sql``;
      filter = sql`(
        o.machine_id = ${machineId}::uuid
        ${assignedByCode}
        OR EXISTS (
          SELECT 1
          FROM public.v_op_machine_output v
          WHERE v.jc_op_id = o.id
            AND v.company_id = ${companyId}::uuid
            AND (v.machine_id = ${machineId}::uuid ${producedByCode})
        )
      )`;
    }
    const orderBy = input.machineId
      ? sql`ORDER BY jc.code ASC, o.op_seq ASC`
      : sql`ORDER BY o.op_seq ASC`;
    const result = await tx.execute(sql`
      SELECT
        o.id,
        o.job_card_id          AS "jobCardId",
        jc.code                AS "jobCardCode",
        to_char(jc.jc_date, 'YYYY-MM-DD') AS "jcDate",
        -- WHAT is being made, next to WHICH JOB. Every screen built on this
        -- shape -- Op Entry, the JC Ops table, the machine-wise op list --
        -- printed the card number on its own and left the reader to look the
        -- part up on another screen before they could act on the row.
        i.code                 AS "itemCode",
        i.name                 AS "itemName",
        -- The CUSTOMER's drawing revision, off the SO line this card was raised
        -- against -- not items.revision, which is a different column describing
        -- the item master and would misname the drawing an operator is about to
        -- cut. The sol join below is a LEFT JOIN, so a JW-sourced or standalone
        -- card comes back null and renders as the bare code; that is common on
        -- these screens and is the correct answer, not a gap to fill.
        --
        -- ::text on purpose: the contract types this as a string, but a database
        -- without migration 0119 still holds an integer here and would hand the
        -- screen a number. The cast is a no-op once 0119 is applied.
        COALESCE(${drawingRevOf(sql`jc.item_revision_id`)}, sol.revision::text, jwl.revision::text) AS "itemRevision",
        -- POL = the line number printed on the CUSTOMER's own purchase order,
        -- off the same SO line as the revision above, else the Job Work SO
        -- line's POL for a JW-sourced card (ADR-236).
        ${polSql('sol', 'jwl')} AS "clientPoLineNo",
        COALESCE(so.code, jw.code) AS "soCode",
        so.internal_so_no      AS "soInternalNo",
        o.created_at           AS "createdAt",
        ${createdByNameSql(sql`o.created_by`)} AS "createdByName",
        o.op_seq               AS "opSeq",
        -- The card's LAST live op (same test as qc-history PEND_IS_LAST and
        -- the stock credit): a Last Stage Only report (0235) is compulsory
        -- only here. A hint — submitQcLog re-decides under the op lock.
        ${isLastLiveOpSql('o')} AS "isLastOp",
        -- The PLANNED machine as an id + its group, so the Start popup can
        -- default the Actual Machine picker to it and open the Group list on
        -- the right group. jc_ops stores no group; it is read off the master.
        o.machine_id           AS "machineId",
        m.machine_group_id     AS "machineGroupId",
        m.code                 AS "machineCode",
        o.machine_code_text    AS "machineCodeText",
        o.operation,
        o.op_type              AS "opType",
        o.cycle_time_min::text AS "cycleTimeMin",
        o.program,
        o.tool_no              AS "toolNo",
        o.qc_required          AS "qcRequired",
        o.rework_qty           AS "reworkQty",
        o.outsource_status     AS "outsourceStatus",
        -- A QC op never gets a complete log, so the view completed_qty is
        -- always 0 there; its done count is the qty ACCEPTED at inspection.
        -- Same rule as lastOpCompletedQty (job-cards/service.ts) and the op
        -- cards. Process ops keep completed_qty, even when qc_required.
        CASE WHEN o.op_type = 'qc' THEN s.qc_accepted_qty
             ELSE s.completed_qty END AS "completedQty",
        s.qc_accepted_qty      AS "qcAcceptedQty",
        s.qc_rejected_qty      AS "qcRejectedQty",
        s.input_avail          AS "inputAvail",
        s.available            AS "available",
        s.at_vendor_qty        AS "atVendorQty",
        -- What may go to the vendor RIGHT NOW. Read from v_osp_wip rather than
        -- recomputed here, so the op card, the OSP At-Vendor Register and the
        -- outward-challan guard can never disagree about the same op. NULL for
        -- every non-outsource op (that view only holds op_type='outsource'),
        -- hence the COALESCE -- matching how the card already blanks VENDOR
        -- and IN QC on an in-house op.
        COALESCE(w.ready_to_send_qty, 0) AS "readyToSendQty",
        s.in_qc_qty            AS "inQcQty",
        s.qc_pending           AS "qcPending",
        s.pending_qty          AS "pendingQty",
        s.rework_pending_qty   AS "reworkPendingQty",
        s.rework_raised_qty    AS "reworkRaisedQty",
        s.rework_raised_to_ops AS "reworkRaisedToOps",
        s.computed_status      AS "computedStatus",
        -- Is a machine holding this op RIGHT NOW? A separate question from
        -- computed_status, which only ever answers "is there work left". A
        -- correlated subquery, not a join: an op can carry several historical
        -- sessions but only one may be 'running' (startOp enforces it), and a
        -- join would still be the wrong shape if that ever changed.
        (
          SELECT r.id
          FROM public.running_ops r
          WHERE r.jc_op_id = o.id
            AND r.company_id = o.company_id
            AND r.status = 'running'
          ORDER BY r.created_at DESC
          LIMIT 1
        ) AS "activeRunningOpId",
        -- The ACTUAL machine that session is on. Since the operator may start
        -- an op on a machine other than the planned one, the Log / Stop popups
        -- must name THIS machine — it is the one the pieces get stamped with
        -- (resolveLogMachine) — not the routing above.
        (
          SELECT rm.code
          FROM public.running_ops r
          JOIN public.machines rm ON rm.id = r.machine_id
          WHERE r.jc_op_id = o.id
            AND r.company_id = o.company_id
            AND r.status = 'running'
            AND r.is_osp = false
          ORDER BY r.created_at DESC
          LIMIT 1
        ) AS "activeRunningMachineCode",
        -- Traveller columns for the printed Job Card (PRD-F-004): who made the
        -- entries in the system, which operators they named, and the first /
        -- last log dates. Correlated aggregates over this op's own log rows.
        (
          SELECT string_agg(DISTINCT u.full_name, ', ')
          FROM public.op_log l
          JOIN public.users u ON u.id = l.created_by
          WHERE l.jc_op_id = o.id AND l.company_id = o.company_id
        ) AS "entryDoneBy",
        (
          SELECT string_agg(DISTINCT l.operator_name, ', ')
          FROM public.op_log l
          WHERE l.jc_op_id = o.id AND l.company_id = o.company_id AND l.operator_name IS NOT NULL
        ) AS "operatorNames",
        (
          SELECT MIN(l.log_date)::text
          FROM public.op_log l
          WHERE l.jc_op_id = o.id AND l.company_id = o.company_id
        ) AS "firstLogDate",
        (
          SELECT MAX(l.log_date)::text
          FROM public.op_log l
          WHERE l.jc_op_id = o.id AND l.company_id = o.company_id AND l.log_type IN ('complete', 'qc')
        ) AS "lastLogDate",
        -- Who actually made the completed qty, per machine (0095 / ADR-126).
        -- The machine columns above are the op's CURRENT machine — where the
        -- REMAINING qty runs — so on a re-routed op they name a machine that
        -- may have produced nothing. This is the honest breakdown.
        COALESCE(mo.machines, '[]'::json) AS "machines",
        -- The §6 NC breakup for this op (docs/QC-NC-HANDLING-DESIGN.md §7),
        -- read from v_nc_op_breakup so the op card, the NC register and the
        -- gates all count the same pieces the same way. LEFT JOIN: an op that
        -- has never had an NC has no row there and must read as all zeros,
        -- not vanish from the list.
        COALESCE(b.nc_raised_qty, 0)           AS "ncRaisedQty",
        COALESCE(b.under_rework_qty, 0)        AS "underReworkQty",
        COALESCE(b.under_repair_qty, 0)        AS "underRepairQty",
        COALESCE(b.sent_to_vendor_qty, 0)      AS "sentToVendorQty",
        -- Disposed return-to-vendor pieces still waiting for their challan
        -- (view column from migration 0129 — G7 of the 2026-09-16 gap report).
        COALESCE(b.rtv_awaiting_challan_qty, 0) AS "rtvAwaitingChallanQty",
        COALESCE(b.received_qc_pending_qty, 0) AS "receivedQcPendingQty",
        COALESCE(b.scrap_qty, 0)               AS "scrapQty",
        COALESCE(b.nc_closed_qty, 0)           AS "ncClosedQty",
        COALESCE(b.nc_open_qty, 0)             AS "ncOpenQty",
        COALESCE(b.open_nc_count, 0)           AS "openNcCount"
      FROM public.jc_ops o
      JOIN public.job_cards jc ON jc.id = o.job_card_id
      -- LEFT, although job_cards.item_id is NOT NULL: an item row that cannot be
      -- resolved (deleted master, cross-company data) must cost this op its item
      -- NAME, never its place on the Op Entry list -- dropping the operation
      -- would hide work that is still owed. Matches listRunningOps below.
      LEFT JOIN public.items i ON i.id = jc.item_id
      LEFT JOIN public.sales_order_lines sol ON sol.id = jc.source_so_line_id AND sol.deleted_at IS NULL
      LEFT JOIN public.sales_orders so ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
      LEFT JOIN public.job_work_order_lines jwl ON jwl.id = jc.source_jw_line_id AND jwl.deleted_at IS NULL
      LEFT JOIN public.job_work_orders jw ON jw.id = jwl.job_work_order_id AND jw.deleted_at IS NULL
      LEFT JOIN public.machines m ON m.id = o.machine_id
      LEFT JOIN public.v_jc_op_status s ON s.jc_op_id = o.id
      LEFT JOIN public.v_osp_wip w ON w.jc_op_id = o.id
      LEFT JOIN public.v_nc_op_breakup b ON b.jc_op_id = o.id
      LEFT JOIN LATERAL (
        SELECT json_agg(
                 json_build_object('machineCode', v.machine_code, 'qty', v.completed_qty)
                 ORDER BY v.completed_qty DESC, v.machine_code
               ) AS machines
        FROM public.v_op_machine_output v
        WHERE v.jc_op_id = o.id
      ) mo ON true
      WHERE o.company_id = ${companyId}::uuid
        AND o.deleted_at IS NULL
        AND ${filter}
      ${orderBy}
    `);
    return (result as unknown as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      reworkQty: Number(r['reworkQty']),
      opSeq: Number(r['opSeq']),
      isLastOp: r['isLastOp'] === true,
      completedQty: Number(r['completedQty'] ?? 0),
      qcAcceptedQty: Number(r['qcAcceptedQty'] ?? 0),
      qcRejectedQty: Number(r['qcRejectedQty'] ?? 0),
      inputAvail: Number(r['inputAvail'] ?? 0),
      available: Number(r['available'] ?? 0),
      atVendorQty: Number(r['atVendorQty'] ?? 0),
      readyToSendQty: Number(r['readyToSendQty'] ?? 0),
      inQcQty: Number(r['inQcQty'] ?? 0),
      qcPending: Number(r['qcPending'] ?? 0),
      pendingQty: Number(r['pendingQty'] ?? 0),
      reworkPendingQty: Number(r['reworkPendingQty'] ?? 0),
      reworkRaisedQty: Number(r['reworkRaisedQty'] ?? 0),
      reworkRaisedToOps: (r['reworkRaisedToOps'] as string | null) ?? null,
      activeRunningOpId: (r['activeRunningOpId'] as string | null) ?? null,
      activeRunningMachineCode: (r['activeRunningMachineCode'] as string | null) ?? null,
      entryDoneBy: (r['entryDoneBy'] as string | null) ?? null,
      operatorNames: (r['operatorNames'] as string | null) ?? null,
      firstLogDate: (r['firstLogDate'] as string | null) ?? null,
      lastLogDate: (r['lastLogDate'] as string | null) ?? null,
      machineId: (r['machineId'] as string | null) ?? null,
      machineGroupId: (r['machineGroupId'] as string | null) ?? null,
      // Pinned to null rather than left to the spread above: the contract types
      // these three as `string | null`, and a row that resolved no item or no SO
      // line must arrive as an explicit null, never as an absent key.
      itemCode: (r['itemCode'] as string | null) ?? null,
      itemRevision: (r['itemRevision'] as string | null) ?? null,
      clientPoLineNo: (r['clientPoLineNo'] as string | null) ?? null,
      itemName: (r['itemName'] as string | null) ?? null,
      jcDate: (r['jcDate'] as string | null) ?? null,
      createdAt: asIso((r['createdAt'] as Date | string | null) ?? null),
      createdByName: (r['createdByName'] as string | null) ?? null,
      machines: ((r['machines'] as Array<{ machineCode: string; qty: unknown }> | null) ?? []).map(
        (v) => ({ machineCode: String(v.machineCode), qty: Number(v.qty ?? 0) }),
      ),
      // Nested, not spread: the flat aliases above are an implementation
      // detail of the query, and the contract (ncOpBreakupSchema) wants one
      // object so a screen can hand the whole breakup to one component.
      ncBreakup: {
        ncRaisedQty: Number(r['ncRaisedQty'] ?? 0),
        underReworkQty: Number(r['underReworkQty'] ?? 0),
        underRepairQty: Number(r['underRepairQty'] ?? 0),
        sentToVendorQty: Number(r['sentToVendorQty'] ?? 0),
        rtvAwaitingChallanQty: Number(r['rtvAwaitingChallanQty'] ?? 0),
        receivedQcPendingQty: Number(r['receivedQcPendingQty'] ?? 0),
        scrapQty: Number(r['scrapQty'] ?? 0),
        ncClosedQty: Number(r['ncClosedQty'] ?? 0),
        ncOpenQty: Number(r['ncOpenQty'] ?? 0),
        openNcCount: Number(r['openNcCount'] ?? 0),
      },
    })) as unknown as JcOpEnriched[];
  });
}

export async function listOpLog(input: ListOpLogQuery, user: AuthContext): Promise<OpLog[]> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const scope = input.jobCardId
      ? sql`${opLog.jcOpId} IN (SELECT id FROM public.jc_ops WHERE job_card_id = ${input.jobCardId}::uuid AND deleted_at IS NULL)`
      : sql`${opLog.jcOpId} = ${input.jcOpId!}::uuid`;
    // machines is LEFT JOINed for the LIVE master code (0095); machineCodeText
    // is the snapshot taken when the entry was written and can differ from it.
    const rows = await tx
      .select({
        id: opLog.id,
        jcOpId: opLog.jcOpId,
        logNo: opLog.logNo,
        logType: opLog.logType,
        logDate: opLog.logDate,
        shift: opLog.shift,
        qty: opLog.qty,
        rejectQty: opLog.rejectQty,
        operatorId: opLog.operatorId,
        operatorName: opLog.operatorName,
        qcUserId: opLog.qcUserId,
        machineId: opLog.machineId,
        machineCode: machines.code,
        machineCodeText: opLog.machineCodeText,
        // The PLAN beside the ACTUAL above (ADR-164): the op's own machine.
        plannedMachineCode: plannedMachineCodeSql,
        startTime: opLog.startTime,
        remarks: opLog.remarks,
        timingEditedAt: opLog.timingEditedAt,
        createdAt: opLog.createdAt,
        createdBy: opLog.createdBy,
        // ADR-197 — the LOGGED-IN user who made the entry, beside the operator.
        createdByName: sql<string | null>`COALESCE(${users.fullName}, ${users.email})`,
        // 0179 — a reversal row names the entry it cancels, and why.
        reversalOfId: opLog.reversalOfId,
        reversalReason: opLog.reversalReason,
        // ADR-183 — the NC(s) this entry raised, so the op's Recent Logs strip
        // shows the number and its status next to the reject that caused it
        // and can link through. nc_register.qc_log_id points at the op_log row.
        ncs: sql<Array<{ id: string; code: string; status: string }>>`COALESCE((
          SELECT json_agg(
                   json_build_object('id', n.id, 'code', n.code, 'status', n.status)
                   ORDER BY n.code
                 )
          FROM public.nc_register n
          WHERE n.qc_log_id = ${opLog.id} AND n.deleted_at IS NULL
        ), '[]'::json)`,
      })
      .from(opLog)
      .leftJoin(machines, eq(machines.id, opLog.machineId))
      .leftJoin(jcOps, eq(jcOps.id, opLog.jcOpId))
      .leftJoin(plannedMachine, eq(plannedMachine.id, jcOps.machineId))
      .leftJoin(users, eq(users.id, opLog.createdBy))
      .where(and(eq(opLog.companyId, companyId), scope))
      .orderBy(desc(opLog.createdAt))
      .limit(input.limit);
    return rows.map(toOpLog) as OpLog[];
  });
}

type OpLogRow = {
  id: string;
  jcOpId: string;
  logNo: string;
  logType: OpLog['logType'];
  logDate: string;
  shift: OpLog['shift'];
  qty: number;
  rejectQty: number;
  operatorId: string | null;
  operatorName: string | null;
  qcUserId: string | null;
  machineId: string | null;
  machineCode: string | null;
  machineCodeText: string | null;
  plannedMachineCode: string | null;
  startTime: string | null;
  remarks: string | null;
  timingEditedAt: Date | string | null;
  createdAt: Date | string;
  createdBy: string;
  /** ADR-183 — json_agg of the NC(s) raised by this entry; [] when none. */
  ncs?: Array<{ id: string; code: string; status: string }> | null;
  /** ADR-197 / 0179 — read-side extras, not (yet) in the frozen shared OpLog
   *  contract; the web types them locally. */
  createdByName?: string | null;
  reversalOfId?: string | null;
  reversalReason?: string | null;
};

const asIso = (v: Date | string | null): string | null =>
  v === null ? null : v instanceof Date ? v.toISOString() : String(v);

function toOpLog(r: OpLogRow): OpLog {
  // Cast: the three ADR-197 extras ride along untyped (frozen shared contract).
  return {
    id: r.id,
    jcOpId: r.jcOpId,
    logNo: r.logNo,
    logType: r.logType,
    logDate: r.logDate,
    shift: r.shift,
    qty: r.qty,
    rejectQty: r.rejectQty,
    operatorId: r.operatorId,
    operatorName: r.operatorName,
    qcUserId: r.qcUserId,
    machineId: r.machineId,
    machineCode: r.machineCode,
    machineCodeText: r.machineCodeText,
    plannedMachineCode: r.plannedMachineCode,
    startTime: r.startTime,
    remarks: r.remarks,
    timingEditedAt: asIso(r.timingEditedAt),
    createdAt: asIso(r.createdAt)!,
    createdBy: r.createdBy,
    ncs: r.ncs ?? [],
    createdByName: r.createdByName ?? null,
    reversalOfId: r.reversalOfId ?? null,
    reversalReason: r.reversalReason ?? null,
  } as OpLog;
}

// Same projection as listOpLog, for one row. Used to return the fresh entry
// after a timing correction (and a reversal) so the UI never has to guess what
// the DB stored.
export async function selectOpLogById(
  tx: DbTransaction,
  id: string,
  companyId: string,
): Promise<OpLog | null> {
  const rows = await tx
    .select({
      id: opLog.id,
      jcOpId: opLog.jcOpId,
      logNo: opLog.logNo,
      logType: opLog.logType,
      logDate: opLog.logDate,
      shift: opLog.shift,
      qty: opLog.qty,
      rejectQty: opLog.rejectQty,
      operatorId: opLog.operatorId,
      operatorName: opLog.operatorName,
      qcUserId: opLog.qcUserId,
      machineId: opLog.machineId,
      machineCode: machines.code,
      machineCodeText: opLog.machineCodeText,
      // The PLAN beside the ACTUAL above (ADR-164): the op's own machine.
      plannedMachineCode: plannedMachineCodeSql,
      startTime: opLog.startTime,
      remarks: opLog.remarks,
      timingEditedAt: opLog.timingEditedAt,
      createdAt: opLog.createdAt,
      createdBy: opLog.createdBy,
      createdByName: sql<string | null>`COALESCE(${users.fullName}, ${users.email})`,
      reversalOfId: opLog.reversalOfId,
      reversalReason: opLog.reversalReason,
    })
    .from(opLog)
    .leftJoin(machines, eq(machines.id, opLog.machineId))
    .leftJoin(jcOps, eq(jcOps.id, opLog.jcOpId))
    .leftJoin(plannedMachine, eq(plannedMachine.id, jcOps.machineId))
    .leftJoin(users, eq(users.id, opLog.createdBy))
    .where(and(eq(opLog.id, id), eq(opLog.companyId, companyId)))
    .limit(1);
  const row = rows[0];
  return row ? toOpLog(row) : null;
}

/** Rows on Machine › Production history (newest first). */
const MACHINE_HISTORY_LIMIT = 500;

// Machine-wise output (0095). THE answer to "qty wise machine used": one row
// per (operation × machine), read straight off v_op_machine_output so the JC
// screen and the Machine Output report can never disagree. The view already
// filters to log_type='complete' with qty > 0, so 'start' markers and QC
// inspections never inflate the numbers.
export async function listOpMachineOutput(
  input: ListOpMachineOutputQuery,
  user: AuthContext,
): Promise<OpMachineOutput[]> {
  const companyId = requireCompany(user);
  if (!input.jcOpId && !input.jobCardId && !input.machineId) {
    throw new ValidationError('Please select a JC No., an Operation or a Machine.');
  }
  // Per machine (Machine › Production history): name the Job Card, item and
  // operation of each row, newest work first, live Job Cards only (§26.1).
  const byMachine = Boolean(input.machineId);
  return withUserContext(user, async (tx) => {
    const result = await tx.execute(sql`
      SELECT
        v.jc_op_id             AS "jcOpId",
        v.job_card_id          AS "jobCardId",
        v.op_seq               AS "opSeq",
        v.machine_id           AS "machineId",
        v.machine_code         AS "machineCode",
        v.machine_name         AS "machineName",
        v.completed_qty        AS "completedQty",
        v.reject_qty           AS "rejectQty",
        v.entry_count          AS "entryCount",
        v.first_log_date::text AS "firstLogDate",
        v.last_log_date::text  AS "lastLogDate"
        ${
          byMachine
            ? sql`,
        j.code        AS "jcCode",
        i.code        AS "jcItemCode",
        i.name        AS "jcItemName",
        j.order_qty   AS "jcOrderQty",
        o.operation   AS "operation"`
            : sql``
        }
      FROM public.v_op_machine_output v
      ${
        byMachine
          ? sql`JOIN public.job_cards j
              ON j.id = v.job_card_id AND j.deleted_at IS NULL AND j.cancelled_at IS NULL
            JOIN public.jc_ops o ON o.id = v.jc_op_id
            LEFT JOIN public.items i ON i.id = j.item_id`
          : sql``
      }
      WHERE v.company_id = ${companyId}::uuid
        ${input.jcOpId ? sql`AND v.jc_op_id = ${input.jcOpId}::uuid` : sql``}
        ${input.jobCardId ? sql`AND v.job_card_id = ${input.jobCardId}::uuid` : sql``}
        ${input.machineId ? sql`AND v.machine_id = ${input.machineId}::uuid` : sql``}
      ${
        byMachine
          ? sql`ORDER BY v.last_log_date DESC, j.code DESC, v.op_seq ASC LIMIT ${MACHINE_HISTORY_LIMIT}`
          : sql`ORDER BY v.op_seq ASC, v.machine_code ASC`
      }
    `);
    return (result as unknown as Array<Record<string, unknown>>).map((r) => ({
      ...r,
      opSeq: Number(r['opSeq']),
      completedQty: Number(r['completedQty'] ?? 0),
      rejectQty: Number(r['rejectQty'] ?? 0),
      entryCount: Number(r['entryCount'] ?? 0),
      ...(byMachine ? { jcOrderQty: Number(r['jcOrderQty'] ?? 0) } : {}),
    })) as unknown as OpMachineOutput[];
  });
}

export async function listRunningOps(
  input: ListRunningOpsQuery,
  user: AuthContext,
): Promise<RunningOp[]> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const result = await tx.execute(sql`
      ${RUNNING_OPS_SELECT}
      WHERE r.company_id = ${companyId}::uuid
        ${input.status ? sql`AND r.status = ${input.status}::running_op_status` : sql``}
      ORDER BY r.start_date DESC, r.start_time DESC
      LIMIT 200
    `);
    return (result as unknown as Array<Record<string, unknown>>).map(toRunningOp);
  });
}

// ─── Writes ────────────────────────────────────────────────────────────────

interface JcOpRow {
  id: string;
  jobCardId: string;
  opSeq: number;
  opType: 'process' | 'qc' | 'outsource';
  machineId: string | null;
  machineCodeText: string | null;
}

interface AvailabilitySnapshot {
  available: number;
  computedStatus: string;
}

async function loadJcOp(
  tx: Parameters<Parameters<typeof withUserContext<unknown>>[1]>[0],
  jcOpId: string,
  companyId: string,
): Promise<JcOpRow> {
  const rows = await tx
    .select({
      id: jcOps.id,
      jobCardId: jcOps.jobCardId,
      opSeq: jcOps.opSeq,
      opType: jcOps.opType,
      machineId: jcOps.machineId,
      machineCodeText: jcOps.machineCodeText,
    })
    .from(jcOps)
    .where(and(eq(jcOps.id, jcOpId), eq(jcOps.companyId, companyId)))
    .limit(1);
  const op = rows[0];
  if (!op) throw new NotFoundError('Operation not found. Refresh the page and try again.');
  return op as JcOpRow;
}

// ─── Machine stamping (0095) ───────────────────────────────────────────────
//
// An op_log row records the machine that made ITS pieces, so changing the
// operation's machine mid-way never re-attributes past production.
//
// Resolution order:
//   1. The OPEN non-OSP running session on this op — that is the machine
//      physically doing the work right now, and it is what the operator sees
//      on the Live Ops board. It wins even when the op's own machine_id was
//      since edited.
//   2. The op's own machine_id (no session, e.g. a straight log without start).
//   3. Text only: jc_ops.machine_code_text, for plan/route-sourced ops that
//      never resolved an FK (ADR-012 #10). Never the literal 'QC' — that is a
//      type label written by the route builder, not a machine (ISSUE-010).
interface StampedMachine {
  machineId: string | null;
  /** Live machines-master code for machineId; null when nothing resolved. */
  machineCode: string | null;
  /** Snapshot written to op_log.machine_code_text. */
  machineCodeText: string | null;
  /** The PLAN beside the ACTUAL (ADR-164): the op's own machine, live code,
   *  so the inserted row can name it without a re-query. */
  plannedMachineCode: string | null;
}

async function resolveLogMachine(
  tx: Parameters<Parameters<typeof withUserContext<unknown>>[1]>[0],
  op: JcOpRow,
  companyId: string,
): Promise<StampedMachine> {
  const sessions = await tx
    .select({ machineId: runningOps.machineId })
    .from(runningOps)
    .where(
      and(
        eq(runningOps.jcOpId, op.id),
        eq(runningOps.companyId, companyId),
        eq(runningOps.status, 'running'),
        eq(runningOps.isOsp, false),
      ),
    )
    .limit(1);
  const machineId = sessions[0]?.machineId ?? op.machineId ?? null;
  const textFallback =
    op.machineCodeText && op.machineCodeText !== 'QC' ? op.machineCodeText : null;

  // One lookup covers both the ACTUAL machine and the PLANNED one (ADR-164):
  // usually the same id, and never more than two.
  const wanted = [machineId, op.machineId].filter((id): id is string => !!id);
  const codeById = new Map<string, string>();
  if (wanted.length > 0) {
    const m = await tx
      .select({ id: machines.id, code: machines.code })
      .from(machines)
      .where(inArray(machines.id, wanted));
    for (const row of m) codeById.set(row.id, row.code);
  }
  const plannedMachineCode = (op.machineId ? codeById.get(op.machineId) : null) ?? textFallback;

  if (machineId) {
    const code = codeById.get(machineId) ?? null;
    return {
      machineId,
      machineCode: code,
      machineCodeText: code ?? textFallback,
      plannedMachineCode,
    };
  }

  return { machineId: null, machineCode: null, machineCodeText: textFallback, plannedMachineCode };
}

async function loadAvailability(
  tx: Parameters<Parameters<typeof withUserContext<unknown>>[1]>[0],
  jcOpId: string,
): Promise<AvailabilitySnapshot> {
  const rows = await tx.execute(sql`
    SELECT available, computed_status AS "computedStatus"
    FROM public.v_jc_op_status WHERE jc_op_id = ${jcOpId}::uuid
  `);
  const snapshot = (rows as unknown as Array<{ available: number; computedStatus: string }>)[0];
  return {
    available: snapshot ? Number(snapshot.available) : 0,
    computedStatus: snapshot ? snapshot.computedStatus : 'waiting',
  };
}

// ─── Client-material gate (JWSO job-work) ───────────────────────────────────
//
// In job-work, the CLIENT supplies the raw material, received via a Party
// Material GRN. The shop must only be able to work the quantity of material
// that has actually arrived for that part — e.g. order 50, material 30 → only
// 30 can be started/logged; when the remaining 20 arrives the limit lifts on
// its own (it is recomputed on every start/log).
//
// Scope: applies ONLY to the FIRST operation of a JWSO-sourced Job Card. Later
// operations need no material check — they are already capped by the previous
// op's output (v_jc_op_status input_avail = prior op output). SO-sourced /
// direct-production Job Cards (source_jw_line_id IS NULL) are never capped.
// Returns null when no cap applies.
export interface MaterialCap {
  /** Qty the cap is measured against: ISSUED (net of returns to store) for
   *  gated JCs (ADR-103), ACCEPTED on the JWSO line for pre-cutover ones that
   *  keep the old ADR-096/097 behaviour (ADR-203). */
  received: number;
  orderQty: number;
  shortfall: number;
  jwCode: string;
  /** True when the figure above is issued-to-this-JC (ADR-103), so the error
   *  message can name the right document to go and create. */
  issuedBased: boolean;
}

export async function loadMaterialCap(
  tx: DbTransaction,
  op: { jobCardId: string; opSeq: number },
  companyId: string,
): Promise<MaterialCap | null> {
  // Only the first (lowest op_seq) non-deleted op of the JC carries the cap.
  const firstRows = (await tx.execute(sql`
    SELECT MIN(op_seq) AS "minSeq"
    FROM public.jc_ops
    WHERE job_card_id = ${op.jobCardId}::uuid AND deleted_at IS NULL
  `)) as unknown as Array<{ minSeq: number | null }>;
  const minSeq = firstRows[0]?.minSeq;
  if (minSeq == null || op.opSeq !== Number(minSeq)) return null;

  // The JC must be JWSO-sourced; resolve its JW line + order qty.
  const jcRows = (await tx.execute(sql`
    SELECT jc.order_qty        AS "orderQty",
           jwl.id              AS "jwLineId",
           jwo.code            AS "jwCode",
           jc.client_material_gate AS "gated"
    FROM public.job_cards jc
    JOIN public.job_work_order_lines jwl
      ON jwl.id = jc.source_jw_line_id AND jwl.deleted_at IS NULL
    JOIN public.job_work_orders jwo ON jwo.id = jwl.job_work_order_id
    WHERE jc.id = ${op.jobCardId}::uuid
      AND jc.company_id = ${companyId}::uuid
      AND jc.deleted_at IS NULL
    LIMIT 1
  `)) as unknown as Array<{
    orderQty: number;
    jwLineId: string;
    jwCode: string;
    gated: boolean;
  }>;
  const jc = jcRows[0];
  if (!jc) return null; // SO-sourced / no JW line → no client material to gate on.

  const orderQty = Number(jc.orderQty);

  // ADR-103: gated Job Cards measure against material ISSUED to THIS job card.
  // Receiving material is no longer enough — it must be handed to the job.
  // Job Cards created before the cutover keep the ADR-096/097 received-based
  // behaviour so live work is never frozen retroactively.
  // ADR-203: pieces put back with "Return to store" are no longer on the card.
  if (jc.gated) {
    const issRows = (await tx.execute(sql`
      SELECT COALESCE(SUM(qty - returned_to_store_qty), 0)::int AS "issued"
      FROM public.party_material_issues
      WHERE job_card_id = ${op.jobCardId}::uuid AND deleted_at IS NULL
    `)) as unknown as Array<{ issued: number }>;
    const issued = Number(issRows[0]?.issued ?? 0);
    return {
      received: issued,
      orderQty,
      shortfall: Math.max(0, orderQty - issued),
      jwCode: jc.jwCode,
      issuedBased: true,
    };
  }
  // Pre-cutover cards: material ACCEPTED for THIS part (ADR-203) — summed by
  // the JWSO line id, never by the line-number text, and never the received
  // qty (rejected pieces cannot be worked; a line still waiting for Incoming
  // QC carries accepted 0). A cancelled GRN is soft-deleted, so it drops out.
  const recRows = (await tx.execute(sql`
    SELECT COALESCE(SUM(pgl.accepted_qty), 0)::int AS "received"
    FROM public.party_grn_lines pgl
    JOIN public.party_grn pg
      ON pg.id = pgl.party_grn_id AND pg.deleted_at IS NULL
    WHERE pgl.company_id = ${companyId}::uuid
      AND pgl.deleted_at IS NULL
      AND pgl.jw_line_id = ${jc.jwLineId}::uuid
  `)) as unknown as Array<{ received: number }>;
  const received = Number(recRows[0]?.received ?? 0);
  const shortfall = Math.max(0, orderQty - received);
  return { received, orderQty, shortfall, jwCode: jc.jwCode, issuedBased: false };
}

/** Plain-language refusal naming the document the user must go and create.
 *
 *  Exported because the OSP outward-DC gate (delivery-challans/cascades.ts)
 *  shares `loadMaterialCap` and must not tell the user to "record a Party
 *  Material GRN" when the real blocker is the missing ISSUE (ADR-103). */
export function materialCapMessage(cap: MaterialCap, allowed: number, asked: number): string {
  if (!cap.issuedBased) {
    return (
      `Qty (${asked}) is more than customer material accepted. Only ${allowed} can be worked now ` +
      `(Accepted ${cap.received} of ${cap.orderQty} for this part, JWSO ${cap.jwCode}). ` +
      `Record a Party GRN and its Incoming QC for the rest to continue.`
    );
  }
  if (allowed <= 0) {
    return cap.received === 0
      ? `No customer material has been issued to this JC yet, so work cannot start. ` +
          `Issue material from Party Material Issue first (JWSO ${cap.jwCode}).`
      : `All ${cap.received} issued piece(s) are already used on this JC. ` +
          `Issue more customer material to continue (JWSO ${cap.jwCode}).`;
  }
  return (
    `Qty (${asked}) is more than the customer material issued to this JC. ` +
    `Only ${allowed} can be worked now (${cap.received} of ${cap.orderQty} issued, ` +
    `JWSO ${cap.jwCode}). Issue more material from Party Material Issue to continue.`
  );
}

// Simple monotonic-ish marker; not unique by spec (ADR-011 #4). One writer of
// the shape, shared with the manual NC reject (ADR-346).
const nextLogNo = nextOpLogNo;

// ─── The one production-log write path ─────────────────────────────────────
//
// Everything a `log_type='complete'` op_log write must do, extracted so that
// BOTH callers run it: POST /op-entry/op-log (the Op Entry screen) and the
// Stop-with-a-quantity path in `stopOp` (the Live Shop Floor). It is shared by
// call, not by copy-paste, on purpose: any guard that existed on one path and
// not the other would turn the weaker endpoint into a way to record production
// that the normal screen would have refused.
//
// This function owns:
//   - the op lookup and the outsource / QC op-type refusals
//   - the `SELECT ... FOR UPDATE` row lock on jc_ops that serialises two
//     operators logging against the same op at the same moment
//   - the qc_pending refusal
//   - the ADR-103 client-material cap and the "exceeds available" refusal
//   - the machine stamp (0095)
//   - the op_log insert
//   - the availability-hit-zero cascade: end running sessions, stamp
//     qc_call_date on the next QC op, T-033 SO/JW auto-close
//   - the OP_COMPLETE activity log
//
// An operation cannot be worked on a day that has not happened yet.
//
// Until 2026-09-10 every date box on Op Entry opened pre-filled with today, so
// this could not arise. The boxes now open blank and the operator types the
// date, and within the hour a real completion was booked on the live site dated
// 11-Sep -- "11" typed for "10" -- against IN-JC-26-00005 Op 1. Nothing caught
// it: a future date is not a shape error, so Zod passes it, and every screen
// downstream simply believed it.
//
// The comparison is against TODAY IN IST, not the server's UTC date. Between
// 00:00 and 05:30 IST the two disagree, and using UTC would reject the entire
// night shift's work as "tomorrow". YYYY-MM-DD strings compare correctly with
// `>`, so no Date parsing is needed and no timezone can creep back in.
//
// `label` names the field the operator can see ("Log date", "Start date"), so
// the message points at the box to fix rather than at an internal name.
function assertNotFutureDate(value: string, label: string): void {
  const istToday = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
  if (value > istToday) {
    throw new ValidationError(`${label} cannot be in the future.`);
  }
}

// It does NOT own the role / department-tier gates: those belong to the
// endpoint, and each caller applies its own before opening the transaction.
interface ProductionLogParams {
  jcOpId: string;
  qty: number;
  rejectQty: number;
  logDate: string;
  /** HH:MM clock time for the entry, or null to leave op_log.start_time empty. */
  logTime: string | null;
  shift: SubmitOpLogInput['shift'];
  operatorId: string | null;
  operatorName: string | null;
  remarks: string | null;
  /** Set by stopOp: the session was stopped by this same entry, so the one
   *  LOG row says so instead of a second "stopped" row (ADR-197). */
  stopNote?: string | undefined;
  /** Set by stopOp: when the stopped session began. Pieces made in a session
   *  started before the op was put on hold may still be recorded (ADR-291). */
  sessionStartedAt?: Date | undefined;
}

/**
 * The steps after a production ('complete') op_log row is inserted — ONE copy
 * (§20.1), used by writeProductionLog and by a manual NC's reject row
 * (nc-register/manual-nc-reject.ts, ADR-346). Call after the insert, under the
 * op's row lock.
 */
export async function afterProductionLogTx(
  tx: DbTransaction,
  args: { jcOpId: string; jobCardId: string; opSeq: number; logDate: string },
  companyId: string,
  user: AuthContext,
): Promise<void> {
  // After this insert, recompute availability — if we've consumed all
  // available qty for this op, transition any active running_op to 'done'
  // AND auto-set qcCallDate on the next QC op (mirrors legacy line 5471-5479).
  const post = await loadAvailability(tx, args.jcOpId);
  if (post.available === 0) {
    await tx
      .update(runningOps)
      .set({ status: 'done', endedAt: new Date(), updatedBy: user.id })
      .where(
        and(
          eq(runningOps.jcOpId, args.jcOpId),
          eq(runningOps.companyId, companyId),
          eq(runningOps.status, 'running'),
        ),
      );

    // Look up the next op in the same JC; if it's a QC op without a
    // qc_call_date, set it to today's log_date. Operators rely on this to
    // know which QC ops are now ready to inspect.
    const next = await tx
      .select({
        id: jcOps.id,
        opType: jcOps.opType,
        qcRequired: jcOps.qcRequired,
        qcCallDate: jcOps.qcCallDate,
      })
      .from(jcOps)
      .where(and(eq(jcOps.jobCardId, args.jobCardId), eq(jcOps.opSeq, args.opSeq + 1)))
      .limit(1);
    const nextOp = next[0];
    if (nextOp && (nextOp.opType === 'qc' || nextOp.qcRequired) && !nextOp.qcCallDate) {
      await tx
        .update(jcOps)
        .set({ qcCallDate: args.logDate, updatedBy: user.id })
        .where(eq(jcOps.id, nextOp.id));
    }

    // T-033: cascade SO/JW line + header auto-close when this insert
    // brings the JC to v_jc_status.computed_status='complete'. Idempotent;
    // no-op for source-less JCs or already-closed lines.
    await tryCascadeJcComplete(tx, args.jobCardId, user);
  }
}

async function writeProductionLog(
  tx: DbTransaction,
  input: ProductionLogParams,
  companyId: string,
  user: AuthContext,
): Promise<{
  row: typeof opLog.$inferSelect;
  stamped: StampedMachine;
  /** The NC this entry raised, when it carried rejects (ADR-183). */
  nc: { ncId: string; ncCode: string } | null;
}> {
  // Covers BOTH ways production is booked -- POST /op-entry/op-log and the
  // quantity carried by a stop -- because both write through here.
  assertNotFutureDate(input.logDate, 'Log Date');
  const op = await loadJcOp(tx, input.jcOpId, companyId);
  // ADR-182 — nothing may be booked against a short-closed Production Order's
  // Job Card (or a rework child of one). Checked before any write.
  await assertProductionOrderNotShortClosed(tx, op.jobCardId);
  if (op.opType === 'outsource') {
    throw new ValidationError(
      'This is an OSP operation. Record it through its PR / PO, not Op Entry.',
    );
  }
  // T-040d / ISSUE-001 — production-complete logs are not valid against QC ops.
  // QC ops use POST /op-entry/qc-log which writes log_type='qc' with split
  // accept/reject qty.
  if (op.opType === 'qc') {
    throw new ValidationError('This is a QC operation. Record it from QC Pending, not Op Entry.');
  }

  // Serialize concurrent production logs on the SAME op: lock the jc_ops row
  // so two operators can't both read the same `available` and both insert,
  // over-producing past the planned qty.
  await lockLiveJcOp(tx, input.jcOpId);
  await assertJobCardNotPendingCancel(tx, op.jobCardId); // ADR-235
  // ADR-291 hold / Rev not released. A Stop of a session started before the
  // hold still records what was made; the Rev check always applies.
  await assertJcOpWorkable(tx, companyId, input.jcOpId, {
    sessionStartedAt: input.sessionStartedAt,
  });

  const snapshot = await loadAvailability(tx, input.jcOpId);
  if (snapshot.computedStatus === 'qc_pending') {
    throw new ValidationError('This operation is QC Pending. Record the inspection first.');
  }
  // Client-material gate: on the first op of a JWSO Job Card, cap the loggable
  // qty at the client material available for this part — ISSUED to this job
  // card (ADR-103), or RECEIVED for the part on pre-cutover job cards
  // (ADR-096/097).
  const cap = await loadMaterialCap(tx, op, companyId);
  const effectiveAvailable = cap
    ? Math.max(0, snapshot.available - cap.shortfall)
    : snapshot.available;
  // ADR-183 — a rejected piece was worked on just like a good one and uses up
  // the same input, so the cap is on good + rejected (the QC path already caps
  // accepted + rejected against QC pending). Capping good alone let an op with
  // 10 available take "0 good, 500 rejected" and raise an NC for 500.
  const worked = input.qty + input.rejectQty;
  if (worked > effectiveAvailable) {
    if (cap && effectiveAvailable < snapshot.available) {
      throw new ValidationError(materialCapMessage(cap, effectiveAvailable, worked));
    }
    throw new ValidationError(
      input.rejectQty > 0
        ? `Completed + Deviated (${input.qty + input.rejectQty}) cannot be more than Available (${snapshot.available}).`
        : `Completed (${input.qty}) cannot be more than Available (${snapshot.available}).`,
    );
  }

  // 0095 — stamp the machine that made THIS qty (open session first, then the
  // op's own machine), so a later machine change rewrites no history.
  const stamped = await resolveLogMachine(tx, op, companyId);

  const inserted = await tx
    .insert(opLog)
    .values({
      companyId,
      jcOpId: input.jcOpId,
      logNo: nextLogNo(),
      logType: 'complete',
      logDate: input.logDate,
      shift: input.shift,
      qty: input.qty,
      rejectQty: input.rejectQty,
      operatorId: input.operatorId,
      operatorName: input.operatorName,
      machineId: stamped.machineId,
      machineCodeText: stamped.machineCodeText,
      // The clock time of this completion, when the operator supplied one.
      // Was hard-coded null, so a completion log carried no time at all and
      // the JC completion feed (which already reads start_time for every log
      // type) could only ever show a time against a 'start' marker.
      startTime: input.logTime,
      remarks: input.remarks,
      createdBy: user.id,
    })
    .returning();

  await afterProductionLogTx(
    tx,
    { jcOpId: input.jcOpId, jobCardId: op.jobCardId, opSeq: op.opSeq, logDate: input.logDate },
    companyId,
    user,
  );

  const row = inserted[0]!;

  // Audit (ADR-197): one LOG row on the Job Card — logged-in user, operator,
  // good qty, rejects and machine in the detail.
  const jcMeta = await tx
    .select({ code: jobCards.code, operation: jcOps.operation })
    .from(jcOps)
    .innerJoin(jobCards, eq(jobCards.id, jcOps.jobCardId))
    .where(eq(jcOps.id, input.jcOpId))
    .limit(1);
  const meta = jcMeta[0];
  if (meta) {
    const machinePart = row.machineCodeText ? ` on ${row.machineCodeText}` : '';
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Log,
        entity: 'JobCard',
        entityId: op.jobCardId,
        refId: meta.code,
        opRef: jcOpRef(op.opSeq, meta.operation),
        qty: input.qty,
        operatorName: input.operatorName,
        detail:
          `${meta.code} ${jcOpRef(op.opSeq, meta.operation)} — ${input.qty} good, ` +
          `${input.rejectQty} deviated${machinePart} (${row.logNo}, ${logWhen(input.logDate, input.logTime)})` +
          (input.stopNote ?? ''),
      },
      companyId,
      user,
    );
  }

  // ADR-183 — a reject entered here is a quality decision, so it raises an NC
  // exactly as a dedicated QC op does.
  //
  // The floor does not always have a separate QC operation. The machine runs,
  // the QC engineer looks at what came off it, and the person at the terminal
  // types "1 good, 9 rejected" on the production form. Until now that 9 went
  // into op_log.reject_qty and stopped there: v_jc_op_status only sums
  // reject_qty on log_type='qc' rows, nothing raised an NC, and the pieces were
  // recorded in a column no screen and no gate ever read. The op sat short of
  // its qty with nothing to explain it, so the Job Card could reach neither
  // 'complete' nor 'settled with losses' and its Production Order could never
  // be closed.
  //
  // This is the one place to hook it: submitOpLog and stopOp both come through
  // here, and nothing else does. The re-injection writers (use_as_is, recovery)
  // insert their op_log rows directly and so cannot pick up an NC by accident.
  //
  // Unlike the QC path there is no backward search for the producing op —
  // THIS op made the pieces, so the machine and operator are on the row that
  // was just written.
  let nc: { ncId: string; ncCode: string } | null = null;
  if (input.rejectQty > 0 && meta) {
    nc = await autoCreateNcFromQcReject(
      tx,
      {
        companyId,
        jobCardId: op.jobCardId,
        jcOpId: input.jcOpId,
        jcCode: meta.code,
        opSeq: op.opSeq,
        operationText: meta.operation,
        rejectedQty: input.rejectQty,
        ncDate: input.logDate,
        // No separate inspector field on the production form — the person who
        // entered it is who we can honestly name.
        reportedByText: input.operatorName ?? null,
        remarks: input.remarks ?? null,
        // The production row IS the inspection record on this path.
        qcLogId: row.id,
        machineCodeText: row.machineCodeText,
        operatorText: row.operatorName,
        sourceLabel: 'production entry',
      },
      user,
    );
  }

  return { row, stamped, nc };
}

/** The API shape for a just-inserted op_log row. `timingEditedAt` is null by
 *  construction and `machineCode` comes from the stamp, not a re-query. */
function toInsertedOpLog(
  row: typeof opLog.$inferSelect,
  stamped: StampedMachine,
  nc: { ncId: string; ncCode: string } | null = null,
): OpLog {
  return {
    id: row.id,
    jcOpId: row.jcOpId,
    logNo: row.logNo,
    logType: row.logType,
    logDate: row.logDate,
    shift: row.shift,
    qty: row.qty,
    rejectQty: row.rejectQty,
    operatorId: row.operatorId,
    operatorName: row.operatorName,
    // Null here by construction: only submitQcLog ever sets it.
    qcUserId: row.qcUserId,
    machineId: row.machineId,
    machineCode: stamped.machineCode,
    machineCodeText: row.machineCodeText,
    // The PLAN beside the ACTUAL above (ADR-164), from the same stamp.
    plannedMachineCode: stamped.plannedMachineCode,
    startTime: row.startTime,
    remarks: row.remarks,
    timingEditedAt: null, // just inserted
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
    createdBy: row.createdBy,
    // ADR-183 — named on the write response so the screen can say an NC was
    // raised and link to it, instead of the operator finding out later. A
    // freshly raised NC is always pending and always on its own; splits only
    // happen later, at disposition, and show up on the read.
    ncs: nc ? [{ id: nc.ncId, code: nc.ncCode, status: 'pending' }] : [],
  } as OpLog;
}

export async function submitOpLog(input: SubmitOpLogInput, user: AuthContext): Promise<OpLog> {
  // ADR-232 — the Access Control tick alone decides: `entry` on Op Entry.
  await requireFormAccess(user, 'op_entry', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const { row, stamped, nc } = await writeProductionLog(
      tx,
      {
        jcOpId: input.jcOpId,
        qty: input.qty,
        rejectQty: input.rejectQty ?? 0,
        logDate: input.logDate,
        logTime: input.logTime ?? null,
        shift: input.shift,
        operatorId: input.operatorId ?? null,
        operatorName: input.operatorName ?? null,
        remarks: input.remarks ?? null,
      },
      companyId,
      user,
    );
    return toInsertedOpLog(row, stamped, nc);
  });
}

/**
 * The steps after a QC op_log row is inserted — ONE copy (§20.1), used by
 * submitQcLog and by a manual NC's reject row (nc-register/manual-nc-reject.ts,
 * ADR-346). Order kept exactly as submitQcLog had it: recovery cascade → stock
 * credit (accepted > 0 only) → JC complete up the chain → close the qc_call task
 * once QC Pending is 0. Call after the insert (and after any NC it raised),
 * under the op's row lock.
 */
export async function afterQcLogTx(
  tx: DbTransaction,
  args: {
    jobCardId: string;
    jcOpId: string;
    opSeq: number;
    jcCode: string | undefined;
    acceptedQty: number;
    rejectedQty: number;
    qcLogId: string;
    logDate: string;
    shift: string;
  },
  companyId: string,
  user: AuthContext,
): Promise<void> {
  // Recovery QC cascade (design §4): on a rework/repair child whose LAST op
  // this is, credit the parent NC (cleared += accepted, failed += rejected),
  // re-inject the accepted pieces into the parent route at the origin op,
  // and close the NC once its whole qty is accounted for. Unconditional call:
  // the helper is a no-op for an ordinary job card and for a non-terminal
  // op, and keeping the branch inside it means one place decides what a
  // "recovery QC" is.
  await onRecoveryJobCardQc(
    tx,
    {
      jobCardId: args.jobCardId,
      jcOpId: args.jcOpId,
      acceptedQty: args.acceptedQty,
      rejectedQty: args.rejectedQty,
      qcLogId: args.qcLogId,
      logDate: args.logDate,
      shift: args.shift,
    },
    companyId,
    user,
  );

  // Finished stock must be credited exactly ONCE per piece (ADR-069). On a
  // recovery child the accepted pieces do not stop here: the cascade above
  // has just put them back into the PARENT route at the origin op, and the
  // parent's own terminal QC will credit them when they get there. Crediting
  // them now as well would count every recovered piece twice. The one case
  // where the child IS the last inspection the pieces will ever get is when
  // the origin op is the parent's terminal op — the re-injected op_log row
  // is written directly, not through submitQcLog, so nothing else credits
  // them and the child must. The rule lives in recoveryChildCreditsStock
  // (op-entry/qc-stock-cascade.ts) and is shared with incoming-qc's mirror
  // (mirrorIncomingQcOntoNextQcOp) so the two writers cannot drift.
  const creditsStock = await recoveryChildCreditsStock(tx, companyId, args.jobCardId);

  // T-040f: stock cascade — if this QC log is against the LAST op of the
  // JC AND qty (accepted) > 0, write a store_transactions IN row crediting
  // the JC's item. Mirrors legacy stock-add at HTML L3923-3940. No-op when
  // the op isn't the last or accepted qty is 0.
  if (args.acceptedQty > 0 && args.jcCode && creditsStock) {
    await tryApplyQcStockCascade(
      tx,
      {
        companyId,
        jobCardId: args.jobCardId,
        jcCode: args.jcCode,
        opSeq: args.opSeq,
        acceptedQty: args.acceptedQty,
        txnDate: args.logDate,
      },
      user,
    );
  }

  // Cascade: if this QC log brings the JC to complete (last QC op resolved),
  // close the source SO/JW line + header. Idempotent; no-op for source-less
  // JCs or already-closed lines.
  //
  // Walks the WHOLE ancestor chain (child → parent → grandparent …), not
  // just this JC: a recovery child's re-injected pieces can be the ones
  // that bring ANY ancestor to complete (the recovery cascade above writes
  // the re-inject op_log row on every ancestor's origin op directly, never
  // through this function), so nothing else would run their close checks.
  // Checking only the immediate parent left a grandparent stuck at
  // `complete` with no closed_at (QC-NC audit 2026-09-21, gap 2). For an
  // ordinary JC (no parent) this is exactly one cascade call, as before.
  await cascadeJcCompleteUpChain(tx, args.jobCardId, user);

  // ADR-190 — a task raised against this QC call closes itself once the
  // call has nothing left to inspect. A partial inspection leaves it open.
  const pendRows = (await tx.execute(sql`
    SELECT qc_pending AS "qcPending" FROM public.v_jc_op_status
    WHERE jc_op_id = ${args.jcOpId}::uuid
  `)) as unknown as Array<{ qcPending: number | string | null }>;
  if (Number(pendRows[0]?.qcPending ?? 0) <= 0) {
    await autoCloseLinkedTasks(
      tx,
      {
        companyId,
        refTypes: ['qc_call'],
        refId: args.jcOpId,
        doneLabel: `QC call ${args.jcCode ?? ''} Op #${opSrNo(args.opSeq)} inspected`,
      },
      user,
    );
  }
}

/** Stamp jc_ops.qc_attended_date = the QC date, and backfill qc_call_date when
 * blank (legacy L3909-3913: most recent prior op's complete log date, fallback
 * the QC date). Used by submitQcLog and the manual NC (ADR-346), before the
 * insert, under the op's row lock. */
export async function stampQcDatesTx(
  tx: DbTransaction,
  op: { id: string; jobCardId: string; opSeq: number; qcCallDate: string | null },
  logDate: string,
  user: AuthContext,
): Promise<void> {
  let resolvedCallDate: string = op.qcCallDate ?? logDate;
  if (!op.qcCallDate) {
    const priorRows = await tx.execute(sql`
      SELECT l.log_date::text AS log_date
      FROM public.op_log l
      JOIN public.jc_ops o ON o.id = l.jc_op_id
      WHERE o.job_card_id = ${op.jobCardId}::uuid
        AND o.op_seq < ${op.opSeq}
        AND l.log_type = 'complete'
      ORDER BY l.log_date DESC
      LIMIT 1
    `);
    const priorDate = (priorRows as unknown as Array<{ log_date: string }>)[0]?.log_date;
    if (priorDate) resolvedCallDate = priorDate;
  }

  // Update jc_ops dates. Skip the call-date column when it was already set
  // so we don't churn updated_at on every QC log.
  if (op.qcCallDate) {
    await tx
      .update(jcOps)
      .set({ qcAttendedDate: logDate, updatedBy: user.id })
      .where(eq(jcOps.id, op.id));
  } else {
    await tx
      .update(jcOps)
      .set({
        qcCallDate: resolvedCallDate,
        qcAttendedDate: logDate,
        updatedBy: user.id,
      })
      .where(eq(jcOps.id, op.id));
  }
}

// QC inspection submit (T-040d per ADR-025). Mirrors legacy submitQcLog
// at HTML L3893-3957. Writes log_type='qc' with qty (accepted) + reject_qty
// against a qc-bearing op (op_type='qc' OR qc_required=true).
//
// Side effects (same tx):
//   - jc_ops.qc_attended_date = log_date
//   - jc_ops.qc_call_date backfilled if null (most recent prior op's complete
//     log date, fallback to log_date itself; mirrors legacy L3909-3913)
//   - tryCascadeJcComplete after the insert (closes SO/JW line + header if
//     this QC log brings the JC to v_jc_status.computed_status='complete')
//   - emitActivityLog action='OP_QC' keyed by JC code
//
// NOT done in this slice (deferred follow-ons per ADR-025):
//   - T-040e: auto-create NC on rejectQty > 0
//   - T-040f: last-op stock cascade (items.stock_qty + store_transactions)
//   - QC report file attachment (deferred per ADR-022 — qcDocUploads doc_missing)
export async function submitQcLog(input: SubmitQcLogInput, user: AuthContext): Promise<OpLog> {
  // ADR-232 — the Access Control tick alone decides: `entry` on the QC Call
  // Register form to accept/reject qty.
  await requireFormAccess(user, 'qc_submit', 'entry');
  // A third-party-inspection record carries a second, narrower gate: it must also
  // clear the TPI form's entry right. The QC tier grants tpi_submit by default,
  // so ordinary QC users are unaffected — but this lets an admin switch TPI OFF
  // for one person (tpi_submit entryOff) without touching their normal QC accept/
  // reject. Without it the tpi_submit key existed but nothing ever enforced it.
  if (input.isTpi) {
    await requireFormAccess(user, 'tpi_submit', 'entry');
  }
  const companyId = requireCompany(user);
  // A QC date box is blank and typed like every other one, so it can be
  // mistyped like every other one.
  assertNotFutureDate(input.logDate, 'Inspection Date');
  // ADR-252 — op_log.qc_report_path is later trusted as proof the company owns
  // the file (QC Dossier download), so it must sit in this company's folder.
  assertCompanyStoragePath(input.qcReportPath, companyId);
  const extraReports = input.extraReports ?? [];
  for (const r of extraReports) assertCompanyStoragePath(r.storagePath, companyId);

  return withUserContext(user, async (tx) => {
    // The guards and the op row lock, shared with a hold-only save (ADR-340).
    const op = await openQcOpForEntry(tx, companyId, input.jcOpId, (input.holdQty ?? 0) > 0);

    // ADR-252 — the report this QC step produces (QC Process Master -> Report
    // Type). A mandatory report must be attached before an entry that accepts
    // pieces can save; an optional one saves and shows as missing in the QC
    // Dossier. report_required is stamped on the entry either way. A process
    // op with qc_required has no QC process behind it, so it expects none.
    // 0235 (owner rule 2026-10-31) — a Last Stage Only report (DIR, Final
    // Inspection) is compulsory only on the card's last live op (highest
    // op_seq, the stock-credit rule); a middle stage may save without it.
    const qcReport =
      op.opType === 'qc' ? await loadQcProcessReport(tx, companyId, op.operation) : null;
    if (qcReport?.reportMandatory && !input.qcReportPath?.trim()) {
      // Read AFTER the lock, both sides fresh: a routing edit that committed
      // while we waited may have renumbered this op too (op.opSeq is stale).
      // Only a Last Stage Only report needs the position; skip the read otherwise.
      const lastRows = !qcReport.reportLastStageOnly
        ? []
        : ((await tx.execute(sql`
        SELECT ${isLastLiveOpSql('o')} AS "isLastOp"
        FROM public.jc_ops o
        WHERE o.id = ${input.jcOpId}::uuid
      `)) as unknown as Array<{ isLastOp: boolean | null }>);
      const isLastOp = !qcReport.reportLastStageOnly || lastRows[0]?.isLastOp === true;
      if (qcReportMandatory(op.operation, input.qty, [qcReport], isLastOp)) {
        const name = qcReport.reportTypeName ?? 'QC';
        throw new ValidationError(
          qcReport.reportLastStageOnly
            ? `Attach the ${name} report before submitting — ${name} is mandatory on the last QC stage.`
            : `Attach the ${name} report before submitting — ${name} is a mandatory report.`,
        );
      }
    }

    // Accepted + Deviated + Hold <= QC Pending − open Hold Qty (ADR-340).
    const holdQty = input.holdQty ?? 0;
    if (!Number.isInteger(holdQty)) throw new ValidationError('Hold Qty must be whole pieces.');
    await assertFitsOpQcPending(tx, companyId, input.jcOpId, {
      inspected: input.qty + input.rejectQty,
      newHold: holdQty,
    });
    if (holdQty > 0) {
      const target = { kind: 'jc_op' as const, id: input.jcOpId };
      await placeQcHoldTx(tx, companyId, target, holdQty, input.holdReason, user);
    }

    await stampQcDatesTx(tx, op, input.logDate, user);

    // Insert the QC log.
    const inserted = await tx
      .insert(opLog)
      .values({
        companyId,
        jcOpId: input.jcOpId,
        logNo: nextLogNo(),
        logType: 'qc',
        logDate: input.logDate,
        shift: input.shift,
        qty: input.qty,
        rejectQty: input.rejectQty,
        operatorId: input.operatorId ?? null,
        operatorName: input.operatorName ?? null,
        // 0115 / ADR-149 — the QC user who signed this inspection off. It sits
        // BESIDE operatorId rather than replacing it because operatorId points
        // at the OPERATORS master (shop-floor machinists) and can never hold a
        // login id; until this column existed a QC entry named an inspector in
        // operatorName and linked to nobody. operatorName stays as it was: the
        // snapshot of who signed off on the day, which must not move when a
        // person is later renamed or removed.
        // ADR-185 — every QC log names a USER who answers for it. A path that
        // picks no inspector login (the Op Entry form, TPI) records the
        // logged-in user who entered and submitted the result; the person who
        // physically inspected stays in operator_name (for TPI, tpi_inspector).
        // qc_user_id therefore reads "accountable login", never "inspector".
        qcUserId: input.qcUserId ?? user.id,
        // 0095 — no machine on QC: inspection is not machining, and jc_ops
        // carries the literal 'QC' as a type label, not a machine (ISSUE-010).
        // Time of the inspection, when supplied (was hard-coded null).
        startTime: input.logTime ?? null,
        remarks: input.remarks ?? null,
        isTpi: input.isTpi ?? false,
        tpiInspector: input.tpiInspector ?? null,
        tpiOrganization: input.tpiOrganization ?? null,
        tpiCertNo: input.tpiCertNo ?? null,
        // QC report attachment (migration 0043) — persist the storage path +
        // original file name when the inspector attached a report.
        qcReportPath: input.qcReportPath ?? null,
        qcReportName: input.qcReportName ?? null,
        reportRequired: qcReport !== null,
        createdBy: user.id,
      })
      .returning();
    const row = inserted[0]!;

    // ADR-371 — every report after the first one, each its own report of the entry.
    // Same transaction: the entry and all its reports are saved, or nothing is.
    if (extraReports.length > 0) {
      const category = 'qc-docs' as const;
      const target = await resolveUploadTarget(tx, companyId, {
        ...extraReports[0]!,
        category,
        opLogId: row.id,
      });
      const ids = newReportSlotIds(extraReports.length); // ascending = the order picked
      await tx.insert(qcDocuments).values(
        extraReports.map((r, i) => ({
          ...qcDocumentValues(target, { ...r, category }, companyId, user),
          id: ids[i]!,
          reportSlotId: ids[i]!,
        })),
      );
    }

    // Look up JC code once — used for cascade audit, OP_QC audit detail, and
    // the auto-NC code prefix (T-040e).
    // Rework / repair child fields (docs/QC-NC-HANDLING-DESIGN.md §4) are NOT
    // read here: the recovery cascade, the stock guard and the ancestor close
    // walk each read their own copy (onRecoveryJobCardQc,
    // recoveryChildCreditsStock, cascadeJcCompleteUpChain).
    const jcMeta = await tx
      .select({ code: jobCards.code })
      .from(jobCards)
      .where(eq(jobCards.id, op.jobCardId))
      .limit(1);
    const jcCode = jcMeta[0]?.code;

    // T-040e: auto-create NC when this QC log rejects qty > 0. Mirrors legacy
    // _autoCreateNC at HTML L3946. Same tx — rollback unwinds both.
    //
    // Runs BEFORE the recovery cascade on purpose: on a rework/repair child the
    // rejected pieces stay in rework on this follow-on NC (linked to the parent
    // NC via parent_nc_id — they are booked `failed` upstream only if it is
    // later scrapped), and it must already exist by the time the cascade
    // climbs so the trail reads reject → NC → child JC → reject → NC without
    // a gap.
    // The NC this inspection raised — named on the response (ADR-183 `ncs`),
    // the same way the production-entry path already names its NC.
    let raisedNc: { ncId: string; ncCode: string } | null = null;
    if (input.rejectQty > 0 && jcCode) {
      // WI1 (ADR-164/0095): the auto-NC must name the ACTUAL machine that MADE
      // the rejected pieces, not null. nc.opSeq/operationText still point at the
      // rejecting/QC op (reinjection + migration 0124 key on them) — this only
      // fills machine_code_text. The producing op is:
      //   - a dedicated QC op → the immediately-preceding non-QC op on this JC,
      //   - a process op inspected in place → this op itself.
      // Its actual machine is that op's latest op_log.machine_code_text, which
      // resolveLogMachine stamped at production time. Never the literal 'QC'.
      let producingJcOpId: string | null = op.id;
      if (op.opType === 'qc') {
        const prevRows = await tx
          .select({ id: jcOps.id })
          .from(jcOps)
          .where(
            and(
              eq(jcOps.jobCardId, op.jobCardId),
              eq(jcOps.companyId, companyId),
              isNull(jcOps.deletedAt),
              ne(jcOps.opType, 'qc'),
              lt(jcOps.opSeq, op.opSeq),
            ),
          )
          .orderBy(desc(jcOps.opSeq))
          .limit(1);
        producingJcOpId = prevRows[0]?.id ?? null;
      }
      let producingMachineCodeText: string | null = null;
      // The operator who RAN the producing op — the person responsible for the
      // rejected pieces. Read from the same production op_log row as the machine
      // so the NC names who made them, not the QC inspector (reportedByText).
      let producingOperatorText: string | null = null;
      if (producingJcOpId) {
        const mRows = await tx
          .select({ mct: opLog.machineCodeText, opName: opLog.operatorName })
          .from(opLog)
          .where(
            and(
              eq(opLog.jcOpId, producingJcOpId),
              eq(opLog.companyId, companyId),
              isNotNull(opLog.machineCodeText),
              ne(opLog.machineCodeText, 'QC'),
            ),
          )
          .orderBy(desc(opLog.createdAt))
          .limit(1);
        producingMachineCodeText = mRows[0]?.mct ?? null;
        producingOperatorText = mRows[0]?.opName ?? null;
      }

      raisedNc = await autoCreateNcFromQcReject(
        tx,
        {
          companyId,
          jobCardId: op.jobCardId,
          jcOpId: input.jcOpId,
          jcCode,
          opSeq: op.opSeq,
          operationText: op.operation,
          rejectedQty: input.rejectQty,
          ncDate: input.logDate,
          reportedByText: input.operatorName ?? null,
          remarks: input.remarks ?? null,
          // The inspection row that raised the NC — the traceability link the
          // spec's Flow 4 was missing (design §3, nc_register.qc_log_id).
          qcLogId: row.id,
          // WI1: the ACTUAL producing machine (resolved above).
          machineCodeText: producingMachineCodeText,
          // The operator who ran the producing op (resolved above).
          operatorText: producingOperatorText,
        },
        user,
      );
    }

    await afterQcLogTx(
      tx,
      {
        jobCardId: op.jobCardId,
        jcOpId: input.jcOpId,
        opSeq: op.opSeq,
        jcCode,
        acceptedQty: input.qty,
        rejectedQty: input.rejectQty,
        qcLogId: row.id,
        logDate: input.logDate,
        shift: input.shift,
      },
      companyId,
      user,
    );

    // Audit emit. Single OP_QC action with both qtys in detail (one log can
    // carry both per legacy; splitting into _ACCEPT/_REJECT loses the link).
    if (jcCode) {
      // ADR-197 — QC (in-process, final or TPI) on the Job Card: the inspector
      // who signed off is operatorName (for TPI the third party's inspector).
      const kind = input.isTpi ? 'TPI' : op.opType === 'qc' ? 'QC' : 'In-process QC';
      const inspector = input.isTpi
        ? (input.tpiInspector ?? input.operatorName ?? null)
        : (input.operatorName ?? null);
      const tpiPart = input.isTpi
        ? ` — ${[input.tpiOrganization, input.tpiCertNo ? `cert ${input.tpiCertNo}` : null]
            .filter(Boolean)
            .join(', ')}`
        : '';
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.QC,
          entity: 'JobCard',
          entityId: op.jobCardId,
          refId: jcCode,
          opRef: jcOpRef(op.opSeq, op.operation),
          qty: input.qty,
          operatorName: inspector,
          detail:
            `${jcCode} ${jcOpRef(op.opSeq, op.operation)} — ${kind}: ${input.qty} accepted, ` +
            `${input.rejectQty} deviated (${row.logNo}, ${logWhen(input.logDate, input.logTime)})` +
            (tpiPart === ' — ' ? '' : tpiPart) +
            (raisedNc ? `; ${raisedNc.ncCode} raised` : '') +
            (extraReports.length > 0 ? `; ${extraReports.length + 1} reports attached` : '') +
            (input.remarks?.trim() ? ` — QC Remarks: ${input.remarks.trim()}` : ''),
        },
        companyId,
        user,
      );
    }

    return {
      id: row.id,
      jcOpId: row.jcOpId,
      logNo: row.logNo,
      logType: row.logType,
      logDate: row.logDate,
      shift: row.shift,
      qty: row.qty,
      rejectQty: row.rejectQty,
      operatorId: row.operatorId,
      operatorName: row.operatorName,
      qcUserId: row.qcUserId,
      // Always null on QC entries — see the insert above.
      machineId: row.machineId,
      machineCode: null,
      machineCodeText: row.machineCodeText,
      // A QC op has no planned machine either (ADR-164 / ISSUE-010).
      plannedMachineCode: null,
      startTime: row.startTime,
      remarks: row.remarks,
      timingEditedAt: null, // just inserted
      createdAt:
        row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
      createdBy: row.createdBy,
      // A freshly raised NC is always pending and on its own (see toInsertedOpLog).
      ncs: raisedNc ? [{ id: raisedNc.ncId, code: raisedNc.ncCode, status: 'pending' }] : [],
    } as OpLog;
  });
}

// Correct WHEN an entry happened. Never WHAT it recorded (ADR-127, 0097).
//
// op_log stays append-only in every sense that matters: qty, reject_qty,
// log_type, machine and operator are untouchable, so v_op_machine_output,
// v_jc_op_status and the Daily Report cannot be moved by an edit. Only the two
// timestamp columns open, and the DB trigger op_log_timing_only_update — not
// this function — is what guarantees that. Before 0097 a mistyped date was
// uncorrectable by any route: there was no UPDATE policy, and the reversing
// entry ADR-011 #4 points to is itself blocked by check op_log_qty_nonneg.
//
// A 'start' marker also owns the open running session's clock, so the session
// is moved with it — otherwise the Live Operations board would keep showing the
// wrong start time after the marker was corrected.
// ADR-130 puts a queue in front of this: an operator's edit becomes a request
// and NOTHING moves until a manager approves. Approving calls straight back
// into applyTimingChange below, so the write itself is identical either way.

type TimingTargetRow = {
  id: string;
  jcOpId: string;
  logNo: string;
  logType: OpLog['logType'];
  logDate: string;
  startTime: string | null;
  qty: number;
};

/** Job Card id + code and the op's seq + name, for a production log row. */
async function loadOpAuditMeta(
  tx: DbTransaction,
  jcOpId: string,
): Promise<{ jobCardId: string; code: string; opSeq: number; operation: string | null } | null> {
  const rows = await tx
    .select({
      jobCardId: jcOps.jobCardId,
      code: jobCards.code,
      opSeq: jcOps.opSeq,
      operation: jcOps.operation,
    })
    .from(jcOps)
    .innerJoin(jobCards, eq(jobCards.id, jcOps.jobCardId))
    .where(eq(jcOps.id, jcOpId))
    .limit(1);
  return rows[0] ?? null;
}

const TIMING_FIELDS = [
  { key: 'logDate', label: 'Log Date' },
  { key: 'logTime', label: 'Log Time' },
] as const;

/** old → new of an entry's Log Date / Log Time, only the parts that moved. */
function timingChanges(
  prevDate: string,
  prevTime: string | null,
  nextDate: string,
  nextTime: string | null,
): ActivityChange[] {
  return diffFields(
    { logDate: prevDate, logTime: prevTime ? prevTime.slice(0, 5) : null },
    { logDate: nextDate, logTime: nextTime ? nextTime.slice(0, 5) : null },
    TIMING_FIELDS,
  );
}

async function loadTimingTarget(
  tx: DbTransaction,
  opLogId: string,
  companyId: string,
): Promise<TimingTargetRow> {
  const rows = await tx
    .select({
      id: opLog.id,
      jcOpId: opLog.jcOpId,
      logNo: opLog.logNo,
      logType: opLog.logType,
      logDate: opLog.logDate,
      startTime: opLog.startTime,
      qty: opLog.qty,
    })
    .from(opLog)
    .where(and(eq(opLog.id, opLogId), eq(opLog.companyId, companyId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Op log entry not found');
  return row;
}

// The actual write. Only ever reached by someone entitled to make the change
// stick: an approver editing directly, an approver accepting a request, or
// anyone when the approval flag is off.
async function applyTimingChange(
  tx: DbTransaction,
  row: TimingTargetRow,
  nextDate: string,
  nextTime: string | null,
  companyId: string,
  user: AuthContext,
  log: boolean,
): Promise<OpLog> {
  await tx
    .update(opLog)
    .set({ logDate: nextDate, startTime: nextTime, timingEditedBy: user.id })
    .where(and(eq(opLog.id, row.id), eq(opLog.companyId, companyId)));

  // Keep the live session's clock in step with the marker that opened it.
  if (row.logType === 'start') {
    await tx
      .update(runningOps)
      .set({
        startDate: nextDate,
        ...(nextTime ? { startTime: nextTime } : {}),
        updatedBy: user.id,
      })
      .where(
        and(
          eq(runningOps.companyId, companyId),
          eq(runningOps.jcOpId, row.jcOpId),
          eq(runningOps.status, 'running'),
        ),
      );
  }

  // ADR-197 — a direct correction is an EDIT with the old → new time. An
  // approved request is logged ONCE, as the APPROVE row decideOpLogTimeChange
  // writes (requested by + approved by + old → new), so `log` is false there.
  if (log) {
    const meta = await loadOpAuditMeta(tx, row.jcOpId);
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'JobCard',
        entityId: meta?.jobCardId ?? null,
        refId: meta?.code ?? row.logNo,
        opRef: meta ? jcOpRef(meta.opSeq, meta.operation) : null,
        changes: timingChanges(row.logDate, row.startTime, nextDate, nextTime),
        detail:
          `${meta?.code ?? ''} — ${labelOf(OP_LOG_TYPE_LABEL, row.logType)} entry ${row.logNo} time ` +
          `changed ${logWhen(row.logDate, row.startTime)} → ${logWhen(nextDate, nextTime)} (qty ${row.qty} unchanged)`,
      },
      companyId,
      user,
    );
  }

  const updated = await selectOpLogById(tx, row.id, companyId);
  if (!updated) throw new NotFoundError('Op log entry not found');
  return updated;
}

/** Is the op-entry edit approval gate switched on for this company? Reads the
 *  single approval_config row; a company with no row yet takes the schema
 *  default (on), matching APPROVAL_CONFIG_DEFAULTS. */
async function isEditApprovalOn(tx: DbTransaction, companyId: string): Promise<boolean> {
  const rows = await tx
    .select({ flag: approvalConfig.opEntryEditApproval })
    .from(approvalConfig)
    .where(and(eq(approvalConfig.companyId, companyId), isNull(approvalConfig.deletedAt)))
    .limit(1);
  return rows[0]?.flag ?? true;
}

export async function updateOpLogTiming(
  input: UpdateOpLogTimingInput,
  user: AuthContext,
): Promise<UpdateOpLogTimingResult> {
  // Access is read now, outside the transaction below (see primeAccess).
  await primeAccess(user);
  const companyId = requireCompany(user);
  // The fourth way a date reaches op_log. Guarding the three entry paths and
  // leaving the correction path open would only move the hole -- a retime can
  // put a row in the future just as easily as an original entry can.
  assertNotFutureDate(input.logDate, 'Log Date');

  return withUserContext(user, async (tx) => {
    const row = await loadTimingTarget(tx, input.id, companyId);

    // Who may correct an entry = whoever holds `edit` on the page that records
    // that kind of entry (ADR-232): QC rows are QC Call Register's, production
    // rows are Op Entry's.
    const timingForm = row.logType === 'qc' ? 'qc_submit' : 'op_entry';
    await requireFormAccess(user, timingForm, 'edit');

    const nextTime =
      input.logTime === undefined ? row.startTime : input.logTime === null ? null : input.logTime;
    if (input.logDate === row.logDate && nextTime === row.startTime) {
      const unchanged = await selectOpLogById(tx, input.id, companyId);
      return { applied: true, opLog: unchanged!, request: null };
    }

    // Someone holding `approve` on that page is the approver, so their own edit
    // applies immediately — asking them to approve themselves is a round trip
    // with no reviewer. The gate being off makes anyone's edit apply too.
    const isApprover = await hasFormAccess(user, timingForm, 'approve');
    if (isApprover || !(await isEditApprovalOn(tx, companyId))) {
      const updated = await applyTimingChange(
        tx,
        row,
        input.logDate,
        nextTime,
        companyId,
        user,
        true,
      );
      // ADR-130 (Option B): a direct edit skips the queue, but we still record
      // it as an already-approved change so Approvals → Approved holds EVERY
      // time correction — not only the operator requests that had to wait.
      // decided_by = the editor: an approver approving their own change, or an
      // auto-apply when the gate is off. The partial unique index guards only
      // 'pending' rows, so an approved row never conflicts.
      await tx.insert(opLogTimeChangeRequests).values({
        companyId,
        opLogId: row.id,
        jcOpId: row.jcOpId,
        prevLogDate: row.logDate,
        prevStartTime: row.startTime,
        requestedLogDate: input.logDate,
        requestedStartTime: nextTime,
        reason: input.reason?.trim() || null,
        status: 'approved',
        requestedBy: user.id,
        decidedBy: user.id,
        decidedAt: new Date(),
        createdBy: user.id,
        updatedBy: user.id,
      });
      return { applied: true, opLog: updated, request: null };
    }

    // Gate is on and the requester cannot approve: queue it. The op_log row is
    // deliberately not touched — the entry, the JC feed and every report keep
    // reading the ORIGINAL values until a manager decides.
    let requestId: string;
    try {
      const inserted = await tx
        .insert(opLogTimeChangeRequests)
        .values({
          companyId,
          opLogId: row.id,
          jcOpId: row.jcOpId,
          prevLogDate: row.logDate,
          prevStartTime: row.startTime,
          requestedLogDate: input.logDate,
          requestedStartTime: nextTime,
          reason: input.reason?.trim() || null,
          status: 'pending',
          requestedBy: user.id,
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: opLogTimeChangeRequests.id });
      requestId = inserted[0]!.id;
    } catch (e) {
      // Partial unique index op_log_time_change_pending_uq.
      if ((e as { code?: string }).code === '23505') {
        throw new ConflictError(
          'This entry already has a change waiting for approval. Ask a manager to decide it first.',
        );
      }
      throw e;
    }

    const jc = await loadOpAuditMeta(tx, row.jcOpId);
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Request,
        entity: 'JobCard',
        entityId: jc?.jobCardId ?? null,
        refId: jc?.code ?? row.logNo,
        opRef: jc ? jcOpRef(jc.opSeq, jc.operation) : null,
        changes: timingChanges(row.logDate, row.startTime, input.logDate, nextTime),
        reason: input.reason?.trim() || null,
        detail:
          `${jc?.code ?? ''} — time change asked for on entry ${row.logNo}: ` +
          `${logWhen(row.logDate, row.startTime)} → ${logWhen(input.logDate, nextTime)} (entry unchanged until approved)`,
      },
      companyId,
      user,
    );

    const [request] = await selectTimeChangeRequests(tx, companyId, { id: requestId, limit: 1 });
    const unchanged = await selectOpLogById(tx, input.id, companyId);
    return { applied: false, opLog: unchanged!, request: request ?? null };
  });
}

// ─── Timing-change approvals (ADR-130) ─────────────────────────────────────

// The request's joins — shared by the list and the paged screen's COUNT, so
// `total` is counted over exactly the rows the page can show.
export const TIME_CHANGE_FROM: SQL = sql`
    FROM public.op_log_time_change_requests r
    JOIN public.op_log l ON l.id = r.op_log_id
    JOIN public.jc_ops o ON o.id = r.jc_op_id AND o.deleted_at IS NULL
    JOIN public.job_cards jc ON jc.id = o.job_card_id
    -- The m alias is still read by the machineCode column above. It was briefly
    -- lost when the item joins were added on this line, which made every call
    -- raise "missing FROM-clause entry for table m" -- invisible to typecheck
    -- and lint, because this query is a template string. Do not remove it
    -- without also removing COALESCE(m.code, ...) from the SELECT.
    -- (No backticks in comments inside a template literal: one ends the string.)
    LEFT JOIN public.machines m ON m.id = l.machine_id AND m.deleted_at IS NULL
    -- No deleted_at filter on items on purpose: a retired item master row still
    -- named the part this entry was logged against, and blanking it would leave
    -- the approver with a bare job number.
    LEFT JOIN public.items i ON i.id = jc.item_id
    LEFT JOIN public.sales_order_lines sol ON sol.id = jc.source_so_line_id
    LEFT JOIN public.job_work_order_lines rev_jwl ON rev_jwl.id = jc.source_jw_line_id
    -- ADR-261 lead columns: the order behind the card (SO, else JWSO).
    LEFT JOIN public.sales_orders tc_so ON tc_so.id = sol.sales_order_id AND tc_so.deleted_at IS NULL
    LEFT JOIN public.job_work_orders tc_jw ON tc_jw.id = rev_jwl.job_work_order_id AND tc_jw.deleted_at IS NULL
    LEFT JOIN public.users ru ON ru.id = r.requested_by
    LEFT JOIN public.users du ON du.id = r.decided_by`;

// One projection for both the inbox and the ⏳ marker in the log history, so
// the two can never describe the same request differently. Everything except
// the request's own columns is joined live — nothing about the entry is
// duplicated onto the request beyond the prev_* snapshot, which exists to make
// a stale request visible.
export async function selectTimeChangeRequests(
  tx: DbTransaction,
  companyId: string,
  filter: {
    id?: string;
    status?: OpLogChangeStatus;
    jcOpId?: string;
    limit: number;
    /** Paged screen (ADR-201): extra `AND …` filters, order and offset. */
    where?: SQL;
    orderBy?: SQL;
    offset?: number;
  },
): Promise<OpLogTimeChangeRequest[]> {
  const result = await tx.execute(sql`
    SELECT
      r.id                              AS "id",
      r.op_log_id                       AS "opLogId",
      r.jc_op_id                        AS "jcOpId",
      jc.code                           AS "jobCardCode",
      jc.id::text                       AS "jobCardId",
      to_char(jc.jc_date, 'YYYY-MM-DD') AS "jcDate",
      o.op_seq                          AS "opSeq",
      o.operation                       AS "operation",
      l.log_type::text                  AS "logType",
      -- WHAT was being made. A job-card number says WHICH JOB, not WHICH PART,
      -- and an approver retiming an entry has to be able to see the part. Both
      -- joins are LEFT: a correction request must never vanish from the inbox
      -- because an item or an SO line could not be resolved.
      i.code                            AS "itemCode",
      -- The CUSTOMER'S drawing revision, read live off the SO line the card was
      -- raised against. Null on a JW-sourced or standalone card, which then
      -- shows the bare code. NEVER items.revision — that column is about the
      -- item master and would print a plausible-looking lie in its place.
      COALESCE(${drawingRevOf(sql`jc.item_revision_id`)}, sol.revision::text, rev_jwl.revision::text) AS "itemRevision",
      -- POL = the line number printed on the CUSTOMER's own purchase order, off
      -- the same SO line as the revision above, else the Job Work SO line's
      -- POL for a JW-sourced card (ADR-236).
      ${polSql('sol', 'rev_jwl')} AS "clientPoLineNo",
      i.name                            AS "itemName",
      COALESCE(tc_so.code, tc_jw.code)  AS "soCode",
      tc_so.internal_so_no              AS "soInternalNo",
      COALESCE(m.code, l.machine_code_text) AS "machineCode",
      l.qty                             AS "qty",
      l.reject_qty                      AS "rejectQty",
      r.prev_log_date::text             AS "prevLogDate",
      r.prev_start_time::text           AS "prevStartTime",
      r.requested_log_date::text        AS "requestedLogDate",
      r.requested_start_time::text      AS "requestedStartTime",
      r.reason                          AS "reason",
      r.status::text                    AS "status",
      r.requested_by                    AS "requestedBy",
      COALESCE(ru.full_name, ru.email)  AS "requestedByName",
      r.requested_at                    AS "requestedAt",
      r.decided_by                      AS "decidedBy",
      COALESCE(du.full_name, du.email)  AS "decidedByName",
      r.decided_at                      AS "decidedAt",
      r.decision_reason                 AS "decisionReason",
      (l.log_date IS DISTINCT FROM r.prev_log_date
        OR l.start_time IS DISTINCT FROM r.prev_start_time) AS "isStale"
    ${TIME_CHANGE_FROM}
    WHERE r.company_id = ${companyId}::uuid
      AND r.deleted_at IS NULL
      ${filter.id ? sql`AND r.id = ${filter.id}::uuid` : sql``}
      ${filter.status ? sql`AND r.status = ${filter.status}::public.op_log_change_status` : sql``}
      ${filter.jcOpId ? sql`AND r.jc_op_id = ${filter.jcOpId}::uuid` : sql``}
      ${filter.where ?? sql``}
    ORDER BY ${filter.orderBy ?? sql`r.requested_at ASC`}
    LIMIT ${filter.limit}${filter.offset ? sql` OFFSET ${filter.offset}` : sql``}
  `);
  return (result as unknown as Array<Record<string, unknown>>).map((r) => ({
    ...r,
    opSeq: Number(r['opSeq']),
    // Named one by one rather than left to the spread above: the return is a
    // double cast, which TypeScript does not check for missing properties, so a
    // typo'd alias would silently ship an item-less approval card.
    itemCode: (r['itemCode'] as string | null) ?? null,
    itemRevision: (r['itemRevision'] as string | null) ?? null,
    clientPoLineNo: (r['clientPoLineNo'] as string | null) ?? null,
    itemName: (r['itemName'] as string | null) ?? null,
    jcDate: (r['jcDate'] as string | null) ?? null,
    soCode: (r['soCode'] as string | null) ?? null,
    soInternalNo: (r['soInternalNo'] as string | null) ?? null,
    qty: Number(r['qty'] ?? 0),
    rejectQty: Number(r['rejectQty'] ?? 0),
    prevStartTime: r['prevStartTime'] ? String(r['prevStartTime']).slice(0, 8) : null,
    requestedStartTime: r['requestedStartTime']
      ? String(r['requestedStartTime']).slice(0, 8)
      : null,
    requestedAt: asIso(r['requestedAt'] as Date | string | null)!,
    decidedAt: asIso(r['decidedAt'] as Date | string | null),
    isStale: Boolean(r['isStale']),
  })) as unknown as OpLogTimeChangeRequest[];
}

export async function listOpLogTimeChangeRequests(
  input: ListOpLogTimeChangeRequestsQuery,
  user: AuthContext,
): Promise<OpLogTimeChangeRequest[]> {
  const companyId = requireCompany(user);
  return withUserContext(user, (tx) =>
    selectTimeChangeRequests(tx, companyId, {
      ...(input.status ? { status: input.status } : {}),
      ...(input.jcOpId ? { jcOpId: input.jcOpId } : {}),
      limit: input.limit,
    }),
  );
}

// Approve = perform the change the requester asked for. Reject = perform
// nothing and say why. Either way the request leaves 'pending', which frees the
// partial unique index so a fresh correction can be asked for.
export async function decideOpLogTimeChange(
  input: DecideOpLogTimeChangeInput,
  user: AuthContext,
): Promise<OpLogTimeChangeRequest> {
  // Access is read now, outside the transaction below (see primeAccess).
  await primeAccess(user);
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    // Lock-then-check (lib/row-lock.ts): two managers deciding the same
    // request at once used to both read 'pending' — one approve could apply
    // the time change while a reject landed on top. The request row is read
    // FOR UPDATE, so the second decision waits, re-reads the decided row and
    // is refused by the status check below.
    const rows = await tx
      .select()
      .from(opLogTimeChangeRequests)
      .where(
        and(
          eq(opLogTimeChangeRequests.id, input.id),
          eq(opLogTimeChangeRequests.companyId, companyId),
          isNull(opLogTimeChangeRequests.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    const req = rows[0];
    if (!req) throw new NotFoundError('Change request not found');
    // ADR-232 (owner D7) — deciding is `approve` on the page that records that
    // kind of entry: QC rows → QC Call Register, production rows → Op Entry.
    // The log row is read after the request lock so its type is known. A log
    // row that no longer exists (reversed) has no type — either page's
    // approver may still clear the request.
    const [logRow] = await tx
      .select({ logType: opLog.logType })
      .from(opLog)
      .where(and(eq(opLog.id, req.opLogId), eq(opLog.companyId, companyId)))
      .limit(1);
    if (logRow) {
      await requireFormAccess(user, logRow.logType === 'qc' ? 'qc_submit' : 'op_entry', 'approve');
    } else {
      await requireAnyFormAccess(user, [
        ['op_entry', 'approve'],
        ['qc_submit', 'approve'],
      ]);
    }
    if (req.status !== 'pending') {
      // 409 like the guarded-write backstop below: another decision got there first.
      throw new ConflictError(
        `This time change request was already ${codeLabel(req.status)} by someone else — reload the page.`,
      );
    }
    // ADR-197 — REJECT is a reason-required action. The shared input keeps
    // decisionReason optional (frozen contract); both screens already ask for it.
    if (input.decision === 'reject' && !input.decisionReason?.trim()) {
      throw new ValidationError('Give a reason for rejecting this time change.');
    }

    if (input.decision === 'approve') {
      const target = await loadTimingTarget(tx, req.opLogId, companyId);
      await applyTimingChange(
        tx,
        target,
        req.requestedLogDate,
        req.requestedStartTime,
        companyId,
        user,
        false,
      );
    }

    // Guarded write: only a still-pending request moves. 0 rows = someone
    // else decided it first; throwing rolls back the time change applied above
    // (same transaction), so a lost race never leaves the log edited.
    const decidedRows = await tx
      .update(opLogTimeChangeRequests)
      .set({
        status: input.decision === 'approve' ? 'approved' : 'rejected',
        decidedBy: user.id,
        decidedAt: new Date(),
        decisionReason: input.decisionReason?.trim() || null,
        updatedBy: user.id,
      })
      .where(
        and(eq(opLogTimeChangeRequests.id, req.id), eq(opLogTimeChangeRequests.status, 'pending')),
      )
      .returning({ id: opLogTimeChangeRequests.id });
    if (decidedRows.length === 0) throw changedByOtherError('This time change request');

    // ADR-197 — APPROVE / REJECT on the Job Card: the approver is the user on
    // the row, the requester is named in the detail, old → new in `changes`.
    const jc = await loadOpAuditMeta(tx, req.jcOpId);
    const reqRows = await tx
      .select({ name: sql<string | null>`COALESCE(${users.fullName}, ${users.email})` })
      .from(users)
      .where(eq(users.id, req.requestedBy))
      .limit(1);
    const requestedByName = reqRows[0]?.name ?? 'unknown user';
    const approved = input.decision === 'approve';
    await emitActivityLog(
      tx,
      {
        action: approved ? ActivityAction.Approve : ActivityAction.Reject,
        entity: 'JobCard',
        entityId: jc?.jobCardId ?? null,
        refId: jc?.code ?? req.id,
        opRef: jc ? jcOpRef(jc.opSeq, jc.operation) : null,
        changes: timingChanges(
          req.prevLogDate,
          req.prevStartTime,
          req.requestedLogDate,
          req.requestedStartTime,
        ),
        reason: input.decisionReason?.trim() || null,
        detail:
          `${jc?.code ?? ''} — time change requested by ${requestedByName} ` +
          `${approved ? 'approved' : 'rejected'}: ` +
          `${logWhen(req.prevLogDate, req.prevStartTime)} → ${logWhen(req.requestedLogDate, req.requestedStartTime)}`,
      },
      companyId,
      user,
    );

    const [decided] = await selectTimeChangeRequests(tx, companyId, { id: req.id, limit: 1 });
    if (!decided) throw new NotFoundError('Change request not found');
    return decided;
  });
}

export async function startOp(input: StartOpInput, user: AuthContext): Promise<RunningOp> {
  // ADR-232 — the Access Control tick alone decides. Starting a machine
  // session records shop-floor work → `entry` on Op Entry.
  await requireFormAccess(user, 'op_entry', 'entry');
  const companyId = requireCompany(user);
  assertNotFutureDate(input.startDate, 'Start Date');

  return withUserContext(user, async (tx) => {
    const op = await loadJcOp(tx, input.jcOpId, companyId);
    // ADR-182 — a short-closed order's Job Card cannot be started either.
    await assertProductionOrderNotShortClosed(tx, op.jobCardId);
    if (op.opType === 'outsource') {
      throw new ValidationError(
        'Cannot start an OSP operation here. Raise the PR from the Job Card.',
      );
    }
    // ADR-235 — lock the op (live only) before the availability read, as the
    // log paths do: a Job Card cancel locks jc_ops first, so a start racing
    // it either waits and finds the op gone, or commits first and the
    // cancel's blocker re-check sees the running session.
    await lockLiveJcOp(tx, input.jcOpId);
    await assertJobCardNotPendingCancel(tx, op.jobCardId); // ADR-235
    await assertJcOpWorkable(tx, companyId, input.jcOpId); // ADR-291 hold / Rev not released
    const snapshot = await loadAvailability(tx, input.jcOpId);
    if (snapshot.available <= 0) {
      throw new ValidationError(
        'Nothing Available on this operation — finish the previous op first.',
      );
    }
    // Client-material gate: the first op of a JWSO Job Card can only start once
    // client material has been ISSUED to it (ADR-103) — zero issued means the
    // operator cannot even start a session, not just cannot log a qty. Older
    // job cards keep the received-based rule (ADR-096/097).
    const cap = await loadMaterialCap(tx, op, companyId);
    if (cap) {
      const allowed = Math.max(0, snapshot.available - cap.shortfall);
      if (allowed <= 0) {
        throw new ValidationError(
          cap.issuedBased
            ? cap.received === 0
              ? `Cannot start — no customer material has been issued to this JC. ` +
                `Issue material from Party Material Issue first (JWSO ${cap.jwCode}).`
              : `Cannot start — all ${cap.received} issued piece(s) are already accounted for. ` +
                `Issue more customer material to continue (JWSO ${cap.jwCode}).`
            : `No customer material available to start. Accepted ${cap.received} of ${cap.orderQty} ` +
                `for this part (JWSO ${cap.jwCode}). Record a Party GRN and its Incoming QC first.`,
        );
      }
    }

    // Planned vs actual. jc_ops.machine_id is the PLAN — where the remaining
    // qty is routed — and this call never rewrites it. The session opens on
    // the ACTUAL machine the operator picked in the popup (defaulted to the
    // plan there), and every op_log row the session produces is stamped with
    // it (0095 / resolveLogMachine). A process op must name one: a session
    // with machine_id NULL escapes the one-running-per-machine index, so two
    // jobs could "run" on the same unnamed machine. QC ops carry no machine
    // (ISSUE-010) and must not be handed one.
    let actualMachineId: string | null = null;
    let machineCode: string | null = null;
    if (op.opType === 'qc') {
      if (input.machineId) {
        throw new ValidationError('A QC operation has no machine — start it without one');
      }
    } else {
      if (!input.machineId) {
        throw new ValidationError('Please select the Actual Machine.');
      }
      const m = await tx
        .select({ id: machines.id, code: machines.code })
        .from(machines)
        .where(
          and(
            eq(machines.id, input.machineId),
            eq(machines.companyId, companyId),
            isNull(machines.deletedAt),
          ),
        )
        .limit(1);
      if (!m[0]) throw new NotFoundError('Machine not found');
      actualMachineId = m[0].id;
      machineCode = m[0].code;
    }
    // The planned machine's code, only for the audit line when it differs.
    let plannedCode: string | null =
      op.machineCodeText && op.machineCodeText !== 'QC' ? op.machineCodeText : null;
    if (op.machineId) {
      const pm = await tx
        .select({ code: machines.code })
        .from(machines)
        .where(eq(machines.id, op.machineId))
        .limit(1);
      plannedCode = pm[0]?.code ?? plannedCode;
    }

    let inserted;
    try {
      inserted = await tx
        .insert(runningOps)
        .values({
          companyId,
          jcOpId: input.jcOpId,
          machineId: actualMachineId,
          isOsp: false,
          operatorId: input.operatorId ?? null,
          operatorName: input.operatorName ?? null,
          startDate: input.startDate,
          startTime: input.startTime,
          shift: input.shift,
          status: 'running',
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning();
    } catch (e) {
      // Both partial unique indexes (one running per op; one running per
      // non-OSP machine) raise unique_violation = SQLSTATE 23505.
      if ((e as { code?: string }).code === '23505') {
        throw new ConflictError(
          'Cannot start: this operation is running or the machine is busy. Stop Operation first.',
        );
      }
      throw e;
    }

    // Also append a 'start' marker to op_log for history (qty=0). It carries the
    // same ACTUAL machine as the session it opens (0095), so the marker and the
    // completion logs that follow it read as one continuous run on one machine.
    await tx.insert(opLog).values({
      companyId,
      jcOpId: input.jcOpId,
      logNo: nextLogNo(),
      logType: 'start',
      logDate: input.startDate,
      shift: input.shift,
      qty: 0,
      rejectQty: 0,
      operatorId: input.operatorId ?? null,
      operatorName: input.operatorName ?? null,
      machineId: actualMachineId,
      machineCodeText: machineCode,
      startTime: input.startTime,
      remarks: input.remarks ?? null,
      createdBy: user.id,
    });

    const row = inserted[0]!;
    // Resolve the job card and what is being made, for the response shape. The
    // id, item and drawing revision are carried here as well as the code so the
    // object this returns is a complete RunningOp: the Live Operations board
    // renders the started session straight from it and would otherwise show a
    // JC it cannot link and a part it cannot name until the next refetch.
    const jc = await tx
      .select({
        jobCardId: jcOps.jobCardId,
        code: jobCards.code,
        opSeq: jcOps.opSeq,
        operation: jcOps.operation,
        itemCode: items.code,
        itemName: items.name,
        // The CUSTOMER's drawing revision off the SO line the card was raised
        // against — or the JW line for a JWSO-sourced card (ADR-177) — never
        // items.revision, a different column about the item master.
        // Left-joined, so a standalone card is null here and shows the bare
        // code. ::text because a database without migration 0119 still holds
        // an integer in this column.
        itemRevision: sql<
          string | null
        >`COALESCE(${drawingRevOf(jobCards.itemRevisionId)}, ${salesOrderLines.revision}::text, ${jobWorkOrderLines.revision}::text)`,
        // POL — the line number printed on the CUSTOMER's own purchase order,
        // off the same already-joined SO line, else the JW line (ADR-236).
        clientPoLineNo: polOf(salesOrderLines.clientPoLineNo, jobWorkOrderLines.clientPoLineNo),
      })
      .from(jcOps)
      .innerJoin(jobCards, eq(jobCards.id, jcOps.jobCardId))
      .leftJoin(items, eq(items.id, jobCards.itemId))
      .leftJoin(
        salesOrderLines,
        and(eq(salesOrderLines.id, jobCards.sourceSoLineId), isNull(salesOrderLines.deletedAt)),
      )
      .leftJoin(
        jobWorkOrderLines,
        and(eq(jobWorkOrderLines.id, jobCards.sourceJwLineId), isNull(jobWorkOrderLines.deletedAt)),
      )
      .where(eq(jcOps.id, input.jcOpId))
      .limit(1);
    const meta = jc[0]!;

    // Audit: OP_START (legacy line 5532). Names the ACTUAL machine, and the
    // planned one beside it when the operator ran the op somewhere else, so
    // the trail shows the deviation without anyone comparing two screens.
    // ADR-197 — START on the Job Card: logged-in user + operator + machine.
    const deviation =
      machineCode && plannedCode && plannedCode !== machineCode ? ` (planned ${plannedCode})` : '';
    const machinePart = machineCode ? ` on ${machineCode}${deviation}` : '';
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Start,
        entity: 'JobCard',
        entityId: meta.jobCardId,
        refId: meta.code,
        opRef: jcOpRef(meta.opSeq, meta.operation),
        operatorName: input.operatorName ?? null,
        detail:
          `${meta.code} ${jcOpRef(meta.opSeq, meta.operation)} — started${machinePart} ` +
          `(${logWhen(input.startDate, input.startTime)})`,
      },
      companyId,
      user,
    );

    return {
      id: row.id,
      jcOpId: row.jcOpId,
      jobCardId: meta.jobCardId,
      jobCardCode: meta.code,
      itemCode: meta.itemCode,
      itemRevision: meta.itemRevision,
      clientPoLineNo: meta.clientPoLineNo,
      itemName: meta.itemName,
      opSeq: meta.opSeq,
      operation: meta.operation,
      machineId: row.machineId,
      machineCode,
      // The PLAN beside the ACTUAL above (ADR-164), as resolved for the audit line.
      plannedMachineCode: plannedCode,
      isOsp: row.isOsp,
      operatorId: row.operatorId,
      operatorName: row.operatorName,
      startDate: row.startDate,
      startTime: row.startTime,
      shift: row.shift,
      status: row.status,
      endedAt: row.endedAt instanceof Date ? row.endedAt.toISOString() : null,
      // The cap the Stop box will show. Read before the insert above, which
      // only adds a qty=0 'start' marker and so cannot have moved it.
      availableQty: snapshot.available,
    } as RunningOp;
  });
}

// OSP auto-PR generation (ADR-039). Allowed to anyone whose Access Control
// grants Purchase Requests ENTRY (pr_create entry) — the same right that lets
// them raise a PR from the PR form; JC Operations "Raise PR" calls this path.
// ADR-232 (owner D10): managers no longer skip the tick.
// Delegates to generateOspPrForOp inside a single transaction so the PR,
// optional PO, op link, and audit rows all commit or roll back together.
export async function generateOspPr(
  input: GenerateOspPrInput,
  user: AuthContext,
): Promise<GenerateOspPrResult> {
  await requireFormAccess(user, 'pr_create', 'entry');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    // ADR-182 — this route commits MONEY to an outside vendor (a jw_osp
    // purchase request and, with autoPo, a live purchase order) and stamps the
    // op. None of it may happen on a short-closed order. First statement in the
    // transaction, before the cascade reads anything.
    await assertProductionOrderNotShortClosedForOp(tx, input.jcOpId);
    return generateOspPrForOp(tx, input.jcOpId, companyId, user);
  });
}

// Stop a running session — and, when the operator typed a quantity, record the
// production in the SAME transaction (ADR: one Stop, one truth).
//
// Before this, Stop only flipped a status. The operation's Done stayed 0 and
// the next operation never became workable unless the operator remembered to
// go to Op Entry separately — of 8 sessions ended through the Live board, 4
// had no completion logged against the operation at all.
//
// Two shapes, one endpoint:
//   * nothing made (a breakdown) -> send no body, or qty 0. The session ends
//     exactly as it always did, one click, no op_log row.
//   * a batch finished -> send qty (+ rejects). `writeProductionLog` writes the
//     identical op_log row POST /op-entry/op-log writes, under the identical
//     guards, and the session ends in the same transaction — so the pieces can
//     never be counted while the board still shows the machine running, nor
//     the reverse.
//
// Date, time, shift and operator are ASKED FOR, not inherited from the session.
// They used to be read off the running_ops row on the grounds that re-asking
// invites mistyping. It also quietly asserts things that are often untrue: a
// session started on the night shift by one operator can be stopped the next
// morning by another, and the entry carried the wrong date, the wrong shift and
// the wrong name -- silently, with nothing in the record to show it. The
// operator states the facts of THIS entry, the same way Log asks for them.
export async function stopOp(
  runningOpId: string,
  input: StopOpInput,
  user: AuthContext,
): Promise<RunningOp> {
  // ADR-232 — the Access Control tick alone decides. Stopping a session
  // commits the produced qty to op_log → `entry` on Op Entry.
  await requireFormAccess(user, 'op_entry', 'entry');
  const companyId = requireCompany(user);
  const qty = input.qty;
  const rejectQty = input.rejectQty;

  return withUserContext(user, async (tx) => {
    // Two Stops on the same session (two tabs, a double-click, two operators)
    // used to both read 'running' and both write a production entry — the
    // pieces counted twice. Lock-then-check (lib/row-lock.ts): the session row
    // is read FOR UPDATE, so the second Stop waits, re-reads the committed
    // 'stopped' row and is refused below.
    //
    // Lock order matches writeProductionLog / the Op Entry log path, which take
    // jc_ops FIRST and then touch running_ops: read the session unlocked only
    // to learn its op, lock that jc_ops row, then lock the session row.
    const peek = await tx
      .select({ jcOpId: runningOps.jcOpId })
      .from(runningOps)
      .where(and(eq(runningOps.id, runningOpId), eq(runningOps.companyId, companyId)))
      .limit(1);
    if (!peek[0]) throw new NotFoundError('Running operation not found. Refresh the page.');
    await tx.execute(
      sql`SELECT 1 FROM public.jc_ops WHERE id = ${peek[0].jcOpId}::uuid FOR UPDATE`,
    );
    const existing = await tx
      .select()
      .from(runningOps)
      .where(and(eq(runningOps.id, runningOpId), eq(runningOps.companyId, companyId)))
      .limit(1)
      .for('update');
    const row = existing[0];
    if (!row) throw new NotFoundError('Running operation not found. Refresh the page.');
    if (row.status !== 'running') {
      throw new ConflictError('This operation is already stopped. Refresh the page.');
    }
    // ADR-183 — a whole batch can fail. The machine ran, QC looked at what came
    // off it, and none of it passed; that entry is qty 0 with rejects, and it
    // now writes an op_log 'complete' row like any other so the rejects land
    // somewhere and raise their NC. This used to be refused outright, which
    // left a scrapped batch with nowhere to go.
    const logsProduction = qty > 0 || rejectQty > 0;
    if (logsProduction) {
      // Production FIRST, session-end SECOND. The machine stamp (0095) resolves
      // off the OPEN running session, so ending the session first would credit
      // a re-routed op's pieces to the wrong machine.
      await writeProductionLog(
        tx,
        {
          jcOpId: row.jcOpId,
          qty,
          rejectQty,
          logDate: input.logDate,
          logTime: input.logTime,
          shift: input.shift,
          operatorId: input.operatorId ?? null,
          operatorName: input.operatorName ?? null,
          remarks: input.remarks ?? null,
          stopNote: '; session stopped',
          sessionStartedAt: row.createdAt,
        },
        companyId,
        user,
      );
    }

    // End the session. `writeProductionLog` may ALREADY have ended it — it
    // flips every running session on the op to 'done' when availability hits 0
    // (inside THIS transaction, under the lock taken above). So the guard
    // accepts 'running', or 'done' only when this Stop itself logged
    // production; ended_at is re-used via COALESCE, so that path is never
    // double-timestamped and the row can never be left saying 'done' while an
    // identical stop elsewhere says 'stopped'. 0 rows = another user moved the
    // session first (the lock makes that a backstop, not the main guard).
    const updated = await tx
      .update(runningOps)
      .set({
        status: 'stopped',
        endedAt: sql`COALESCE(${runningOps.endedAt}, now())`,
        updatedBy: user.id,
      })
      .where(
        and(
          eq(runningOps.id, runningOpId),
          logsProduction
            ? inArray(runningOps.status, ['running', 'done'])
            : eq(runningOps.status, 'running'),
        ),
      )
      .returning();
    const r = updated[0];
    if (!r) throw new ConflictError('This operation is already stopped. Refresh the page.');

    const meta = await tx
      .select({
        jobCardId: jcOps.jobCardId,
        code: jobCards.code,
        opSeq: jcOps.opSeq,
        operation: jcOps.operation,
        itemCode: items.code,
        itemName: items.name,
        // Same rule as startOp: the customer's drawing revision off the SO
        // line, or the JW line for a JWSO-sourced card (ADR-177), left-joined
        // (null for standalone cards), cast to text for databases that predate
        // migration 0119. Never items.revision.
        itemRevision: sql<
          string | null
        >`COALESCE(${drawingRevOf(jobCards.itemRevisionId)}, ${salesOrderLines.revision}::text, ${jobWorkOrderLines.revision}::text)`,
        // POL — the line number printed on the CUSTOMER's own purchase order,
        // off the same already-joined SO line, else the JW line (ADR-236).
        clientPoLineNo: polOf(salesOrderLines.clientPoLineNo, jobWorkOrderLines.clientPoLineNo),
        // The PLAN beside the session's ACTUAL machine (ADR-164): the op's own.
        plannedMachineCode: plannedMachineCodeSql,
      })
      .from(jcOps)
      .innerJoin(jobCards, eq(jobCards.id, jcOps.jobCardId))
      .leftJoin(items, eq(items.id, jobCards.itemId))
      .leftJoin(
        salesOrderLines,
        and(eq(salesOrderLines.id, jobCards.sourceSoLineId), isNull(salesOrderLines.deletedAt)),
      )
      .leftJoin(
        jobWorkOrderLines,
        and(eq(jobWorkOrderLines.id, jobCards.sourceJwLineId), isNull(jobWorkOrderLines.deletedAt)),
      )
      .leftJoin(plannedMachine, eq(plannedMachine.id, jcOps.machineId))
      .where(eq(jcOps.id, r.jcOpId))
      .limit(1);
    const m = meta[0]!;
    let machineCode: string | null = null;
    if (r.machineId) {
      const machineRow = await tx
        .select({ code: machines.code })
        .from(machines)
        .where(eq(machines.id, r.machineId))
        .limit(1);
      machineCode = machineRow[0]?.code ?? null;
    }

    // Audit (ADR-197): a stop that logged production is ONE LOG row, written
    // by writeProductionLog above ("; session stopped"). A bare stop (a
    // breakdown, nothing made) is its own LOG row with qty 0.
    if (!logsProduction) {
      const machinePart = machineCode ? ` on ${machineCode}` : '';
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.Log,
          entity: 'JobCard',
          entityId: m.jobCardId,
          refId: m.code,
          opRef: jcOpRef(m.opSeq, m.operation),
          qty: 0,
          operatorName: input.operatorName ?? null,
          detail:
            `${m.code} ${jcOpRef(m.opSeq, m.operation)} — stopped${machinePart}, nothing logged ` +
            `(${logWhen(input.logDate, input.logTime)})` +
            (input.remarks ? `: ${input.remarks}` : ''),
        },
        companyId,
        user,
      );
    }

    // What is left loggable AFTER this stop — the Stop box on the next session
    // shows it as "you can log up to N".
    const after = await loadAvailability(tx, r.jcOpId);

    return {
      id: r.id,
      jcOpId: r.jcOpId,
      jobCardId: m.jobCardId,
      jobCardCode: m.code,
      itemCode: m.itemCode,
      itemRevision: m.itemRevision,
      clientPoLineNo: m.clientPoLineNo,
      itemName: m.itemName,
      opSeq: m.opSeq,
      operation: m.operation,
      machineId: r.machineId,
      machineCode,
      // The PLAN beside the ACTUAL above (ADR-164).
      plannedMachineCode: m.plannedMachineCode ?? null,
      isOsp: r.isOsp,
      operatorId: r.operatorId,
      operatorName: r.operatorName,
      startDate: r.startDate,
      startTime: r.startTime,
      shift: r.shift,
      status: r.status,
      endedAt: r.endedAt instanceof Date ? r.endedAt.toISOString() : null,
      availableQty: after.available,
    } as RunningOp;
  });
}
