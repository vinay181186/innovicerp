// Item + Drawing Rev register (ABC/1) — reads, Replace drawing, Rev change log.
// Contract: packages/shared/src/schemas/item-revision.ts. The register is
// WRITTEN only by lib/item-revision.ts (resolveItemRevision /
// replaceItemRevisionDrawing); this module reads it and calls those.
//
// Read access: any logged-in user of the company — the SO / JWSO / Route Card
// Item + Rev pickers need it (ADR-237 picker pattern; RLS keeps it to the
// company). Replace drawing: Drawing Register Entry (first file) / Edit
// (replace) — checked in lib/item-revision-drawing.ts (ADR-323).

import {
  compareRevision,
  itemRevLabel,
  normalizeRevStatus,
  type ItemRevision,
  type ItemRevisionChange,
  type ItemRevisionDetail,
  type ItemRevisionDrawingEvent,
  type ItemRevisionLinkedDoc,
  type ItemRevisionSource,
  type ListItemRevisionChangesQuery,
  type ListItemRevisionsQuery,
  type ListItemRevisionsResponse,
  type LookupItemRevisionQuery,
  type LookupItemRevisionResponse,
  type ReplaceItemRevisionDrawingInput,
  type RevReleaseInfo,
} from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { AuthorizationError, NotFoundError } from '../../lib/errors';
import { itemNeedsRev, replaceItemRevisionDrawing, revStatusWords } from '../../lib/item-revision';
import { hashDrawingFile } from '../drawing-files/service';
import { likeEscape } from '../../lib/list-query';
import { newestFirst } from '../../lib/list-order';
import { listRevCorrections } from './corrections';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

const ts = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const nameSql = (alias: string): SQL =>
  sql.raw(`COALESCE(NULLIF(btrim(${alias}.full_name), ''), split_part(${alias}.email, '@', 1))`);

/** Register columns + item + the one Route Card (live) for this Item + Rev. */
const REV_SELECT = sql`
  SELECT ir.id, ir.company_id AS "companyId", ir.item_id AS "itemId",
         i.code AS "itemCode", i.name AS "itemName", ir.rev,
         ir.drawing_file_path AS "drawingFilePath", ir.drawing_no AS "drawingNo",
         ir.source_type AS "sourceType", ir.source_ref AS "sourceRef",
         rc.id AS "routeCardId", rc.code AS "routeCardCode",
         ir.release_status AS "releaseStatus", ir.change_note AS "changeNote",
         ir.released_at AS "verifiedAt", ir.released_by AS "verifiedBy",
         CASE WHEN ru.id IS NULL THEN NULL ELSE ${nameSql('ru')} END AS "verifiedByName",
         ir.file_hash AS "fileHash",
         ir.created_at AS "createdAt", ir.created_by AS "createdBy",
         ir.updated_at AS "updatedAt", ir.updated_by AS "updatedBy"
    FROM public.item_revisions ir
    JOIN public.items i ON i.id = ir.item_id
    LEFT JOIN public.users ru ON ru.id = ir.released_by
    LEFT JOIN public.route_cards rc
      ON rc.item_revision_id = ir.id AND rc.company_id = ir.company_id AND rc.deleted_at IS NULL`;

function toItemRevision(r: Record<string, unknown>): ItemRevision {
  const itemCode = (r['itemCode'] as string | null) ?? null;
  return {
    id: r['id'] as string,
    companyId: r['companyId'] as string,
    itemId: r['itemId'] as string,
    itemCode,
    itemName: (r['itemName'] as string | null) ?? null,
    drawingRev: r['rev'] as string,
    label: itemRevLabel(itemCode, r['rev'] as string),
    drawingFilePath: (r['drawingFilePath'] as string | null) ?? null,
    drawingNo: (r['drawingNo'] as string | null) ?? null,
    sourceType: r['sourceType'] as ItemRevisionSource,
    sourceRef: (r['sourceRef'] as string | null) ?? null,
    routeCardId: (r['routeCardId'] as string | null) ?? null,
    routeCardCode: (r['routeCardCode'] as string | null) ?? null,
    releaseStatus: normalizeRevStatus(r['releaseStatus'] as string | null),
    changeNote: (r['changeNote'] as string | null) ?? null,
    verifiedAt: r['verifiedAt'] == null ? null : ts(r['verifiedAt']),
    verifiedBy: (r['verifiedBy'] as string | null) ?? null,
    verifiedByName: (r['verifiedByName'] as string | null) ?? null,
    fileHash: (r['fileHash'] as string | null) ?? null,
    createdAt: ts(r['createdAt']),
    createdBy: (r['createdBy'] as string | null) ?? null,
    updatedAt: ts(r['updatedAt']),
    updatedBy: (r['updatedBy'] as string | null) ?? null,
  };
}

