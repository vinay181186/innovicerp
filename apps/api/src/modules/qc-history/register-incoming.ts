// QC Call Register — the incoming-material (GRN line) half of the register
// (ADR-201). The register pages incoming + process calls TOGETHER on the
// server, so it needs the GRN-line rows in the same SQL as the job-card ops.
// These SELECTs mirror incoming-qc/service.ts getIncomingQc (pending lines and
// the inspected-lines feed) column for column — same joins, same row shapes —
// so a row reads the same on Incoming QC and here.

import { type SQL, sql } from 'drizzle-orm';
import {
  type IncomingQcCompletedRow,
  type IncomingQcPendingRow,
  QC_GRN_TYPE_LABELS,
  type QcGrnType,
} from '@innovic/shared';
import { createdByNameSql } from '../../lib/created-by-sql';
import { likeEscape } from '../../lib/list-query';
import { grnLineReportsJsonSql } from '../../lib/grn-line-reports';
import { ownPiecesReturnSql } from '../../lib/own-pieces-return';
import { polSql } from '../../lib/pol';
import { receivedLineRevSql } from '../../lib/received-line-rev';
import { toEntryReports } from '../../lib/qc-entry-reports';
import {
  CLIENT_PO_NO_SQL,
  INC_ACCEPTED_NOW_SQL,
  INC_DEVIATED_NOW_SQL,
  INC_SO_QTY_SQL,
} from './register-facts';
import { openQcHoldsSql, toQcHolds } from '../qc-holds/service';
import { codeRevSql, istDaySql, OP_ORDER_CODE, tsOrNull } from './sql';

/** A GRN's own GRN Type (no Party GRN — that is a different table). */
export type IncGrnType = Exclude<QcGrnType, 'party_grn'>;

/** ADR-251 — THE rule for a saved GRN's type, exactly as NAMING.md "Which
 *  paper a receipt is against" and the web's grnTypeLabel decide it: NC first
 *  (an NC-return GRN carries a DC too), then a DC, else Direct Purchase — which
 *  includes old GRNs with no PO / DC / NC. (A Direct Purchase GRN cannot be booked
 *  on a job-work / service PO — goods-receipt-notes/service.ts refuses it.)
 *  `h` = the GRN header alias, a fixed alias written in this code, never user
 *  input. Every caller (register filter, counts, row value, home tile) uses
 *  this one function. */
export function grnTypeSql(h: string): SQL {
  return sql.raw(
    `(CASE WHEN ${h}.nc_id IS NOT NULL THEN 'nc_return'` +
      ` WHEN ${h}.delivery_challan_id IS NOT NULL THEN 'job_work_return' ELSE 'purchase' END)`,
  );
}

/** The register's GRN Type expression over incJoins' aliases. */
export const GRN_TYPE_SQL = grnTypeSql('h');

const INC_GRN_TYPES: readonly IncGrnType[] = ['purchase', 'job_work_return', 'nc_return'];

/** A GRN Type's shared label as a SQL literal. The words are constants from
 *  QC_GRN_TYPE_LABELS, never user input. */
export function grnTypeLabelSql(t: QcGrnType): SQL {
  return sql.raw(`'${QC_GRN_TYPE_LABELS[t].replace(/'/g, "''")}'`);
}

/** ADR-286: the register's Operation text of a GRN line = its GRN Type label. */
export const INC_OPERATION = sql`(CASE ${GRN_TYPE_SQL} ${sql.join(
  INC_GRN_TYPES.map((t) => sql`WHEN ${sql.raw(`'${t}'`)} THEN ${grnTypeLabelSql(t)}`),
  sql` `,
)} END)`;

/** A raw "grnType" value → the typed value (unknown reads as Direct Purchase). */
export function toIncGrnType(v: unknown): IncGrnType {
  return INC_GRN_TYPES.includes(v as IncGrnType) ? (v as IncGrnType) : 'purchase';
}

