// Delivery-challan outward cascades (T-059a).
//
// Two transactional helpers fired alongside a DC create / cancel. Both accept
// the caller's open `tx` so cascade effects roll back if the DC write itself
// fails (no nested transactions).
//
//   1. applyOutwardToJcOp(tx, args)
//        For a DC line linked to a JW PO line, find the corresponding outsource
//        jc_op (via jc_op_po_lines, 0118 — so an op covered by SEVERAL purchase
//        orders is found from ANY of them, not only its first) and bump:
//          - outsource_sent_qty += qty
//          - outsource_sent_date = dcDate (set when null OR replace with earlier)
//          - outsource_dc_no = dcCode (overwrites; legacy only stored the latest)
//          - outsource_status: pending/pr_raised/po_created → 'sent' (permissive)
//        Idempotent w.r.t. status (already 'sent'/'received' → leave alone).
//        Returns the jc_op snapshot for audit emission. No-op when no jc_op
//        is linked to the PO line (free-standing PO without outsource ops).
//
//   2. reverseOutwardFromJcOp(tx, args)
//        Cancel path. Inverse of #1:
//          - outsource_sent_qty -= qty (clamped at 0)
//          - if outsource_sent_qty hits 0 AND status='sent', downgrade to
//            'po_created' (back to pre-issue state)
//          - if outsource_dc_no matches dcCode being cancelled, clear it
//        Idempotent — already-zero / already-downgraded rows pass through.
//
// Stock-ledger movement on DC issue/cancel was REMOVED in ADR-067 (Option A):
// OSP send is now stock-neutral. Sending material out for processing no longer
// debits finished stock (source_type='jw_out'); the qty out is tracked as
// "at vendor" via v_osp_wip, and production is credited only on QC-accept of
// the return. This eliminated the send(−)/receive(+) pair that netted to zero
// and let a later dispatch drive on-hand negative (SO-517 trace).

import { type OutsourceStatus, opSrNo } from '@innovic/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { jcOpPoLines, jcOps, jobCards, purchaseOrderLines, purchaseOrders } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { ValidationError } from '../../lib/errors';
import { type MaterialCap, loadMaterialCap, materialCapMessage } from '../op-entry/service';

export interface OutwardCascadeArgs {
  tx: DbTransaction;
  companyId: string;
  adminUserId: string;
  dcCode: string;
  dcDate: string; // YYYY-MM-DD
  purchaseOrderLineId: string;
  /** The DC line qty (up to 3 decimals). When the line is tied to a JC op it
   *  must be whole pieces — apply refuses a fraction, reverse rounds a legacy
   *  one exactly as the pre-S9 send did. */
  qty: number;
}

export interface OutwardCascadeResult {
  /** True when a matching jc_op was found and bumped. */
  fired: boolean;
  jcOpId?: string;
  jcCode?: string;
  /** The Job Card the op belongs to — the activity log's document (ADR-197). */
  jobCardId?: string;
  opSeq?: number;
  prevStatus?: string | null;
  nextStatus?: string;
  newSentQty?: number;
}

const PRE_SENT_STATUSES = new Set(['pending', 'pr_raised', 'po_created']);

/** The one job-card operation a PO line stands for, as far as the outward
 *  cascade cares. */
interface OutwardOpRow {
  id: string;
  opSeq: number;
  jobCardId: string;
  outsourceStatus: OutsourceStatus | null;
  outsourceSentQty: number;
  outsourceSentDate: string | null;
  outsourceDcNo: string | null;
}

/** Everything that decides how many pieces may still go out to the vendor on
 *  one PO line.
 *
 *  Pulled out of the guard below so the DC form can ask the SAME question
 *  before the user presses Save. The form used to cap its Send Now box at the
 *  PO line quantity — a number that ignores both the shop floor and earlier
 *  challans — so an impossible quantity was accepted, submitted, and only then
 *  refused in red. One arithmetic, asked twice, answered the same way. */
