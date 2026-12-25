// SO Line / Qty Status (ADR-358) — THE one reader of the SO line rows (§26.3),
// the SO twin of jwso-line-status/figures.ts. The live screen (today) and the
// snapshot writer both call loadSoLineRows; every table figure comes from the
// shared summariseSoLines over these rows.
//
// Level: one row per SO LINE. Cap: completed at each JC's qty, then at the
// line's order qty. A short-closed line owes only what was completed or
// dispatched (it can ship from stock with no JC). THE equipment line (ADR-221)
// counts SETS; on any other line a child-part JC counts in jcCount / jcStarted /
// jcNos, never in qty.
//
// Field         | documents counted                          | left out
// --------------|--------------------------------------------|--------------------------------
// lines         | sales_order_lines of the company's SOs,    | line or SO deleted / cancelled,
//               | closed ones included                       | draft SO
// planNos/Count | plans on so_line_id                        | deleted, cancelled
// planQty       | soLinePlanQtySql (SO Sales Report Plan     | as there
//               | Qty; a Buy line's own PRs are in it)       |
// rcState       | as the JWSO reader: the exact Item + Rev   | deleted route cards
//               | card per route-card plan; JC-only line:    |
//               | its own Item + Rev                         |
// proNos        | production_orders on the counted plans     | deleted, cancelled
// jc*           | job_cards on source_so_line_id             | deleted, cancelled, rework children
// jcQty,        | own-item JCs; equipment line with none:    | as jc*; bought and customer
// completedQty  | the sets the BOM's made parts cover        | supplied parts
//               | (madeSets), planned or not                 |
// dispatchedQty | sales_order_lines.dispatched_qty           | —
//
// Every statement is keyed on the company + the live-lines subquery (§6.6).

import type { SoLineRow } from '@innovic/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { DbTransaction } from '../../db/with-user-context';
import { createdByNameSql } from '../../lib/created-by-sql';
import { routeCardForItemRevSql } from '../../lib/route-card-for-rev';
import { isBomPartPlanRaw, soLineIsEquipmentLineRaw } from '../../lib/so-line-coverage';
import { DOC_NO_JOINER } from '../jwso-line-status/constants';
import { foldJcProgress, rcStateOf } from '../jwso-line-status/day-rules';
import { type JcItemFact, loadJcFacts } from '../jwso-line-status/jc-facts';
import { soLinePlanQtySql } from '../sales-report/figures';

type SameAsRow = Pick<
  SoLineRow,
  | 'soId'
  | 'soCode'
  | 'soCreatedAt'
  | 'soCreatedByName'
  | 'customerName'
  | 'soLineId'
  | 'lineNo'
  | 'clientPoLineNo'
  | 'itemCode'
  | 'drawingRev'
  | 'partName'
  | 'planCount'
  | 'planNos'
  | 'proNos'
  | 'jcNos'
  | 'dispatchedQty'
>;

export interface LineSqlRow extends SameAsRow {
  orderQty: number;
  shortClosed: boolean;
  isEquipment: boolean;
  planQty: string;
  rcNeed: number;
  rcHasCard: boolean | null;
  rcApproved: boolean | null;
  lineHasCard: boolean;
  lineApproved: boolean;
}

const q3 = (n: number): number => Math.round(n * 1000) / 1000;

/** The company's live SO lines (ids only) — the key every query starts from. */
function liveLineIdsSql(c: SQL): SQL {
  return sql`SELECT l.id FROM public.sales_order_lines l
      JOIN public.sales_orders h ON h.id = l.sales_order_id
     WHERE h.company_id = ${c} AND h.deleted_at IS NULL
       AND h.status::text NOT IN ('draft', 'cancelled') AND h.cancelled_at IS NULL
       AND l.deleted_at IS NULL AND l.status <> 'cancelled'`;
}

