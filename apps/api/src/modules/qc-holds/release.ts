// POST /qc-holds/release (ADR-340) — Release QC Hold. The release half of
// ./service.ts: same table, same locks as the writers that place a hold.

import type { QcHoldsResult, ReleaseQcHoldsInput } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { primeAccess, requireFormAccess } from '../../lib/access';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { fmtDateTime } from '../../lib/format-date';
import { emitActivityLogBatch } from '../activity-log/service';
import { entityOf, type HoldRow, OPEN_HOLD, readHolds, uuidList } from './service';

/** Lock what the holds sit on, in the order the QC writers take it: Party GRN
 *  headers, Party GRN lines, GRN lines, Job Card ops — each in id order. */
async function lockParents(tx: DbTransaction, holds: readonly HoldRow[]): Promise<void> {
  const steps: Array<[SQL, (h: HoldRow) => string | null]> = [
    [sql`public.party_grn`, (h) => (h.partyGrnLineId ? h.docId : null)],
    [sql`public.party_grn_lines`, (h) => h.partyGrnLineId],
    [sql`public.goods_receipt_note_lines`, (h) => h.grnLineId],
    [sql`public.jc_ops`, (h) => h.jcOpId],
  ];
  for (const [table, idOf] of steps) {
    const ids = [...new Set(holds.map(idOf).filter((x): x is string => x != null))];
    if (ids.length === 0) continue;
    await tx.execute(
      sql`SELECT id FROM ${table} WHERE id IN (${uuidList(ids)}) ORDER BY id FOR UPDATE`,
    );
  }
}

/** Release QC Hold — all the picked holds or none. The pieces go back to be
 *  inspected; nothing else moves. */
export async function releaseQcHolds(
  input: ReleaseQcHoldsInput,
  user: AuthContext,
): Promise<QcHoldsResult> {
  await primeAccess(user);
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  const companyId = user.companyId;
  const ids = [...new Set(input.holdIds)];
  const note = input.releaseNote.trim();
  if (!note) throw new ValidationError('Release Note is required.');
  const picked = sql`qh.id IN (${uuidList(ids)})`;

  return withUserContext(user, async (tx) => {
    const found = await readHolds(tx, companyId, picked);
    if (found.length !== ids.length) {
      throw new NotFoundError('QC Hold not found. Refresh the page.');
    }
    if (found.some((h) => h.jcOpId)) await requireFormAccess(user, 'qc_submit', 'entry');
    if (found.some((h) => !h.jcOpId)) await requireFormAccess(user, 'qc_incoming', 'entry');

    await lockParents(tx, found);
    // Read again under the locks: a release that committed while we waited.
    const holds = await readHolds(tx, companyId, picked);
    const gone = holds.find((h) => h.releasedAt != null);
    if (gone) {
      throw new ConflictError(
        `${gone.at}: this QC Hold of ${gone.holdQty} was already released by ` +
          `${gone.releasedByName ?? 'another user'} on ${fmtDateTime(gone.releasedAt)}. Refresh the page.`,
      );
    }
    const done = (await tx.execute(sql`
      UPDATE public.qc_holds qh
         SET released_at = now(), released_by = ${user.id}::uuid, release_note = ${note},
             updated_at = now(), updated_by = ${user.id}::uuid
       WHERE ${picked} AND qh.company_id = ${companyId}::uuid AND ${OPEN_HOLD}
      RETURNING qh.id
    `)) as unknown as unknown[];
    if (done.length !== ids.length) {
      throw new ConflictError('A QC Hold was released a moment ago. Refresh the page.');
    }
    await emitActivityLogBatch(
      tx,
      holds.map((h) => ({
        action: 'RELEASE_QC_HOLD',
        entity: entityOf(h),
        entityId: h.docId,
        refId: h.docCode,
        lineRef: h.lineRef,
        opRef: h.opRef,
        qty: h.holdQty,
        reason: note,
        detail: `${h.at} — QC Hold of ${h.holdQty} released — ${note}`,
      })),
      companyId,
      user,
    );
    return { ok: true as const };
  });
}
