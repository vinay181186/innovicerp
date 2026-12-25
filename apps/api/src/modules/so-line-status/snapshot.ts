// SO Line / Qty Status (ADR-358) — THE one writer of so_line_status_snapshots
// (§20.1). Called ONLY from so-jwso-status/snapshot-job.ts takeSoStatusSnapshot,
// inside its transaction and after its advisory lock. Same steps as the JWSO
// line copy (jwso-line-status/snapshot.ts): upsert today's rows, then
// soft-delete today's rows this run did not touch. A past day is never touched.

import type { SoLineRow } from '@innovic/shared';
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { soLineStatusSnapshots } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { logger } from '../../lib/logger';
import { JWSO_LINE_SNAPSHOT_CHUNK } from '../jwso-line-status/constants';
import { loadSoLineRows } from './figures';

/** Write (or refresh) today's saved copy of every SO line for one company. */
export async function writeSoLineSnapshot(
  tx: DbTransaction,
  companyId: string,
  snapDate: string,
  takenAt: Date,
): Promise<number> {
  const rows: SoLineRow[] = await loadSoLineRows(tx, companyId);
  const t = soLineStatusSnapshots;
  for (let i = 0; i < rows.length; i += JWSO_LINE_SNAPSHOT_CHUNK) {
    const chunk = rows.slice(i, i + JWSO_LINE_SNAPSHOT_CHUNK);
    await tx
      .insert(t)
      .values(chunk.map((r) => ({ ...r, companyId, snapDate, takenAt })))
      .onConflictDoUpdate({
        target: [t.companyId, t.snapDate, t.soLineId],
        targetWhere: sql`deleted_at IS NULL`,
        set: {
          soId: sql`excluded.so_id`,
          soCode: sql`excluded.so_code`,
          soCreatedAt: sql`excluded.so_created_at`,
          soCreatedByName: sql`excluded.so_created_by_name`,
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
          rcState: sql`excluded.rc_state`,
          proNos: sql`excluded.pro_nos`,
          jcNos: sql`excluded.jc_nos`,
          jcCount: sql`excluded.jc_count`,
          jcQty: sql`excluded.jc_qty`,
          jcStarted: sql`excluded.jc_started`,
          completedQty: sql`excluded.completed_qty`,
          dispatchedQty: sql`excluded.dispatched_qty`,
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

/** The call snapshot-job.ts makes: the SO line copy runs in a SAVEPOINT, so a
 *  failure here is logged and rolled back alone — the order and
 *  JWSO line copies of the same run still commit. */
export async function writeSoLineSnapshotSafely(
  tx: DbTransaction,
  companyId: string,
  snapDate: string,
  takenAt: Date,
): Promise<void> {
  try {
    const n = await tx.transaction((sp) =>
      writeSoLineSnapshot(sp as DbTransaction, companyId, snapDate, takenAt),
    );
    logger.info({ companyId, rows: n }, 'SO line status snapshot');
  } catch (err) {
    logger.error({ err, companyId }, 'SO line status snapshot failed');
  }
}
