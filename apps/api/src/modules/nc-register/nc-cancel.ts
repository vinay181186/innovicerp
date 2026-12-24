// ADR-346 Part B — Cancel NC: the standard Cancel Request (ADR-235), docType
// 'nc', doc_id = the NC id. Request → Approve; the approve runs ncCancelTx in
// the approver's transaction.
//
// Only an NC with NO decision may be cancelled (NC Raised, disposition NULL);
// a decided NC has its decision cancelled first ("Cancel decision", nc_disposition). Bought /
// customer material NCs (GRN line / Party GRN line) are corrected at Incoming
// QC / Party GRN, never here.
//
// What the cancel does to quantities — ONE writer (§20.1): the NC's pieces
// were taken off its op by an op_log row (nc_register.qc_log_id — a QC entry
// with a reject, or the manual-NC entry, manual-nc-reject.ts). Cancelling
// writes ONE put-back row on the same op with the SAME log_type, qty 0 and
// reject_qty = −(the NC's open qty), log_no 'NCX-<NC code>'. Every reader sums
// op_log, so QC Pending / Available come back by themselves. NOT 'LOG-NC-…'
// (v_jc_op_status reads that prefix as an NC re-inject) and NOT a reversal
// (reversal_of_id stays NULL — migration 0281 allows exactly this shape).
// A split sibling (split_from_nc_id) shares its parent's entry; each NC puts
// back only its OWN open qty. An older manual NC with qc_log_id NULL never
// took pieces, so cancelling it moves no quantity.
//
// Lock order: the NC (handler.lock / readNc FOR UPDATE), then the op
// (lockLiveJcOp) — the same order as a disposition. Under the op lock the
// put-back is refused when the op is on hold (ADR-291) or the card / its order
// has a Cancel request pending (ADR-235) — the same gates as any entry.
//
// A card that is only COMPUTED complete (every piece accounted for, not
// closed) may take the pieces back — the put-back reopens it. A card that is
// CLOSED (closed_at) or cancelled, its source SO / JW line closed / short
// closed / cancelled (re-checked under the lock), or an order on its chain
// that is closed / partly / short closed, refuses.
//
// A 'qc' put-back that re-opens QC Pending on a call with an assigned
// inspector raises (or keeps) the inspector's QC call task (ADR-298).
//
// The put-back row copies operator / machine from the row that took the
// pieces, so per-operator and per-machine reject figures net to zero on the
// same bucket.

import {
  ActivityAction,
  type CancelBlocker,
  type CancelEffect,
  NC_DISPOSITION_LABELS,
  NC_STATUS_LABELS,
  opSrNo,
} from '@innovic/shared';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { opLog, tasks } from '../../db/schema';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { assertJcOpWorkable } from '../../lib/jc-op-hold';
import { jobCardOrderChainCte } from '../../lib/production-order-link';
import { labelOf } from '../../lib/status-labels';
import { emitActivityLog } from '../activity-log/service';
import { blockerRefusal } from '../cancel-requests/messages';
import type { CancelHandler } from '../cancel-requests/registry';
import { assertJobCardNotPendingCancel } from '../job-cards/cancel';
import { lockLiveJcOp } from '../op-entry/qc-op-gate';
import { autoCloseLinkedTasks } from '../tasks/auto-close';
import { istToday, OPEN_STATUSES } from '../tasks/history';
import { usableAssignee } from '../tasks/service';
import { raiseOrMoveQcCallTask } from '../tasks/qc-call-task';

/** The log_no prefix of an NC cancel put-back row (0281 constraint). */
export const NC_CANCEL_LOG_NO_PREFIX = 'NCX-';

interface NcRow {
  id: string;
  code: string;
  status: string;
  disposition: string | null;
  grnLineId: string | null;
  partyGrnLineId: string | null;
  jcOpId: string | null;
  jobCardId: string | null;
  qcLogId: string | null;
  openQty: number;
  logType: 'qc' | 'complete' | 'start' | null;
  logJcOpId: string | null;
  /** Operator / machine of the row that took the pieces (F6 — copied). */
  logOperatorName: string | null;
  logOperatorId: string | null;
  logMachineId: string | null;
  logMachineCodeText: string | null;
  opJobCardId: string | null;
  opSeq: number | null;
  operation: string | null;
  jcCode: string | null;
  jcDead: boolean | null;
  jcClosed: boolean | null;
  /** The card's source order line (R1 — a closed line takes no pieces back). */
  sourceSoLineId: string | null;
  sourceJwLineId: string | null;
  /** The card's due date (YYYY-MM-DD) — the re-raised QC call task's due (R4). */
  jcDueDate: string | null;
}