export async function listItemRevisions(
  q: ListItemRevisionsQuery,
  user: AuthContext,
): Promise<ListItemRevisionsResponse> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const term = q.search ? `%${likeEscape(q.search)}%` : null;
    const where = sql`
      WHERE ir.company_id = ${companyId}::uuid AND ir.deleted_at IS NULL
        ${q.itemId ? sql`AND ir.item_id = ${q.itemId}::uuid` : sql``}
        ${
          term
            ? sql`AND (i.code ILIKE ${term} ESCAPE '\\' OR ir.rev ILIKE ${term} ESCAPE '\\'
                     OR (i.code || '/' || ir.rev) ILIKE ${term} ESCAPE '\\')`
            : sql``
        }`;
    const rows = (await tx.execute(sql`
      ${REV_SELECT} ${where}
      ORDER BY ${newestFirst('ir')}
      LIMIT ${q.limit} OFFSET ${q.offset}`)) as unknown as Array<Record<string, unknown>>;
    const totalRows = (await tx.execute(sql`
      SELECT COUNT(*)::int AS n FROM public.item_revisions ir
        JOIN public.items i ON i.id = ir.item_id ${where}`)) as unknown as Array<{ n: number }>;
    return {
      items: rows.map(toItemRevision),
      total: Number(totalRows[0]?.n ?? 0),
      limit: q.limit,
      offset: q.offset,
    };
  });
}

export async function lookupItemRevision(
  q: LookupItemRevisionQuery,
  user: AuthContext,
): Promise<LookupItemRevisionResponse> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const revRequired = await itemNeedsRev(tx, companyId, q.itemId);
    const rows = (await tx.execute(sql`
      ${REV_SELECT}
      WHERE ir.company_id = ${companyId}::uuid AND ir.deleted_at IS NULL
        AND ir.item_id = ${q.itemId}::uuid AND ir.rev = ${q.rev}
      LIMIT 1`)) as unknown as Array<Record<string, unknown>>;
    const revision = rows[0] ? toItemRevision(rows[0]) : null;
    return {
      revision,
      revRequired,
      release: await revReleaseInfo(tx, companyId, q.itemId, revision),
    };
  });
}

/** ADR-323 — this Rev's status and the item's highest VERIFIED Rev, when that
 *  is newer than this one ("Latest verified drawing is ABC/2"). */
async function revReleaseInfo(
  tx: DbTransaction,
  companyId: string,
  itemId: string,
  revision: ItemRevision | null,
): Promise<RevReleaseInfo> {
  const released = (await tx.execute(sql`
    SELECT ir.id, ir.rev, i.code FROM public.item_revisions ir
      JOIN public.items i ON i.id = ir.item_id
     WHERE ir.company_id = ${companyId}::uuid AND ir.item_id = ${itemId}::uuid
       AND ir.deleted_at IS NULL
       AND ir.release_status = ANY(${sql.param(revStatusWords('verified'))}::text[])`)) as unknown as Array<{
    id: string;
    rev: string;
    code: string;
  }>;
  // Highest by compareRevision; a Rev that cannot be compared keeps the first.
  let top: { id: string; rev: string; code: string } | null = null;
  for (const r of released) {
    if (!top || (compareRevision(r.rev, top.rev) ?? 0) > 0) top = r;
  }
  // Named only when it is really newer: it compares HIGHER than this Rev, or
  // this Rev is Obsolete. A Rev newer than the latest verified (ABC/3 typed
  // while ABC/2 is verified) gets no "latest verified" note.
  const newer =
    top &&
    top.id !== revision?.id &&
    (!revision ||
      revision.releaseStatus === 'obsolete' ||
      (compareRevision(top.rev, revision.drawingRev) ?? 0) > 0);
  const other = newer ? top : null;
  return {
    releaseStatus: revision?.releaseStatus ?? null,
    latestReleasedRev: other?.rev ?? null,
    latestReleasedLabel: other ? itemRevLabel(other.code, other.rev) : null,
  };
}

