// The files of a Day Log entry on screen (ADR-341).
//   PickFiles      — 📎 Attach file + one chip per file, under the Working On box
//                    of a new row and of "Edit Working on".
//   FilesMark      — "📎 2" before the Working On text in a list.
//   EntryFiles     — a saved entry's files as buttons; a click opens the preview.
//   DayLogFileView — that preview; its links come from the server, which checks
//                    each time that the person may see the entry.

import type { DayLogFile } from '@innovic/shared';
import { DAY_LOG_FILE_ACCEPT, isDayLogPicture } from '@innovic/shared';
import { useCallback, useRef, useState } from 'react';
import { FilePreviewModal } from '@/components/shared/file-preview-modal';
import { dayLogFileUrl } from '../api';
import { filesCountText, type PickedFile } from '../lib/files';

function Chip({
  name,
  disabled,
  onRemove,
}: {
  name: string;
  disabled: boolean;
  onRemove: () => void;
}): React.JSX.Element {
  return (
    <span className="dl-chip">
      <span className="dl-chip-n" title={name}>
        {name}
      </span>
      <button
        type="button"
        className="dl-chip-x"
        title="Remove file"
        aria-label={`Remove file ${name}`}
        disabled={disabled}
        onClick={onRemove}
      >
        ✕
      </button>
    </span>
  );
}

export function PickFiles({
  saved,
  picked,
  errors,
  disabled,
  onAdd,
  onRemoveSaved,
  onRemovePicked,
}: {
  saved: readonly DayLogFile[];
  picked: readonly PickedFile[];
  /** One line per file that was refused. */
  errors: readonly string[];
  disabled: boolean;
  onAdd: (files: File[]) => void;
  onRemoveSaved: (id: string) => void;
  onRemovePicked: (key: number) => void;
}): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <div className="dl-files">
        <input
          ref={input}
          type="file"
          multiple
          accept={DAY_LOG_FILE_ACCEPT}
          aria-label="Attach file"
          style={{ display: 'none' }}
          onChange={(e) => {
            onAdd(Array.from(e.target.files ?? []));
            // The same file can be picked again after ✕.
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          📎 Attach file
        </button>
        {saved.map((f) => (
          <Chip
            key={f.id}
            name={f.fileName}
            disabled={disabled}
            onRemove={() => onRemoveSaved(f.id)}
          />
        ))}
        {picked.map((p) => (
          <Chip
            key={p.key}
            name={p.file.name}
            disabled={disabled}
            onRemove={() => onRemovePicked(p.key)}
          />
        ))}
      </div>
      {errors.map((text, i) => (
        <div key={i} role="alert" className="dl-small" style={{ color: 'var(--red2)' }}>
          {text}
        </div>
      ))}
    </>
  );
}

export function FilesMark({
  files,
}: {
  /** undefined: an API older than ADR-341 answered (a deploy window). */
  files: readonly DayLogFile[] | undefined;
}): React.JSX.Element | null {
  if (!files?.length) return null;
  return (
    <span className="dl-rc" title={filesCountText(files.length)}>
      📎 {files.length}{' '}
    </span>
  );
}

export function DayLogFileView({
  file,
  onClose,
}: {
  file: Pick<DayLogFile, 'id' | 'fileName' | 'fileType'>;
  onClose: () => void;
}): React.JSX.Element {
  const { id, fileName } = file;
  const linkFor = useCallback(
    async (mode: 'view' | 'download') => (await dayLogFileUrl(id, mode)).url,
    [id],
  );
  return (
    <FilePreviewModal
      storagePath={id}
      fileName={fileName}
      // A HEIC photo's type says "image", but the browser cannot draw it.
      fileType={isDayLogPicture(fileName) ? file.fileType : null}
      linkFor={linkFor}
      onClose={onClose}
    />
  );
}

export function EntryFiles({
  files,
}: {
  /** undefined: an API older than ADR-341 answered (a deploy window). */
  files: readonly DayLogFile[] | undefined;
}): React.JSX.Element | null {
  const [shown, setShown] = useState<DayLogFile | null>(null);
  if (!files?.length) return null;
  return (
    <div className="dl-files">
      {files.map((f) => (
        <button
          key={f.id}
          type="button"
          className="btn btn-ghost btn-sm dl-filebtn"
          title={f.fileName}
          onClick={() => setShown(f)}
        >
          📎 {f.fileName}
        </button>
      ))}
      {shown ? <DayLogFileView file={shown} onClose={() => setShown(null)} /> : null}
    </div>
  );
}
