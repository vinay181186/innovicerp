// SO Documents service (ADR-047). Mirrors legacy renderSODocs (L19478): an
// all-SOs overview with file counts, then per-SO files grouped by line →
// category. Backed by the unified file_registry (migration 0055). Files live in
// the `qc-docs` Storage bucket — the client uploads direct, then registers
// metadata here. QC reports are surfaced read-only (source='qc', no delete here):
// soQcFilesSql below is the one list of them, for the count and for the files.

import { ActivityAction } from '@innovic/shared';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import type {
  CreateSoDocumentInput,
  SoDocumentDetailResponse,
  SoDocumentFile,
  SoDocumentLine,
  SoDocumentOverviewResponse,
} from '@innovic/shared';
import { fileRegistry, salesOrders } from '../../db/schema';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { requireAnyFormAccess, requireDeleteRight, requireFormAccess } from '../../lib/access';
import { softDeleteStamp } from '../../lib/audit-trail';
import { AuthorizationError, NotFoundError } from '../../lib/errors';
import { newestFirst } from '../../lib/list-order';
import {
  currentEntryReportsSql,
  entryReportDocType,
  opLogNotCancelledSql,
} from '../../lib/qc-entry-reports';
import { qcProcessReportJoin } from '../../lib/qc-process-report';
import { emitActivityLog } from '../activity-log/service';

// ── Which permission gates this screen ─────────────────────────────────────
//
// `so_create` ("SO Master", Sales department). There is no `so_docs` key in the
// form registry and inventing one is not this task's to do — but the choice is
// not a fallback either. SO Documents IS a sales-order screen: everything on it
// hangs off one sales order, it is reached from the SO, and the drawings and
// certificates it holds are the order's paperwork. Somebody who may not open
// the Sales Order has no business reading the files attached to it.
//
// Until now this module had NO matrix check anywhere, and `deleteSoDocument`
// had no check AT ALL — not even a role guard — so any authenticated user could
// permanently remove any document in their company. The browser hid the button;
// the endpoint accepted the call.
const SO_DOCS_FORM = 'so_create' as const;

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

function rows(r: unknown): Array<Record<string, unknown>> {
  return r as unknown as Array<Record<string, unknown>>;
}

function num(v: unknown): number {
  return Number(v ?? 0);
}

function isoLike(v: unknown): string {
  if (v == null) return '';
  return v instanceof Date ? v.toISOString() : String(v);
}

/**
 * THE QC files of the company's sales orders (ADR-371), one row per file:
 *   - every live QC document that is on no QC entry, and
 *   - the CURRENT reports of every QC entry that is not cancelled, the report
 *     attached at Submit QC included (its id is the entry's own id).
 * The overview counts these rows and the detail lists them, so the two agree. A
 * file's SO is the one saved on it, else the SO of its Job Card's order line.
 */
function soQcFilesSql(companyId: string): SQL {
  return sql`
    SELECT qd.id, qd.sales_order_id, qd.job_card_id, qd.jc_code_text, qd.category,
           qd.doc_type, qd.file_name, qd.storage_path, qd.uploaded_by_text, qd.created_at,
           NULL::text AS operation, false AS is_tpi, NULL::uuid AS slot_id
      FROM public.qc_documents qd
     WHERE qd.company_id = ${companyId}::uuid AND qd.deleted_at IS NULL
       AND qd.op_log_id IS NULL AND qd.sales_order_id IS NOT NULL
    UNION ALL
    SELECT COALESCE(ed.id, ol.id), COALESCE(ed.sales_order_id, esol.sales_order_id),
           COALESCE(ed.job_card_id, ejc.id), COALESCE(ed.jc_code_text, ejc.code),
           COALESCE(ed.category, 'qc-docs'), ed.doc_type, cr.file_name, cr.storage_path,
           COALESCE(ed.uploaded_by_text, eu.email), COALESCE(ed.created_at, ol.created_at),
           ejo.operation, ol.is_tpi, cr.slot_id
      FROM public.op_log ol
      JOIN public.jc_ops ejo ON ejo.id = ol.jc_op_id
      LEFT JOIN public.job_cards ejc ON ejc.id = ejo.job_card_id AND ejc.deleted_at IS NULL
      LEFT JOIN public.sales_order_lines esol ON esol.id = ejc.source_so_line_id
      LEFT JOIN public.users eu ON eu.id = ol.created_by
     CROSS JOIN LATERAL (${currentEntryReportsSql('ol')}) cr
      LEFT JOIN public.qc_documents ed ON ed.id = cr.doc_id
     WHERE ol.company_id = ${companyId}::uuid AND ol.log_type = 'qc'
       AND ${opLogNotCancelledSql('ol')}`;
}