export type OutwardSendable =
  | {
      /** No job-card operation behind the line: an ordinary buying PO. Nothing
       *  to cap here — the PO quantity is the only limit. */
      kind: 'unlinked';
    }
  | {
      /** A JOB-WORK line with no operation linked. The check is impossible, so
       *  nothing may go out on the line.
       *
       *  `reason` carries the line's provenance because the three ways the
       *  operation can be absent have three different answers, and the single
       *  sentence this used to show ("create the PO from its PR") was true for
       *  only one of them — it sent the holder of a replacement order, which
       *  has no PR at all, to a screen that could not help. */
      kind: 'job_work_unlinked';
      poCode: string;
      /** 'nc_replacement' — the line answers a deviation (ADR-217 / ADR-219):
       *    the order exists so the vendor's rework has a document, and nothing
       *    is meant to go out on it ever.
       *  'pr_without_op'  — the line's PR names no operation either, so no
       *    conversion of that PR can produce a linked line.
       *  'link_missing'   — the PR DOES name an operation and the
       *    jc_op_po_lines row is simply absent (the IN-PO-00004 corruption
       *    this guard was written for); re-creating the PO genuinely fixes it. */
      reason: 'nc_replacement' | 'pr_without_op' | 'link_missing';
      /** NC No. of the deviation — reason 'nc_replacement' only. */
      sourceNcCode: string | null;
      /** The return challan the rejected pieces left on, read off that NC.
       *  Null when the NC names none (a return raised before ADR-217). */
      returnDcCode: string | null;
      /** PR No. behind the line, for the two reasons that mention a PR. */
      sourcePrCode: string | null;
    }
  | {
      kind: 'op';
      op: OutwardOpRow;
      jcCode: string;
      /** Cleared into this op by the previous one (or the JC order qty at op 1). */
      inputAvail: number;
      inHouseCompleted: number;
      /** Already gone to the vendor on earlier challans. */
      alreadySent: number;
      /** input − done in-house − already sent, before the client-material gate. */
      sendable: number;
      /** …and after that gate. This is the real limit. */
      effectiveSendable: number;
      cap: MaterialCap | null;
    };

export type OutwardSendableOp = Extract<OutwardSendable, { kind: 'op' }>;
export type OutwardSendableUnlinked = Extract<OutwardSendable, { kind: 'job_work_unlinked' }>;