/** The counted JCs of those lines (ids only). */
function liveJcIdsSql(c: SQL): SQL {
  return sql`SELECT j.id FROM public.job_cards j
     WHERE j.company_id = ${c} AND j.source_so_line_id IN (${liveLineIdsSql(c)})
       AND j.deleted_at IS NULL AND j.cancelled_at IS NULL AND j.parent_job_card_id IS NULL`;
}

const livePlanSql = (c: SQL): SQL => sql`p.company_id = ${c} AND p.deleted_at IS NULL
         AND p.plan_status <> 'cancelled' AND p.cancelled_at IS NULL`;

/** One part an equipment line has to make (never a bought or supplied one). */
export interface MadePart {
  lineId: string;
  itemId: string;
  /** Qty of the part in one set. */
  perSet: number;
}

/** Sets an equipment line's made parts cover, by JC qty and by completed qty.
 *  The least covered part decides, so a made part with no JC gives 0. `parts`
 *  and `jcs` are one line's. */
export function madeSets(
  parts: readonly MadePart[],
  jcs: readonly JcItemFact[],
  orderQty: number,
): { jcQty: number; completed: number } {
  const setsOf = (value: (j: JcItemFact) => number): number => {
    const sets = parts.map(({ itemId, perSet }) => {
      const qty = jcs.reduce((sum, j) => (j.itemId === itemId ? sum + value(j) : sum), 0);
      // Thousandths: qty per set has 3 decimals, and 0.3 / 0.1 must be 3.
      return Math.floor(Math.round(qty * 1000) / Math.round(perSet * 1000));
    });
    return sets.length ? Math.min(orderQty, ...sets) : 0;
  };
  return {
    jcQty: setsOf((j) => j.orderQty),
    completed: setsOf((j) => Math.min(Math.max(j.doneQty, 0), j.orderQty)),
  };
}

/** The made parts of every live equipment line, from the SO's Equipment BOM, so
 *  a part nobody has planned yet still holds the sets down. Made = a live plan
 *  makes it, or the BOM says manufacture and no live plan buys it. */
async function loadMadeParts(tx: DbTransaction, companyId: string): Promise<MadePart[]> {
  const c = sql`${companyId}::uuid`;
  const planned = (buys: boolean): SQL => sql`EXISTS (SELECT 1 FROM public.plans p
        WHERE p.so_line_id = l.id AND ${livePlanSql(c)} AND p.bom_child_code = bi.code
          AND ${sql.raw(isBomPartPlanRaw('p'))}
          AND (p.plan_type = 'direct_purchase') = ${sql.raw(String(buys))})`;
  const rows = (await tx.execute(sql`
    SELECT l.id AS "lineId", bl.child_item_id AS "itemId", SUM(bl.qty_per_set)::text AS "perSet"
      FROM public.sales_order_lines l
      JOIN public.sales_orders h ON h.id = l.sales_order_id
      JOIN public.bom_master_lines bl ON bl.bom_master_id = h.bom_master_id
       AND bl.deleted_at IS NULL AND bl.qty_per_set > 0
      JOIN public.items bi ON bi.id = bl.child_item_id
     WHERE l.id IN (${liveLineIdsSql(c)}) AND ${sql.raw(soLineIsEquipmentLineRaw('l'))}
       AND (${planned(false)} OR (bl.bom_type = 'manufacture' AND NOT ${planned(true)}))
     GROUP BY l.id, bl.child_item_id
  `)) as unknown as Array<Omit<MadePart, 'perSet'> & { perSet: string }>;
  return rows.map((r) => ({ ...r, perSet: Number(r.perSet) }));
}

function byLine<T extends { lineId: string }>(rows: readonly T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const arr = out.get(r.lineId);
    if (arr) arr.push(r);
    else out.set(r.lineId, [r]);
  }
  return out;
}

