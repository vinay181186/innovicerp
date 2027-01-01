// JC Operation Qty Status (ADR-360, owner 2026-12-26) — where every piece of an
// open Job Card is right now: one row per operation that holds pieces, one
// column per stage. A piece is counted once, so for a Job Card
//   Σ Total at this Op = JC Qty − finished − scrapped.
// Quantities are v_jc_op_status's; nothing is calculated a second way here.
// The row rules live in op-qty-status-rows.ts (no database, unit-tested).

import { fmtOpSrNo, salesWeek } from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { loadAtVendorByOp } from '../../../lib/at-vendor';
import { drawingRevOf } from '../../../lib/drawing-rev';
import { jcOpenSql } from '../../../lib/jc-open-sql';
import { polSql } from '../../../lib/pol';
import { OPEN_HOLD } from '../../qc-holds/service';
import type { RegisteredReport } from '../registry';
import {
  buildOpQtyRows,
  OP_QTY_COLUMNS,
  OP_QTY_SHOW,
  OP_QTY_STAGES,
  OP_QTY_WEEKS,
  type OpQtyFacts,
  opQtyMatchesSearch,
  opQtyMatchesShow,
  opQtyMatchesTarget,
  opQtyMonth,
  opQtyMonths,
  opQtyStageKey,
  opRouteText,
  type RouteOp,
  WORK_PLACES,
} from './op-qty-status-rows';
import { enumFilter, numCell, REPORT_ROW_CAP, textCell, type SqlRow } from './report-helpers';

