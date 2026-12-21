// Shared file PREVIEW modal — the app's answer to "show me the file" as
// distinct from "save the file".
//
// Before this, every 📎 button did `window.open(signedUrl)`, which handed the
// file to the browser and let the browser decide. Chrome with "Download PDFs
// instead of automatically opening them" turned on (the default on many
// machines) downloads instead of showing — so a click meant to be a look
// became a file on disk. Anything the browser cannot render (.eml, .xlsx)
// downloaded unconditionally.
//
// So: viewing happens HERE, inside the app, in an iframe/img fed by an INLINE
// signed URL. Saving happens only when the user presses Download, which mints
// a second, separate signed URL carrying `Content-Disposition: attachment`
// (see `download` on @/lib/storage signedUrl). Two actions, two links, no
// browser-setting roulette.
//
// TWO KINDS OF FILE PASS THROUGH HERE, and since 2026-09-11 they are not
// treated alike. `kind="drawing"` means the file is a production drawing: its
// links are minted by the server (`@/lib/drawing-url`), every open is logged,
// and the Download button RENDERS ONLY for people who hold the per-person
// "Can download drawing files" tick — not greyed out, not there at all. Anything
// else (client PO, QC report, email reference) is `kind="file"`, the default,
// and behaves exactly as it always has: browser-signed link, Download for all.
// Defaulting to the old behaviour is deliberate — a caller that forgets the prop
// gets today's app, not a silently locked file.
//
// Built on the ONE shared Modal, view-only so it never asks before closing, and
// always raised: it can open from a pop-up (Task Detail) and nothing opens on it.

