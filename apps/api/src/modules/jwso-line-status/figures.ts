// JWSO Line / Qty Status (ADR-333) — THE one reader of the JWSO line rows
// (§26.3). The live screen (today) and the snapshot writer (saved copy) both
// call loadJwsoLineRows; every table figure comes from the shared
// summariseJwsoLines over these rows — nothing re-sums them here.
//
// Level: one row per JWSO LINE (§26.2). Caps: RM received and completed at the
// line's order qty; completed first capped per JC at that JC's qty. Only JCs of
// the line's OWN item add qty (jcQty / completedQty); a child-part JC of an
// equipment line still counts in jcCount / jcStarted / jcNos, never in qty.
//
// Lines counted: job_work_order_lines (deleted_at NULL, status <> 'cancelled')
//   of job_work_orders of the company with deleted_at NULL, status <>
//   'cancelled', cancelled_at NULL. CLOSED JWSOs are INCLUDED (as ADR-325).
//   A SHORT-CLOSED line (short_closed_at set) reads orderQty = min(order qty,
//   completed) — nothing more is owed, so Balance / RM Pending are 0.
//   Newest JWSO first, then line no.
//
// Field          | documents counted                                 | left out
// ---------------|---------------------------------------------------|-------------------------------
// plan*          | plans on jw_line_id                               | deleted, plan_status cancelled, cancelled_at set
// rcState        | planned line: per plan with ops_source            | deleted route cards
//                | 'route_card', the STRICT Item+Rev card            |
//                | (routeCardForItemRevSql, the Create PRO rule).    |
//                | JC-only line (no plan): the card of the line's    |
//                | own Item + Rev. ready = approved card(s);         |
//                | not_approved = card(s), one not approved;         |
//                | pending = a card missing, or no plan uses a route |
//                | card. none = no plan and no JC.                   |
// proNos         | production_orders on the counted plans            | deleted, cancelled_at set, status cancelled
// jc*            | job_cards on source_jw_line_id                    | deleted, cancelled_at set, rework/repair
//                |                                                   | children (parent_job_card_id set)
// jcStarted      | any counted JC with an op that started work —     | as jc*
//                | calc-engine enrichOps → opHasStartedWork, fed as  |
//                | so-jwso-status countRunningJcs (op logs, running  |
//                | ops, OSP accepted, open rework)                   |
// completedQty   | Σ min(rollupJC.doneQty, JC qty) over own-item JCs | as jc*
// rm*            | job-work-orders/customer-rm.ts customerRmByJw +   | cancelled Party GRN (header deleted)
//                | shared partyGrnStatus; received capped at order   |
// returnedQty    | job_work_order_lines.returned_qty                 | —
//
// Every statement is keyed on the company + the live-lines subquery, so the
// parameter count never grows with data (§6.6); the two shared op helpers
// (OSP accepted, open rework) take id lists and are called in chunks.

import { partyGrnStatus, type JwsoLineRow } from '@innovic/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { DbTransaction } from '../../db/with-user-context';
import { createdByNameSql } from '../../lib/created-by-sql';
import { routeCardForItemRevSql } from '../../lib/route-card-for-rev';
import { customerRmByJw } from '../job-work-orders/customer-rm';
import { DOC_NO_JOINER } from './constants';
import { foldJcProgress, rcStateOf, type JcFact } from './day-rules';
import { loadJcFacts } from './jc-facts';

interface LineSqlRow {
  jwId: string;
  jwCode: string;
  jwCreatedAt: string;
  jwCreatedByName: string | null;
  customerName: string | null;
  jwLineId: string;
  lineNo: number | null;
  clientPoLineNo: string | null;
  itemCode: string | null;
  drawingRev: string | null;
  partName: string | null;
  orderQty: string | number;
  shortClosed: boolean;
  returnedQty: string | number;
  planCount: number;
  planQty: string | number;
  planNos: string | null;
  rcNeed: number;
  rcHasCard: boolean | null;
  rcApproved: boolean | null;
  lineHasCard: boolean;
  lineApproved: boolean;
  proNos: string | null;
  jcNos: string | null;
}

const q3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The company's live JWSO lines (ids only) — the key every query starts from. */
export function liveLineIdsSql(c: SQL): SQL {
  return sql`SELECT l.id FROM public.job_work_order_lines l
      JOIN public.job_work_orders h ON h.id = l.job_work_order_id
     WHERE h.company_id = ${c} AND h.deleted_at IS NULL
       AND h.status <> 'cancelled' AND h.cancelled_at IS NULL
       AND l.deleted_at IS NULL AND l.status <> 'cancelled'`;
}