export async function loadOutwardSendable(
  tx: DbTransaction,
  companyId: string,
  purchaseOrderLineId: string,
): Promise<OutwardSendable> {
  const rows = await tx
    .select({
      id: jcOps.id,
      opSeq: jcOps.opSeq,
      jobCardId: jcOps.jobCardId,
      outsourceStatus: jcOps.outsourceStatus,
      outsourceSentQty: jcOps.outsourceSentQty,
      outsourceSentDate: jcOps.outsourceSentDate,
      outsourceDcNo: jcOps.outsourceDcNo,
    })
    .from(jcOps)
    // 0118: the op→PO-line link is now a table, because one operation may be
    // covered by several purchase orders. Matching on jc_ops.outsource_po_line_id
    // found the op only through its FIRST purchase order, so a challan raised
    // against the SECOND one silently skipped every guard below.
    .innerJoin(
      jcOpPoLines,
      and(
        eq(jcOpPoLines.jcOpId, jcOps.id),
        eq(jcOpPoLines.companyId, companyId),
        isNull(jcOpPoLines.deletedAt),
      ),
    )
    .where(
      and(
        eq(jcOpPoLines.purchaseOrderLineId, purchaseOrderLineId),
        eq(jcOps.companyId, companyId),
        // Dual-lane (ADR-081): match by the OSP PO line regardless of op_type, so
        // a PROCESS op carrying an OSP balance also gets its sent-qty tracked
        // (not only whole op_type='outsource' ops).
        isNull(jcOps.deletedAt),
      ),
    )
    .limit(1);
  const op = rows[0];
  if (!op) {
    // A buying PO legitimately has no operation behind it -- nothing to cap, so
    // pass through. A JOB-WORK PO line is different: it exists precisely because
    // an operation is being outsourced, so arriving here means the PO was built
    // without its op link and EVERY guard below is about to be skipped in
    // silence. That is how a 100-pc challan was raised against an operation that
    // had cleared 30 (IN-JC-26-00008 op 8 / IN-PO-00004).
    //
    // The line's provenance comes back with it, so the refusal can name the
    // ONE thing the reader can actually do. The three source_* reads cost
    // nothing extra here — this branch already fetches the row, and it only
    // runs when there is no operation, never on the hot path.
    const poRows = await tx
      .select({
        poType: purchaseOrders.poType,
        poCode: purchaseOrders.code,
        sourceNcId: purchaseOrderLines.sourceNcId,
        sourcePrId: purchaseOrderLines.sourcePrId,
        // ADR-219 — NC No. of the deviation the line answers, and the return
        // challan the rejected pieces left on (nc_register.delivery_challan_id).
        // Scalar subqueries rather than joins: each is one row per FK, and a
        // join here would have to be LEFT-chained twice through nc_register to
        // say the same thing.
        sourceNcCode: sql<string | null>`(
          SELECT nc.code FROM public.nc_register nc
          WHERE nc.id = ${purchaseOrderLines.sourceNcId}
            AND nc.company_id = ${companyId}::uuid
            AND nc.deleted_at IS NULL
        )`,
        returnDcCode: sql<string | null>`(
          SELECT dc.code
          FROM public.nc_register nc
          JOIN public.delivery_challans dc
            ON dc.id = nc.delivery_challan_id AND dc.deleted_at IS NULL
          WHERE nc.id = ${purchaseOrderLines.sourceNcId}
            AND nc.company_id = ${companyId}::uuid
            AND nc.deleted_at IS NULL
        )`,
        sourcePrCode: sql<string | null>`(
          SELECT pr.code FROM public.purchase_requests pr
          WHERE pr.id = ${purchaseOrderLines.sourcePrId}
            AND pr.company_id = ${companyId}::uuid
            AND pr.deleted_at IS NULL
        )`,
        // Whether the PR behind the line names an operation at all. A PR
        // raised for a fully outsourced plan names none, so converting it
        // again cannot produce a linked line -- which is the difference
        // between repairable and not.
        prHasOp: sql<boolean>`EXISTS (
          SELECT 1 FROM public.purchase_requests pr
          WHERE pr.id = ${purchaseOrderLines.sourcePrId}
            AND pr.company_id = ${companyId}::uuid
            AND pr.deleted_at IS NULL
            AND pr.source_jc_op_id IS NOT NULL
        )`,
      })
      .from(purchaseOrderLines)
      .innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.purchaseOrderId))
      .where(eq(purchaseOrderLines.id, purchaseOrderLineId))
      .limit(1);
    const po = poRows[0];
    if (po?.poType === 'job_work') {
      return {
        kind: 'job_work_unlinked',
        poCode: po.poCode,
        // Order matters: an NC-sourced line is a replacement order whatever
        // else it carries, and ADR-217 gives it no PR at all.
        reason: po.sourceNcId
          ? 'nc_replacement'
          : po.sourcePrId && !po.prHasOp
            ? 'pr_without_op'
            : 'link_missing',
        sourceNcCode: po.sourceNcCode ?? null,
        returnDcCode: po.returnDcCode ?? null,
        sourcePrCode: po.sourcePrCode ?? null,
      };
    }
    return { kind: 'unlinked' };
  }

  // Availability guard (ADR-078): you cannot outsource more than the previous
  // stage has actually cleared into this op. The in-house progress paths already
  // enforce this (submitOpLog / submitQcLog reject qty > available), but the
  // OSP-send path did not — letting the full qty be issued to a vendor with zero
  // upstream progress (SO-537 / IN-JC-26-00034: S2 sent 10 with input_avail 0).
  // Cap = the op's upstream input (v_jc_op_status.input_avail) minus what has
  // already been sent. input_avail is the previous op's cleared output (or the
  // JC order qty for op_seq 1), so a first/whole-op outsource still sends freely.
  const availRows = (await tx.execute(
    sql`SELECT input_avail FROM public.v_jc_op_status WHERE jc_op_id = ${op.id}`,
  )) as unknown as Array<{ input_avail: number | string }>;
  const inputAvail = Number(availRows[0]?.input_avail ?? 0);
  // Dual-lane (ADR-081): also subtract what has already been finished IN-HOUSE on
  // this op, so you can only outsource the genuine un-done balance. For a whole
  // outsource op there are no in-house completions, so this is 0 (unchanged
  // ADR-078 behaviour: sendable = input − sent).
  const doneRows = (await tx.execute(
    sql`SELECT COALESCE(SUM(qty), 0) AS c FROM public.op_log WHERE jc_op_id = ${op.id} AND log_type = 'complete'`,
  )) as unknown as Array<{ c: number | string }>;
  const inHouseCompleted = Number(doneRows[0]?.c ?? 0);
  const sendable = inputAvail - inHouseCompleted - op.outsourceSentQty;

  // Client-material gate: when this is the FIRST op of a JWSO Job Card, the
  // client's material must have arrived (Party Material GRN) before it can be
  // sent to the vendor. Cap the sendable qty at material received for the part;
  // the limit lifts automatically as more material is received. No-op for
  // SO-sourced JCs and for non-first ops (already bounded by upstream output).
  const cap = await loadMaterialCap(tx, op, companyId);

  const jcRows = await tx
    .select({ code: jobCards.code })
    .from(jobCards)
    .where(eq(jobCards.id, op.jobCardId))
    .limit(1);

  return {
    kind: 'op',
    op,
    jcCode: jcRows[0]?.code ?? '',
    inputAvail,
    inHouseCompleted,
    alreadySent: op.outsourceSentQty,
    sendable,
    effectiveSendable: cap ? Math.max(0, sendable - cap.shortfall) : sendable,
    cap,
  };
}