/** Pending qty of a GRN line (received − accepted − rejected). */
export const INC_PENDING_QTY = sql`(l.received_qty - l.qc_accepted_qty - l.qc_rejected_qty)`;

// SO trace: PO line → jc_op → JC → SO line → SO; with no job card, the SO line the
// PO line was raised for (null on a purchase for stock). The drawing revision is the
// SO line's, never items.revision.
function incJoins(): SQL {
  return sql`
    FROM public.goods_receipt_note_lines l
    JOIN public.goods_receipt_notes h ON h.id = l.goods_receipt_note_id AND h.deleted_at IS NULL
    LEFT JOIN public.purchase_order_lines pol ON pol.id = l.purchase_order_line_id
    LEFT JOIN public.jc_ops jco ON jco.id = pol.source_jc_op_id AND jco.deleted_at IS NULL
    LEFT JOIN public.job_cards jc ON jc.id = jco.job_card_id AND jc.deleted_at IS NULL
    LEFT JOIN public.sales_order_lines sol
      ON sol.id = COALESCE(jc.source_so_line_id, CASE WHEN jc.id IS NULL THEN pol.source_so_line_id END)
     AND sol.deleted_at IS NULL
    LEFT JOIN public.job_work_order_lines rev_jwl ON rev_jwl.id = jc.source_jw_line_id AND rev_jwl.deleted_at IS NULL
    LEFT JOIN public.sales_orders so ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
    -- ADR-261: a GRN line with no job card behind it still names its SO when
    -- the PO line was raised against one (purchase_order_lines.source_so_line_id).
    LEFT JOIN public.sales_order_lines po_sol ON po_sol.id = pol.source_so_line_id AND po_sol.deleted_at IS NULL
    LEFT JOIN public.sales_orders po_so ON po_so.id = po_sol.sales_order_id AND po_so.deleted_at IS NULL
    LEFT JOIN public.vendors v ON v.id = h.vendor_id AND v.deleted_at IS NULL
    LEFT JOIN public.items i ON i.id = l.item_id`;
}

/** GRN lines received but not fully inspected. */
export function incPendingFrom(companyId: string): SQL {
  return sql`${incJoins()}
    WHERE l.company_id = ${companyId}::uuid
      AND l.deleted_at IS NULL
      AND ${INC_PENDING_QTY} > 0`;
}

/** GRN lines with any QC activity (incl. partially inspected ones). */
export function incCompletedFrom(companyId: string): SQL {
  return sql`${incJoins()}
    LEFT JOIN public.users u ON u.id = l.qc_inspected_by
    WHERE l.company_id = ${companyId}::uuid
      AND l.deleted_at IS NULL
      AND (l.qc_accepted_qty > 0 OR l.qc_rejected_qty > 0)`;
}

export const ITEM_CODE = sql`COALESCE(i.code, l.item_code_text)`;
export const ITEM_REV = receivedLineRevSql({
  sol: 'sol',
  jwl: 'rev_jwl',
  pol: 'pol',
  jc: 'jc',
  line: 'l',
});
export const VENDOR = sql`COALESCE(v.name, h.vendor_code_text)`;
/** ADR-261 lead SO No. / Internal SO No.: the job card's SO (ADR-267: or its JWSO, on an
 *  OSP return against a JWSO card), else the PO line's source SO. */
export const INC_SO_CODE = sql`COALESCE(${OP_ORDER_CODE}, po_so.code)`;
export const INC_SO_INTERNAL = sql`NULLIF(btrim(CASE WHEN so.id IS NOT NULL THEN so.internal_so_no ELSE po_so.internal_so_no END), '')`;
/** ADR-261 lead Created On — the GRN line's created_at, else its GRN's. */
export const INC_CREATED_AT = sql`COALESCE(l.created_at, h.created_at)`;
/** Created By (ADR-261 rev) — the user who entered the SAME record as INC_CREATED_AT. */
export const INC_CREATED_BY_NAME = createdByNameSql(sql`COALESCE(l.created_by, h.created_by)`);

