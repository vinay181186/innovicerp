// ADR-371: one QC entry can hold several reports (one per piece, for example).
//
// The first report is kept on the entry itself (op_log.qc_report_path). Every other
// file is a qc_documents row on the same entry. Replacing a report never touches the
// others: the old file stays as an earlier version of that one report.
//
// ADR-372: a GRN line works the same way at Incoming QC. Its first report is kept on
// the line (goods_receipt_note_lines.qc_report_path), every later one is a
// grn_line_qc_reports row. A second part inspection adds, it never overwrites.

import { z } from 'zod';

/** Most reports one QC save can carry, the first one included. More can be added
 *  afterwards from the QC Dossier. */
export const QC_ENTRY_REPORTS_PER_SAVE = 50;

/** One CURRENT report of a QC entry, as the lists show it. */
export const qcEntryReportSchema = z.object({
  storagePath: z.string(),
  fileName: z.string(),
});
export type QcEntryReport = z.infer<typeof qcEntryReportSchema>;

/** The reports after the first one, sent with Submit QC. */
export const extraQcReportsInputSchema = z
  .array(
    z.object({
      storagePath: z.string().trim().min(1).max(512),
      fileName: z.string().trim().min(1).max(255),
    }),
  )
  .max(QC_ENTRY_REPORTS_PER_SAVE - 1, {
    message: `Attach up to ${QC_ENTRY_REPORTS_PER_SAVE} reports in one save. Add the rest from QC Documents, Dossier.`,
  });

interface ReportsOfOneSave {
  qcReportPath?: string | null | undefined;
  extraReports?: ReadonlyArray<{ storagePath: string }> | undefined;
}

/** The first file goes in qcReportPath, so the others cannot come without it. */
export function firstReportGiven(i: ReportsOfOneSave): boolean {
  return !i.extraReports?.length || Boolean(i.qcReportPath?.trim());
}
export const FIRST_REPORT_ISSUE = {
  message: 'Send the first report as qcReportPath',
  path: ['extraReports'],
};

export function reportsAllDifferent(i: ReportsOfOneSave): boolean {
  if (!i.extraReports?.length) return true;
  const paths = [i.qcReportPath, ...i.extraReports.map((r) => r.storagePath)];
  return new Set(paths).size === paths.length;
}
export const REPORT_TWICE_ISSUE = {
  message: 'The same report is attached twice. Remove one of them.',
  path: ['extraReports'],
};
