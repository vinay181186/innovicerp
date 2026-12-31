// Drawing page — one Item + Drawing Rev (ABC/1) and its drawing.
//
// Header: ABC/1 · item name · Drawing No. · Print · Download. The drawing is
// shown inline through a server-minted VIEW link (source 'item_revision').
// Download appears only for people with the drawing-download tick (the same
// canDownloadDrawings check the file preview uses); the server refuses it to
// everyone else anyway. Below: the drawing's history and the documents that
// name this Item + Rev, each linking to its own page.
//
// ADR-323: the Drawing Rev Status chip, change note, Verified On / By and the
// "File check" (first 12 characters of the file hash stored at Verify); the
// same actions as the Drawing Register's row ⋯ (Verify, Undo verify, Upload /
// Replace, Mark Obsolete, Undo Obsolete); an orange strip while the Rev is
// Unverified, a red one while it is Obsolete (ADR-370).
// `?upload=1` (Route Card "Click here to upload it") opens Upload at once.

import type { RevStatusAction } from '@innovic/shared';
import { Icon } from '@/ui/core';
import { createRoute, useRouter } from '@tanstack/react-router';
import { ArrowLeft } from 'lucide-react';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import { fileNameFromPath, useFullscreen } from '@/components/shared/file-preview-modal';
import { canDownloadDrawings, canPrintDrawings, useMyAccess } from '@/lib/access-control';
import { fmtDateTime } from '@/lib/date';
import { logDrawingPrint, saveDrawing } from '@/lib/drawing-url';
import { useSession } from '@/lib/session';
import { useMyCompany } from '@/modules/settings/api';
import { authenticatedRoute } from '@/routes/_authenticated';
import { Panel } from '@/ui/data';
import { Banner } from '@/ui/feedback';
import { DocIdent, IdentCode, IdentSep } from '@/ui/forms';
import { PageState } from '@/ui/layout';
import { TabStrip } from '@/ui/navigation';
import { useItemRevision } from '../api';
import { DrawingHistoryTable, LinkedDocsTable } from '../components/drawing-history-tables';
import { DrawingViewer, drawingFileKind, useDrawingViewUrl } from '../components/drawing-viewer';
import { ReplaceDrawingDialog } from '../components/replace-drawing-dialog';
import { RevStatusBadge } from '../components/rev-status-badge';
import {
  RevActionDialog,
  revActionsFor,
  revUploadChoice,
  useRevActionRights,
  type RevActionTarget,
} from '../components/rev-status-actions';
import { printDrawing } from '../lib/print-drawing';
import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';
import { oneOf, usePersistentState } from '@/lib/use-persistent-state';

export const itemRevisionPreviewRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'drawings/$itemRevisionId',
  validateSearch: z.object({
    /** 1 = open Upload / Replace drawing at once (Route Card banner link). */
    upload: z.coerce.number().optional().catch(undefined),
  }),
  component: DrawingPage,
});

type TabKey = 'drawing' | 'history' | 'linked';