export const opQtyStatusReport: RegisteredReport = {
  definition: {
    slug: 'op-qty-status',
    title: 'JC Operation Qty Status',
    description:
      'Where the quantity of every open Job Card is now, operation by operation. Incoming QC = received from the vendor, QC not done; In-process QC = QC pending on the Job Card. Pieces sent to a rework Job Card show on that Job Card only.',
    group: 'Production',
    dept: 'production',
    rowLink: { column: 'jc_code', route: '/job-cards/$id', idKey: 'jc_id' },
    filters: [
      {
        key: 'search',
        label: 'Search',
        kind: 'text',
        placeholder: 'Search SO, POL, item, JC, operation, vendor, machine…',
      },
      { key: 'show', label: 'Show', kind: 'enum', options: [...OP_QTY_SHOW] },
      { key: 'order', label: 'SO / JWSO', kind: 'search', source: 'order' },
      { key: 'place', label: 'OSP / In-house', kind: 'enum', options: [...WORK_PLACES] },
      { key: 'stage', label: 'Stage', kind: 'enum', options: OP_QTY_STAGES.map((s) => s.label) },
      // Its choices come with each run (filterOptions).
      { key: 'month', label: 'PRO Target Month', kind: 'enum' },
      { key: 'week', label: 'Week', kind: 'enum', options: OP_QTY_WEEKS },
    ],
    columns: OP_QTY_COLUMNS,
    sideScroll: true,
  },
  async run({ tx, companyId, filters }) {
    const search = filters['search'] ?? '';
    const order = filters['order']?.trim();
    const show = enumFilter(filters['show'], OP_QTY_SHOW);
    const place = enumFilter(filters['place'], WORK_PLACES);
    const stage = opQtyStageKey(filters['stage']);
    const month = filters['month']?.trim();
    const week = filters['week'];

    const result = await tx.execute(sql`
      WITH RECURSIVE open_jc AS (
        SELECT jc.id FROM public.job_cards jc
        WHERE jc.company_id = ${companyId}::uuid AND ${jcOpenSql('jc')}
      ),
      -- The card's own PRO. A rework / repair card has none, so climb to the
      -- nearest parent with one; depth-capped so a bad link cannot loop.
      jc_up AS (
        SELECT jc.id AS jc_id, jc.production_order_id, jc.parent_job_card_id, 0 AS d
        FROM public.job_cards jc JOIN open_jc ON open_jc.id = jc.id
        UNION ALL
        SELECT jc_up.jc_id, p.production_order_id, p.parent_job_card_id, jc_up.d + 1
        FROM public.job_cards p JOIN jc_up ON p.id = jc_up.parent_job_card_id
        WHERE jc_up.production_order_id IS NULL AND jc_up.d < 20
          AND p.company_id = ${companyId}::uuid AND p.deleted_at IS NULL
      ),
      jc_pro AS (
        SELECT jc_up.jc_id, pro.target_date, pl.planned_end_date
        FROM jc_up
        JOIN public.production_orders pro ON pro.id = jc_up.production_order_id
          AND pro.company_id = ${companyId}::uuid AND pro.deleted_at IS NULL
        LEFT JOIN public.plans pl ON pl.id = pro.plan_id AND pl.deleted_at IS NULL
      ),
      -- Every operation of the card, also those holding no pieces now.
      jc_route AS (
        SELECT o.job_card_id,
               json_agg(json_build_object('seq', o.op_seq, 'name', o.operation) ORDER BY o.op_seq) AS ops
        FROM public.jc_ops o JOIN open_jc ON open_jc.id = o.job_card_id
        WHERE o.deleted_at IS NULL
        GROUP BY o.job_card_id
      ),
      op_po AS (
        SELECT o.id AS jc_op_id, o.outsource_po_line_id AS po_line_id
        FROM public.jc_ops o JOIN open_jc ON open_jc.id = o.job_card_id
        WHERE o.deleted_at IS NULL AND o.outsource_po_line_id IS NOT NULL
        UNION
        SELECT l.jc_op_id, l.purchase_order_line_id
        FROM public.jc_op_po_lines l
        JOIN public.jc_ops o ON o.id = l.jc_op_id AND o.deleted_at IS NULL
        JOIN open_jc ON open_jc.id = o.job_card_id
        WHERE l.deleted_at IS NULL
      ),
      op_vendor AS (
        SELECT op_po.jc_op_id, string_agg(DISTINCT ve.name, ', ' ORDER BY ve.name) AS names
        FROM op_po
        JOIN public.purchase_order_lines pol ON pol.id = op_po.po_line_id AND pol.deleted_at IS NULL
        JOIN public.purchase_orders po ON po.id = pol.purchase_order_id
          AND po.deleted_at IS NULL AND po.status <> 'cancelled'
        JOIN public.vendors ve ON ve.id = po.vendor_id
        GROUP BY op_po.jc_op_id
      ),
      op_hold AS (
        SELECT qh.jc_op_id, SUM(qh.hold_qty) AS qty
        FROM public.qc_holds qh
        WHERE qh.company_id = ${companyId}::uuid AND qh.jc_op_id IS NOT NULL AND ${OPEN_HOLD}
        GROUP BY qh.jc_op_id
      ),
      grn_hold AS (
        SELECT op_po.jc_op_id, SUM(qh.hold_qty) AS qty
        FROM public.qc_holds qh
        JOIN public.goods_receipt_note_lines gl
          ON gl.id = qh.goods_receipt_note_line_id AND gl.deleted_at IS NULL
        JOIN op_po ON op_po.po_line_id = gl.purchase_order_line_id
        WHERE qh.company_id = ${companyId}::uuid AND ${OPEN_HOLD}
        GROUP BY op_po.jc_op_id
      ),
      -- Rejected pieces still on this operation. With the vendor on a return
      -- challan = At Vendor / Incoming QC; on an open rework Job Card = that
      -- card's own rows. Neither is counted here again.
      op_nc AS (
        SELECT nc.jc_op_id, SUM(GREATEST(0,
          CASE
            WHEN nc.disposition = 'return_to_vendor' AND nc.delivery_challan_id IS NOT NULL
              THEN nc.rejected_qty - COALESCE(nc.rtv_sent_qty, 0)
            WHEN nc.disposition = 'rework' AND nc.child_job_card_id IS NULL
              THEN nc.rejected_qty - COALESCE(nc.rework_done_qty, 0)
            ELSE nc.rejected_qty - nc.cleared_qty - nc.failed_qty
          END)) AS qty
        FROM public.nc_register nc
        WHERE nc.company_id = ${companyId}::uuid
          AND nc.deleted_at IS NULL
          AND nc.jc_op_id IS NOT NULL
          AND nc.status NOT IN ('closed', 'cancelled')
          AND NOT EXISTS (SELECT 1 FROM open_jc WHERE open_jc.id = nc.child_job_card_id)
        GROUP BY nc.jc_op_id
      )
      SELECT
        o.id                                         AS jc_op_id,
        jc.id                                        AS jc_id,
        jc.code                                      AS jc_code,
        jc.order_qty                                 AS jc_qty,
        COALESCE(so.code, jwo.code)                  AS so_code,
        COALESCE(so.so_date, jwo.jw_date)::text      AS so_date,
        so.internal_so_no                            AS so_internal_no,
        CASE WHEN jc.source_so_line_id IS NOT NULL THEN 'SO'
             WHEN jc.source_jw_line_id IS NOT NULL THEN 'JWSO' END AS order_kind,
        ${polSql('sol', 'jwl')}                      AS client_po_line_no,
        (it.code
          || COALESCE('/' || NULLIF(btrim(COALESCE(${drawingRevOf(sql`jc.item_revision_id`)}, sol.revision::text, jwl.revision::text)), ''), ''))
                                                     AS item_code,
        COALESCE(it.name, sol.part_name, jwl.part_name) AS item_name,
        jc_pro.planned_end_date::text                AS planned_end_date,
        jc_pro.target_date::text                     AS pro_target_date,
        jc_route.ops                                 AS route_ops,
        o.op_seq                                     AS op_seq,
        o.operation                                  AS operation,
        v.op_type::text                              AS op_type,
        COALESCE(op_vendor.names, ve.name, o.outsource_vendor_text) AS vendor_name,
        COALESCE(m.code, o.machine_code_text)        AS machine_code,
        v.available                                  AS available,
        v.rework_pending_qty                         AS rework_pending,
        w.ready_to_send_qty                          AS ready_to_send,
        v.in_qc_qty                                  AS in_qc,
        v.qc_pending                                 AS qc_pending,
        COALESCE(op_hold.qty, 0)                     AS op_hold,
        COALESCE(grn_hold.qty, 0)                    AS grn_hold,
        COALESCE(op_nc.qty, 0)                       AS nc_open
      FROM open_jc
      JOIN public.job_cards jc ON jc.id = open_jc.id
      JOIN public.jc_ops o ON o.job_card_id = jc.id AND o.deleted_at IS NULL
      JOIN jc_route ON jc_route.job_card_id = jc.id
      LEFT JOIN jc_pro ON jc_pro.jc_id = jc.id
      JOIN public.v_jc_op_status v ON v.jc_op_id = o.id
      LEFT JOIN public.v_osp_wip w ON w.jc_op_id = o.id
      LEFT JOIN op_vendor ON op_vendor.jc_op_id = o.id
      LEFT JOIN op_hold ON op_hold.jc_op_id = o.id
      LEFT JOIN grn_hold ON grn_hold.jc_op_id = o.id
      LEFT JOIN op_nc ON op_nc.jc_op_id = o.id
      LEFT JOIN public.vendors ve ON ve.id = o.outsource_vendor_id
      LEFT JOIN public.machines m ON m.id = o.machine_id AND m.deleted_at IS NULL
      LEFT JOIN public.items it ON it.id = jc.item_id
      LEFT JOIN public.sales_order_lines sol
        ON sol.id = jc.source_so_line_id AND sol.deleted_at IS NULL
      LEFT JOIN public.sales_orders so
        ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
      LEFT JOIN public.job_work_order_lines jwl
        ON jwl.id = jc.source_jw_line_id AND jwl.deleted_at IS NULL
      LEFT JOIN public.job_work_orders jwo
        ON jwo.id = jwl.job_work_order_id AND jwo.deleted_at IS NULL
      WHERE (v.input_avail > 0 OR v.at_vendor_qty > 0 OR op_nc.qty > 0)
        ${order ? sql`AND (COALESCE(so.code, jwo.code) = ${order} OR so.internal_so_no = ${order})` : sql``}
      ORDER BY jc.created_at DESC, jc.id, o.op_seq
    `);
    const raw = (result as unknown as SqlRow[]).filter((r) =>
      opQtyMatchesShow(textCell(r['order_kind']), show),
    );
    const atVendor = await loadAtVendorByOp(tx, companyId, [
      ...new Set(raw.map((r) => String(r['jc_id']))),
    ]);

    const routeByJc = new Map<string, string>();
    for (const r of raw) {
      const jcId = String(r['jc_id']);
      if (!routeByJc.has(jcId)) routeByJc.set(jcId, opRouteText(r['route_ops'] as RouteOp[]));
    }

    const targetDates = new Set<string | null>();
    const rows = raw.flatMap((r) => {
      const facts: OpQtyFacts = {
        opType: String(r['op_type']),
        vendor: textCell(r['vendor_name']),
        machine: textCell(r['machine_code']),
        available: numCell(r['available']),
        reworkPending: numCell(r['rework_pending']),
        readyToSend: numCell(r['ready_to_send']),
        atVendor: atVendor.get(String(r['jc_op_id'])) ?? 0,
        inQc: numCell(r['in_qc']),
        qcPending: numCell(r['qc_pending']),
        opHold: numCell(r['op_hold']),
        grnHold: numCell(r['grn_hold']),
        ncOpen: numCell(r['nc_open']),
      };
      const targetDate = textCell(r['pro_target_date']);
      const opRows = buildOpQtyRows(facts).map((q) => ({
        so_code: textCell(r['so_code']),
        so_date: textCell(r['so_date']),
        client_po_line_no: textCell(r['client_po_line_no']),
        item_code: textCell(r['item_code']),
        item_name: textCell(r['item_name']),
        jc_code: String(r['jc_code'] ?? ''),
        jc_id: String(r['jc_id']),
        jc_qty: numCell(r['jc_qty']),
        planned_end_date: textCell(r['planned_end_date']),
        pro_target_date: targetDate,
        pro_month: opQtyMonth(targetDate),
        pro_week: salesWeek(targetDate),
        op_route: routeByJc.get(String(r['jc_id'])) ?? null,
        op_no: fmtOpSrNo(numCell(r['op_seq'])),
        operation: textCell(r['operation']),
        ...q,
      }));
      if (opRows.length > 0) targetDates.add(targetDate);
      // The internal SO No. is searched, never returned.
      const soInternalNo = textCell(r['so_internal_no']);
      return opRows.filter((row) => opQtyMatchesSearch(row, soInternalNo, search));
    });

    // Capped after the filters (open Job Cards bound the read), so a filter never
    // misses an old Job Card.
    return {
      columns: opQtyStatusReport.definition.columns,
      rows: rows
        .filter(
          (r) =>
            (!place || r.osp_in_house === place) &&
            (!stage || r[stage] > 0) &&
            opQtyMatchesTarget(r.pro_target_date, month, week),
        )
        .slice(0, REPORT_ROW_CAP),
      filterOptions: { month: opQtyMonths(targetDates) },
    };
  },
};
