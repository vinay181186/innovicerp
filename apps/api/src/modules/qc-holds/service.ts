// ADR-340 — QC Hold, the third QC decision beside Accepted and Deviated. The
// ONE writer and the ONE reader of public.qc_holds (migration 0276, §20.1);
// ./release.ts is its release half.
//
// Held pieces STAY in QC Pending: no stock, no next operation, no NC. While a
// hold is open its pieces cannot be accepted, deviated or held again:
//
//   can inspect now = QC Pending − open Hold Qty
//
// Placing: a QC writer (party-grn/qc.ts, incoming-qc/service.ts, op-entry
// submitQcLog, ./place-op-hold.ts) takes ITS OWN row lock on the line / jc_op,
// reads openHoldQtyTx and QC Pending under it, calls assertInspectable, and
// then placeQcHoldTx in the same transaction. Releasing takes the same locks.
//
// Every other writer that would remove a held line / operation, or lower its
// QC Pending, calls openQcHoldBlockers, assertNoOpenQcHolds or
// assertJobCardQcHoldsFit (below).
//
// Not the Job Card operation hold (lib/jc-op-hold.ts), which stops the op.

import type { CancelBlocker, QcHold } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { qcHolds } from '../../db/schema';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { cardPoLineIds } from '../../lib/card-po-lines';
import { createdByNameSql } from '../../lib/created-by-sql';
import { ConflictError, ValidationError } from '../../lib/errors';
import { roundQty } from '../../lib/stock-ledger';
import { emitActivityLog } from '../activity-log/service';
import { jcOpRef } from '../op-entry/audit';

export type QcHoldTargetKind = 'party_grn_line' | 'grn_line' | 'jc_op';
export interface QcHoldTarget {
  kind: QcHoldTargetKind;
  id: string;
}

const TARGET_COLUMN: Record<QcHoldTargetKind, SQL> = {
  party_grn_line: sql`qh.party_grn_line_id`,
  grn_line: sql`qh.goods_receipt_note_line_id`,
  jc_op: sql`qh.jc_op_id`,
};
/** The open-hold test over alias qh. */
export const OPEN_HOLD = sql`qh.released_at IS NULL AND qh.deleted_at IS NULL`;

export const uuidList = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );

// ─── Reads ──────────────────────────────────────────────────────────────────

/** The open holds of one line / operation as a JSON array, oldest first — a
 *  column for a list SELECT (no query per row). `targetId` must be written
 *  alias-qualified, e.g. sql`pgl.id`. Read it back with toQcHolds. */
export function openQcHoldsSql(kind: QcHoldTargetKind, targetId: SQL): SQL {
  return sql`(SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', qh.id,
      'holdQty', qh.hold_qty,
      'qcHoldReason', qh.hold_reason,
      'qcHeldAt', to_char(qh.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'qcHeldByName', ${createdByNameSql(sql`qh.created_by`)}
    ) ORDER BY qh.created_at, qh.id), '[]'::jsonb)
    FROM public.qc_holds qh WHERE ${TARGET_COLUMN[kind]} = ${targetId} AND ${OPEN_HOLD})`;
}

export function toQcHolds(v: unknown): QcHold[] {
  if (!Array.isArray(v)) return [];
  return (v as Array<Record<string, unknown>>).map((h) => ({
    id: String(h['id']),
    holdQty: Number(h['holdQty']),
    qcHoldReason: String(h['qcHoldReason']),
    qcHeldAt: String(h['qcHeldAt']),
    qcHeldByName: (h['qcHeldByName'] as string | null) ?? null,
  }));
}

/** Σ open Hold Qty of one line / operation. Call under its row lock. */
export async function openHoldQtyTx(
  tx: DbTransaction,
  companyId: string,
  target: QcHoldTarget,
): Promise<number> {
  const rows = (await tx.execute(sql`
    SELECT COALESCE(SUM(qh.hold_qty), 0) AS qty FROM public.qc_holds qh
     WHERE ${TARGET_COLUMN[target.kind]} = ${target.id}::uuid
       AND qh.company_id = ${companyId}::uuid AND ${OPEN_HOLD}
  `)) as unknown as Array<{ qty: string | number }>;
  return roundQty(Number(rows[0]?.qty ?? 0));
}

/** One hold with the document it sits on. */
export interface HoldRow {
  id: string;
  holdQty: number;
  releasedAt: Date | string | null;
  releasedByName: string | null;
  partyGrnLineId: string | null;
  grnLineId: string | null;
  jcOpId: string | null;
  docId: string;
  docCode: string;
  lineNo: number | null;
  opSeq: number | null;
  operation: string | null;
}

