// ADR-359 — puts a lost Drawing Register link back on an SO / JWSO's lines and
// plans, from the Rev the line shows (0234 had removed it from JWSO lines on
// Rev 0). Runs at the end of every order save, on the STORED Rev, whether or
// not that line was edited.
//
// It only repairs, so it never fails or delays the save it runs in:
//   • a line whose work is already made, bought, booked or sent (ADR-352
//     'blocked') keeps no link — its stock was booked without a Rev — but its
//     plans still get theirs, so the next Production Order can be raised;
//   • an Obsolete Rev is left for the user to change;
//   • a plan someone else holds (a Production Order being made) is not waited
//     for: Create Production Order holds the plan and then wants the line we
//     hold. That line is left for the next save.

import {
  ActivityAction,
  isRevWorkAllowed,
  itemRevLabel,
  normalizeRevStatus,
} from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { itemRevisionChanges } from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { isNothingToApprove } from '../../lib/errors';
import { findItemRevision, resolveItemRevision } from '../../lib/item-revision';
import { emitActivityLog } from '../activity-log/service';
import { backfillPlansFromRouteCard, readRouteCardRawMaterial } from '../plans/rm-backfill';
import { type LineKind, readLineRevRules } from './line-rev';

interface UnlinkedLine {
  id: string;
  lineNo: number;
  itemId: string;
  itemCode: string;
  revision: string;
  itemRevisionId: string | null;
  drawingNo: string | null;
  docCode: string;
}

const uuids = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((i) => sql`${i}::uuid`),
    sql`, `,
  );

