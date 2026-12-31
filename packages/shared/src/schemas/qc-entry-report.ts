// ADR-371: one QC entry can hold several reports (one per piece, for example).
//
// The first report is kept on the entry itself (op_log.qc_report_path). Every other
// file is a qc_documents row on the same entry. Replacing a report never touches the
// others: the old file stays as an earlier version of that one report.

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