/** All-SOs overview table (legacy L19499-19513): per-SO active file count +
 *  size, archived count, and a read-only QC-doc count. */
export async function listSoDocumentOverview(
  user: AuthContext,
): Promise<SoDocumentOverviewResponse> {
  // Reading the register of every SO's paperwork is reading the sales orders.
  await requireFormAccess(user, SO_DOCS_FORM, 'view');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const rs = await tx.execute(sql`
      SELECT
        so.id, so.code AS "soCode", so.internal_so_no AS "soInternalNo", so.customer_name AS "customerName", so.status,
        COALESCE(fr.cnt, 0)  AS "fileCount",
        COALESCE(fr.sz, 0)   AS "totalSize",
        COALESCE(fa.cnt, 0)  AS "archivedCount",
        COALESCE(qd.cnt, 0)  AS "qcCount"
      FROM public.sales_orders so
      LEFT JOIN (
        SELECT sales_order_id, COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS sz
        FROM public.file_registry
        WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL AND status = 'active'
        GROUP BY sales_order_id
      ) fr ON fr.sales_order_id = so.id
      LEFT JOIN (
        SELECT sales_order_id, COUNT(*) AS cnt
        FROM public.file_registry
        WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL AND status = 'archived'
        GROUP BY sales_order_id
      ) fa ON fa.sales_order_id = so.id
      LEFT JOIN (
        SELECT q.sales_order_id, COUNT(*) AS cnt
        FROM (${soQcFilesSql(companyId)}) q
        WHERE q.sales_order_id IS NOT NULL
        GROUP BY q.sales_order_id
      ) qd ON qd.sales_order_id = so.id
      WHERE so.company_id = ${companyId}::uuid AND so.deleted_at IS NULL
      ORDER BY ${newestFirst('so')}
    `);
    return {
      rows: rows(rs).map((r) => ({
        salesOrderId: r['id'] as string,
        soCode: r['soCode'] as string,
        soInternalNo: (r['soInternalNo'] as string | null) ?? null,
        customerName: (r['customerName'] as string | null) ?? null,
        status: (r['status'] as string | null) ?? 'open',
        fileCount: num(r['fileCount']),
        qcCount: num(r['qcCount']),
        totalSize: num(r['totalSize']),
        archivedCount: num(r['archivedCount']),
      })),
    };
  });
}

/** One SO's documents (legacy L19522-19645): header, lines, and all files
 *  (file_registry rows + read-only QC docs), for the client to group. */
