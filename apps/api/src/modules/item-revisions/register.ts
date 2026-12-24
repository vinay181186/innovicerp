// ADR-290 / ADR-323 — Drawing Register list: GET /item-revisions/register.
// One row per live Item + Drawing Rev with its status (Unverified / Verified /
// Obsolete), whether it has a PDF, and how many open SO / JWSO lines and open
// Job Cards use it.
// Right: Drawing Register View. 25 rows a page; Sort & Filter ADR-200.
// Also POST /item-revisions — a new Drawing Rev added in the register
// (createDrawingRev, Drawing Register Entry right).

import {
  ActivityAction,
  type CreateDrawingRevInput,
  itemRevLabel,
  normalizeRevStatus,
  REV_RELEASE_STATUS_LABELS,
  type DrawingRegisterRow,
  type ListDrawingRegisterQuery,
  type ListDrawingRegisterResponse,
} from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { requireFormAccess } from '../../lib/access';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { resolveItemRevision, revStatusSql, revStatusWords } from '../../lib/item-revision';
import { likeEscape, readSf, sfOrderBy, sfWhere } from '../../lib/list-query';
import { newestFirst } from '../../lib/list-order';
import { emitActivityLog } from '../activity-log/service';
import { DRAWING_REGISTER_SF_COLUMNS } from './sf-columns';

/** Order statuses that end a line's open life (header or line). */
const DONE = sql`('closed', 'dispatched', 'cancelled')`;

/** The rows themselves (aliases ir, i, ru, cu, rc) — all the count needs unless
 *  a filter reads one of the three counts below. rc = the one live Route Card of
 *  the Item + Rev (ADR-352; at most one — unique index on route_cards), so it
 *  never multiplies rows, and its search / filter works in the count too. */
const BASE_FROM = sql`
  FROM public.item_revisions ir
  JOIN public.items i ON i.id = ir.item_id
  LEFT JOIN public.users ru ON ru.id = ir.released_by
  LEFT JOIN public.users cu ON cu.id = ir.created_by
  LEFT JOIN public.route_cards rc
    ON rc.item_revision_id = ir.id AND rc.company_id = ir.company_id AND rc.deleted_at IS NULL`;

/** ADR-315 — "SO No.": every live SO / JWSO naming this Rev, newest first
 *  (alias so: `list` for the cell, `codes` for Sort & Filter). */
const ORDERS = sql`
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(jsonb_build_object('kind', o.kind, 'id', o.id, 'code', o.code)
                     ORDER BY o.created_at DESC, o.code) AS list,
           string_agg(o.code, ', ' ORDER BY o.created_at DESC, o.code) AS codes
      FROM (
        SELECT DISTINCT 'so'::text AS kind, h.id, h.code, h.created_at
          FROM public.sales_order_lines l
          JOIN public.sales_orders h ON h.id = l.sales_order_id
         WHERE l.item_revision_id = ir.id AND l.deleted_at IS NULL AND h.deleted_at IS NULL
        UNION
        SELECT DISTINCT 'jw'::text, h.id, h.code, h.created_at
          FROM public.job_work_order_lines l
          JOIN public.job_work_orders h ON h.id = l.job_work_order_id
         WHERE l.item_revision_id = ir.id AND l.deleted_at IS NULL AND h.deleted_at IS NULL
      ) o) so ON TRUE`;

/** Open lines / open Job Cards (aliases ol, oj). */
const COUNTS = sql`
  LEFT JOIN LATERAL (
    SELECT (
      (SELECT COUNT(*) FROM public.sales_order_lines l
         JOIN public.sales_orders h ON h.id = l.sales_order_id
        WHERE l.item_revision_id = ir.id AND l.deleted_at IS NULL AND h.deleted_at IS NULL
          AND h.status::text NOT IN ${DONE} AND l.status::text NOT IN ${DONE})
    + (SELECT COUNT(*) FROM public.job_work_order_lines l
         JOIN public.job_work_orders h ON h.id = l.job_work_order_id
        WHERE l.item_revision_id = ir.id AND l.deleted_at IS NULL AND h.deleted_at IS NULL
          AND h.status::text NOT IN ${DONE} AND l.status::text NOT IN ${DONE})
    )::int AS n) ol ON TRUE
  LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS n FROM public.job_cards jc
      LEFT JOIN public.v_jc_status js ON js.job_card_id = jc.id
     WHERE jc.item_revision_id = ir.id AND jc.deleted_at IS NULL
       AND COALESCE(js.computed_status, 'open') NOT IN ('complete', 'closed')) oj ON TRUE`;

/** Sort & Filter fields read from COUNTS (sf-columns.ts ol / oj). */
const COUNT_FIELDS: ReadonlySet<string> = new Set(['openLines', 'openJobCards']);

