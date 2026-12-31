// ADR-372: the QC reports of one GRN line. The first one is on the line itself
// (goods_receipt_note_lines.qc_report_path), every later one is a
// grn_line_qc_reports row. A save only ever adds.

import type { QcEntryReport } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';

/** The file name, else the last part of the path. */
function nameOf(path: string, name: string): string {
  return name.trim() || path.split('/').pop()?.trim() || path;
}

/** The reports one Incoming QC save carries, in the order they were picked. */
export function reportsOfSave(input: {
  qcReportPath?: string | undefined;
  qcReportName?: string | undefined;
  extraReports?: readonly QcEntryReport[] | undefined;
}): QcEntryReport[] {
  return [
    { storagePath: input.qcReportPath ?? '', fileName: input.qcReportName ?? '' },
    ...(input.extraReports ?? []),
  ]
    .map((r) => ({ storagePath: r.storagePath.trim(), fileName: r.fileName }))
    .filter((r) => r.storagePath !== '')
    .map((r) => ({ ...r, fileName: nameOf(r.storagePath, r.fileName) }));
}

/** Where each report of a save goes: `first` fills the line's own column when that is
 *  empty, `rest` become rows. A file the line already holds is left out. */
export function placeLineReports(
  picked: readonly QcEntryReport[],
  linePath: string | null,
  rowPaths: readonly string[],
): { first: QcEntryReport | null; rest: QcEntryReport[] } {
  const own = linePath?.trim() ?? '';
  const held = new Set([own, ...rowPaths]);
  const added = picked.filter((r) => {
    if (held.has(r.storagePath)) return false;
    held.add(r.storagePath);
    return true;
  });
  if (own !== '') return { first: null, rest: added };
  return { first: added[0] ?? null, rest: added.slice(1) };
}

/** jsonb array [{storagePath, fileName}] of every report of the GRN line, the first
 *  one on top: a column for a list SELECT (no query per row). `as` = the
 *  goods_receipt_note_lines alias. Read it back with toEntryReports. */
export function grnLineReportsJsonSql(as: 'l' | 'gl' | 'gnl'): SQL {
  const line = sql.raw(as);
  return sql`COALESCE((
    SELECT jsonb_agg(jsonb_build_object('storagePath', lr.storage_path, 'fileName', lr.file_name)
                     ORDER BY lr.seq NULLS FIRST)
      FROM (
        SELECT NULL::bigint AS seq, ${line}.qc_report_path AS storage_path,
               COALESCE(NULLIF(btrim(${line}.qc_report_name), ''),
                        NULLIF(regexp_replace(${line}.qc_report_path, '^.*/', ''), ''),
                        ${line}.qc_report_path) AS file_name
         WHERE NULLIF(btrim(${line}.qc_report_path), '') IS NOT NULL
        UNION ALL
        SELECT glr.seq, glr.storage_path, glr.file_name
          FROM public.grn_line_qc_reports glr
         WHERE glr.grn_line_id = ${line}.id AND glr.company_id = ${line}.company_id
      ) lr), '[]'::jsonb)`;
}