/** The refusal shown when a challan asks for more than may go out. */
export function outwardCapRefusal(s: OutwardSendableOp, qty: number): string {
  if (s.cap && s.effectiveSendable < s.sendable) {
    // ADR-103 changed what the cap MEASURES for gated job cards (issued to
    // this JC, not received for the part). This message hard-coded "received
    // … record a Party Material GRN", which sent the user to the wrong screen
    // — the real blocker on a gated JC is the missing Party Material ISSUE.
    // Share op-entry's wording so both gates say the same true thing.
    return `${materialCapMessage(s.cap, s.effectiveSendable, qty)} This blocks the DC to the vendor.`;
  }
  return (
    `Qty (${qty}) cannot be more than Available (${Math.max(0, s.sendable)}) on this operation ` +
    `(cleared by the previous Op ${s.inputAvail}, Completed in-house ${s.inHouseCompleted}, ` +
    `already sent ${s.alreadySent}).`
  );
}

/** The refusal for a job-work PO line that has no operation behind it.
 *
 *  One sentence used to cover all three provenances: "Create the PO from its
 *  PR". On a replacement order (ADR-217) that is an instruction the user cannot
 *  follow — the order has no PR — and on a PR that names no operation it would
 *  only raise a second order with the same gap. A refusal naming an impossible
 *  action reads as a broken app, so each case now says what is actually true. */
