// ADR-371: the reports attached to one QC entry before Submit, and the files a saved
// entry shows. Pure list logic, no React: use-qc-reports.ts holds the state.

import {
  QC_ENTRY_REPORTS_PER_SAVE,
  QC_REPORT_ACCEPT,
  QC_REPORT_TYPES_LABEL,
  type QcEntryReport,
  type SubmitQcLogInput,
  attachmentSizeError,
  attachmentTypeAllowed,
} from '@innovic/shared';

/** Most files going up at the same time. */
export const QC_REPORT_UPLOADS_AT_ONCE = 3;
const FILE_NAME_MAX = 255;

/** One picked file, in the order the user picked it. */
export interface QcReportItem {
  key: number;
  file: File;
  state: 'waiting' | 'uploading' | 'attached' | 'failed';
  /** Set once it is attached. */
  path: string | null;
  /** Why the upload failed. */
  error: string | null;
  /** The user chose to keep it although the same file is already in the list. */
  kept: boolean;
}

export type QcReportList = readonly QcReportItem[];

let nextKey = 1;

function refusal(file: File): string | null {
  if (!attachmentTypeAllowed(file.name, QC_REPORT_ACCEPT)) {
    return `${file.name}: only ${QC_REPORT_TYPES_LABEL} files.`;
  }
  if (file.name.length > FILE_NAME_MAX) return `${file.name}: the file name is too long.`;
  return attachmentSizeError(file);
}

/** Add the picked files at the end. Every refused file is named in `errors`. */
export function addReports(
  list: QcReportList,
  files: readonly File[],
): { list: QcReportList; errors: string[] } {
  const next = [...list];
  const errors: string[] = [];
  for (const file of files) {
    const bad = refusal(file);
    if (bad) errors.push(bad);
    else if (next.length >= QC_ENTRY_REPORTS_PER_SAVE) {
      errors.push(`${file.name}: attach up to ${QC_ENTRY_REPORTS_PER_SAVE} reports in one save.`);
    } else {
      next.push({ key: nextKey++, file, state: 'waiting', path: null, error: null, kept: false });
    }
  }
  return { list: next, errors };
}

/** Change one file. A file removed meanwhile is not in the list, so it stays out. */
export function updateReport(
  list: QcReportList,
  key: number,
  change: Partial<Omit<QcReportItem, 'key' | 'file'>>,
): QcReportList {
  return list.map((r) => (r.key === key ? { ...r, ...change } : r));
}

export function removeReport(list: QcReportList, key: number): QcReportList {
  return list.filter((r) => r.key !== key);
}

/** The waiting files that may start now. */
export function reportsToStart(list: QcReportList): QcReportItem[] {
  const running = list.filter((r) => r.state === 'uploading').length;
  return list
    .filter((r) => r.state === 'waiting')
    .slice(0, Math.max(0, QC_REPORT_UPLOADS_AT_ONCE - running));
}

/** Files with the name and size of one above them, not yet kept by the user. */
export function duplicateKeys(list: QcReportList): ReadonlySet<number> {
  const seen = new Set<string>();
  const out = new Set<number>();
  for (const r of list) {
    const id = `${r.file.size}:${r.file.name}`;
    if (seen.has(id) && !r.kept) out.add(r.key);
    seen.add(id);
  }
  return out;
}

export function hasAttachedReport(list: QcReportList): boolean {
  return list.some((r) => r.state === 'attached');
}

/** Why Submit must wait for the reports, or null. */
export function reportsNotReady(list: QcReportList): string | null {
  const failed = list.find((r) => r.state === 'failed');
  if (failed) return `${failed.file.name} is not attached. Retry or remove it.`;
  const twice = duplicateKeys(list);
  const dup = list.find((r) => twice.has(r.key));
  if (dup) return `${dup.file.name} is attached twice. Keep both or remove one.`;
  if (list.some((r) => r.state !== 'attached')) return 'Wait: a QC report is still uploading.';
  return null;
}

/** The report fields of Submit QC: the first file on the entry, the rest beside it. */
export function reportFields(
  list: QcReportList,
): Pick<SubmitQcLogInput, 'qcReportPath' | 'qcReportName' | 'extraReports'> {
  const [first, ...rest] = list.flatMap((r) =>
    r.path === null ? [] : [{ storagePath: r.path, fileName: r.file.name }],
  );
  if (!first) return {};
  return {
    qcReportPath: first.storagePath,
    qcReportName: first.fileName,
    ...(rest.length > 0 ? { extraReports: rest } : {}),
  };
}

/** What a list row says about its reports. `reports` is missing on a row of
 *  received material and in the answer of an older server. */
export interface QcReportRow {
  reports?: readonly QcEntryReport[] | undefined;
  qcReportPath: string | null;
  qcReportName: string | null;
}

/** Every current report of a list row, the first one on top. */
export function rowReports(
  row: QcReportRow,
): ReadonlyArray<{ storagePath: string; fileName: string | null }> {
  if (row.reports?.length) return row.reports;
  return row.qcReportPath ? [{ storagePath: row.qcReportPath, fileName: row.qcReportName }] : [];
}