export async function readHolds(
  tx: DbTransaction,
  companyId: string,
  where: SQL,
): Promise<Array<HoldRow & { at: string; opRef: string | null; lineRef: string | null }>> {
  const rows = (await tx.execute(sql`
    SELECT qh.id, qh.hold_qty AS "holdQty", qh.released_at AS "releasedAt",
           ${createdByNameSql(sql`qh.released_by`)} AS "releasedByName",
           qh.party_grn_line_id AS "partyGrnLineId", qh.goods_receipt_note_line_id AS "grnLineId",
           qh.jc_op_id AS "jcOpId", COALESCE(pg.id, gh.id, jc.id) AS "docId",
           COALESCE(pg.code, gh.code, jc.code) AS "docCode",
           COALESCE(pgl.line_no, gl.line_no) AS "lineNo", jo.op_seq AS "opSeq", jo.operation
      FROM public.qc_holds qh
      LEFT JOIN public.party_grn_lines pgl ON pgl.id = qh.party_grn_line_id
      LEFT JOIN public.party_grn pg ON pg.id = pgl.party_grn_id
      LEFT JOIN public.goods_receipt_note_lines gl ON gl.id = qh.goods_receipt_note_line_id
      LEFT JOIN public.goods_receipt_notes gh ON gh.id = gl.goods_receipt_note_id
      LEFT JOIN public.jc_ops jo ON jo.id = qh.jc_op_id
      LEFT JOIN public.job_cards jc ON jc.id = jo.job_card_id
     WHERE qh.company_id = ${companyId}::uuid AND qh.deleted_at IS NULL AND ${where}
     ORDER BY qh.created_at, qh.id
  `)) as unknown as HoldRow[];
  return rows.map((r) => {
    const opRef = r.opSeq != null ? jcOpRef(Number(r.opSeq), r.operation) : null;
    return {
      ...r,
      holdQty: Number(r.holdQty),
      at: opRef ? `${r.docCode} ${opRef}` : `${r.docCode} Ln ${r.lineNo}`,
      opRef,
      lineRef: opRef ? null : `Line ${r.lineNo}`,
    };
  });
}

type HoldEntity = 'PartyGrn' | 'GoodsReceiptNote' | 'JobCard';
export const entityOf = (h: HoldRow): HoldEntity =>
  h.partyGrnLineId ? 'PartyGrn' : h.grnLineId ? 'GoodsReceiptNote' : 'JobCard';
const HREF: Record<HoldEntity, string> = {
  PartyGrn: '/party-grn/',
  GoodsReceiptNote: '/goods-receipt-notes/',
  JobCard: '/job-cards/',
};

// ─── The limit ──────────────────────────────────────────────────────────────

/**
 * accepted + deviated + new hold <= QC Pending − open Hold Qty. Refuses only
 * what QC Hold adds: with nothing held and no new hold it says nothing, so the
 * caller keeps its own QC Pending message.
 */
export function assertInspectable(v: {
  /** "PGRN-00012 Ln 1" — leads the message; omit when the screen names it. */
  at?: string;
  pending: number;
  held: number;
  inspected: number;
  newHold: number;
}): void {
  const total = roundQty(v.inspected + v.newHold);
  const free = Math.max(0, roundQty(v.pending - v.held));
  if (total <= free) return;
  const lead = v.at ? `${v.at}: ` : '';
  if (v.held > 0) {
    throw new ValidationError(
      `${lead}QC Pending ${v.pending}, ${v.held} on QC Hold: ` +
        `${free > 0 ? `only ${free}` : 'nothing'} can be inspected. Release the QC Hold first.`,
    );
  }
  if (v.newHold > 0) {
    throw new ValidationError(
      `${lead}Accepted + Deviated + Hold (${total}) cannot be more than QC Pending (${v.pending}).`,
    );
  }
}

// ─── Place ──────────────────────────────────────────────────────────────────

/** Put pieces on hold: the row and its activity entry. The caller holds the
 *  target's row lock and has passed assertInspectable. */
export async function placeQcHoldTx(
  tx: DbTransaction,
  companyId: string,
  target: QcHoldTarget,
  qty: number,
  reason: string | undefined,
  user: AuthContext,
): Promise<void> {
  const holdReason = (reason ?? '').trim();
  if (!holdReason) {
    throw new ValidationError('A Hold Reason is required when any quantity is held.');
  }
  const inserted = await tx
    .insert(qcHolds)
    .values({
      companyId,
      partyGrnLineId: target.kind === 'party_grn_line' ? target.id : null,
      goodsReceiptNoteLineId: target.kind === 'grn_line' ? target.id : null,
      jcOpId: target.kind === 'jc_op' ? target.id : null,
      holdQty: roundQty(qty),
      holdReason,
      createdBy: user.id,
      updatedBy: user.id,
    })
    .returning({ id: qcHolds.id });
  const h = (await readHolds(tx, companyId, sql`qh.id = ${inserted[0]!.id}::uuid`))[0]!;
  await emitActivityLog(
    tx,
    {
      action: 'QC_HOLD',
      entity: entityOf(h),
      entityId: h.docId,
      refId: h.docCode,
      lineRef: h.lineRef,
      opRef: h.opRef,
      qty: h.holdQty,
      reason: holdReason,
      detail: `${h.at} — ${h.holdQty} put on QC Hold — ${holdReason}`,
    },
    companyId,
    user,
  );
}

// ─── Refusals for the other writers ─────────────────────────────────────────

/** Which holds: these lines / operations, or everything on these Job Cards —
 *  their operations and the GRN lines of their vendor returns. */