export async function getSoDocumentDetail(
  salesOrderId: string,
  user: AuthContext,
): Promise<SoDocumentDetailResponse> {
  // Same right as the overview — this is the same information, for one order.
  await requireFormAccess(user, SO_DOCS_FORM, 'view');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const soRows = await tx.execute(sql`
      SELECT so.id, so.code, so.internal_so_no AS "internalSoNo",
        so.customer_name AS "customerName", so.status
      FROM public.sales_orders so
      WHERE so.id = ${salesOrderId}::uuid AND so.company_id = ${companyId}::uuid
        AND so.deleted_at IS NULL
    `);
    const soRow = rows(soRows)[0];
    if (!soRow) throw new NotFoundError(`Sales order ${salesOrderId} not found`);

    const lineRows = await tx.execute(sql`
      SELECT
        sol.id AS "soLineId", sol.line_no AS "lineNo",
        sol.client_po_line_no AS "clientPoLineNo",
        COALESCE(i.code, sol.item_code_text) AS "itemCode",
        -- The customer's drawing revision typed on this line (migration 0119).
        -- It is independent of any drawing FILE uploaded against the line, and it
        -- is never items.revision, a different column about the item master. Cast
        -- to text so a database still on the pre-0119 integer cannot hand the UI a
        -- number where the contract promises a string.
        sol.revision::text AS "itemRevision",
        COALESCE(i.name, sol.part_name) AS "itemName",
        sol.order_qty AS "orderQty"
      FROM public.sales_order_lines sol
      LEFT JOIN public.items i ON i.id = sol.item_id
      WHERE sol.sales_order_id = ${salesOrderId}::uuid AND sol.deleted_at IS NULL
      ORDER BY sol.line_no
    `);
    const lines: SoDocumentLine[] = rows(lineRows).map((r) => ({
      soLineId: r['soLineId'] as string,
      lineNo: num(r['lineNo']),
      itemCode: (r['itemCode'] as string | null) ?? null,
      itemRevision: (r['itemRevision'] as string | null) ?? null,
      itemName: (r['itemName'] as string | null) ?? null,
      orderQty: num(r['orderQty']),
      clientPoLineNo: (r['clientPoLineNo'] as string | null) ?? null,
    }));

    // file_registry rows for the SO (editable).
    const frRows = rows(
      await tx.execute(sql`
        SELECT
          fr.id, fr.so_line_id AS "soLineId", fr.so_line_no AS "soLineNo",
          fr.job_card_id AS "jobCardId", fr.jc_code_text AS "jcCodeText",
          fr.category, fr.doc_type AS "docType", fr.file_name AS "fileName",
          fr.storage_path AS "storagePath", fr.file_size AS "fileSize",
          fr.file_type AS "fileType", fr.status, fr.uploaded_by_text AS "uploadedByText",
          fr.created_at AS "createdAt"
        FROM public.file_registry fr
        WHERE fr.company_id = ${companyId}::uuid AND fr.deleted_at IS NULL
          AND fr.sales_order_id = ${salesOrderId}::uuid
        ORDER BY fr.created_at DESC
      `),
    );

    // QC reports for the SO (read-only), the same rows the overview counts. Linked
    // to a line via their JC's source_so_line_id when available, else surfaced at
    // SO level.
    const qcRows = rows(
      await tx.execute(sql`
        SELECT
          qd.id, qd.job_card_id AS "jobCardId", qd.jc_code_text AS "jcCodeText",
          qd.category,
          COALESCE(qd.doc_type, pr.report_name,
                   CASE WHEN qd.is_tpi THEN ${entryReportDocType(true)}::text
                        ELSE ${entryReportDocType(false)}::text END) AS "docType",
          qd.file_name AS "fileName",
          qd.storage_path AS "storagePath", qd.uploaded_by_text AS "uploadedByText",
          qd.created_at AS "createdAt",
          sol.id AS "soLineId", sol.line_no AS "soLineNo"
        FROM (${soQcFilesSql(companyId)}) qd
        LEFT JOIN public.job_cards jc ON jc.id = qd.job_card_id AND jc.deleted_at IS NULL
        LEFT JOIN public.sales_order_lines sol
          ON sol.id = jc.source_so_line_id AND sol.deleted_at IS NULL
        ${qcProcessReportJoin(companyId, 'qd.operation', 'pr')}
        WHERE qd.sales_order_id = ${salesOrderId}::uuid
        ORDER BY qd.created_at DESC, (qd.slot_id IS NOT NULL), qd.slot_id, qd.id
      `),
    );

    const registryFiles: SoDocumentFile[] = frRows.map((r) => ({
      id: r['id'] as string,
      source: 'registry',
      salesOrderId,
      soLineId: (r['soLineId'] as string | null) ?? null,
      soLineNo: r['soLineNo'] == null ? null : num(r['soLineNo']),
      jobCardId: (r['jobCardId'] as string | null) ?? null,
      jcCodeText: (r['jcCodeText'] as string | null) ?? null,
      category: (r['category'] as string) ?? 'other',
      docType: (r['docType'] as string | null) ?? null,
      fileName: (r['fileName'] as string) ?? '',
      storagePath: (r['storagePath'] as string) ?? '',
      fileSize: r['fileSize'] == null ? null : num(r['fileSize']),
      fileType: (r['fileType'] as string | null) ?? null,
      status: (r['status'] as string) ?? 'active',
      uploadedByText: (r['uploadedByText'] as string | null) ?? null,
      createdAt: isoLike(r['createdAt']),
    }));

    const qcFiles: SoDocumentFile[] = qcRows.map((r) => ({
      id: r['id'] as string,
      source: 'qc',
      salesOrderId,
      soLineId: (r['soLineId'] as string | null) ?? null,
      soLineNo: r['soLineNo'] == null ? null : num(r['soLineNo']),
      jobCardId: (r['jobCardId'] as string | null) ?? null,
      jcCodeText: (r['jcCodeText'] as string | null) ?? null,
      category: (r['category'] as string) ?? 'qc-docs',
      docType: (r['docType'] as string | null) ?? null,
      fileName: (r['fileName'] as string) ?? '',
      storagePath: (r['storagePath'] as string) ?? '',
      fileSize: null,
      fileType: null,
      status: 'active',
      uploadedByText: (r['uploadedByText'] as string | null) ?? null,
      createdAt: isoLike(r['createdAt']),
    }));

    const activeRegistry = registryFiles.filter((f) => f.status === 'active');
    const totals = {
      fileCount: activeRegistry.length,
      totalSize: activeRegistry.reduce((s, f) => s + (f.fileSize ?? 0), 0),
      archivedCount: registryFiles.filter((f) => f.status === 'archived').length,
      qcCount: qcFiles.length,
    };

    return {
      so: {
        id: soRow['id'] as string,
        code: soRow['code'] as string,
        internalSoNo: (soRow['internalSoNo'] as string | null) ?? null,
        customerName: (soRow['customerName'] as string | null) ?? null,
        status: (soRow['status'] as string | null) ?? 'open',
      },
      lines,
      files: [...registryFiles, ...qcFiles],
      totals,
    };
  });
}