/** Every live SO line of the company with its figures, newest SO first. */
export async function loadSoLineRows(tx: DbTransaction, companyId: string): Promise<SoLineRow[]> {
  const c = sql`${companyId}::uuid`;
  const lines = (await tx.execute(sql`
    WITH ln AS (
      SELECT h.id AS so_id, h.code AS so_code, h.created_at AS so_created,
             ${createdByNameSql(sql`h.created_by`)} AS so_created_by_name,
             COALESCE(cl.name, h.customer_name) AS customer_name,
             l.id AS line_id, l.line_no, l.client_po_line_no,
             COALESCE(i.code, l.item_code_text) AS item_code,
             ir.rev AS drawing_rev,
             COALESCE(i.name, l.part_name) AS part_name,
             l.item_id, l.item_revision_id,
             l.order_qty, l.short_closed_at IS NOT NULL AS short_closed, l.dispatched_qty,
             ${sql.raw(soLineIsEquipmentLineRaw('l'))} AS is_equipment,
             ${soLinePlanQtySql} AS plan_qty
        FROM public.sales_order_lines l
        JOIN public.sales_orders h ON h.id = l.sales_order_id
        LEFT JOIN public.clients cl ON cl.id = h.client_id
        LEFT JOIN public.items i ON i.id = l.item_id
        LEFT JOIN public.item_revisions ir ON ir.id = l.item_revision_id
       WHERE l.id IN (${liveLineIdsSql(c)})
    ),
    pl AS (
      SELECT p.id, p.so_line_id, p.code, p.ops_source, p.item_id, p.item_revision_id
        FROM public.plans p
       WHERE p.so_line_id IN (SELECT line_id FROM ln) AND ${livePlanSql(c)}
    ),
    pl_rc AS (
      SELECT pl.so_line_id,
             EXISTS (SELECT 1 FROM public.route_cards rc
                      WHERE rc.company_id = ${c}
                        AND ${routeCardForItemRevSql('rc', sql`pl.item_id`, sql`pl.item_revision_id`)}) AS has_card,
             EXISTS (SELECT 1 FROM public.route_cards rc
                      WHERE rc.company_id = ${c} AND rc.approval_status = 'approved'
                        AND ${routeCardForItemRevSql('rc', sql`pl.item_id`, sql`pl.item_revision_id`)}) AS approved
        FROM pl WHERE pl.ops_source = 'route_card'
    ),
    pl_agg AS (
      SELECT so_line_id, count(*)::int AS n, string_agg(code, ${DOC_NO_JOINER} ORDER BY code) AS nos
        FROM pl GROUP BY so_line_id
    ),
    rc_agg AS (
      SELECT so_line_id, count(*)::int AS n, bool_and(has_card) AS has_card,
             bool_and(approved) AS approved
        FROM pl_rc GROUP BY so_line_id
    ),
    pro_agg AS (
      SELECT pl.so_line_id, string_agg(po.code, ${DOC_NO_JOINER} ORDER BY po.code) AS nos
        FROM public.production_orders po JOIN pl ON pl.id = po.plan_id
       WHERE po.company_id = ${c} AND po.deleted_at IS NULL
         AND po.cancelled_at IS NULL AND po.status <> 'cancelled'
       GROUP BY pl.so_line_id
    ),
    jc_agg AS (
      SELECT j.source_so_line_id AS so_line_id,
             string_agg(j.code, ${DOC_NO_JOINER} ORDER BY j.code) AS nos
        FROM public.job_cards j
       WHERE j.id IN (${liveJcIdsSql(c)})
       GROUP BY j.source_so_line_id
    )
    SELECT ln.so_id AS "soId", ln.so_code AS "soCode",
           to_char(ln.so_created AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "soCreatedAt",
           ln.so_created_by_name AS "soCreatedByName", ln.customer_name AS "customerName",
           ln.line_id AS "soLineId", ln.line_no AS "lineNo",
           ln.client_po_line_no AS "clientPoLineNo", ln.item_code AS "itemCode",
           ln.drawing_rev AS "drawingRev", ln.part_name AS "partName",
           ln.order_qty AS "orderQty", ln.short_closed AS "shortClosed",
           ln.dispatched_qty AS "dispatchedQty", ln.is_equipment AS "isEquipment",
           ln.plan_qty::text AS "planQty", COALESCE(pa.n, 0) AS "planCount", pa.nos AS "planNos",
           COALESCE(ra.n, 0) AS "rcNeed", ra.has_card AS "rcHasCard", ra.approved AS "rcApproved",
           EXISTS (SELECT 1 FROM public.route_cards rc WHERE rc.company_id = ${c}
                     AND ${routeCardForItemRevSql('rc', sql`ln.item_id`, sql`ln.item_revision_id`)}) AS "lineHasCard",
           EXISTS (SELECT 1 FROM public.route_cards rc WHERE rc.company_id = ${c}
                     AND rc.approval_status = 'approved'
                     AND ${routeCardForItemRevSql('rc', sql`ln.item_id`, sql`ln.item_revision_id`)}) AS "lineApproved",
           oa.nos AS "proNos", ja.nos AS "jcNos"
      FROM ln
      LEFT JOIN pl_agg pa ON pa.so_line_id = ln.line_id
      LEFT JOIN rc_agg ra ON ra.so_line_id = ln.line_id
      LEFT JOIN pro_agg oa ON oa.so_line_id = ln.line_id
      LEFT JOIN jc_agg ja ON ja.so_line_id = ln.line_id
     ORDER BY ln.so_created DESC, ln.so_id DESC, ln.line_no ASC
  `)) as unknown as LineSqlRow[];
  if (lines.length === 0) return [];

  const [jcFacts, madeParts] = await Promise.all([
    loadJcFacts(tx, companyId, {
      jcIds: liveJcIdsSql(c),
      lineTable: sql`public.sales_order_lines`,
      lineColumn: sql`j.source_so_line_id`,
    }),
    loadMadeParts(tx, companyId),
  ]);
  return foldSoLineRows(lines, jcFacts, madeParts);
}