/** Waiting: whole days since the GRN Date, by the India date (CURRENT_DATE is the
 *  UTC day). The cell and the register's `waitDays` sort / filter both read it. */
export const INC_WAIT_DAYS = sql`GREATEST(0, (${istDaySql(sql`now()`)} - h.grn_date))`;

export const INC_PENDING_SELECT = sql`
  l.id AS "grnLineId", h.id AS "grnId", h.code AS "grnNo", h.grn_date AS "grnDate",
  h.po_code_text AS "poCode", ${VENDOR} AS "vendorName", ${INC_SO_CODE} AS "soCode",
  ${INC_SO_INTERNAL} AS "soInternalNo", ${INC_CREATED_AT} AS "createdAt", ${INC_CREATED_BY_NAME} AS "createdByName",
  jc.code AS "jcCode", jco.op_seq AS "opSeq", jco.operation AS "opName",
  ${ownPiecesReturnSql('l')} AS "stockUnchanged",
  ${ITEM_CODE} AS "itemCode", ${ITEM_REV} AS "itemRevision",
  ${polSql('sol', 'rev_jwl')} AS "clientPoLineNo", COALESCE(i.name, l.item_name) AS "itemName",
  l.received_qty AS "receivedQty", ${INC_PENDING_QTY} AS "pendingQty",
  ${INC_SO_QTY_SQL} AS "soQty", jc.order_qty AS "jcQty",
  ${INC_ACCEPTED_NOW_SQL} AS "acceptedQty", ${INC_DEVIATED_NOW_SQL} AS "rejectedQty",
  ${openQcHoldsSql('grn_line', sql`l.id`)} AS "qcHolds",
  ${INC_WAIT_DAYS}::int AS "waitDays", ${GRN_TYPE_SQL} AS "grnType"`;

export const INC_COMPLETED_SELECT = sql`
  l.id AS "grnLineId", h.id AS "grnId", h.code AS "grnNo", h.grn_date AS "grnDate",
  l.qc_date AS "qcDate",
  CASE WHEN l.qc_date IS NOT NULL THEN (l.qc_date - h.grn_date)::int ELSE NULL END AS "respDays",
  ${VENDOR} AS "vendorName", ${ITEM_CODE} AS "itemCode", ${ITEM_REV} AS "itemRevision",
  ${polSql('sol', 'rev_jwl')} AS "clientPoLineNo", COALESCE(i.name, l.item_name) AS "itemName",
  l.received_qty AS "receivedQty",
  l.qc_accepted_qty AS "acceptedQty", l.qc_rejected_qty AS "rejectedQty",
  l.qc_remarks AS "qcRemarks", l.updated_at AS "qcAt",
  COALESCE(l.qc_inspected_by_text, u.full_name, u.email) AS "qcInspectedBy",
  l.qc_report_path AS "qcReportPath", l.qc_report_name AS "qcReportName",
  ${grnLineReportsJsonSql('l')} AS "reports",
  ${GRN_TYPE_SQL} AS "grnType", ${INC_SO_CODE} AS "soCode",
  ${INC_SO_INTERNAL} AS "soInternalNo", ${INC_CREATED_AT} AS "createdAt", ${INC_CREATED_BY_NAME} AS "createdByName"`;

/** When the line was inspected — the completed register's newest-first key. */
export const INC_DONE_AT = sql`COALESCE(l.updated_at, l.qc_date::timestamptz, h.grn_date::timestamptz)`;