export async function listDrawingRegister(
  q: ListDrawingRegisterQuery,
  user: AuthContext,
): Promise<ListDrawingRegisterResponse> {
  await requireFormAccess(user, 'drawingreg_create', 'view');
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  const companyId = user.companyId;
  const sf = readSf(q.sf);
  return withUserContext(user, async (tx) => {
    const term = q.search ? `%${likeEscape(q.search.trim())}%` : null;
    const where = sql`
      WHERE ir.company_id = ${companyId}::uuid AND ir.deleted_at IS NULL
        ${
          q.status
            ? // ADR-323 — legacy ADR-290 words match too until 0264.
              sql`AND ir.release_status = ANY(${sql.param(revStatusWords(q.status))}::text[])`
            : sql``
        }
        ${
          q.pdf === 'yes'
            ? sql`AND NULLIF(btrim(ir.drawing_file_path), '') IS NOT NULL`
            : q.pdf === 'no'
              ? sql`AND NULLIF(btrim(ir.drawing_file_path), '') IS NULL`
              : sql``
        }
        ${
          term
            ? // '\\' in the source = ESCAPE '\' in SQL (a bare '\' in a template
              // literal is an escape and sent ESCAPE '' — "_" then matched any char).
              sql`AND (i.code ILIKE ${term} ESCAPE '\\' OR i.name ILIKE ${term} ESCAPE '\\'
                     OR i.customer_part_no ILIKE ${term} ESCAPE '\\' OR ir.rev ILIKE ${term} ESCAPE '\\'
                     OR ir.drawing_no ILIKE ${term} ESCAPE '\\' OR rc.code ILIKE ${term} ESCAPE '\\'
                     OR (i.code || '/' || ir.rev) ILIKE ${term} ESCAPE '\\'
                     OR EXISTS (SELECT 1 FROM public.sales_order_lines l
                                  JOIN public.sales_orders h ON h.id = l.sales_order_id
                                 WHERE l.item_revision_id = ir.id AND l.deleted_at IS NULL
                                   AND h.deleted_at IS NULL AND h.code ILIKE ${term} ESCAPE '\\')
                     OR EXISTS (SELECT 1 FROM public.job_work_order_lines l
                                  JOIN public.job_work_orders h ON h.id = l.job_work_order_id
                                 WHERE l.item_revision_id = ir.id AND l.deleted_at IS NULL
                                   AND h.deleted_at IS NULL AND h.code ILIKE ${term} ESCAPE '\\'))`
            : sql``
        }
        ${sfWhere(DRAWING_REGISTER_SF_COLUMNS, sf)}`;
    const rows = (await tx.execute(sql`
      SELECT ir.id, ir.item_id AS "itemId", i.code AS "itemCode", i.name AS "itemName",
             i.customer_part_no AS "customerPartNo", ir.rev, ir.drawing_no AS "drawingNo",
             (NULLIF(btrim(ir.drawing_file_path), '') IS NOT NULL) AS "hasFile",
             ${revStatusSql('ir.release_status')} AS "releaseStatus", ir.released_at AS "verifiedAt",
             CASE WHEN ru.id IS NULL THEN NULL
                  ELSE COALESCE(NULLIF(btrim(ru.full_name), ''), split_part(ru.email, '@', 1)) END
               AS "verifiedByName",
             ol.n AS "openLines", oj.n AS "openJobCards",
             rc.id AS "routeCardId", rc.code AS "routeCardCode",
             so.list AS "orders", ir.updated_at AS "updatedAt",
             ir.created_at AS "createdAt",
             CASE WHEN cu.id IS NULL THEN NULL
                  ELSE COALESCE(NULLIF(btrim(cu.full_name), ''), split_part(cu.email, '@', 1)) END
               AS "createdByName"
      ${BASE_FROM} ${COUNTS} ${ORDERS} ${where}
      ORDER BY ${sfOrderBy(DRAWING_REGISTER_SF_COLUMNS, sf, sql`${newestFirst('ir')}`)}
      LIMIT ${q.limit} OFFSET ${q.offset}`)) as unknown as Array<Record<string, unknown>>;
    // The count runs the three LATERAL subqueries only when a filter reads
    // one of them (a sort never changes the count).
    const countNeedsCounts = (sf?.filters ?? []).some((f) => COUNT_FIELDS.has(f.field));
    const countNeedsOrders = (sf?.filters ?? []).some((f) => f.field === 'orders');
    const total = (await tx.execute(sql`
      SELECT COUNT(*)::int AS n ${BASE_FROM} ${countNeedsCounts ? COUNTS : sql``} ${countNeedsOrders ? ORDERS : sql``} ${where}`)) as unknown as Array<{
      n: number;
    }>;
    const iso = (v: unknown): string | null =>
      v == null ? null : v instanceof Date ? v.toISOString() : String(v);
    const items: DrawingRegisterRow[] = rows.map((r) => ({
      id: r['id'] as string,
      itemId: r['itemId'] as string,
      itemCode: (r['itemCode'] as string | null) ?? null,
      itemName: (r['itemName'] as string | null) ?? null,
      customerPartNo: (r['customerPartNo'] as string | null) ?? null,
      drawingRev: r['rev'] as string,
      label: itemRevLabel(r['itemCode'] as string | null, r['rev'] as string),
      drawingNo: (r['drawingNo'] as string | null) ?? null,
      hasFile: r['hasFile'] === true,
      releaseStatus: normalizeRevStatus(r['releaseStatus'] as string | null),
      verifiedAt: iso(r['verifiedAt']),
      verifiedByName: (r['verifiedByName'] as string | null) ?? null,
      openLines: Number(r['openLines'] ?? 0),
      openJobCards: Number(r['openJobCards'] ?? 0),
      routeCardId: (r['routeCardId'] as string | null) ?? null,
      routeCardCode: (r['routeCardCode'] as string | null) ?? null,
      orders: (r['orders'] as DrawingRegisterRow['orders'] | null) ?? [],
      createdAt: iso(r['createdAt'])!,
      createdByName: (r['createdByName'] as string | null) ?? null,
      updatedAt: iso(r['updatedAt'])!,
    }));
    return { items, total: Number(total[0]?.n ?? 0) };
  });
}