/** Pure fold (unit-tested): the lines in their own order, with their JC figures. */
export function foldSoLineRows(
  lines: readonly LineSqlRow[],
  jcFacts: readonly JcItemFact[],
  madeParts: readonly MadePart[],
): SoLineRow[] {
  const progress = foldJcProgress(jcFacts);
  const jcsByLine = byLine(jcFacts);
  const partsByLine = byLine(madeParts);

  return lines.map((l): SoLineRow => {
    const { shortClosed, isEquipment, rcNeed, rcHasCard, rcApproved, ...rest } = l;
    const { lineHasCard, lineApproved, ...same } = rest;
    const jc = progress.get(l.soLineId);
    const jcs = jcsByLine.get(l.soLineId) ?? [];
    // The machine's own JC (assembly) decides once it exists: finished parts do
    // not finish the machine.
    const made =
      isEquipment && !jcs.some((j) => j.ownItem)
        ? madeSets(partsByLine.get(l.soLineId) ?? [], jcs, l.orderQty)
        : { jcQty: jc?.qty ?? 0, completed: jc?.completed ?? 0 };
    // Short-closed: the line owes only what was completed or dispatched.
    const completed = shortClosed ? Math.max(made.completed, l.dispatchedQty) : made.completed;
    const orderQty = shortClosed ? q3(Math.min(l.orderQty, completed)) : l.orderQty;
    const jcCount = jc?.count ?? 0;
    return {
      ...same,
      orderQty,
      planQty: Number(l.planQty),
      rcState:
        l.planCount === 0 && jcCount > 0
          ? rcStateOf(1, 1, lineHasCard, lineApproved)
          : rcStateOf(l.planCount, rcNeed, rcHasCard, rcApproved),
      jcCount,
      jcQty: q3(made.jcQty),
      jcStarted: jc?.started ?? false,
      completedQty: q3(Math.min(completed, orderQty)),
    };
  });
}