async function readNc(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
  forUpdate: boolean,
): Promise<NcRow | null> {
  const rows = (await tx.execute(sql`
    SELECT nc.id, nc.code, nc.status::text AS status, nc.disposition::text AS disposition,
           nc.grn_line_id AS "grnLineId", nc.party_grn_line_id AS "partyGrnLineId",
           nc.jc_op_id AS "jcOpId", nc.job_card_id AS "jobCardId", nc.qc_log_id AS "qcLogId",
           GREATEST(0, nc.rejected_qty - nc.cleared_qty - nc.failed_qty)::float8 AS "openQty",
           ol.log_type::text AS "logType", ol.jc_op_id AS "logJcOpId",
           ol.operator_name AS "logOperatorName", ol.operator_id AS "logOperatorId",
           ol.machine_id AS "logMachineId", ol.machine_code_text AS "logMachineCodeText",
           jo.job_card_id AS "opJobCardId", jo.op_seq AS "opSeq", jo.operation,
           jc.code AS "jcCode",
           (jc.deleted_at IS NOT NULL OR jc.cancelled_at IS NOT NULL) AS "jcDead",
           (jc.closed_at IS NOT NULL) AS "jcClosed",
           jc.source_so_line_id AS "sourceSoLineId", jc.source_jw_line_id AS "sourceJwLineId",
           to_char(jc.due_date, 'YYYY-MM-DD') AS "jcDueDate"
      FROM public.nc_register nc
      LEFT JOIN public.op_log ol ON ol.id = nc.qc_log_id
      LEFT JOIN public.jc_ops jo ON jo.id = COALESCE(ol.jc_op_id, nc.jc_op_id)
      LEFT JOIN public.job_cards jc ON jc.id = jo.job_card_id
     WHERE nc.id = ${ncId}::uuid AND nc.company_id = ${companyId}::uuid
       AND nc.deleted_at IS NULL
     ${forUpdate ? sql`FOR UPDATE OF nc` : sql``}
  `)) as unknown as NcRow[];
  const r = rows[0];
  if (!r) return null;
  return { ...r, openQty: Number(r.openQty), opSeq: r.opSeq == null ? null : Number(r.opSeq) };
}

/** "IN-JC-26-00005 Op 2 DIR" */
function opPlace(nc: NcRow): string {
  const op = nc.opSeq == null ? 'its operation' : `Op ${opSrNo(nc.opSeq)}`;
  const name = nc.operation?.trim();
  return `${nc.jcCode ?? 'the Job Card'} ${op}${name ? ` ${name}` : ''}`;
}

/** True when the cancel moves pieces back onto the op. */
const movesQty = (nc: NcRow): boolean => nc.qcLogId != null && nc.openQty > 0;

/** sales-cascade.ts TERMINAL_STATUSES — a short-closed line is status 'closed'
 *  with short_closed_at set (ADR-194/196), so it is covered here too. */
const LINE_TERMINAL = ['closed', 'cancelled'] as const;

/** R1 — true when the card's source SO / JW line is closed, short closed or
 *  cancelled: the order takes no more pieces, so none may come back on the
 *  card. `lock` (ncCancelTx, after the op lock) holds the line row FOR SHARE
 *  until commit, so a close racing the put-back waits or is waited on. */
export async function orderLineClosed(
  tx: DbTransaction,
  nc: { sourceSoLineId: string | null; sourceJwLineId: string | null },
  lock: boolean,
): Promise<boolean> {
  const forShare = lock ? sql`FOR SHARE` : sql``;
  const terminal = sql.join(
    LINE_TERMINAL.map((s) => sql`${s}`),
    sql`, `,
  );
  if (nc.sourceSoLineId) {
    const rows = (await tx.execute(sql`
      SELECT status::text AS status FROM public.sales_order_lines
       WHERE id = ${nc.sourceSoLineId}::uuid AND deleted_at IS NULL
         AND status::text IN (${terminal})
       ${forShare}
    `)) as unknown as Array<{ status: string }>;
    if (rows.length > 0) return true;
  }
  if (nc.sourceJwLineId) {
    const rows = (await tx.execute(sql`
      SELECT status::text AS status FROM public.job_work_order_lines
       WHERE id = ${nc.sourceJwLineId}::uuid AND deleted_at IS NULL
         AND status::text IN (${terminal})
       ${forShare}
    `)) as unknown as Array<{ status: string }>;
    if (rows.length > 0) return true;
  }
  return false;
}

const lineClosedReason = (nc: NcRow): string =>
  `the order line for ${nc.jcCode ?? 'its Job Card'} is closed — the pieces can't come back. ` +
  'To accept the piece, dispose this NC as Use As Is';