import type { DrawingSource } from '@innovic/shared';
import { Download, Loader2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { canDownloadDrawings, useMyAccess } from '@/lib/access-control';
import { drawingDownloadUrl, drawingViewUrl } from '@/lib/drawing-url';
import { useSession } from '@/lib/session';
import { signedUrl } from '@/lib/storage';
import { Modal } from '@/ui/feedback';

/** What we can render in-page. Driven by extension first (always present) and
 *  the registry's stored MIME type second (present for file_registry rows,
 *  absent for a bare drawing path). */
type PreviewKind = 'pdf' | 'image' | 'none';

function previewKind(fileName: string, fileType?: string | null): PreviewKind {
  const n = fileName.toLowerCase();
  const t = (fileType ?? '').toLowerCase();
  if (n.endsWith('.pdf') || t.includes('pdf')) return 'pdf';
  if (/\.(png|jpe?g|gif|webp|bmp|svg)$/.test(n) || t.startsWith('image/')) return 'image';
  return 'none';
}

/** Last path segment, minus the `${Date.now()}-` prefix uploadFile stamps on. */
export function fileNameFromPath(storagePath: string): string {
  const last = storagePath.split('/').pop() ?? storagePath;
  return last.replace(/^\d{10,}-/, '');
}

/** A PDF link that opens at "Fit page". For the frame only — Download and
 *  Print keep the server's own link untouched. */
export function pdfFitUrl(url: string): string {
  return `${url.split('#')[0]}#view=Fit`;
}

/** Full screen for one box: `ref` goes on the box, `enter` asks the browser,
 *  `isFull` follows the browser (Esc leaves without asking us). */
export function useFullscreen<T extends HTMLElement>(): {
  ref: React.RefObject<T>;
  isFull: boolean;
  enter: () => void;
} {
  const ref = useRef<T>(null);
  const [isFull, setIsFull] = useState(false);
  useEffect(() => {
    const onChange = (): void => setIsFull(document.fullscreenElement === ref.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  const enter = useCallback((): void => {
    const el = ref.current;
    if (!el?.requestFullscreen) return;
    try {
      void el.requestFullscreen().catch(() => undefined);
    } catch {
      // Browser refused (no gesture / not allowed) — stay in the page.
    }
  }, []);
  return { ref, isFull, enter };
}

export function FilePreviewModal({
  storagePath,
  fileName,
  fileType,
  bucket,
  kind = 'file',
  source,
  refCode,
  linkFor,
  onClose,
}: {
  storagePath: string;
  /** Shown in the header and used as the saved-as name. Defaults to the path's
   *  own file name. */
  fileName?: string;
  fileType?: string | null;
  bucket?: string;
  /** `drawing` routes both links through the server and gates Download on the
   *  per-person tick. Defaults to `file` — the pre-2026-09-11 behaviour — so no
   *  existing caller changes by accident. */
  kind?: 'file' | 'drawing';
  /** Drawings only: which document this file hangs off, for the access log. */
  source?: DrawingSource;
  /** Drawings only: that document's own code (SO/JWSO/JC number, item code). */
  refCode?: string | null;
  /** Supplies both links itself (Day Log files, ADR-341: the server mints them).
   *  Keep it stable between renders: a new function asks for a new link. */
  linkFor?: (mode: 'view' | 'download') => Promise<string>;
  onClose: () => void;
}): React.JSX.Element {
  const name = fileName ?? fileNameFromPath(storagePath);
  const preview = previewKind(name, fileType);
  const isDrawing = kind === 'drawing';
  const fs = useFullscreen<HTMLDivElement>();

  // Who is asking. Only consulted for drawings; for every other file the
  // Download button is unconditional, as it has always been.
  const { data: eff } = useMyAccess();
  const { data: me } = useSession();
  const mayDownload = !isDrawing || canDownloadDrawings(eff, me?.role);

  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Inline URL for the viewer. 10 minutes, not the 2-minute default: a PDF
  // viewer re-requests byte ranges while the reader scrolls, and an expired
  // link mid-read shows a blank frame.
  useEffect(() => {
    let alive = true;
    if (preview === 'none') return;
    void (async () => {
      try {
        // Opening the preview is a VIEW and is asked for as one. Never mint a
        // `download` link to fill an <img>/<iframe>: the log would record a save
        // that never happened, and the server would refuse it for most people.
        const u = linkFor
          ? await linkFor('view')
          : isDrawing
            ? await drawingViewUrl({
                path: storagePath,
                ...(source ? { source } : {}),
                ...(refCode ? { refCode } : {}),
              })
            : await signedUrl(storagePath, { expiresIn: 600, ...(bucket ? { bucket } : {}) });
        if (alive) setUrl(u);
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : 'Could not open file');
      }
    })();
    return () => {
      alive = false;
    };
  }, [storagePath, bucket, preview, isDrawing, source, refCode, linkFor]);

  /** The only path that writes to disk. A SECOND signed URL, minted with
   *  `download` so Supabase answers with an attachment disposition; the
   *  anchor click keeps the current page put instead of navigating away. */
  async function onDownload(): Promise<void> {
    setSaving(true);
    setErr(null);
    try {
      const u = linkFor
        ? await linkFor('download')
        : isDrawing
          ? await drawingDownloadUrl({
              path: storagePath,
              fileName: name,
              ...(source ? { source } : {}),
              ...(refCode ? { refCode } : {}),
            })
          : await signedUrl(storagePath, {
              download: name,
              ...(bucket ? { bucket } : {}),
            });
      const a = document.createElement('a');
      a.href = u;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not download the file. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const body = err ? (
    <div className="empty-state" style={{ color: 'var(--red2)' }}>
      {err}
    </div>
  ) : preview === 'none' ? (
    // Nothing the browser renders in-page (.eml, .xlsx, .docx …).
    // Say so plainly rather than silently downloading it.
    <div className="empty-state" style={{ padding: 40, textAlign: 'center' }}>
      <div style={{ fontSize: 30, marginBottom: 'var(--sp-2)' }}>📁</div>
      <div className="text2">This file type cannot be previewed in the browser.</div>
      <div className="text3" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-1)' }}>
        {mayDownload
          ? 'Use Download above to save it and open it on your computer.'
          : 'You can view drawings but not save them. Ask an administrator if you need a copy.'}
      </div>
    </div>
  ) : !url ? (
    <div className="empty-state" style={{ padding: 40 }}>
      <Loader2 className="inline animate-spin" size={16} /> Loading preview…
    </div>
  ) : preview === 'pdf' ? (
    <iframe
      src={isDrawing ? pdfFitUrl(url) : url}
      title={name}
      style={{
        width: '100%',
        height: fs.isFull ? '100%' : '78vh',
        border: 0,
        display: 'block',
      }}
    />
  ) : (
    <div
      style={{
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        minHeight: fs.isFull ? undefined : '60vh',
        height: fs.isFull ? '100%' : undefined,
        padding: 'var(--sp-4)',
      }}
    >
      <img
        src={url}
        alt={name}
        style={{ maxWidth: '100%', maxHeight: fs.isFull ? '100%' : '78vh', objectFit: 'contain' }}
      />
    </div>
  );

  return (
    <Modal
      title={`📎 ${name}`}
      size="lg"
      onClose={onClose}
      closeLabel="Close preview"
      confirmExit={false}
      elevated
      bodyStyle={{ padding: 0, background: 'var(--bg1, var(--bg3))' }}
      headerActions={
        <>
          {isDrawing ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={fs.enter}
              disabled={preview === 'none' || !url || Boolean(err)}
              title={preview === 'none' ? 'This file cannot be shown in the page' : undefined}
            >
              ⛶ Full screen
            </button>
          ) : null}
          {/* Absent, not disabled. A greyed-out Download reads as "ask someone and
              you can have it"; the owner asked for the button simply not to exist
              for people who may only look. */}
          {mayDownload ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void onDownload()}
              disabled={saving}
            >
              {saving ? (
                <Loader2 size={13} className="inline animate-spin" />
              ) : (
                <Download size={13} />
              )}{' '}
              Download
            </button>
          ) : null}
        </>
      }
    >
      {isDrawing ? (
        <div
          ref={fs.ref}
          style={
            fs.isFull
              ? {
                  width: '100%',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  background: 'var(--text)',
                }
              : undefined
          }
        >
          {body}
        </div>
      ) : (
        body
      )}
    </Modal>
  );
}