/** Returns how many lines and plans got their link back. */
export async function restoreOrderRevLinks(
  tx: DbTransaction,
  user: AuthContext,
  companyId: string,
  kind: LineKind,
  orderId: string,
): Promise<number> {
  const so = kind === 'so';
  const lineTable = sql.raw(so ? 'sales_order_lines' : 'job_work_order_lines');
  const orderTable = sql.raw(so ? 'sales_orders' : 'job_work_orders');
  const orderCol = sql.raw(so ? 'sales_order_id' : 'job_work_order_id');
  const planCol = sql.raw(so ? 'so_line_id' : 'jw_line_id');
  const co = sql`${companyId}::uuid`;

  const lines = (await tx.execute(sql`
    SELECT l.id, l.line_no AS "lineNo", l.item_id AS "itemId", i.code AS "itemCode", l.revision,
           l.item_revision_id AS "itemRevisionId", l.drawing_no AS "drawingNo", h.code AS "docCode"
      FROM public.${lineTable} l
      JOIN public.${orderTable} h ON h.id = l.${orderCol}
      JOIN public.items i ON i.id = l.item_id AND i.procurement_type = 'make'
     WHERE l.${orderCol} = ${orderId}::uuid AND l.company_id = ${co} AND l.deleted_at IS NULL
       AND l.status::text NOT IN ('closed', 'cancelled')
       AND NULLIF(BTRIM(l.revision), '') IS NOT NULL
       AND (l.item_revision_id IS NULL OR EXISTS (
         SELECT 1 FROM public.plans p
          WHERE p.${planCol} = l.id AND p.item_id = l.item_id AND p.deleted_at IS NULL
            AND p.plan_status = 'planned' AND p.item_revision_id IS NULL))
     ORDER BY l.line_no
       FOR UPDATE OF l`)) as unknown as UnlinkedLine[];
  if (lines.length === 0) return 0;

  const lineIds = lines.map((l) => l.id);
  const planWhere = sql`company_id = ${co} AND deleted_at IS NULL
    AND plan_status <> 'cancelled' AND ${planCol} IN (${uuids(lineIds)})`;
  const held = new Set(
    (
      (await tx.execute(sql`
        SELECT id FROM public.plans WHERE ${planWhere}
         ORDER BY id FOR UPDATE SKIP LOCKED`)) as unknown as Array<{ id: string }>
    ).map((p) => p.id),
  );
  const plans = (await tx.execute(sql`
    SELECT id, code, ${planCol} AS "lineId", item_id AS "itemId",
           (plan_status = 'planned' AND item_revision_id IS NULL) AS "unlinked"
      FROM public.plans WHERE ${planWhere} ORDER BY code`)) as unknown as Array<{
    id: string;
    code: string;
    lineId: string;
    itemId: string | null;
    unlinked: boolean;
  }>;
  // Read under those locks: no Production Order can appear after this.
  const rules = await readLineRevRules(
    tx,
    companyId,
    kind,
    lines.filter((l) => !l.itemRevisionId).map((l) => l.id),
  );

  let restored = 0;
  for (const l of lines) {
    const own = plans.filter((p) => p.lineId === l.id);
    if (own.some((p) => !held.has(p.id))) continue;
    const linkLine = !l.itemRevisionId && rules.get(l.id)?.rule !== 'blocked';
    const toLink = own.filter((p) => p.unlinked && p.itemId === l.itemId);
    if (!linkLine && toLink.length === 0) continue;

    const known = await findItemRevision(tx, companyId, l.itemId, l.revision);
    if (known && !isRevWorkAllowed(normalizeRevStatus(known.releaseStatus))) continue;
    const rev = await resolveItemRevision(tx, user, companyId, {
      itemId: l.itemId,
      rev: l.revision,
      sourceType: so ? 'so_line' : 'jw_line',
      sourceRef: `${l.docCode} ln ${l.lineNo}`,
      drawingNo: l.drawingNo,
    });
    if (!rev) continue;
    const label = itemRevLabel(l.itemCode, rev.rev);
    const change = { field: 'drawingRev', label: 'Drawing Rev', before: null, after: label };

    if (linkLine) {
      await tx.execute(sql`
        UPDATE public.${lineTable}
           SET item_revision_id = ${rev.id}::uuid,
               drawing_file_path = COALESCE(${rev.drawingFilePath}::text, drawing_file_path),
               drawing_no = COALESCE(NULLIF(BTRIM(drawing_no), ''), ${rev.drawingNo}::text),
               updated_by = ${user.id}::uuid
         WHERE id = ${l.id}::uuid AND item_revision_id IS NULL`);
      await tx.insert(itemRevisionChanges).values({
        companyId,
        soLineId: so ? l.id : null,
        jwLineId: so ? null : l.id,
        fromItemRevisionId: null,
        toItemRevisionId: rev.id,
        movedDocs: toLink.map((p) => p.code),
        keptDocs: [],
        createdBy: user.id,
        updatedBy: user.id,
      });
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.Edit,
          entity: so ? 'SalesOrder' : 'JobWorkOrder',
          entityId: orderId,
          refId: l.docCode,
          lineRef: `Line ${l.lineNo}`,
          changes: [change],
          detail: `${l.docCode} ln ${l.lineNo} linked to Drawing Rev ${label}`,
        },
        companyId,
        user,
      );
      restored++;
    }
    if (toLink.length === 0) continue;
    const planIds = toLink.map((p) => p.id);
    await tx.execute(sql`
      UPDATE public.plans
         SET item_revision_id = ${rev.id}::uuid, updated_by = ${user.id}::uuid, updated_at = now()
       WHERE id IN (${uuids(planIds)}) AND item_revision_id IS NULL`);
    for (const p of toLink) {
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.Edit,
          entity: 'Plan',
          entityId: p.id,
          refId: p.code,
          changes: [change],
          detail: `Linked to Drawing Rev ${label} with ${l.docCode} ln ${l.lineNo}`,
        },
        companyId,
        user,
      );
    }
    // An unlinked plan could not read its Rev's Route Card: fill its blank RM now.
    const rm = await readRouteCardRawMaterial(tx, companyId, l.itemId, rev.id);
    if (rm) await backfillPlansFromRouteCard(tx, companyId, l.itemId, rm, user, planIds);
    restored += toLink.length;
  }
  return restored;
}

/**
 * With Document Edit Approval ON, saving an order nobody changed answers
 * "Nothing changed to approve" and never reaches the writer. Putting a lost
 * link back changes nothing the user sees, so it needs no approval: do it here.
 * Any other error, or an order with nothing to repair, is thrown on.
 */
export async function restoreLinksInstead(
  e: unknown,
  user: AuthContext,
  companyId: string,
  kind: LineKind,
  orderId: string,
): Promise<'restored'> {
  if (!isNothingToApprove(e)) throw e;
  const n = await withUserContext(user, (tx) =>
    restoreOrderRevLinks(tx, user, companyId, kind, orderId),
  );
  if (n === 0) throw e;
  return 'restored';
}