/** The refusal text of a gate (without its last full stop), or null when it
 *  passes. Only a refusal (Conflict / Validation) becomes text; anything
 *  else is re-thrown. */
export async function gateMessage(gate: () => Promise<void>): Promise<string | null> {
  try {
    await gate();
    return null;
  } catch (e) {
    if (e instanceof ConflictError || e instanceof ValidationError) {
      return e.message.replace(/\.$/, '');
    }
    throw e;
  }
}

async function ncCancelBlockers(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
): Promise<CancelBlocker[]> {
  const nc = await readNc(tx, companyId, ncId, false);
  if (!nc) throw new NotFoundError('NC not found. Refresh the page.');
  const href = `/nc-register/${nc.id}`;
  const self = (reason: string): CancelBlocker[] => [
    { docLabel: 'NC', docNo: nc.code, href, reason },
  ];
  if (nc.status === 'cancelled') return [];
  if (nc.status !== 'pending' || nc.disposition) {
    const what = nc.disposition
      ? labelOf(NC_DISPOSITION_LABELS, nc.disposition)
      : labelOf(NC_STATUS_LABELS, nc.status);
    return self(`it has a decision (${what}) — cancel the decision first`);
  }
  if (nc.grnLineId) return self('raised at Incoming QC — correct this NC at Incoming QC');
  if (nc.partyGrnLineId) return self('raised at Party GRN — correct this NC on the Party GRN');
  if (!nc.jcOpId)
    return self('it names no operation, so there is nothing to put the pieces back on');
  if (nc.qcLogId && nc.logType !== 'qc' && nc.logType !== 'complete') {
    return self('the entry that took its pieces is not a QC or production entry');
  }
  if (!movesQty(nc)) return []; // nothing moves — allowed even on a closed card
  if (!Number.isInteger(nc.openQty)) {
    return self(`its open qty (${nc.openQty}) is not whole pieces — it cannot go back on the op`);
  }

  const jcNo = nc.jcCode ?? '';
  if (nc.jcDead) return self(`Job Card ${jcNo} is cancelled`.trim());
  // Only a CLOSED card refuses. Computed-complete but not closed → allowed:
  // the put-back reopens it (QC Pending / Available come back).
  if (nc.jcClosed) {
    return self(
      `Job Card ${jcNo} closed when this NC took its last piece — Cancel can't bring the piece ` +
        'back. To accept the piece, dispose this NC as Use As Is',
    );
  }
  if (await orderLineClosed(tx, nc, false)) return self(lineClosedReason(nc));
  const jobCardId = nc.opJobCardId;
  const opId = nc.logJcOpId ?? nc.jcOpId;
  // ADR-235 / ADR-291 — the same gates the put-back passes under the op lock
  // (ncCancelTx), shown up front in plain words.
  const jcRef = (reason: string): CancelBlocker[] => [
    {
      docLabel: 'Job Card',
      docNo: jcNo,
      href: jobCardId ? `/job-cards/${jobCardId}` : href,
      reason,
    },
  ];
  if (jobCardId) {
    const pending = await gateMessage(() => assertJobCardNotPendingCancel(tx, jobCardId));
    if (pending) return jcRef(`${pending} — the pieces can't go back on a card being cancelled`);
  }
  if (opId) {
    const held = await gateMessage(() => assertJcOpWorkable(tx, companyId, opId));
    if (held) return jcRef(held);
  }
  if (jobCardId) {
    const po = await closedOrderOnChainBlocker(tx, jobCardId);
    if (po) return [po];
  }
  return [];
}

/** The first Production Order on the card's chain that is not open (closed,
 *  partly closed, short closed), as a blocker — or null when all are open. */
export async function closedOrderOnChainBlocker(
  tx: DbTransaction,
  jobCardId: string,
): Promise<CancelBlocker | null> {
  const orders = (await tx.execute(sql`
    ${jobCardOrderChainCte(jobCardId)}
    SELECT po.id, po.code, po.status::text AS status
    FROM chain
    JOIN public.production_orders po ON po.id = chain.production_order_id
    WHERE po.deleted_at IS NULL AND po.status <> 'open'
    ORDER BY chain.depth
    LIMIT 1
  `)) as unknown as Array<{ id: string; code: string; status: string }>;
  const po = orders[0];
  if (!po) return null;
  const how =
    po.status === 'partially_closed'
      ? 'partly closed'
      : po.status === 'short_closed'
        ? 'short closed'
        : 'closed';
  return {
    docLabel: 'Production Order',
    docNo: po.code,
    href: `/production-orders/${po.id}`,
    reason: `it is ${how} — reverse its close first`,
  };
}

