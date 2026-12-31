// QcReportLink (migration 0043, ADR-032 Storage): the "📄 <label>" button that opens
// one QC report in the shared FilePreviewModal (in-app preview + its Download button).
// It used to sign the path and `window.open` it, which on a browser set to "download
// PDFs" saved a file instead of showing one. Mirrors legacy _viewQCReport.
//
// Attaching reports, and the cell that shows several: qc-reports-attach.tsx (ADR-371).

import { useState } from 'react';
import { FilePreviewModal, fileNameFromPath } from './file-preview-modal';

/** The stored name is what the preview shows in its header and saves as; it
 *  also decides image-vs-PDF. A legacy row whose name carries no extension
 *  falls back to the file name inside the storage path, which always has one. */
export function reportPreviewName(path: string, name: string | null | undefined): string {
  return name && /\.[a-z0-9]{2,5}$/i.test(name) ? name : fileNameFromPath(path);
}

/** "📄 Report" button. Opens the report in the shared FilePreviewModal —
 *  image or PDF shown in-page, Download beside it (QC reports are plain files,
 *  `kind="file"`, so Download stays visible to everyone as it always was; the
 *  drawing-only download tick does not apply). Renders nothing when no report
 *  is attached. */
export function QcReportLink({
  path,
  name,
  label,
}: {
  path: string | null;
  name?: string | null;
  /** Override the link text; defaults to the file name, else "📄 Report". */
  label?: string;
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false);
  if (!path) return null;

  const fileName = reportPreviewName(path, name);

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        title={name ?? 'View QC report'}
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
        📄 {label ?? '⬇'}
      </button>
      {open ? (
        /* The modal portals to <body>, but React still bubbles its clicks up
           this tree — and this button often sits in a clickable table row.
           Stop them here so pressing Download does not also open the row. */
        <span onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}>
          <FilePreviewModal storagePath={path} fileName={fileName} onClose={() => setOpen(false)} />
        </span>
      ) : null}
    </>
  );
}
