// ADR-264 — Store checks.
//   store_jwso_grn — JWSO lines whose customer material is not yet all
//                    received on a Party GRN: line open, not closed short,
//                    party material set, Order Qty > committed. "Committed"
//                    is THE one rule, party-grn/service.ts
//                    partyCommittedQtySql (ADR-247); the line test is
//                    job-work-orders/service.ts receivableFrag (~:414), which
//                    is a local there — written here per line, same words.
//                    Qty = Order Qty − committed.
//   store_po_grn   — every PO line still to receive (not only late): PO open /
//                    partial / qc_pending (lib/po-pending PO_OPEN_STATUSES),
//                    Pending by lib/po-pending poLinePendingSql > 0. Due Date =
//                    the line's own, else the PO's.
//   store_po_dc    — personal/rows-purchase.ts poToDcSql as is (approved PO of
//                    a send-out type with qty still to send on a DC).
//   store_jc_issue — ADR-349: jc-issue.ts jcToIssueSql (open JWSO Job Cards with
//                    customer RM in store and still to issue).
//   store_tools_out — tool-issues/common.ts ISSUE_SELECT + TOOL_STILL_OUT (the
//                    register's and AL-021's "still out" rule), by Expected
//                    Return Date. Qty = Still Out.
//   store_count_approval — stock counts submitted, waiting approval. A count
//                    has no location (stock_counts carries none), so the
//                    reference column is empty.
//   store_so_customer_parts — ADR-307: open Equipment SOs (not closed /
//                    cancelled / deleted) with a customer-supplied BOM part
//                    still to receive. One row per SO × part, Qty = pendingQty.
//                    The figure rule is lib/party-so-parts.ts (THE source);
//                    this runner takes SQL only, so the same CTEs and the same
//                    pending = max(0, need − accepted − waitingQc) are written
//                    here. Change one → change both.
// (store_party_qc moved out in phase 2: its rows are in QC's qc_incoming.)

import { docNavPage } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { PO_OPEN_STATUSES, poLinePendingSql } from '../../../lib/po-pending';
import { createdKey } from '../../../lib/list-order';
import { partyCommittedQtySql } from '../../party-grn/service';
import { soCustomerPartRowsSql } from '../../../lib/party-so-parts';
import { ISSUE_SELECT, TOOL_STILL_OUT } from '../../tool-issues/common';
import { poToDcSql } from '../personal/rows-purchase';
import { jcToIssueSql } from './jc-issue';
import { nextStep } from './next-step';
import type { CheckCtx, CheckDef } from './types';

export function jwsoToReceiveSql(c: CheckCtx): SQL {
  return sql`
    SELECT jwl.id::text AS row_key, jw.id, jw.code, 'jw'::text AS kind,
           jw.jw_date::text AS doc_date, jwl.due_date::text AS due_date,
           ${createdKey('jw.created_at')} AS sort_key,
           COALESCE(cl.name, jw.customer_name)::text AS party,
           -- Owner 2026-11-17: the live -RM item code; PM-#### only as fallback.
           COALESCE(ri.code, pm.item_code_text, pm.code, jwl.item_code_text)::text AS item_code,
           COALESCE(pm.name, jwl.part_name)::text AS item_name,
           (jwl.order_qty - cm.committed)::numeric AS qty,
           COALESCE(pm.uom, jwl.uom::text)::text AS uom,
           NULL::numeric AS amount, jw.created_by::text AS created_by,
           (CASE WHEN jwl.due_date < ${c.today}::date THEN 1 ELSE 0 END)::int AS is_late,
           NULLIF(btrim(jw.client_po_no), '')::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM public.job_work_order_lines jwl
    JOIN public.job_work_orders jw
      ON jw.id = jwl.job_work_order_id AND jw.deleted_at IS NULL AND jw.status = 'open'
    LEFT JOIN public.party_materials pm ON pm.id = jwl.party_material_id
    LEFT JOIN public.items ri ON ri.id = pm.item_id
    LEFT JOIN public.clients cl ON cl.id = jw.client_id AND cl.deleted_at IS NULL
    CROSS JOIN LATERAL (SELECT ${partyCommittedQtySql(sql`jwl.id`)} AS committed) cm
    WHERE jw.company_id = ${c.cid}::uuid AND jwl.deleted_at IS NULL
      AND jwl.status = 'open' AND jwl.short_closed_at IS NULL
      AND jwl.party_material_id IS NOT NULL
      AND jwl.order_qty > cm.committed`;
}

