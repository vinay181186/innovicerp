// JWSO Line / Qty Status (ADR-333) — THE one reader of the JWSO line rows
// (§26.3). The live screen (today) and the snapshot writer (saved copy) both
// call loadJwsoLineRows; the figures on every table come from the shared
// summariseJwsoLines over these rows — nothing re-sums them here.
//
// Level: one row per JWSO LINE. Caps: RM received and completed are capped at
// the line's order qty; completed is first capped per JC at that JC's qty.
//
// Lines counted: job_work_order_lines (deleted_at NULL) of job_work_orders of
//   the company with deleted_at NULL, status <> 'cancelled', cancelled_at NULL.
//   CLOSED JWSOs are INCLUDED (as ADR-325). Newest JWSO first, then line no.
//
// Field          | documents counted                                 | left out
// ---------------|---------------------------------------------------|-------------------------------
// plan*          | plans on jw_line_id                               | deleted, plan_status cancelled, cancelled_at set
// rcState        | per counted plan with ops_source 'route_card': the| deleted route cards
//                | STRICT Item+Rev card (routeCardForItemRevSql, the |
//                | Create PRO rule). ready = every such plan has an  |
//                | approved card; not_approved = every plan has a    |
//                | card, one not approved; pending = a plan has no   |
//                | card, or no plan uses a route card (owner's Excel |
//                | rule). none = line not planned.                   |
// proNos         | production_orders on the counted plans            | deleted, cancelled_at set, status cancelled
// jc*            | job_cards on source_jw_line_id                    | deleted, cancelled_at set, rework/repair
//                |                                                   | children (parent_job_card_id set)
// jcStarted      | any counted JC with an op that started work —     | as jc*
//                | calc-engine enrichOps → opHasStartedWork, fed as  |
//                | so-jwso-status countRunningJcs (op logs, running  |
//                | ops, OSP accepted, open rework)                   |
// completedQty   | Σ min(rollupJC.doneQty, JC qty), capped at order  | as jc*
// rm*            | job-work-orders/customer-rm.ts customerRmByJw +   | cancelled Party GRN (header deleted)
//                | shared partyGrnStatus; received capped at order   |
// returnedQty    | job_work_order_lines.returned_qty                 | —

import { partyGrnStatus, type JwsoLineRow } from '@innovic/shared';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { jcOps, jobCards, opLog, runningOps } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { createdByNameSql } from '../../lib/created-by-sql';
import { enrichOps, opHasStartedWork, rollupJC } from '../../lib/calc-engine';
import { loadOpenReworkByOp } from '../../lib/open-rework';
import { loadOspAcceptedByOp } from '../../lib/osp-accepted';
import { routeCardForItemRevSql } from '../../lib/route-card-for-rev';
import { customerRmByJw } from '../job-work-orders/customer-rm';
import { DOC_NO_JOINER } from './constants';
import { rcStateOf } from './day-rules';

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
  returnedQty: string | number;
  planCount: number;
  planQty: string | number;
  planNos: string | null;
  rcNeed: number;
  rcHasCard: boolean | null;
  rcApproved: boolean | null;
  proNos: string | null;
  jcNos: string | null;
}

const q3 = (n: number): number => Math.round(n * 1000) / 1000;

/** Every live JWSO line of the company with its figures, newest JWSO first. */
export async function loadJwsoLineRows(
  tx: DbTransaction,
  companyId: string,
): Promise<JwsoLineRow[]> {
  const c = sql`${companyId}::uuid`;
  const lines = (await tx.execute(sql`
    WITH ln AS (
      SELECT h.id AS jw_id, h.code AS jw_code, h.created_at AS jw_created,
             ${createdByNameSql(sql`h.created_by`)} AS jw_created_by_name,
             COALESCE(cl.name, h.customer_name) AS customer_name,
             l.id AS line_id, l.line_no, l.client_po_line_no, COALESCE(i.code, l.item_code_text) AS item_code,
             ir.rev AS drawing_rev, COALESCE(i.name, l.part_name) AS part_name,
             l.order_qty, l.returned_qty
        FROM public.job_work_order_lines l
        JOIN public.job_work_orders h ON h.id = l.job_work_order_id
        LEFT JOIN public.clients cl ON cl.id = h.client_id
        LEFT JOIN public.items i ON i.id = l.item_id
        LEFT JOIN public.item_revisions ir ON ir.id = l.item_revision_id
       WHERE h.company_id = ${c} AND h.deleted_at IS NULL
         AND h.status <> 'cancelled' AND h.cancelled_at IS NULL
         AND l.deleted_at IS NULL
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
       WHERE j.company_id = ${c} AND j.source_jw_line_id IN (SELECT line_id FROM ln)
         AND j.deleted_at IS NULL AND j.cancelled_at IS NULL AND j.parent_job_card_id IS NULL
       GROUP BY j.source_jw_line_id
    )
    SELECT ln.jw_id AS "jwId", ln.jw_code AS "jwCode",
           to_char(ln.jw_created AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "jwCreatedAt",
           ln.jw_created_by_name AS "jwCreatedByName",
           ln.customer_name AS "customerName",
           ln.line_id AS "jwLineId", ln.line_no AS "lineNo",
           ln.client_po_line_no AS "clientPoLineNo", ln.item_code AS "itemCode",
           ln.drawing_rev AS "drawingRev", ln.part_name AS "partName",
           ln.order_qty::text AS "orderQty", ln.returned_qty::text AS "returnedQty",
           COALESCE(pa.n, 0) AS "planCount", COALESCE(pa.qty, 0)::text AS "planQty",
           pa.nos AS "planNos",
           COALESCE(ra.n, 0) AS "rcNeed", ra.has_card AS "rcHasCard", ra.approved AS "rcApproved",
           oa.nos AS "proNos", ja.nos AS "jcNos"
      FROM ln
      LEFT JOIN pl_agg pa ON pa.jw_line_id = ln.line_id
      LEFT JOIN rc_agg ra ON ra.jw_line_id = ln.line_id
      LEFT JOIN pro_agg oa ON oa.jw_line_id = ln.line_id
      LEFT JOIN jc_agg ja ON ja.jw_line_id = ln.line_id
     ORDER BY ln.jw_created DESC, ln.jw_id DESC, ln.line_no ASC
  `)) as unknown as LineSqlRow[];
  if (lines.length === 0) return [];

  const lineIds = lines.map((l) => l.jwLineId);
  const jwIds = [...new Set(lines.map((l) => l.jwId))];
  const [rm, jcByLine] = await Promise.all([
    customerRmByJw(tx, companyId, jwIds),
    loadJcProgress(tx, companyId, lineIds),
  ]);
  const rmByLine = new Map(rm.map((r) => [r.lineId, r.qty]));

  return lines.map((l): JwsoLineRow => {
    const orderQty = Number(l.orderQty);
    const rmQty = rmByLine.get(l.jwLineId);
    const jc = jcByLine.get(l.jwLineId);
    const planCount = Number(l.planCount);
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
      rcState: rcStateOf(planCount, Number(l.rcNeed), l.rcHasCard, l.rcApproved),
      proNos: l.proNos,
      jcNos: l.jcNos,
      jcCount: jc?.count ?? 0,
      jcQty: q3(jc?.qty ?? 0),
      jcStarted: jc?.started ?? false,
      completedQty: q3(Math.min(jc?.completed ?? 0, orderQty)),
      returnedQty: Number(l.returnedQty),
    };
  });
}