export function jobWorkUnlinkedRefusal(s: OutwardSendableUnlinked): string {
  if (s.reason === 'nc_replacement') {
    // The rejected pieces already left on the return challan; this order
    // exists so the vendor's rework has a document, not to send anything.
    const nc = s.sourceNcCode ? `NC ${s.sourceNcCode}` : 'a rejection';
    // Name the challan when the NC carries one. A return raised before ADR-217
    // may not, and "the return challan" is still a true answer.
    const challan = s.returnDcCode
      ? `return challan ${s.returnDcCode}`
      : 'the return challan raised with the NC';
    return (
      `PO ${s.poCode} is the replacement order for ${nc}, so nothing goes out on it. ` +
      `The rejected pieces left on ${challan} — open that challan and press ` +
      `Receive to book the vendor's replacement.`
    );
  }
  if (s.reason === 'pr_without_op') {
    // Nothing on this screen repairs it: there is no operation to link to, so
    // re-converting the PR either refuses with "no Pending Qty" or raises a
    // second order just as unlinked.
    const pr = s.sourcePrCode ? `PR ${s.sourcePrCode}` : 'the PR';
    return (
      `PO ${s.poCode} line has no JC operation behind it, and neither does ${pr} it was raised from, ` +
      `so the Qty that may be sent cannot be checked. Creating the PO again from that PR would raise a ` +
      `second order with the same gap. Raise the outsourcing PR from the operation itself ` +
      `(JC Operations → the operation → Raise PR), or ask an administrator to check this order.`
    );
  }
  return (
    `PO ${s.poCode} line is not linked to a JC operation, so the Qty that may be sent cannot be checked. ` +
    'Create the PO from its PR (Purchase Requests → Create PO), then issue the DC.'
  );
}

/** S6 — lock the job-card operation a PO line stands for (via the 0118
 *  op↔PO-line table) before its sent qty is read. Two challans on the same op
 *  — even raised against two different PO lines of it — serialize here, and
 *  the second one's Available is computed from the first one's committed
 *  sent qty. No-op for a PO line with no operation behind it. */
async function lockOpForPoLine(
  tx: DbTransaction,
  companyId: string,
  purchaseOrderLineId: string,
): Promise<void> {
  await tx.execute(sql`
    SELECT o.id FROM public.jc_ops o
    JOIN public.jc_op_po_lines l
      ON l.jc_op_id = o.id AND l.company_id = ${companyId}::uuid AND l.deleted_at IS NULL
    WHERE l.purchase_order_line_id = ${purchaseOrderLineId}::uuid
      AND o.company_id = ${companyId}::uuid
      AND o.deleted_at IS NULL
    ORDER BY o.id
    FOR UPDATE OF o
  `);
}

export async function applyOutwardToJcOp(args: OutwardCascadeArgs): Promise<OutwardCascadeResult> {
  const { tx, companyId, adminUserId, dcCode, dcDate, purchaseOrderLineId, qty } = args;

  await lockOpForPoLine(tx, companyId, purchaseOrderLineId);
  const s = await loadOutwardSendable(tx, companyId, purchaseOrderLineId);
  if (s.kind === 'unlinked') return { fired: false };
  if (s.kind === 'job_work_unlinked') throw new ValidationError(jobWorkUnlinkedRefusal(s));
  // S9 — the challan line may carry 3 decimals (KGS / MTR), but a job-card
  // operation counts whole pieces (jc_ops.outsource_sent_qty is an integer).
  // Refuse a fraction here instead of silently rounding it onto the op.
  if (!Number.isInteger(qty)) {
    throw new ValidationError(
      `Qty (${qty}) must be a whole number — this line goes out for JC ${s.jcCode} ` +
        `Op ${opSrNo(s.op.opSeq)}, which counts whole pieces.`,
    );
  }
  if (qty > s.effectiveSendable) throw new ValidationError(outwardCapRefusal(s, qty));

  const { op, jcCode } = s;

  const prevStatus = op.outsourceStatus ?? null;
  const nextStatus =
    prevStatus && PRE_SENT_STATUSES.has(prevStatus) ? 'sent' : (prevStatus ?? 'sent');

  // sentDate keeps the earliest issue date if a prior DC was issued first.
  const nextSentDate =
    !op.outsourceSentDate || dcDate < op.outsourceSentDate ? dcDate : op.outsourceSentDate;

  // S6 — one-statement counter (`x = x + n`), never a value computed in JS
  // from an earlier read: a concurrent send can no longer be overwritten.
  const bumped = await tx
    .update(jcOps)
    .set({
      outsourceSentQty: sql`${jcOps.outsourceSentQty} + ${qty}`,
      outsourceSentDate: nextSentDate,
      outsourceDcNo: dcCode,
      outsourceStatus: nextStatus as typeof op.outsourceStatus,
      updatedBy: adminUserId,
    })
    .where(eq(jcOps.id, op.id))
    .returning({ sent: jcOps.outsourceSentQty });
  const newSentQty = bumped[0]?.sent ?? op.outsourceSentQty + qty;

  return {
    fired: true,
    jcOpId: op.id,
    jcCode,
    jobCardId: op.jobCardId,
    opSeq: op.opSeq,
    prevStatus,
    nextStatus,
    newSentQty,
  };
}

