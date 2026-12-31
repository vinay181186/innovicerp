// ADR-371: the reports picked on a QC form. Each file goes up as soon as it is picked,
// at most three at a time. The list lives in a ref as well as in state, so an upload
// that ends late reads the list of that moment: a removed file does not come back.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { uploadFile } from '@/lib/storage';
import {
  type QcReportList,
  addReports,
  duplicateKeys,
  hasAttachedReport,
  removeReport,
  reportFields,
  reportsNotReady,
  reportsToStart,
  updateReport,
} from './qc-report-list';

export interface QcReports {
  list: QcReportList;
  /** One line per file refused in the last pick. */
  errors: readonly string[];
  duplicates: ReadonlySet<number>;
  /** False until the session names the company the files are stored under. */
  canAttach: boolean;
  hasReport: boolean;
  /** Why Submit must wait (a file is uploading or failed), or null. */
  notReady: string | null;
  /** The report fields of Submit QC. */
  fields: ReturnType<typeof reportFields>;
  add: (files: readonly File[]) => void;
  remove: (key: number) => void;
  retry: (key: number) => void;
  keep: (key: number) => void;
  /** After a save. */
  clear: () => void;
}

// uploadFile names a stored file by the millisecond, so two files whose names clean up
// to the same text must not start in the same one.
let lastStart = 0;
async function ownMillisecond(): Promise<void> {
  while (Date.now() <= lastStart) await new Promise((done) => setTimeout(done, 1));
  lastStart = Date.now();
}

export function useQcReports(companyId: string | null): QcReports {
  const [list, setList] = useState<QcReportList>([]);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const latest = useRef<QcReportList>(list);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const apply = useCallback((next: QcReportList): void => {
    if (!mounted.current) return;
    latest.current = next;
    setList(next);
  }, []);

  const startWaiting = useCallback((): void => {
    if (!companyId || !mounted.current) return;
    for (const { key, file } of reportsToStart(latest.current)) {
      apply(updateReport(latest.current, key, { state: 'uploading', error: null }));
      void ownMillisecond()
        .then(() => uploadFile(file, companyId, { folder: 'qc-reports' }))
        .then(
          (path) => apply(updateReport(latest.current, key, { state: 'attached', path })),
          (e: unknown) =>
            apply(
              updateReport(latest.current, key, {
                state: 'failed',
                error: e instanceof Error ? e.message : 'Could not upload the file. Try again.',
              }),
            ),
        )
        .then(startWaiting);
    }
  }, [apply, companyId]);

  // Never changes, so a form can call it from an effect without running it again.
  const clear = useCallback((): void => {
    setErrors([]);
    apply([]);
  }, [apply]);

  const actions = useMemo(
    () => ({
      add: (files: readonly File[]): void => {
        const added = addReports(latest.current, files);
        setErrors(added.errors);
        apply(added.list);
        startWaiting();
      },
      remove: (key: number): void => {
        setErrors([]);
        apply(removeReport(latest.current, key));
        startWaiting();
      },
      retry: (key: number): void => {
        apply(updateReport(latest.current, key, { state: 'waiting', error: null }));
        startWaiting();
      },
      keep: (key: number): void => apply(updateReport(latest.current, key, { kept: true })),
    }),
    [apply, startWaiting],
  );

  return {
    list,
    errors,
    duplicates: duplicateKeys(list),
    canAttach: companyId !== null,
    hasReport: hasAttachedReport(list),
    notReady: reportsNotReady(list),
    fields: reportFields(list),
    ...actions,
    clear,
  };
}