function DrawingPage(): React.JSX.Element {
  const { itemRevisionId } = itemRevisionPreviewRoute.useParams();
  const { upload } = itemRevisionPreviewRoute.useSearch();
  const navigate = itemRevisionPreviewRoute.useNavigate();
  const router = useRouter();
  const query = useItemRevision(itemRevisionId);
  const { data: rev, isLoading, isError, error } = query;
  const { data: eff } = useMyAccess();
  const { data: me } = useSession();
  const { data: company } = useMyCompany();
  const mayDownload = canDownloadDrawings(eff, me?.role);
  // ADR-289 — Print only for the "Can print drawings" switch; the server
  // checks it again (and logs the print) before the window opens.
  const mayPrint = canPrintDrawings(eff, me?.role);
  const path = rev?.drawingFilePath ?? null;
  const view = useDrawingViewUrl(path, rev?.label ?? '');
  const [tab, setTab] = usePersistentState<TabKey>(
    `rev-preview:${itemRevisionId}:tab`,
    'drawing',
    oneOf(['drawing', 'history', 'linked']),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [printing, setPrinting] = useState(false);
  const rights = useRevActionRights();
  const [acting, setActing] = useState<RevStatusAction | null>(null);
  const [replacing, setReplacing] = useState(false);
  // ?upload=1 — open Upload / Replace once the Rev is loaded, then drop the
  // flag so Back / refresh does not open it again.
  const loaded = Boolean(rev);
  useEffect(() => {
    if (upload !== 1 || !loaded) return;
    setReplacing(true);
    void navigate({ search: {}, replace: true });
  }, [upload, loaded, navigate]);
  const fs = useFullscreen<HTMLDivElement>();
  const [showDetails, setShowDetails] = useState(false);

  if (isLoading) return <PageState state="loading" message="Loading drawing…" />;
  if (!rev || hardError(query)) {
    return (
      <PageState
        state="error"
        message={error instanceof Error ? error.message : 'Drawing not found.'}
      />
    );
  }

  const target: RevActionTarget = {
    id: rev.id,
    label: rev.label,
    releaseStatus: rev.releaseStatus,
    updatedAt: rev.updatedAt,
    hasFile: Boolean(path),
  };
  const actions = revActionsFor(target, rights);
  // ADR-319 — also on a Rev with no file: "Upload drawing…" gives it its first file.
  const uploadLabel = revUploadChoice(target, rights);
  const verifyAction = actions.find((a) => a.action === 'verify');
  const otherActions = actions.filter((a) => a.action !== 'verify');
  const fileKind = path ? drawingFileKind(path) : 'none';
  const fullScreenOff = !path
    ? 'This Drawing Rev has no drawing file'
    : fileKind === 'none'
      ? 'This drawing cannot be shown in the page'
      : tab !== 'drawing'
        ? 'Open the Drawing tab to use full screen'
        : undefined;

  const onPrint = async (): Promise<void> => {
    setNotice(null);
    setPrinting(true);
    try {
      await logDrawingPrint({ itemRevisionId: rev.id, ...(path ? { path } : {}) });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not print the drawing.');
      return;
    } finally {
      setPrinting(false);
    }
    const ok = printDrawing({
      revision: rev,
      company,
      fileUrl: view.url,
      fileKind,
    });
    if (!ok) setNotice('Allow popups to print.');
  };
  const onDownload = async (): Promise<void> => {
    if (!path) return;
    setNotice(null);
    setSaving(true);
    try {
      await saveDrawing({
        path,
        source: 'item_revision',
        refCode: rev.label,
        fileName: fileNameFromPath(path),
      });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Could not download the drawing.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="page-fill">
      <RefreshFailedNote show={isError} />
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 'var(--sp-2)',
          marginBottom: 'var(--panel-gap)',
        }}
      >
        <button type="button" className="btn btn-ghost" onClick={() => router.history.back()}>
          <ArrowLeft size={14} /> Back
        </button>
        <span className="td-code" style={{ fontSize: 'var(--fs-md)' }}>
          {rev.label}
        </span>
        <span className="panel-title">Drawing</span>
        <span style={{ flex: 1 }} />
        {verifyAction ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setActing('verify')}
            disabled={Boolean(verifyAction.disabledReason)}
            title={verifyAction.disabledReason}
          >
            {verifyAction.label}
          </button>
        ) : null}
        {uploadLabel ? (
          <button type="button" className="btn btn-ghost" onClick={() => setReplacing(true)}>
            {uploadLabel}
          </button>
        ) : null}
        {otherActions.map((a) => (
          <button
            key={a.action}
            type="button"
            className={a.action === 'obsolete' ? 'btn btn-ghost red' : 'btn btn-ghost'}
            onClick={() => setActing(a.action)}
          >
            {a.label}
          </button>
        ))}
        {mayPrint ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void onPrint()}
            disabled={!path || printing}
            title={path ? undefined : 'This Drawing Rev has no drawing file'}
          >
            <Icon name="printer" size={13} /> {printing ? 'Printing…' : 'Print'}
          </button>
        ) : null}
        {mayDownload && path ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void onDownload()}
            disabled={saving}
          >
            <Icon name="download" size={13} /> {saving ? 'Downloading…' : 'Download'}
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-ghost"
          onClick={fs.enter}
          disabled={Boolean(fullScreenOff)}
          title={fullScreenOff}
        >
          ⛶ Full screen
        </button>
      </div>

      {rev.releaseStatus === 'unverified' ? (
        <div style={{ marginBottom: 'var(--panel-gap)' }}>
          <Banner tone="warn" flush>
            {path
              ? 'Unverified — open the PDF, check it, then click Verify.'
              : 'Unverified — no drawing PDF yet. Upload it, then Design checks it and clicks Verify.'}
          </Banner>
        </div>
      ) : null}

      {rev.releaseStatus === 'obsolete' ? (
        <div style={{ marginBottom: 'var(--panel-gap)' }}>
          <Banner tone="error" flush>
            Obsolete. No new order, Plan, PRO or Job Card can use this Drawing Rev.
          </Banner>
        </div>
      ) : null}

      {notice ? (
        <div style={{ marginBottom: 'var(--panel-gap)' }}>
          <Banner tone="error" role="alert" flush onDismiss={() => setNotice(null)}>
            {notice}
          </Banner>
        </div>
      ) : null}

      <Panel>
        <DocIdent>
          <IdentCode>{rev.label}</IdentCode>
          <span>{rev.itemName ?? '— unknown item —'}</span>
          <IdentSep />
          <span className="text3">Drawing Rev Status</span>
          <RevStatusBadge status={rev.releaseStatus} />
          <IdentSep />
          <span className="text3">Route Card</span>
          <span className="mono fw-700">{rev.routeCardCode ?? '—'}</span>
          <IdentSep />
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-expanded={showDetails}
            onClick={() => setShowDetails((v) => !v)}
          >
            {showDetails ? '▾ Details' : '▸ Details'}
          </button>
        </DocIdent>
        {showDetails ? (
          <DocIdent>
            <span className="text3">Drawing No.</span>
            <span className="mono fw-700">{rev.drawingNo ?? '—'}</span>
            <IdentSep />
            <span className="text3">Verified On</span>
            <span className="mono">{fmtDateTime(rev.verifiedAt)}</span>
            <IdentSep />
            <span className="text3">Verified By</span>
            <span>{rev.verifiedByName ?? '—'}</span>
            <IdentSep />
            <span className="text3">File check</span>
            <span className="mono" title={rev.fileHash ?? undefined}>
              {rev.fileHash ? rev.fileHash.slice(0, 12) : '—'}
            </span>
            {rev.changeNote ? (
              <>
                <IdentSep />
                <span className="text3">Change Note</span>
                <span title={rev.changeNote}>{rev.changeNote}</span>
              </>
            ) : null}
          </DocIdent>
        ) : null}
      </Panel>

      <TabStrip
        label="Drawing"
        activeKey={tab}
        onChange={(k) => setTab(k as TabKey)}
        tabs={[
          { key: 'drawing', label: 'Drawing' },
          { key: 'history', label: 'Drawing History', count: rev.history.length },
          { key: 'linked', label: 'Linked Documents', count: rev.linkedDocs.length },
        ]}
      />

      <Panel fill bodyPadding={tab === 'drawing' ? undefined : 'none'}>
        {tab === 'drawing' ? (
          path ? (
            <DrawingViewer
              path={path}
              url={view.url}
              error={view.error}
              label={rev.label}
              boxRef={fs.ref}
              fullscreen={fs.isFull}
            />
          ) : (
            <div className="empty-state">Not uploaded — no drawing on file for {rev.label}.</div>
          )
        ) : null}
        {tab === 'history' ? <DrawingHistoryTable rows={rev.history} /> : null}
        {tab === 'linked' ? <LinkedDocsTable rows={rev.linkedDocs} /> : null}
      </Panel>

      {acting ? (
        <RevActionDialog target={target} action={acting} onClose={() => setActing(null)} />
      ) : null}
      {replacing && uploadLabel ? (
        <ReplaceDrawingDialog
          revision={rev}
          firstFile={!path}
          onCancel={() => setReplacing(false)}
          onDone={() => setReplacing(false)}
        />
      ) : null}
    </div>
  );
}
