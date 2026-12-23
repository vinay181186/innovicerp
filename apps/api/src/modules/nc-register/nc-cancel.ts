// ADR-346 Part B — Cancel NC: the standard Cancel Request (ADR-235), docType
// 'nc', doc_id = the NC id. Request → Approve; the approve runs ncCancelTx in
// the approver's transaction.
//
// Only an NC with NO decision may be cancelled (NC Raised, disposition NULL);
// a decided NC is undone first ("Undo decision", nc_disposition). Bought /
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
// (lockLiveJcOp) — the same order as a disposition.

import {
  ActivityAction,
  type CancelBlocker,
  type CancelEffect,
  NC_DISPOSITION_LABELS,
  NC_STATUS_LABELS,
  opSrNo,
} from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { opLog } from '../../db/schema';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { jobCardOrderChainCte } from '../../lib/production-order-link';
import { labelOf } from '../../lib/status-labels';
import { emitActivityLog } from '../activity-log/service';
import { blockerRefusal } from '../cancel-requests/messages';
import type { CancelHandler } from '../cancel-requests/registry';
import { lockLiveJcOp } from '../op-entry/qc-op-gate';
import { autoCloseLinkedTasks } from '../tasks/auto-close';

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
  opSeq: number | null;
  operation: string | null;
  jcCode: string | null;
  jcDead: boolean | null;
  jcClosed: boolean | null;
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
           jo.op_seq AS "opSeq", jo.operation,
           jc.code AS "jcCode",
           (jc.deleted_at IS NOT NULL OR jc.cancelled_at IS NOT NULL) AS "jcDead",
           (jc.closed_at IS NOT NULL) AS "jcClosed"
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
    return self(`it has a decision (${what}) — undo the decision first`);
  }
  if (nc.grnLineId) return self('raised at Incoming QC — correct this NC at Incoming QC');
  if (nc.partyGrnLineId) return self('raised at Party GRN — correct this NC on the Party GRN');
  if (!nc.jcOpId) return self('it names no operation, so there is nothing to put the pieces back on');
  if (nc.qcLogId && nc.logType !== 'qc' && nc.logType !== 'complete') {
    return self('the entry that took its pieces is not a QC or production entry');
  }
  if (!movesQty(nc)) return []; // nothing moves — allowed even on a closed card
  if (!Number.isInteger(nc.openQty)) {
    return self(`its open qty (${nc.openQty}) is not whole pieces — it cannot go back on the op`);
  }

  if (nc.jcDead) return self(`Job Card ${nc.jcCode ?? ''} is cancelled`.trim());
  if (nc.jcClosed) return self(`Job Card ${nc.jcCode ?? ''} is closed`.trim());
  const jcRows = (await tx.execute(sql`
    SELECT jo.job_card_id AS "jobCardId", js.computed_status AS "jcStatus"
      FROM public.jc_ops jo
      LEFT JOIN public.v_jc_status js ON js.job_card_id = jo.job_card_id
     WHERE jo.id = COALESCE(${nc.logJcOpId}::uuid, ${nc.jcOpId}::uuid)
  `)) as unknown as Array<{ jobCardId: string; jcStatus: string | null }>;
  const jobCardId = jcRows[0]?.jobCardId;
  // Same rule as reversing an op entry (reverse-op-log.ts): a complete card's
  // order line may already be closed.
  const jcStatus = jcRows[0]?.jcStatus;
  if (jcStatus === 'complete' || jcStatus === 'closed') {
    return self(`Job Card ${nc.jcCode ?? ''} is complete — its pieces cannot come back`);
  }
  if (jobCardId) {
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
    if (po) {
      const how =
        po.status === 'partially_closed'
          ? 'partly closed'
          : po.status === 'short_closed'
            ? 'short closed'
            : 'closed';
      return [
        {
          docLabel: 'Production Order',
          docNo: po.code,
          href: `/production-orders/${po.id}`,
          reason: `it is ${how} — reverse its close first`,
        },
      ];
    }
  }
  return [];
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
    throw new ConflictError(`NC ${nc.code} is ${st} now — it changed a moment ago. Refresh the page.`);
  }

  let putBack = 0;
  if (movesQty(nc)) {
    const opId = nc.logJcOpId ?? nc.jcOpId!;
    await lockLiveJcOp(tx, opId);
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
      qcUserId: nc.logType === 'qc' ? user.id : null,
      remarks: `NC ${nc.code} cancelled`,
      createdBy: user.id,
    });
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