export async function reverseOutwardFromJcOp(
  args: OutwardCascadeArgs,
): Promise<OutwardCascadeResult> {
  const { tx, companyId, adminUserId, dcCode, purchaseOrderLineId } = args;
  // The op's sent counter is whole pieces. A send tied to an op is refused a
  // fraction (applyOutwardToJcOp); a pre-S9 challan was rounded when it went
  // out, so it is rounded the same way coming back.
  const qty = Math.round(args.qty);

  await lockOpForPoLine(tx, companyId, purchaseOrderLineId);
  const rows = await tx
    .select({
      id: jcOps.id,
      opSeq: jcOps.opSeq,
      jobCardId: jcOps.jobCardId,
      outsourceStatus: jcOps.outsourceStatus,
      outsourceSentQty: jcOps.outsourceSentQty,
      outsourceDcNo: jcOps.outsourceDcNo,
    })
    .from(jcOps)
    // Same 0118 hop as loadOutwardSendable: cancel a challan raised against ANY
    // of the op's purchase order lines and the sent qty comes back off the op.
    .innerJoin(
      jcOpPoLines,
      and(
        eq(jcOpPoLines.jcOpId, jcOps.id),
        eq(jcOpPoLines.companyId, companyId),
        isNull(jcOpPoLines.deletedAt),
      ),
    )
    .where(
      and(
        eq(jcOpPoLines.purchaseOrderLineId, purchaseOrderLineId),
        eq(jcOps.companyId, companyId),
        // Dual-lane (ADR-081): match by the OSP PO line regardless of op_type, so
        // a PROCESS op carrying an OSP balance also gets its sent-qty tracked
        // (not only whole op_type='outsource' ops).
        isNull(jcOps.deletedAt),
      ),
    )
    .limit(1);
  const op = rows[0];
  if (!op) return { fired: false };

  const jcRows = await tx
    .select({ code: jobCards.code })
    .from(jobCards)
    .where(eq(jobCards.id, op.jobCardId))
    .limit(1);
  const jcCode = jcRows[0]?.code ?? '';

  const prevStatus = op.outsourceStatus ?? null;
  // Read under the op lock (lockOpForPoLine), so this equals what the
  // one-statement decrement below leaves behind.
  const newSentQty = Math.max(0, op.outsourceSentQty - qty);
  // Downgrade status only if we drained to 0 AND we were 'sent' (not yet
  // received-back — receive flow lands in T-059b and shouldn't downgrade).
  const nextStatus = newSentQty === 0 && prevStatus === 'sent' ? 'po_created' : prevStatus;
  const nextDcNo = op.outsourceDcNo === dcCode ? null : op.outsourceDcNo;

  // S6 — one-statement counter, clamped at 0 (the 0181 CHECK also keeps
  // returned ≤ sent, so a cancel can never take back pieces already returned).
  await tx
    .update(jcOps)
    .set({
      outsourceSentQty: sql`GREATEST(0, ${jcOps.outsourceSentQty} - ${qty})`,
      outsourceDcNo: nextDcNo,
      outsourceStatus: nextStatus as typeof op.outsourceStatus,
      updatedBy: adminUserId,
    })
    .where(eq(jcOps.id, op.id));

  return {
    fired: true,
    jcOpId: op.id,
    jcCode,
    jobCardId: op.jobCardId,
    opSeq: op.opSeq,
    prevStatus,
    nextStatus: nextStatus ?? 'sent',
    newSentQty,
  };
}

// (writeStoreTxnOnDcIssue / reverseStoreTxnOnDcCancel removed in ADR-067 —
// OSP send is stock-neutral; see the header note above.)
