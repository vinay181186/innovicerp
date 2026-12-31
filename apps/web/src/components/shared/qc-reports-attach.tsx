// ADR-371: several reports on one QC entry.
//   QcReportsAttach — the attach button of the in-process QC forms, one row per file.
//                     Incoming QC keeps the one-file QcReportAttach.
//   QcReportsCell   — the Report cell of a list: one file opens at once, more open a
//                     pop-up that names them.

import { QC_ENTRY_REPORTS_PER_SAVE, QC_REPORT_ACCEPT } from '@innovic/shared';
import { useRef, useState } from 'react';
import { Modal } from '@/ui/feedback';
import { FilePreviewModal } from './file-preview-modal';
import { QcReportLink, reportPreviewName } from './qc-report-attach';
import { type QcReportItem, type QcReportRow, rowReports } from './qc-report-list';
import type { QcReports } from './use-qc-reports';

const NAME_STYLE: React.CSSProperties = {
  maxWidth: '40ch',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
};

function StateText({ item }: { item: QcReportItem }): React.JSX.Element {
  if (item.state === 'attached') return <span style={{ color: 'var(--green2)' }}>✓ Attached</span>;
  if (item.state === 'failed')
    return (
      <span role="alert" style={{ color: 'var(--red2)' }}>
        {item.error}
      </span>
    );
  return <span className="text3">Uploading…</span>;
}

export function QcReportsAttach({
  reports,
  disabled = false,
}: {
  reports: QcReports;
  /** The entry is being saved. */
  disabled?: boolean;
}): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const { list, errors, duplicates, canAttach } = reports;
  const full = list.length >= QC_ENTRY_REPORTS_PER_SAVE;
  return (
    <div style={{ fontSize: 'var(--fs-xs)' }}>
      {list.map((r) => (
        <div
          key={r.key}
          style={{
            display: 'flex',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 'var(--sp-2)',
            marginBottom: 'var(--sp-1)',
          }}
        >
          <span style={NAME_STYLE} title={r.file.name}>
            {r.file.name}
          </span>
          <StateText item={r} />
          {duplicates.has(r.key) ? (
            <>
              <span role="alert" style={{ color: 'var(--orange2)' }}>
                {r.file.name} is already attached.
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                disabled={disabled}
                onClick={() => reports.keep(r.key)}
              >
                Keep both
              </button>
            </>
          ) : null}
          {r.state === 'failed' ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label={`Retry ${r.file.name}`}
              disabled={disabled}
              onClick={() => reports.retry(r.key)}
            >
              Retry
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Remove ${r.file.name}`}
            disabled={disabled}
            onClick={() => reports.remove(r.key)}
          >
            × Remove
          </button>
        </div>
      ))}
      <input
        ref={input}
        type="file"
        multiple
        accept={QC_REPORT_ACCEPT}
        aria-label="Attach QC Report"
        style={{ display: 'none' }}
        onChange={(e) => {
          reports.add(Array.from(e.target.files ?? []));
          e.target.value = ''; // the same file can be picked again after Remove
        }}
      />
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={disabled || !canAttach || full}
        title={full ? `Up to ${QC_ENTRY_REPORTS_PER_SAVE} reports in one save` : undefined}
        onClick={() => input.current?.click()}
      >
        📎 {list.length > 0 ? 'Attach another report' : 'Attach QC Report'}
      </button>
      {errors.map((text, i) => (
        <div key={i} role="alert" style={{ color: 'var(--red2)', marginTop: 'var(--sp-1)' }}>
          {text}
        </div>
      ))}
    </div>
  );
}

export function QcReportsCell({
  row,
  empty = '—',
}: {
  row: QcReportRow;
  /** Shown when the entry has no report. */
  empty?: React.ReactNode;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ storagePath: string; fileName: string | null } | null>(null);
  const files = rowReports(row);
  const first = files[0];
  if (!first) return <>{empty}</>;
  if (files.length === 1)
    return <QcReportLink path={first.storagePath} name={first.fileName} label="Report" />;
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        style={{
          background: 'none',
          border: 'none',
          padding: 0,
          cursor: 'pointer',
          color: 'var(--cyan)',
          fontSize: 'var(--fs-xs)',
          whiteSpace: 'nowrap',
        }}
      >
        📄 Reports ({files.length})
      </button>
      {open ? (
        /* React bubbles a pop-up's clicks up to the table row: stop them here. */
        <span onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          <Modal
            title={`Reports (${files.length})`}
            size="sm"
            confirmExit={false}
            onClose={() => setOpen(false)}
          >
            <div style={{ display: 'grid', gap: 'var(--sp-2)', justifyItems: 'start' }}>
              {files.map((f) => {
                const name = reportPreviewName(f.storagePath, f.fileName);
                return (
                  <button
                    key={f.storagePath}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    title={name}
                    style={{ maxWidth: '100%' }}
                    onClick={() => setShown(f)}
                  >
                    📄 <span style={NAME_STYLE}>{name}</span>
                  </button>
                );
              })}
            </div>
          </Modal>
          {shown ? (
            <FilePreviewModal
              storagePath={shown.storagePath}
              fileName={reportPreviewName(shown.storagePath, shown.fileName)}
              onClose={() => setShown(null)}
            />
          ) : null}
        </span>
      ) : null}
    </>
  );
}