async function ncCancelEffects(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
): Promise<CancelEffect[]> {
  const nc = await readNc(tx, companyId, ncId, false);
  if (!nc) return [];
  const out: CancelEffect[] = [];
  if (movesQty(nc)) {
    const where = nc.logType === 'complete' ? 'Available' : 'QC Pending';
    out.push({
      kind: 'reopen',
      text: `${nc.openQty} pcs go back to ${where} on ${opPlace(nc)}`,
      qty: nc.openQty,
    });
  } else {
    out.push({
      kind: 'note',
      text: 'No quantity changes — this NC never took pieces off its operation',
      qty: null,
    });
  }
  out.push({
    kind: 'note',
    text: `${nc.code} becomes ${labelOf(NC_STATUS_LABELS, 'cancelled')}`,
    qty: null,
  });
  return out;
}

/** R4 — the put-back re-opened QC Pending on a call that has an inspector
 *  (qc_assignments): give them a QC call task back. A side effect that must
 *  never stop the cancel (T2), so it only READS before it writes and never
 *  throws on a task problem:
 *    - any OPEN qc_call task for this op (whoever holds it) → left untouched;
 *    - else the assignment's inspector, only when usableAssignee says they may
 *      be given a task → a NEW task (never a move); otherwise nothing.
 *  Runs after lockLiveJcOp, so the lock order is the one qc-call-task.ts
 *  names: jc_ops row, then tasks. */
async function reopenQcCallTaskTx(
  tx: DbTransaction,
  companyId: string,
  opId: string,
  nc: NcRow,
  user: AuthContext,
): Promise<void> {
  const pending = (await tx.execute(sql`
    SELECT qc_pending AS "qcPending" FROM public.v_jc_op_status WHERE jc_op_id = ${opId}::uuid
  `)) as unknown as Array<{ qcPending: number | string | null }>;
  if (Number(pending[0]?.qcPending ?? 0) <= 0) return;
  const assigned = (await tx.execute(sql`
    SELECT id, inspector_user_id AS "inspectorUserId", note
      FROM public.qc_assignments
     WHERE company_id = ${companyId}::uuid AND jc_op_id = ${opId}::uuid
       AND deleted_at IS NULL AND inspector_user_id IS NOT NULL
     LIMIT 1
  `)) as unknown as Array<{ id: string; inspectorUserId: string; note: string | null }>;
  const a = assigned[0];
  if (!a) return;
  // Any open QC call task on this op already tells someone to inspect it.
  const open = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.companyId, companyId),
        eq(tasks.linkedRefType, 'qc_call'),
        eq(tasks.linkedRefId, opId),
        isNull(tasks.deletedAt),
        inArray(tasks.status, [...OPEN_STATUSES]),
      ),
    )
    .limit(1);
  if (open.length > 0) return;
  // The inspector may have left / lost Task Board — then no task, cancel goes on.
  if (!(await usableAssignee(tx, companyId, a.inspectorUserId))) return;
  const today = istToday();
  // Its own savepoint: a failure raising the task is rolled back on its own
  // and logged — it never undoes the cancel (the task is a reminder only).
  try {
    await tx.transaction(async (sp) => {
      const spTx = sp as DbTransaction;
      const task = await raiseOrMoveQcCallTask(
        spTx,
        {
          companyId,
          jcOpId: opId,
          // null → always a new task; an existing one is never moved from here.
          currentTaskId: null,
          inspectorUserId: a.inspectorUserId,
          // The same label / due as QC Center's Assign (qc-command lockQcCall).
          callLabel: `${nc.jcCode ?? ''} · Op ${nc.opSeq == null ? '' : opSrNo(nc.opSeq)}`,
          operation: nc.operation,
          dueDate: nc.jcDueDate && nc.jcDueDate >= today ? nc.jcDueDate : today,
          note: a.note,
        },
        user,
      );
      if (task) {
        await spTx.execute(sql`
          UPDATE public.qc_assignments
             SET task_id = ${task.id}::uuid, updated_at = now(), updated_by = ${user.id}::uuid
           WHERE id = ${a.id}::uuid
        `);
      }
    });
  } catch (err) {
    console.warn(`[nc-cancel] QC call task not raised for ${nc.code}:`, err);
  }
}

