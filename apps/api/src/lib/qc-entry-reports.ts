// ADR-371 — the reports of one QC entry (op_log, log_type 'qc'). ONE definition,
// in TypeScript for the QC Dossier and the upload, in SQL for the lists.
//
//   - The entry's main report starts as op_log.qc_report_path. Every other file is
//     a qc_documents row with op_log_id.
//   - qc_documents.report_slot_id says which report of the entry the file is a
//     version of. NULL = the main report; an added report carries its own id; a
//     replacement copies the slot of the file it replaces.
//   - Current = the newest live file of each slot. The others are earlier versions.
//   - Order: the main report first, then the added reports in the order their slot
//     was first created (the first file's created_at, read also when that file was
//     deleted), then by slot id. Files saved in one transaction share created_at, so
//     newReportSlotIds hands out ids that already sort in the order picked.

import { randomUUID } from 'node:crypto';
import type { QcEntryReport } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';

/** What the slot rule needs to know about one file of an entry. */
export interface EntryReportVersion {
  /** qc_documents.id; null = the file on the entry itself (op_log.qc_report_path). */
  docId: string | null;
  /** qc_documents.report_slot_id; null = the main report. */
  slotId: string | null;
  /** When the slot's first file was saved; null = not known. */
  slotAt: string | null;
  /** ISO timestamp the file was saved. */
  savedAt: string;
}

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Every file of ONE entry, report by report, newest version first under each.
 *  `slot` groups the versions; `current` = the first one of its slot. */
export function orderEntryReports<T extends EntryReportVersion>(
  files: readonly T[],
): Array<{ file: T; current: boolean }> {
  const slots = new Map<string | null, T[]>();
  for (const f of files) {
    const a = slots.get(f.slotId);
    if (a) a.push(f);
    else slots.set(f.slotId, [f]);
  }
  const groups = [...slots.values()].map((versions) =>
    versions.sort(
      (a, b) =>
        cmp(b.savedAt, a.savedAt) ||
        // An upload is always later than the entry it is on.
        (a.docId === null ? 1 : b.docId === null ? -1 : cmp(a.docId, b.docId)),
    ),
  );
  const startOf = (v: T) => v.slotAt ?? v.savedAt;
  groups.sort((a, b) => {
    const x = a[0]!;
    const y = b[0]!;
    if (x.slotId === null) return -1;
    if (y.slotId === null) return 1;
    return cmp(startOf(x), startOf(y)) || cmp(x.slotId, y.slotId);
  });
  return groups.flatMap((versions) => versions.map((file, i) => ({ file, current: i === 0 })));
}

/** Ids for `n` reports added in one save, in ascending order: given out in the order
 *  the user picked the files, they keep that order (see the header). */
export function newReportSlotIds(n: number): string[] {
  return Array.from({ length: n }, () => randomUUID()).sort();
}

/** The file type written when the QC step names no report type (a process operation
 *  inspected in place). */
export function entryReportDocType(isTpi: boolean): string {
  return isTpi ? 'TPI Report' : 'Inspection Report';
}

const ALIAS = /^[a-z_][a-z0-9_]*$/;
/** An alias written in this codebase, never user input. */
function aliasSql(as: string): SQL {
  if (!ALIAS.test(as)) throw new Error(`qc-entry-reports: bad alias "${as}"`);
  return sql.raw(as);
}

/** "This op_log row is not cancelled": neither a cancelling row nor cancelled by
 *  one (ADR-197). `as` = the op_log alias. */
export function opLogNotCancelledSql(as: string): SQL {
  const ol = aliasSql(as);
  return sql`(${ol}.reversal_of_id IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.op_log rv WHERE rv.reversal_of_id = ${ol}.id))`;
}

/** "This qc_documents row is on no QC entry, or on one that is not cancelled".
 *  `as` = the qc_documents alias. */
export function docEntryNotCancelledSql(as: string): SQL {
  const d = aliasSql(as);
  return sql`(${d}.op_log_id IS NULL OR EXISTS (
    SELECT 1 FROM public.op_log de
    WHERE de.id = ${d}.op_log_id AND ${opLogNotCancelledSql('de')}))`;
}

/** "This qc_documents row was attached at Submit QC", not uploaded in QC Documents: it
 *  has the entry's own save time. An upload never has it: it takes the clock after the
 *  entry is saved. `as` = the qc_documents alias. */
export function docSavedWithEntrySql(as: string): SQL {
  const d = aliasSql(as);
  return sql`EXISTS (SELECT 1 FROM public.op_log se
    WHERE se.id = ${d}.op_log_id AND se.created_at = ${d}.created_at)`;
}

/** SELECT of the CURRENT reports of the op_log row `as`, one row per report:
 *  slot_id, slot_at, doc_id (null = the file on the entry itself), storage_path,
 *  file_name. Use inside a LATERAL or a scalar subquery. */
export function currentEntryReportsSql(as: string): SQL {
  const ol = aliasSql(as);
  return sql`SELECT DISTINCT ON (v.slot_id)
           v.slot_id, v.slot_at, v.doc_id, v.storage_path, v.file_name
      FROM (
        SELECT NULL::uuid AS slot_id, NULL::timestamptz AS slot_at, NULL::uuid AS doc_id,
               ${ol}.qc_report_path AS storage_path,
               COALESCE(NULLIF(btrim(${ol}.qc_report_name), ''),
                        NULLIF(regexp_replace(${ol}.qc_report_path, '^.*/', ''), ''),
                        ${ol}.qc_report_path) AS file_name,
               ${ol}.created_at AS saved_at
         WHERE NULLIF(btrim(COALESCE(${ol}.qc_report_path, '')), '') IS NOT NULL
        UNION ALL
        SELECT erd.report_slot_id, COALESCE(erf.created_at, erd.created_at), erd.id,
               erd.storage_path, erd.file_name, erd.created_at
          FROM public.qc_documents erd
          LEFT JOIN public.qc_documents erf ON erf.id = erd.report_slot_id
         WHERE erd.op_log_id = ${ol}.id AND erd.company_id = ${ol}.company_id
           AND erd.deleted_at IS NULL
      ) v
     ORDER BY v.slot_id, v.saved_at DESC, v.doc_id ASC NULLS LAST`;
}

/** jsonb array [{storagePath, fileName}] of the current reports of the op_log row
 *  `as`, the main report first. Read it with toEntryReports. */
export function entryReportsJsonSql(as: string): SQL {
  return sql`COALESCE((
    SELECT jsonb_agg(jsonb_build_object('storagePath', c.storage_path, 'fileName', c.file_name)
                     ORDER BY (c.slot_id IS NOT NULL), c.slot_at, c.slot_id)
      FROM (${currentEntryReportsSql(as)}) c), '[]'::jsonb)`;
}

export function toEntryReports(v: unknown): QcEntryReport[] {
  if (!Array.isArray(v)) return [];
  return (v as Array<Record<string, unknown>>).map((r) => ({
    storagePath: String(r['storagePath']),
    fileName: String(r['fileName']),
  }));
}
