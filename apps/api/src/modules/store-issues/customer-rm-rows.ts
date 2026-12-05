// ADR-332 (D3-1) — the Item Issue Register also lists Customer Material Issues
// (party_material_issues, IN-PMI-#####) as read-only 'customer_rm' rows, beside
// the own-stock ISS-##### slips ('store'). This file is the customer-RM branch
// of the register's UNION ALL (read.ts slip list, lines.ts line list): its
// joins, its filters (the same query params as the store branch) and its
// columns under the store branch's column names, so one ORDER BY / LIMIT /
// Sort & Filter pages both kinds together.
//
// Live rows only: a cancel stamps deleted_at (ADR-235), so cancelled issues
// drop out like reversed-and-deleted slips. Return / Cancel of these rows stay
// on Party GRN › Issue; GET /store-issues/:id stays store-only.

import type { ListStoreIssuesQuery } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { createdByNameSql } from '../../lib/created-by-sql';
import { polSql } from '../../lib/pol';
import { issuedToNameSql } from '../party-material-issues/issued-to';

/** Joins named like the store branch's (jc / so / oso / ojw / u), plus the
 *  register row (pm) and its -RM item (ri). `sol` / `jwl` = the Job Card's
 *  source lines (POL); `jwl` falls back to the issue's own JWSO line. */
const PMI_FROM = sql`
  FROM public.party_material_issues mi
  LEFT JOIN public.party_materials pm ON pm.id = mi.party_material_id
  LEFT JOIN public.items ri ON ri.id = pm.item_id
  LEFT JOIN public.job_cards jc ON jc.id = mi.job_card_id
  LEFT JOIN public.sales_orders so ON so.id = mi.sales_order_id
  LEFT JOIN public.sales_order_lines sol ON sol.id = jc.source_so_line_id
  LEFT JOIN public.job_work_order_lines jwl ON jwl.id = COALESCE(jc.source_jw_line_id, mi.jw_line_id)
  LEFT JOIN public.sales_orders oso ON oso.id = COALESCE(mi.sales_order_id, sol.sales_order_id)
  LEFT JOIN public.job_work_orders ojw
    ON ojw.id = COALESCE(jwl.job_work_order_id, mi.job_work_order_id)
  LEFT JOIN public.users u ON u.id = mi.created_by`;

/** The -RM item code users see (PM-#### register code only as the fallback). */
const RM_CODE = sql`COALESCE(ri.code, pm.item_code_text, mi.party_material_code_text)`;
const ISSUED_TO = sql`COALESCE(${issuedToNameSql(
  sql.raw('mi.issued_to_user_id'),
  sql.raw('mi.issued_to_text'),
)}, '')`;
const ISSUE_AGAINST = sql`(CASE WHEN mi.job_card_id IS NOT NULL THEN 'job_card'
  WHEN mi.sales_order_id IS NOT NULL THEN 'assembly_so' ELSE 'general' END)`;
const REFERENCE = sql`(CASE WHEN mi.job_card_id IS NOT NULL THEN jc.code
  WHEN mi.sales_order_id IS NOT NULL THEN so.code ELSE ojw.code END)`;

/** WHERE for the customer-RM branch — the store branch's query params, each
 *  on its customer-RM meaning (itemId = the -RM item, salesOrderId = the
 *  Equipment SO of an assembly customer-part issue). `term` is already
 *  LIKE-escaped and wrapped in %…%. */
/** `visible` = the caller holds Customer Material (party_create) view; without
 *  it the register lists store slips only, as before ADR-332. */