export async function getItemRevision(id: string, user: AuthContext): Promise<ItemRevisionDetail> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const rows = (await tx.execute(sql`
      ${REV_SELECT}
      WHERE ir.id = ${id}::uuid AND ir.company_id = ${companyId}::uuid AND ir.deleted_at IS NULL
      LIMIT 1`)) as unknown as Array<Record<string, unknown>>;
    if (!rows[0]) throw new NotFoundError('Drawing Rev not found');
    const head = toItemRevision(rows[0]);

    const hist = (await tx.execute(sql`
      SELECT d.id, d.item_revision_id AS "itemRevisionId", d.action,
             d.drawing_file_path AS "drawingFilePath", d.drawing_no AS "drawingNo",
             d.reason, d.source_type AS "sourceType", d.source_ref AS "sourceRef",
             d.created_at AS "createdAt", d.created_by AS "createdBy",
             ${nameSql('u')} AS "createdByName"
        FROM public.item_revision_drawings d
        LEFT JOIN public.users u ON u.id = d.created_by
       WHERE d.item_revision_id = ${id}::uuid AND d.company_id = ${companyId}::uuid
         AND d.deleted_at IS NULL
       ORDER BY d.created_at DESC`)) as unknown as Array<Record<string, unknown>>;
    const history: ItemRevisionDrawingEvent[] = hist.map((h) => ({
      id: h['id'] as string,
      itemRevisionId: h['itemRevisionId'] as string,
      action: h['action'] as ItemRevisionDrawingEvent['action'],
      drawingFilePath: (h['drawingFilePath'] as string | null) ?? null,
      drawingNo: (h['drawingNo'] as string | null) ?? null,
      reason: (h['reason'] as string | null) ?? null,
      sourceType: (h['sourceType'] as ItemRevisionSource | null) ?? null,
      sourceRef: (h['sourceRef'] as string | null) ?? null,
      createdAt: ts(h['createdAt']),
      createdBy: (h['createdBy'] as string | null) ?? null,
      createdByName: (h['createdByName'] as string | null) ?? null,
    }));

    // Every live document linked by item_revision_id. SO / JWSO lines name
    // their ORDER (docId = order id, code = order code, lineNo = line no).
    const linked = (await tx.execute(sql`
      SELECT 'so_line' AS "docType", h.id AS "docId", h.code, l.line_no AS "lineNo", l.status::text AS status
        FROM public.sales_order_lines l JOIN public.sales_orders h ON h.id = l.sales_order_id
       WHERE l.item_revision_id = ${id}::uuid AND l.company_id = ${companyId}::uuid
         AND l.deleted_at IS NULL AND h.deleted_at IS NULL
      UNION ALL
      SELECT 'jw_line', h.id, h.code, l.line_no, l.status::text
        FROM public.job_work_order_lines l JOIN public.job_work_orders h ON h.id = l.job_work_order_id
       WHERE l.item_revision_id = ${id}::uuid AND l.company_id = ${companyId}::uuid
         AND l.deleted_at IS NULL AND h.deleted_at IS NULL
      UNION ALL
      SELECT 'route_card', rc.id, rc.code, NULL::int, rc.approval_status::text
        FROM public.route_cards rc
       WHERE rc.item_revision_id = ${id}::uuid AND rc.company_id = ${companyId}::uuid AND rc.deleted_at IS NULL
      UNION ALL
      SELECT 'plan', p.id, p.code, NULL::int, p.plan_status::text
        FROM public.plans p
       WHERE p.item_revision_id = ${id}::uuid AND p.company_id = ${companyId}::uuid AND p.deleted_at IS NULL
      UNION ALL
      SELECT 'production_order', po.id, po.code, NULL::int, po.status::text
        FROM public.production_orders po
       WHERE po.item_revision_id = ${id}::uuid AND po.company_id = ${companyId}::uuid AND po.deleted_at IS NULL
      UNION ALL
      SELECT 'job_card', jc.id, jc.code, NULL::int, js.computed_status
        FROM public.job_cards jc LEFT JOIN public.v_jc_status js ON js.job_card_id = jc.id
       WHERE jc.item_revision_id = ${id}::uuid AND jc.company_id = ${companyId}::uuid AND jc.deleted_at IS NULL
      ORDER BY 1, 3, 4`)) as unknown as Array<Record<string, unknown>>;
    const linkedDocs: ItemRevisionLinkedDoc[] = linked.map((d) => ({
      docType: d['docType'] as ItemRevisionLinkedDoc['docType'],
      docId: d['docId'] as string,
      code: d['code'] as string,
      lineNo: d['lineNo'] == null ? null : Number(d['lineNo']),
      status: (d['status'] as string | null) ?? null,
    }));
    // ADR-290 — drawing corrections, newest first (pending + decided).
    const corrections = await listRevCorrections(tx, companyId, id);
    const used = (await tx.execute(sql`
      SELECT EXISTS (SELECT 1 FROM public.bom_master_lines
                      WHERE child_item_revision_id = ${id}::uuid AND deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM public.ml_bom_lines
                      WHERE child_item_revision_id = ${id}::uuid AND deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM public.ml_plan_nodes n JOIN public.ml_plans m ON m.id = n.ml_plan_id
                      WHERE n.item_revision_id = ${id}::uuid AND n.deleted_at IS NULL
                        AND m.deleted_at IS NULL AND m.status <> 'cancelled')
          OR EXISTS (SELECT 1 FROM public.item_rev_stock_balances
                      WHERE item_revision_id = ${id}::uuid AND on_hand_qty <> 0) AS used`)) as unknown as Array<{
      used: boolean;
    }>;
    return {
      ...head,
      history,
      linkedDocs,
      usedElsewhere: Boolean(used[0]?.used),
      corrections,
    };
  });
}