/** `AND (… ILIKE …)` over the texts an incoming row shows. */
export function incSearchWhere(term: string | undefined, pending: boolean): SQL {
  const q = (term ?? '').trim().replace(/\s+/g, ' ');
  if (q === '') return sql``;
  const p = `%${likeEscape(q)}%`;
  const cols = [
    sql`h.code`,
    polSql('sol', 'rev_jwl'),
    ITEM_CODE,
    ITEM_REV,
    // CODE/REV, as the cell prints it.
    codeRevSql(ITEM_CODE, ITEM_REV),
    sql`COALESCE(i.name, l.item_name)`,
    VENDOR,
    // Client PO No. (the SO's, else the JWSO's — register-facts.ts).
    CLIENT_PO_NO_SQL,
    ...(pending ? [sql`h.po_code_text`] : []),
  ];
  return sql`AND (${sql.join(
    cols.map((c) => sql`${c} ILIKE ${p} ESCAPE '\\'`),
    sql` OR `,
  )})`;
}

type Raw = Record<string, unknown>;
const s = (v: unknown): string | null => (v as string | null) ?? null;

export function toIncPendingRow(r: Raw): IncomingQcPendingRow {
  return {
    grnLineId: r['grnLineId'] as string,
    grnId: r['grnId'] as string,
    grnNo: r['grnNo'] as string,
    grnDate: String(r['grnDate']).slice(0, 10),
    poCode: s(r['poCode']),
    vendorName: s(r['vendorName']),
    soCode: s(r['soCode']),
    soInternalNo: s(r['soInternalNo']),
    jcCode: s(r['jcCode']),
    opSeq: r['opSeq'] != null ? Number(r['opSeq']) : null,
    opName: s(r['opName']),
    stockUnchanged: r['stockUnchanged'] === true,
    itemCode: s(r['itemCode']),
    itemRevision: s(r['itemRevision']),
    clientPoLineNo: s(r['clientPoLineNo']),
    itemName: s(r['itemName']),
    receivedQty: Number(r['receivedQty'] ?? 0),
    pendingQty: Number(r['pendingQty'] ?? 0),
    qcHolds: toQcHolds(r['qcHolds']),
    waitDays: Number(r['waitDays'] ?? 0),
    createdAt: tsOrNull(r['createdAt']),
    createdByName: s(r['createdByName']),
  };
}

function dispositionOf(
  accepted: number,
  rejected: number,
  received: number,
): IncomingQcCompletedRow['disposition'] {
  if (received - accepted - rejected > 0) return 'Partial Accept';
  if (accepted > 0 && rejected > 0) return 'Partial Accept';
  if (rejected > 0) return 'Rejected';
  return 'Accepted';
}

export function toIncCompletedRow(r: Raw): IncomingQcCompletedRow {
  const acceptedQty = Number(r['acceptedQty'] ?? 0);
  const rejectedQty = Number(r['rejectedQty'] ?? 0);
  const receivedQty = Number(r['receivedQty'] ?? 0);
  return {
    grnLineId: r['grnLineId'] as string,
    grnId: r['grnId'] as string,
    grnNo: r['grnNo'] as string,
    grnDate: String(r['grnDate']).slice(0, 10),
    qcDate: r['qcDate'] != null ? String(r['qcDate']).slice(0, 10) : null,
    respDays: r['respDays'] != null ? Number(r['respDays']) : null,
    vendorName: s(r['vendorName']),
    itemCode: s(r['itemCode']),
    itemRevision: s(r['itemRevision']),
    clientPoLineNo: s(r['clientPoLineNo']),
    itemName: s(r['itemName']),
    receivedQty,
    acceptedQty,
    rejectedQty,
    disposition: dispositionOf(acceptedQty, rejectedQty, receivedQty),
    qcAt: r['qcAt'] != null ? String(r['qcAt']) : null,
    qcInspectedBy: s(r['qcInspectedBy']),
    qcRemarks: s(r['qcRemarks']),
    qcReportPath: s(r['qcReportPath']),
    qcReportName: s(r['qcReportName']),
    reports: toEntryReports(r['reports']),
    soCode: s(r['soCode']),
    soInternalNo: s(r['soInternalNo']),
    createdAt: tsOrNull(r['createdAt']),
    createdByName: s(r['createdByName']),
  };
}