interface JcProgress {
  count: number;
  qty: number;
  started: boolean;
  /** Σ per-JC min(doneQty, JC qty) — not yet capped at the line. */
  completed: number;
}

/** Live JCs of the given lines with started / done, per line. Batched — one
 *  load per table — and fed to enrichOps exactly as so-jwso-status
 *  countRunningJcs (and getSoOverview) feed it. */
async function loadJcProgress(
  tx: DbTransaction,
  companyId: string,
  lineIds: readonly string[],
): Promise<Map<string, JcProgress>> {
  const out = new Map<string, JcProgress>();
  const jcRows = await tx
    .select()
    .from(jobCards)
    .where(
      and(
        eq(jobCards.companyId, companyId),
        inArray(jobCards.sourceJwLineId, [...lineIds]),
        isNull(jobCards.deletedAt),
        isNull(jobCards.cancelledAt),
        isNull(jobCards.parentJobCardId),
      ),
    );
  if (jcRows.length === 0) return out;
  const jcIds = jcRows.map((j) => j.id);
  const opIdsOfJcs = tx
    .select({ id: jcOps.id })
    .from(jcOps)
    .where(and(inArray(jcOps.jobCardId, jcIds), isNull(jcOps.deletedAt)));

  const [opRows, logRows, runningRows, ospAcceptedByOp, openReworkByOp] = await Promise.all([
    tx
      .select()
      .from(jcOps)
      .where(and(inArray(jcOps.jobCardId, jcIds), isNull(jcOps.deletedAt)))
      .orderBy(asc(jcOps.jobCardId), asc(jcOps.opSeq)),
    tx.select().from(opLog).where(inArray(opLog.jcOpId, opIdsOfJcs)),
    tx
      .select({ jcOpId: runningOps.jcOpId })
      .from(runningOps)
      .where(and(eq(runningOps.status, 'running'), inArray(runningOps.jcOpId, opIdsOfJcs))),
    loadOspAcceptedByOp(tx, companyId, jcIds),
    loadOpenReworkByOp(tx, companyId, jcIds),
  ]);

  const opsByJc = new Map<string, typeof opRows>();
  for (const op of opRows) {
    const arr = opsByJc.get(op.jobCardId);
    if (arr) arr.push(op);
    else opsByJc.set(op.jobCardId, [op]);
  }
  const logsByOp = new Map<string, typeof logRows>();
  for (const log of logRows) {
    const arr = logsByOp.get(log.jcOpId);
    if (arr) arr.push(log);
    else logsByOp.set(log.jcOpId, [log]);
  }
  const runningOpIds = new Set(runningRows.map((r) => r.jcOpId));

  for (const jc of jcRows) {
    const lineId = jc.sourceJwLineId;
    if (!lineId) continue;
    const ops = opsByJc.get(jc.id) ?? [];
    const logs = ops.flatMap((o) => logsByOp.get(o.id) ?? []);
    const enriched = enrichOps(jc, ops, logs, runningOpIds, ospAcceptedByOp, openReworkByOp);
    const done = Math.min(Math.max(rollupJC(jc, enriched).doneQty, 0), jc.orderQty);
    const cur = out.get(lineId) ?? { count: 0, qty: 0, started: false, completed: 0 };
    cur.count += 1;
    cur.qty += jc.orderQty;
    cur.completed += done;
    if (enriched.some(opHasStartedWork)) cur.started = true;
    out.set(lineId, cur);
  }
  return out;
}