export async function replaceDrawing(
  id: string,
  input: ReplaceItemRevisionDrawingInput,
  user: AuthContext,
): Promise<ItemRevisionDetail> {
  const companyId = requireCompany(user);
  // ADR-323 — hash the NEW file before the transaction (a storage read is
  // slow): the same file as the verified one keeps the Rev Verified.
  const newFileHash = await hashDrawingFile(input.drawingFilePath.trim());
  await withUserContext(user, (tx) =>
    replaceItemRevisionDrawing(tx, user, companyId, id, {
      drawingFilePath: input.drawingFilePath,
      drawingNo: input.drawingNo,
      reason: input.reason,
      expectedUpdatedAt: input.expectedUpdatedAt,
      newFileHash,
    }),
  );
  return getItemRevision(id, user);
}

export async function listItemRevisionChanges(
  q: ListItemRevisionChangesQuery,
  user: AuthContext,
): Promise<ItemRevisionChange[]> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const filters: SQL[] = [];
    if (q.soLineId) filters.push(sql`c.so_line_id = ${q.soLineId}::uuid`);
    if (q.jwLineId) filters.push(sql`c.jw_line_id = ${q.jwLineId}::uuid`);
    if (q.salesOrderId) filters.push(sql`sl.sales_order_id = ${q.salesOrderId}::uuid`);
    if (q.jobWorkOrderId) filters.push(sql`jl.job_work_order_id = ${q.jobWorkOrderId}::uuid`);
    const rows = (await tx.execute(sql`
      SELECT c.id, c.so_line_id AS "soLineId", c.jw_line_id AS "jwLineId",
             COALESCE(so.code, jw.code) AS "docCode", COALESCE(sl.line_no, jl.line_no) AS "lineNo",
             c.from_item_revision_id AS "fromId", fi.code AS "fromCode", fr.rev AS "fromRev",
             c.to_item_revision_id AS "toId", ti.code AS "toCode", tr.rev AS "toRev",
             c.moved_docs AS "movedDocs", c.kept_docs AS "keptDocs",
             c.created_at AS "createdAt", c.created_by AS "createdBy",
             ${nameSql('u')} AS "createdByName"
        FROM public.item_revision_changes c
        LEFT JOIN public.sales_order_lines sl ON sl.id = c.so_line_id
        LEFT JOIN public.sales_orders so ON so.id = sl.sales_order_id
        LEFT JOIN public.job_work_order_lines jl ON jl.id = c.jw_line_id
        LEFT JOIN public.job_work_orders jw ON jw.id = jl.job_work_order_id
        LEFT JOIN public.item_revisions fr ON fr.id = c.from_item_revision_id
        LEFT JOIN public.items fi ON fi.id = fr.item_id
        JOIN public.item_revisions tr ON tr.id = c.to_item_revision_id
        JOIN public.items ti ON ti.id = tr.item_id
        LEFT JOIN public.users u ON u.id = c.created_by
       WHERE c.company_id = ${companyId}::uuid AND c.deleted_at IS NULL
         AND (${sql.join(filters, sql` OR `)})
       ORDER BY c.created_at DESC`)) as unknown as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r['id'] as string,
      soLineId: (r['soLineId'] as string | null) ?? null,
      jwLineId: (r['jwLineId'] as string | null) ?? null,
      docCode: (r['docCode'] as string | null) ?? null,
      lineNo: r['lineNo'] == null ? null : Number(r['lineNo']),
      fromItemRevisionId: (r['fromId'] as string | null) ?? null,
      fromLabel: r['fromId'] ? itemRevLabel(r['fromCode'] as string, r['fromRev'] as string) : null,
      toItemRevisionId: r['toId'] as string,
      toLabel: itemRevLabel(r['toCode'] as string, r['toRev'] as string),
      movedDocs: (r['movedDocs'] as string[] | null) ?? [],
      keptDocs: (r['keptDocs'] as string[] | null) ?? [],
      createdAt: ts(r['createdAt']),
      createdBy: (r['createdBy'] as string | null) ?? null,
      createdByName: (r['createdByName'] as string | null) ?? null,
    }));
  });
}
