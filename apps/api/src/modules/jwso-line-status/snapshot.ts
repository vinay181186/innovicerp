// JWSO Line / Qty Status (ADR-333) — THE one writer of jwso_line_status_snapshots
// (§20.1). Called ONLY from so-jwso-status/snapshot-job.ts takeSoStatusSnapshot,
// inside its transaction and after its advisory lock, so one API instance writes
// and both saved copies of a run carry the same taken_at.
//
//   1. rows = loadJwsoLineRows (the one reader, same as the live screen);
//   2. upsert today's row per JWSO line (ON CONFLICT on the live unique index);
//   3. soft-delete today's rows whose line left the set — their taken_at is
//      older than this run's. A past day is never touched.

import type { JwsoLineRow } from '@innovic/shared';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { jwsoLineStatusSnapshots } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { logger } from '../../lib/logger';
import { JWSO_LINE_SNAPSHOT_CHUNK } from './constants';
import { loadJwsoLineRows } from './figures';

/** Write (or refresh) today's saved copy of every JWSO line for one company. */
export async function writeJwsoLineSnapshot(
  tx: DbTransaction,
  companyId: string,
  snapDate: string,
  takenAt: Date,
): Promise<number> {
  const rows: JwsoLineRow[] = await loadJwsoLineRows(tx, companyId);
  const t = jwsoLineStatusSnapshots;
  for (let i = 0; i < rows.length; i += JWSO_LINE_SNAPSHOT_CHUNK) {
    const chunk = rows.slice(i, i + JWSO_LINE_SNAPSHOT_CHUNK);
    await tx
      .insert(t)
      .values(chunk.map((r) => ({ ...r, companyId, snapDate, takenAt, source: 'saved' as const })))
      .onConflictDoUpdate({
        target: [t.companyId, t.snapDate, t.jwLineId],
        targetWhere: sql`deleted_at IS NULL`,
        set: {
          jwId: sql`excluded.jw_id`,
          jwCode: sql`excluded.jw_code`,
          jwCreatedAt: sql`excluded.jw_created_at`,
          jwCreatedByName: sql`excluded.jw_created_by_name`,
          customerName: sql`excluded.customer_name`,
          lineNo: sql`excluded.line_no`,
          clientPoLineNo: sql`excluded.client_po_line_no`,
          itemCode: sql`excluded.item_code`,
          drawingRev: sql`excluded.drawing_rev`,
          partName: sql`excluded.part_name`,
          orderQty: sql`excluded.order_qty`,
          planNos: sql`excluded.plan_nos`,
          planCount: sql`excluded.plan_count`,
          planQty: sql`excluded.plan_qty`,
          rmReceivedQty: sql`excluded.rm_received_qty`,
          rmStatus: sql`excluded.rm_status`,
          rcState: sql`excluded.rc_state`,
          proNos: sql`excluded.pro_nos`,
          jcNos: sql`excluded.jc_nos`,
          jcCount: sql`excluded.jc_count`,
          jcQty: sql`excluded.jc_qty`,
          jcStarted: sql`excluded.jc_started`,
          completedQty: sql`excluded.completed_qty`,
          returnedQty: sql`excluded.returned_qty`,
          source: sql`excluded.source`,
          takenAt: sql`excluded.taken_at`,
        },
      });
  }

  // Lines no longer in the set: every row this run wrote carries takenAt.
  await tx
    .update(t)
    .set({ deletedAt: sql`now()` })
    .where(
      and(
        eq(t.companyId, companyId),
        eq(t.snapDate, snapDate),
        isNull(t.deletedAt),
        ne(t.takenAt, takenAt),
      ),
    );
  return rows.length;
}

/** The call snapshot-job.ts makes: the JWSO line copy runs in a SAVEPOINT, so a
 *  failure here is logged and rolled back alone — the ADR-325 order copy of
 *  the same run still commits. */
export async function writeJwsoLineSnapshotSafely(
  tx: DbTransaction,
  companyId: string,
  snapDate: string,
  takenAt: Date,
): Promise<void> {
  try {
    const n = await tx.transaction((sp) =>
      writeJwsoLineSnapshot(sp as DbTransaction, companyId, snapDate, takenAt),
    );
    logger.info({ companyId, rows: n }, 'JWSO line status snapshot');
  } catch (err) {
    logger.error({ err, companyId }, 'JWSO line status snapshot failed');
  }
}