/** The counted JCs of those lines (ids only). */
export function liveJcIdsSql(c: SQL): SQL {
  return sql`SELECT j.id FROM public.job_cards j
     WHERE j.company_id = ${c} AND j.source_jw_line_id IN (${liveLineIdsSql(c)})
       AND j.deleted_at IS NULL AND j.cancelled_at IS NULL AND j.parent_job_card_id IS NULL`;
}

/** Every live JWSO line of the company with its figures, newest JWSO first. */
export async function loadJwsoLineRows(
  tx: DbTransaction,
  companyId: string,
): Promise<JwsoLineRow[]> {
  return (await loadJwsoLineRowsWithJcs(tx, companyId)).rows;
}

/** The same single run, also handing back the counted JCs it was made from
 *  (ADR-337 shows each JC beside its line's figures). */
export async function loadJwsoLineRowsWithJcs(
  tx: DbTransaction,
  companyId: string,
): Promise<{ rows: JwsoLineRow[]; jcFacts: JcFact[] }> {
  const c = sql`${companyId}::uuid`;
  const lines = (await tx.execute(sql`
    WITH ln AS (
      SELECT h.id AS jw_id, h.code AS jw_code, h.created_at AS jw_created,
             ${createdByNameSql(sql`h.created_by`)} AS jw_created_by_name,
             COALESCE(cl.name, h.customer_name) AS customer_name,
             l.id AS line_id, l.line_no, l.client_po_line_no,
             COALESCE(i.code, l.item_code_text) AS item_code,
             ir.rev AS drawing_rev, COALESCE(i.name, l.part_name) AS part_name,
             l.item_id, l.item_revision_id,
             l.order_qty, l.short_closed_at IS NOT NULL AS short_closed, l.returned_qty
        FROM public.job_work_order_lines l
        JOIN public.job_work_orders h ON h.id = l.job_work_order_id
        LEFT JOIN public.clients cl ON cl.id = h.client_id
        LEFT JOIN public.items i ON i.id = l.item_id
        LEFT JOIN public.item_revisions ir ON ir.id = l.item_revision_id
       WHERE l.id IN (${liveLineIdsSql(c)})
    ),
    pl AS (
      SELECT p.id, p.jw_line_id, p.code, p.plan_qty, p.ops_source, p.item_id, p.item_revision_id
        FROM public.plans p
       WHERE p.company_id = ${c} AND p.jw_line_id IN (SELECT line_id FROM ln)
         AND p.deleted_at IS NULL AND p.plan_status <> 'cancelled' AND p.cancelled_at IS NULL
    ),
    pl_rc AS (
      SELECT pl.jw_line_id,
             EXISTS (SELECT 1 FROM public.route_cards rc
                      WHERE rc.company_id = ${c}
                        AND ${routeCardForItemRevSql('rc', sql`pl.item_id`, sql`pl.item_revision_id`)}) AS has_card,
             EXISTS (SELECT 1 FROM public.route_cards rc
                      WHERE rc.company_id = ${c} AND rc.approval_status = 'approved'
                        AND ${routeCardForItemRevSql('rc', sql`pl.item_id`, sql`pl.item_revision_id`)}) AS approved
        FROM pl WHERE pl.ops_source = 'route_card'
    ),
    pl_agg AS (
      SELECT jw_line_id, count(*)::int AS n, SUM(plan_qty) AS qty,
             string_agg(code, ${DOC_NO_JOINER} ORDER BY code) AS nos
        FROM pl GROUP BY jw_line_id
    ),
    rc_agg AS (
      SELECT jw_line_id, count(*)::int AS n, bool_and(has_card) AS has_card,
             bool_and(approved) AS approved
        FROM pl_rc GROUP BY jw_line_id
    ),
    pro_agg AS (
      SELECT pl.jw_line_id, string_agg(po.code, ${DOC_NO_JOINER} ORDER BY po.code) AS nos
        FROM public.production_orders po JOIN pl ON pl.id = po.plan_id
       WHERE po.company_id = ${c} AND po.deleted_at IS NULL
         AND po.cancelled_at IS NULL AND po.status <> 'cancelled'
       GROUP BY pl.jw_line_id
    ),
    jc_agg AS (
      SELECT j.source_jw_line_id AS jw_line_id,
             string_agg(j.code, ${DOC_NO_JOINER} ORDER BY j.code) AS nos
        FROM public.job_cards j
       WHERE j.id IN (${liveJcIdsSql(c)})
       GROUP BY j.source_jw_line_id
    )
    SELECT ln.jw_id AS "jwId", ln.jw_code AS "jwCode",
           to_char(ln.jw_created AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "jwCreatedAt",
           ln.jw_created_by_name AS "jwCreatedByName", ln.customer_name AS "customerName",
           ln.line_id AS "jwLineId", ln.line_no AS "lineNo",
           ln.client_po_line_no AS "clientPoLineNo", ln.item_code AS "itemCode",
           ln.drawing_rev AS "drawingRev", ln.part_name AS "partName",
           ln.order_qty::text AS "orderQty", ln.short_closed AS "shortClosed",
           ln.returned_qty::text AS "returnedQty",
           COALESCE(pa.n, 0) AS "planCount", COALESCE(pa.qty, 0)::text AS "planQty",
           pa.nos AS "planNos",
           COALESCE(ra.n, 0) AS "rcNeed", ra.has_card AS "rcHasCard", ra.approved AS "rcApproved",
           EXISTS (SELECT 1 FROM public.route_cards rc WHERE rc.company_id = ${c}
                     AND ${routeCardForItemRevSql('rc', sql`ln.item_id`, sql`ln.item_revision_id`)}) AS "lineHasCard",
           EXISTS (SELECT 1 FROM public.route_cards rc WHERE rc.company_id = ${c}
                     AND rc.approval_status = 'approved'
                     AND ${routeCardForItemRevSql('rc', sql`ln.item_id`, sql`ln.item_revision_id`)}) AS "lineApproved",
           oa.nos AS "proNos", ja.nos AS "jcNos"
      FROM ln
      LEFT JOIN pl_agg pa ON pa.jw_line_id = ln.line_id
      LEFT JOIN rc_agg ra ON ra.jw_line_id = ln.line_id
      LEFT JOIN pro_agg oa ON oa.jw_line_id = ln.line_id
      LEFT JOIN jc_agg ja ON ja.jw_line_id = ln.line_id
     ORDER BY ln.jw_created DESC, ln.jw_id DESC, ln.line_no ASC
  `)) as unknown as LineSqlRow[];
  if (lines.length === 0) return { rows: [], jcFacts: [] };

  const jwIds = [...new Set(lines.map((l) => l.jwId))];
  const [rm, jcFacts] = await Promise.all([
    customerRmByJw(tx, companyId, jwIds),
    loadJcFacts(tx, companyId, {
      jcIds: liveJcIdsSql(c),
      lineTable: sql`public.job_work_order_lines`,
      lineColumn: sql`j.source_jw_line_id`,
    }),
  ]);
  const jcByLine = foldJcProgress(jcFacts);
  const rmByLine = new Map(rm.map((r) => [r.lineId, r.qty]));

  const rows = lines.map((l): JwsoLineRow => {
    const jc = jcByLine.get(l.jwLineId);
    const completedRaw = jc?.completed ?? 0;
    const fullOrder = Number(l.orderQty);
    // Short-closed: the line now owes only what was completed (owner 2026-12-05).
    const orderQty = l.shortClosed ? q3(Math.min(fullOrder, completedRaw)) : fullOrder;
    const rmQty = rmByLine.get(l.jwLineId);
    const planCount = Number(l.planCount);
    const jcCount = jc?.count ?? 0;
    const rcState =
      planCount === 0 && jcCount > 0
        ? rcStateOf(1, 1, l.lineHasCard, l.lineApproved)
        : rcStateOf(planCount, Number(l.rcNeed), l.rcHasCard, l.rcApproved);
    return {
      jwId: l.jwId,
      jwCode: l.jwCode,
      jwCreatedAt: l.jwCreatedAt,
      jwCreatedByName: l.jwCreatedByName,
      customerName: l.customerName,
      jwLineId: l.jwLineId,
      lineNo: l.lineNo == null ? null : Number(l.lineNo),
      clientPoLineNo: l.clientPoLineNo,
      itemCode: l.itemCode,
      drawingRev: l.drawingRev,
      partName: l.partName,
      orderQty,
      planNos: l.planNos,
      planCount,
      planQty: Number(l.planQty),
      rmReceivedQty: rmQty ? Math.min(Math.max(rmQty.receivedQty, 0), orderQty) : 0,
      rmStatus: rmQty ? partyGrnStatus(rmQty) : 'none',
      rcState,
      proNos: l.proNos,
      jcNos: l.jcNos,
      jcCount,
      jcQty: q3(jc?.qty ?? 0),
      jcStarted: jc?.started ?? false,
      completedQty: q3(Math.min(completedRaw, orderQty)),
      returnedQty: Number(l.returnedQty),
    };
  });
  return { rows, jcFacts };
}