export type QcHoldScope =
  | { kind: QcHoldTargetKind; ids: readonly string[] }
  | { jobCardIds: readonly string[] };

async function openByPlace(tx: DbTransaction, companyId: string, scope: QcHoldScope) {
  const ids = 'jobCardIds' in scope ? scope.jobCardIds : scope.ids;
  if (ids.length === 0) return [];
  const list = uuidList(ids);
  const where =
    'jobCardIds' in scope
      ? sql`(qh.jc_op_id IN (SELECT o.id FROM public.jc_ops o WHERE o.job_card_id IN (${list}))
          OR qh.goods_receipt_note_line_id IN (
            SELECT l.id FROM public.goods_receipt_note_lines l
             WHERE l.purchase_order_line_id IN ${cardPoLineIds(list)})
          OR qh.goods_receipt_note_line_id IN (
            SELECT l.id FROM public.goods_receipt_note_lines l
              JOIN public.goods_receipt_notes g ON g.id = l.goods_receipt_note_id
              JOIN public.purchase_orders po ON po.id = g.purchase_order_id
              JOIN public.purchase_requests pr ON pr.id = po.pr_id
              JOIN public.jc_ops o ON o.id = pr.source_jc_op_id
             WHERE o.job_card_id IN (${list})))`
      : sql`${TARGET_COLUMN[scope.kind]} IN (${list})`;
  const byPlace = new Map<string, { at: string; href: string; qty: number }>();
  for (const h of await readHolds(tx, companyId, sql`${OPEN_HOLD} AND ${where}`)) {
    const cur = byPlace.get(h.at) ?? { at: h.at, href: `${HREF[entityOf(h)]}${h.docId}`, qty: 0 };
    byPlace.set(h.at, { ...cur, qty: roundQty(cur.qty + h.holdQty) });
  }
  return [...byPlace.values()];
}

/** Cancel blockers (ADR-235): one per line / operation with an open QC Hold. */
export async function openQcHoldBlockers(
  tx: DbTransaction,
  companyId: string,
  scope: QcHoldScope,
): Promise<CancelBlocker[]> {
  return (await openByPlace(tx, companyId, scope)).map((p) => ({
    docLabel: 'QC Hold',
    docNo: p.at,
    href: p.href,
    reason: `${p.qty} on QC Hold — Release the QC Hold first`,
  }));
}

/** Refuse an edit / removal / stop while a hold is open. Call under the lock
 *  that placing a hold takes. `what` = "it cannot be edited". */
export async function assertNoOpenQcHolds(
  tx: DbTransaction,
  companyId: string,
  scope: QcHoldScope,
  what: string,
): Promise<void> {
  const open = await openByPlace(tx, companyId, scope);
  if (open.length === 0) return;
  const list = open.map((p) => `${p.at}: ${p.qty} on QC Hold`).join('; ');
  throw new ConflictError(`${list}, so ${what}. Release the QC Hold first.`);
}

/**
 * For a writer that moves a Job Card's figures or routing: call AFTER its
 * writes, in its transaction (the throw takes them back). Refuses when an op
 * with an open hold was removed, or its QC Pending fell below its Hold Qty.
 */
export async function assertJobCardQcHoldsFit(
  tx: DbTransaction,
  companyId: string,
  jobCardId: string,
): Promise<void> {
  const held = (await tx.execute(sql`
    SELECT o.id, o.op_seq AS "opSeq", o.operation, jc.code AS "jcCode",
           (o.deleted_at IS NOT NULL) AS removed, SUM(qh.hold_qty) AS qty
      FROM public.qc_holds qh
      JOIN public.jc_ops o ON o.id = qh.jc_op_id
      JOIN public.job_cards jc ON jc.id = o.job_card_id
     WHERE o.job_card_id = ${jobCardId}::uuid AND qh.company_id = ${companyId}::uuid AND ${OPEN_HOLD}
     GROUP BY o.id, jc.code
     ORDER BY o.op_seq
  `)) as unknown as Array<{
    id: string;
    opSeq: number;
    operation: string | null;
    jcCode: string;
    removed: boolean;
    qty: string | number;
  }>;
  if (held.length === 0) return;
  const pendingRows = (await tx.execute(sql`
    SELECT jc_op_id AS id, qc_pending AS pending FROM public.v_jc_op_status
     WHERE jc_op_id IN (${uuidList(held.map((h) => h.id))})
  `)) as unknown as Array<{ id: string; pending: string | number }>;
  const pendingById = new Map(pendingRows.map((r) => [r.id, Number(r.pending)]));
  for (const h of held) {
    const qty = Number(h.qty);
    const pending = pendingById.get(h.id) ?? 0;
    if (!h.removed && pending >= qty) continue;
    const at = `${h.jcCode} ${jcOpRef(Number(h.opSeq), h.operation)}`;
    throw new ConflictError(
      h.removed
        ? `${at}: ${qty} on QC Hold, so it cannot be removed. Release the QC Hold first.`
        : `${at}: ${qty} on QC Hold, but this would leave only ${pending} QC Pending. Release the QC Hold first.`,
    );
  }
}