/**
 * ADR-290 — a new Drawing Rev added in the Drawing Register (a customer's
 * ABC/2 that no order names yet). Make items only; the Rev must not exist yet
 * (409 naming the record). Created through resolveItemRevision — the one
 * writer of item_revisions — as 'unverified' (ADR-323), source 'register'.
 * Returns the new id (the route re-reads the detail).
 */
export async function createDrawingRev(
  input: CreateDrawingRevInput,
  user: AuthContext,
): Promise<string> {
  await requireFormAccess(user, 'drawingreg_create', 'entry');
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  const companyId = user.companyId;
  return withUserContext(user, async (tx) => {
    const [item] = (await tx.execute(sql`
      SELECT code, procurement_type AS "procurementType" FROM public.items
       WHERE id = ${input.itemId}::uuid AND company_id = ${companyId}::uuid AND deleted_at IS NULL
       LIMIT 1`)) as unknown as Array<{ code: string; procurementType: string | null }>;
    if (!item) throw new NotFoundError('Item not found');
    const label = itemRevLabel(item.code, input.rev);
    if (item.procurementType !== 'make') {
      throw new ValidationError(
        `${item.code} is not a make item — a Drawing Rev is only for make items`,
      );
    }
    const existing = async (): Promise<never> => {
      const [r] = (await tx.execute(sql`
        SELECT release_status AS status FROM public.item_revisions
         WHERE company_id = ${companyId}::uuid AND item_id = ${input.itemId}::uuid
           AND rev = ${input.rev} AND deleted_at IS NULL
         LIMIT 1`)) as unknown as Array<{ status: string }>;
      throw new ConflictError(
        `${label} already exists${r ? ` (${REV_RELEASE_STATUS_LABELS[normalizeRevStatus(r.status)]})` : ''} — open it in the Drawing Register`,
      );
    };
    const pre = (await tx.execute(sql`
      SELECT 1 FROM public.item_revisions
       WHERE company_id = ${companyId}::uuid AND item_id = ${input.itemId}::uuid
         AND rev = ${input.rev} AND deleted_at IS NULL
       LIMIT 1`)) as unknown as unknown[];
    if (pre.length > 0) await existing();

    const res = await resolveItemRevision(tx, user, companyId, {
      itemId: input.itemId,
      rev: input.rev,
      drawingFilePath: input.drawingFilePath,
      drawingNo: input.drawingNo,
      sourceType: 'register',
      sourceRef: 'Drawing Register',
      changeNote: input.changeNote,
    });
    if (!res) throw new ValidationError('Drawing Rev is required');
    // Someone added the same Rev in the same moment: theirs stands (any file
    // adoption above rolls back with this transaction).
    if (!res.created) await existing();

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'ItemRevision',
        entityId: res.id,
        refId: label,
        reason: input.changeNote,
        detail: `${label} added in the Drawing Register — ${
          input.drawingFilePath ? 'Unverified (drawing PDF attached)' : 'Unverified, no PDF yet'
        }`,
      },
      companyId,
      user,
    );
    return res.id;
  });
}