/** The Cancel NC worker — in the approver's transaction. */
export async function ncCancelTx(
  tx: DbTransaction,
  companyId: string,
  ncId: string,
  reason: string,
  user: AuthContext,
): Promise<void> {
  const trimmed = (reason ?? '').trim();
  if (!trimmed) throw new ValidationError('Reason is required to cancel an NC.');
  const nc = await readNc(tx, companyId, ncId, true);
  if (!nc) throw new NotFoundError('NC not found. Refresh the page.');
  const blockers = await ncCancelBlockers(tx, companyId, ncId);
  if (blockers.length > 0) throw new ConflictError(blockerRefusal(nc.code, blockers), { blockers });

  // §20.2 — only an NC still NC Raised with no decision moves to Cancelled.
  const moved = (await tx.execute(sql`
    UPDATE public.nc_register
       SET status = 'cancelled', cancel_reason = ${trimmed},
           cancelled_at = now(), cancelled_by = ${user.id}::uuid,
           updated_at = now(), updated_by = ${user.id}::uuid
     WHERE id = ${nc.id}::uuid AND company_id = ${companyId}::uuid
       AND status = 'pending' AND disposition IS NULL AND deleted_at IS NULL
    RETURNING id
  `)) as unknown as Array<{ id: string }>;
  if (moved.length === 0) {
    const now = await readNc(tx, companyId, ncId, false);
    const st = now ? labelOf(NC_STATUS_LABELS, now.status) : 'moved to Trash';
    throw new ConflictError(
      `NC ${nc.code} is ${st} now — it changed a moment ago. Refresh the page.`,
    );
  }

  let putBack = 0;
  if (movesQty(nc)) {
    const opId = nc.logJcOpId ?? nc.jcOpId!;
    await lockLiveJcOp(tx, opId);
    // Re-checked under the lock (§20.3): a hold or a Cancel JC / PRO request
    // raised after the preview still refuses here.
    await assertJcOpWorkable(tx, companyId, opId); // ADR-291
    if (nc.opJobCardId) await assertJobCardNotPendingCancel(tx, nc.opJobCardId); // ADR-235
    // R1 — a line closed after the preview still refuses here.
    if (await orderLineClosed(tx, nc, true)) {
      const lineBlockers: CancelBlocker[] = [
        {
          docLabel: 'NC',
          docNo: nc.code,
          href: `/nc-register/${nc.id}`,
          reason: lineClosedReason(nc),
        },
      ];
      throw new ConflictError(blockerRefusal(nc.code, lineBlockers), { blockers: lineBlockers });
    }
    putBack = nc.openQty;
    const today = new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await tx.insert(opLog).values({
      companyId,
      jcOpId: opId,
      logNo: `${NC_CANCEL_LOG_NO_PREFIX}${nc.code}`,
      logType: nc.logType as 'qc' | 'complete',
      logDate: today,
      shift: 'general',
      qty: 0,
      rejectQty: -putBack,
      // F6 — the same operator / machine bucket as the row that took them.
      operatorName: nc.logOperatorName,
      operatorId: nc.logOperatorId,
      machineId: nc.logMachineId,
      machineCodeText: nc.logMachineCodeText,
      qcUserId: nc.logType === 'qc' ? user.id : null,
      remarks: `NC ${nc.code} cancelled`,
      createdBy: user.id,
    });
    if (nc.logType === 'qc') await reopenQcCallTaskTx(tx, companyId, opId, nc, user);
  }

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Cancel,
      entity: 'NonConformance',
      entityId: nc.id,
      refId: nc.code,
      qty: putBack > 0 ? putBack : null,
      reason: trimmed,
      changes: [
        {
          field: 'status',
          label: 'Status',
          before: labelOf(NC_STATUS_LABELS, nc.status),
          after: labelOf(NC_STATUS_LABELS, 'cancelled'),
        },
      ],
      detail:
        putBack > 0
          ? `${nc.code} cancelled — ${putBack} pcs back to ` +
            `${nc.logType === 'complete' ? 'Available' : 'QC Pending'} on ${opPlace(nc)}`
          : `${nc.code} cancelled — no quantity moved`,
    },
    companyId,
    user,
  );
  // The "Dispose NC-…" task raised against this NC has nothing left to do.
  await autoCloseLinkedTasks(
    tx,
    { companyId, refTypes: ['nc'], refId: nc.id, doneLabel: `NC ${nc.code} cancelled` },
    user,
  );
}

export const ncCancelHandler: CancelHandler = {
  docType: 'nc',
  editEntity: 'NonConformance',
  async lock(tx, companyId, docId, forUpdate) {
    const nc = await readNc(tx, companyId, docId, forUpdate);
    return nc ? { code: nc.code, cancelled: nc.status === 'cancelled' } : null;
  },
  blockers: ncCancelBlockers,
  effects: ncCancelEffects,
  async run(tx, companyId, docId, reason, actor) {
    await ncCancelTx(tx, companyId, docId, reason, actor);
  },
};