export function soCustomerPartsToReceiveSql(c: CheckCtx): SQL {
  // ADR-307 — the pending rule lives once, in lib/party-so-parts.ts.
  return sql`
    SELECT (so.id::text || ':' || f.item_id::text) AS row_key, so.id, so.code,
           'so'::text AS kind, so.so_date::text AS doc_date, NULL::text AS due_date,
           ${createdKey('so.created_at')} AS sort_key,
           COALESCE(cl.name, so.customer_name)::text AS party,
           f.item_code::text AS item_code, f.item_name::text AS item_name,
           f.pending_qty::numeric AS qty,
           i.uom::text AS uom, NULL::numeric AS amount, so.created_by::text AS created_by,
           0::int AS is_late,
           NULLIF(btrim(so.client_po_no), '')::text AS x1, NULL::text AS x2, NULL::text AS x3
      FROM (${soCustomerPartRowsSql(
        c.cid,
        sql`so.type = 'equipment' AND so.status NOT IN ('closed', 'cancelled')`,
      )}) f
      JOIN public.sales_orders so ON so.id = f.so_id
      JOIN public.items i ON i.id = f.item_id
      LEFT JOIN public.clients cl ON cl.id = so.client_id AND cl.deleted_at IS NULL
     WHERE f.pending_qty > 0`;
}

export function poLinesToReceiveSql(c: CheckCtx): SQL {
  return sql`
    SELECT pol.id::text AS row_key, po.id, po.code, po.po_type::text AS kind,
           po.po_date::text AS doc_date, COALESCE(pol.due_date, po.due_date)::text AS due_date,
           ${createdKey('po.created_at')} AS sort_key,
           COALESCE(v.name, po.vendor_code_text)::text AS party,
           COALESCE(i.code, pol.item_code_text)::text AS item_code,
           COALESCE(pol.item_name, i.name)::text AS item_name,
           pend.q::numeric AS qty, i.uom::text AS uom, NULL::numeric AS amount,
           po.created_by::text AS created_by,
           (CASE WHEN COALESCE(pol.due_date, po.due_date) < ${c.today}::date
                 THEN 1 ELSE 0 END)::int AS is_late,
           NULL::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM public.purchase_order_lines pol
    JOIN public.purchase_orders po ON po.id = pol.purchase_order_id AND po.deleted_at IS NULL
    LEFT JOIN public.vendors v ON v.id = po.vendor_id
    LEFT JOIN public.items i ON i.id = pol.item_id
    CROSS JOIN LATERAL (SELECT ${poLinePendingSql('pol', 'po')} AS q) pend
    WHERE po.company_id = ${c.cid}::uuid AND pol.deleted_at IS NULL
      AND po.status::text = ANY(${sql.param([...PO_OPEN_STATUSES])}::text[])
      AND pend.q > 0`;
}

export function toolsOutSql(c: CheckCtx): SQL {
  return sql`
    SELECT x.id::text AS row_key, x.id, x.code, 'tool_issue'::text AS kind,
           x.issue_date::text AS doc_date, x.expected_return_date::text AS due_date,
           ${createdKey('x.created_at')} AS sort_key,
           NULL::text AS party, x.item_code::text AS item_code, x.item_name::text AS item_name,
           x.still_out_qty::numeric AS qty, x.uom::text AS uom, NULL::numeric AS amount,
           x.created_by::text AS created_by,
           (CASE WHEN x.expected_return_date < ${c.today}::date THEN 1 ELSE 0 END)::int AS is_late,
           NULLIF(btrim(x.issued_to), '')::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM (
      ${ISSUE_SELECT}
      WHERE ti.company_id = ${c.cid}::uuid AND ti.deleted_at IS NULL
    ) x
    WHERE ${TOOL_STILL_OUT}`;
}

export function countApprovalSql(c: CheckCtx): SQL {
  return sql`
    SELECT sc.id::text AS row_key, sc.id, sc.code, sc.purpose::text AS kind,
           sc.count_date::text AS doc_date, NULL::text AS due_date,
           ${createdKey('sc.created_at')} AS sort_key,
           NULL::text AS party, NULL::text AS item_code, NULL::text AS item_name,
           NULL::numeric AS qty, NULL::text AS uom, NULL::numeric AS amount,
           sc.created_by::text AS created_by, 0::int AS is_late,
           NULL::text AS x1, NULL::text AS x2, NULL::text AS x3
    FROM public.stock_counts sc
    WHERE sc.company_id = ${c.cid}::uuid AND sc.deleted_at IS NULL
      AND sc.status = 'submitted'`;
}