/** Register an uploaded file (client already pushed bytes to Storage). */
export async function createSoDocument(
  input: CreateSoDocumentInput,
  user: AuthContext,
): Promise<SoDocumentFile> {
  // ADR-232/234: the New screen (Entry) and the Edit screen (Edit) both upload.
  await requireAnyFormAccess(user, [
    [SO_DOCS_FORM, 'entry'],
    [SO_DOCS_FORM, 'edit'],
  ]);
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const inserted = await tx
      .insert(fileRegistry)
      .values({
        companyId,
        salesOrderId: input.salesOrderId,
        soCodeText: input.soCodeText ?? null,
        soLineId: input.soLineId ?? null,
        soLineNo: input.soLineNo ?? null,
        jobCardId: input.jobCardId ?? null,
        jcCodeText: input.jcCodeText ?? null,
        category: input.category,
        docType: input.docType ?? null,
        fileName: input.fileName,
        storagePath: input.storagePath,
        fileSize: input.fileSize ?? null,
        fileType: input.fileType ?? null,
        status: 'active',
        uploadedByText: user.email ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const r = inserted[0];
    if (!r) throw new Error('Insert failed');
    return {
      id: r.id,
      source: 'registry',
      salesOrderId: r.salesOrderId ?? null,
      soLineId: r.soLineId ?? null,
      soLineNo: r.soLineNo ?? null,
      jobCardId: r.jobCardId ?? null,
      jcCodeText: r.jcCodeText ?? null,
      category: r.category,
      docType: r.docType ?? null,
      fileName: r.fileName,
      storagePath: r.storagePath,
      fileSize: r.fileSize ?? null,
      fileType: r.fileType ?? null,
      status: r.status,
      uploadedByText: r.uploadedByText ?? null,
      createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
    };
  });
}

/** Soft-delete a registered file (file_registry only; QC docs are managed in
 *  the QC module and cannot be deleted here). */
export async function deleteSoDocument(
  id: string,
  user: AuthContext,
  /** ADR-197 — why the file goes (the route requires it). */
  reason?: string | null,
): Promise<{ id: string }> {
  // ADR-232: deleting any record — an uploaded file too — needs L6 Super Admin.
  await requireDeleteRight(user, 'SO documents');
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const stamp = softDeleteStamp(user);
    const updated = await tx
      .update(fileRegistry)
      .set({ ...stamp, updatedBy: user.id, updatedAt: stamp.deletedAt })
      .where(
        and(
          eq(fileRegistry.id, id),
          eq(fileRegistry.companyId, companyId),
          isNull(fileRegistry.deletedAt),
        ),
      )
      .returning({
        id: fileRegistry.id,
        salesOrderId: fileRegistry.salesOrderId,
        soCodeText: fileRegistry.soCodeText,
        soLineNo: fileRegistry.soLineNo,
        fileName: fileRegistry.fileName,
      });
    const doc = updated[0];
    if (!doc) throw new NotFoundError(`Document ${id} not found`);
    // ADR-197 — a file removed from an SO is an action on the SO: it lands on
    // the SO's History, naming the file. A file on no SO has no document page.
    if (doc.salesOrderId) {
      const so = await tx
        .select({ code: salesOrders.code })
        .from(salesOrders)
        .where(eq(salesOrders.id, doc.salesOrderId))
        .limit(1);
      const soCode = so[0]?.code ?? doc.soCodeText ?? null;
      await emitActivityLog(
        tx,
        {
          action: ActivityAction.Delete,
          entity: 'SalesOrder',
          entityId: doc.salesOrderId,
          refId: soCode,
          lineRef: doc.soLineNo != null ? `Line ${doc.soLineNo}` : null,
          reason: reason?.trim() || null,
          detail: `Document "${doc.fileName}" deleted`,
        },
        companyId,
        user,
      );
    }
    return { id };
  });
}