export function pmiWhere(
  companyId: string,
  input: ListStoreIssuesQuery,
  term: string | null,
  visible: boolean,
): SQL {
  const searchFrag = term
    ? sql`AND (
        mi.code ILIKE ${term} ESCAPE '\\'
        OR ${ISSUED_TO} ILIKE ${term} ESCAPE '\\'
        OR mi.purpose ILIKE ${term} ESCAPE '\\'
        OR jc.code ILIKE ${term} ESCAPE '\\'
        OR so.code ILIKE ${term} ESCAPE '\\'
        OR so.internal_so_no ILIKE ${term} ESCAPE '\\'
        OR oso.code ILIKE ${term} ESCAPE '\\'
        OR oso.internal_so_no ILIKE ${term} ESCAPE '\\'
        OR ojw.code ILIKE ${term} ESCAPE '\\'
        OR ${RM_CODE} ILIKE ${term} ESCAPE '\\'
        OR ri.name ILIKE ${term} ESCAPE '\\'
      )`
    : sql``;
  const itemFrag = input.itemId ? sql`AND pm.item_id = ${input.itemId}::uuid` : sql``;
  const jcFrag = input.jobCardId ? sql`AND mi.job_card_id = ${input.jobCardId}::uuid` : sql``;
  const soFrag = input.salesOrderId
    ? sql`AND mi.sales_order_id = ${input.salesOrderId}::uuid`
    : sql``;
  const fromFrag = input.fromDate ? sql`AND mi.issue_date >= ${input.fromDate}::date` : sql``;
  const toFrag = input.toDate ? sql`AND mi.issue_date <= ${input.toDate}::date` : sql``;
  return sql`
    WHERE mi.company_id = ${companyId}::uuid
      AND mi.deleted_at IS NULL
      ${visible ? sql`` : sql`AND FALSE`}
      ${searchFrag} ${itemFrag} ${jcFrag} ${soFrag} ${fromFrag} ${toFrag}`;
}

/** Slip-list branch: the columns read.ts HEADER_COLUMNS + REGISTER_SF_SELECT
 *  name, in the same order. */
export function pmiHeaderSelect(where: SQL): SQL {
  return sql`
    SELECT
      'customer_rm'::text AS kind,
      mi.id, mi.code, mi.issue_date, ${ISSUE_AGAINST} AS issue_against,
      mi.job_card_id, jc.code AS job_card_code,
      mi.sales_order_id, so.code AS sales_order_code,
      so.internal_so_no AS sales_order_internal_no,
      COALESCE(oso.code, ojw.code) AS so_code,
      oso.internal_so_no AS so_internal_no,
      NULL::uuid AS issued_to_operator_id, ${ISSUED_TO} AS issued_to, NULL::text AS department,
      mi.purpose::text AS purpose, mi.remarks, NULL::text AS ref_type, NULL::text AS ref_no,
      NULL::text AS legacy_code, NULL::int AS legacy_qty,
      1 AS line_count, (${RM_CODE} || ' × ' || mi.qty::text) AS first_line,
      mi.qty::numeric AS total_qty,
      u.full_name AS issued_by_name,
      ${createdByNameSql(sql`mi.created_by`)} AS created_by_name,
      NULL::timestamptz AS reversed_at, NULL::text AS reversal_reason,
      mi.created_at, mi.created_by,
      ${REFERENCE} AS sf_reference, ${RM_CODE} AS sf_items,
      1 AS sf_line_count, mi.qty::numeric AS sf_qty
    ${PMI_FROM}
    ${where}`;
}

/** Line-list branch: one row per issue (lineId = docId = the PMI id), the
 *  columns lines.ts LINE_COLUMNS names, in the same order. The order line's
 *  Rev is never shown on an RM (same rule as the store lines). */
export function pmiLineSelect(where: SQL): SQL {
  return sql`
    SELECT
      'customer_rm'::text AS kind,
      mi.id AS line_id, mi.id AS doc_id, mi.code AS doc_code, mi.issue_date AS doc_date,
      ${ISSUE_AGAINST} AS issue_against, jc.code AS job_card_code,
      so.code AS sales_order_code,
      NULL::text AS department, NULL::text AS ref_type, NULL::text AS ref_no,
      COALESCE(oso.code, ojw.code) AS so_code,
      oso.internal_so_no AS so_internal_no,
      ${polSql('sol', 'jwl')} AS client_po_line_no,
      mi.created_at AS created_at,
      ${createdByNameSql(sql`mi.created_by`)} AS created_by_name,
      ${RM_CODE} AS item_code,
      NULL::text AS item_revision,
      ri.name AS item_name, COALESCE(ri.uom::text, pm.uom) AS uom, mi.qty::numeric AS qty,
      ${ISSUED_TO} AS issued_to, mi.purpose::text AS purpose, u.full_name AS issued_by_name,
      NULL::timestamptz AS reversed_at, NULL::text AS reversal_reason,
      mi.created_at AS doc_created_at, 1 AS line_no,
      ${REFERENCE} AS sf_reference, ${RM_CODE} AS sf_items
    ${PMI_FROM}
    ${where}`;
}

/** Count of the customer-RM branch (one row per issue — every join is on a
 *  primary key, so none multiplies the count). */
export function pmiCount(where: SQL): SQL {
  return sql`SELECT COUNT(*)::int AS total ${PMI_FROM} ${where}`;
}