export const STORE_CHECKS: readonly CheckDef[] = [
  {
    key: 'store_jwso_grn',
    dept: 'store',
    label: 'GRN pending against JWSO',
    head: ['JWSO No.', 'Client PO No.', 'Due Date'],
    href: '/party-grn',
    query: jwsoToReceiveSql,
    docHref: (r) => docNavPage('job-work-order', r.id),
    actionHref: nextStep('party_create', 'entry', (r) => `/party-grn/new?jw=${r.id}`),
    refCode: (r) => r.x1,
    dated: true,
  },
  {
    // ADR-307 — same rights as store_jwso_grn (Store department tier).
    key: 'store_so_customer_parts',
    dept: 'store',
    label: 'Customer parts to receive against Equipment SO',
    head: ['SO No.', 'Client PO No.', 'SO Date'],
    href: '/party-grn',
    query: soCustomerPartsToReceiveSql,
    docHref: (r) => docNavPage('sales-order', r.id),
    actionHref: nextStep('party_create', 'entry', (r) => `/party-grn/new?so=${r.id}`),
    refCode: (r) => r.x1,
    dated: false,
  },
  {
    key: 'store_po_grn',
    dept: 'store',
    label: 'GRN pending',
    head: ['PO No.', 'Vendor', 'Due Date'],
    href: '/goods-receipt-notes',
    query: poLinesToReceiveSql,
    docHref: (r) => docNavPage('purchase-order', r.id),
    actionHref: nextStep('grn_create', 'entry', (r) => `/goods-receipt-notes/new?poId=${r.id}`),
    dated: true,
  },
  {
    key: 'store_po_dc',
    dept: 'store',
    label: 'PO material to send out (DC)',
    head: ['PO No.', 'Vendor', 'PO Date'],
    href: '/delivery-challans',
    query: (c) => poToDcSql(c.cid, c.today, {}),
    docHref: (r) => docNavPage('purchase-order', r.id),
    actionHref: nextStep('ospdc_create', 'entry', (r) => `/delivery-challans/new?poId=${r.id}`),
    dated: false,
  },
  {
    key: 'store_jc_issue',
    dept: 'store',
    label: 'JC released – item to issue pending',
    head: ['JC No.', 'JWSO No.', 'JC Date'],
    qtyHead: 'Available to Issue',
    extraCols: [
      { key: 'lineNo', label: 'Line', place: 'item' },
      { key: 'jcQty', label: 'JC Qty', place: 'qty' },
      { key: 'receivedQty', label: 'Received Qty', place: 'qty' },
      { key: 'issuedQty', label: 'Issued Qty', place: 'qty' },
    ],
    href: '/issue-register',
    query: jcToIssueSql,
    docHref: (r) => docNavPage('job-card', r.id),
    // createPartyMaterialIssue demands party_create·entry; the page itself
    // opens on issue_create·entry (PAGE_ACCESS), so the link needs both.
    actionHref: nextStep(
      'party_create',
      'entry',
      (r) => `/issue-register/new?issueAgainst=job_card&jobCardId=${r.id}`,
    ),
    refCode: (r) => r.x1,
    refHref: (r) => (r.x2 ? docNavPage('job-work-order', r.x2) : null),
    dated: false,
  },
  {
    key: 'store_tools_out',
    dept: 'store',
    label: 'Tools issued, not returned',
    head: ['Issue No.', 'Issued To', 'Expected Return'],
    href: '/issue-register?tab=tools',
    query: toolsOutSql,
    docHref: (r) => `/issue-register?tab=tools&search=${encodeURIComponent(r.code)}`,
    // ADR-312: the issue, to book its return — the right tool-issues/
    // returns.ts recordToolReturn demands (toolissue_create·advance).
    actionHref: nextStep(
      'toolissue_create',
      'advance',
      (r) => `/issue-register?tab=tools&open=${r.id}`,
    ),
    refCode: (r) => r.x1,
    dated: true,
  },
  {
    key: 'store_count_approval',
    dept: 'store',
    label: 'Stock count waiting approval',
    // stock_counts has no Location: the reference column stays empty.
    head: ['Count No.', '—', 'Count Date'],
    href: '/stock-counts',
    query: countApprovalSql,
    docHref: (r) => `/stock-counts/${r.id}`,
    dated: false,
    noQty: true,
  },
];
