// ADR-282 — the Differs notice on the Job Card detail page: this Job Card's
// routing is not its Route Card's, and (when the server says it can) a button
// that sends it there. The server decides differs / canSend / blockedReason.
// ADR-364 — Close hides the line; the page's ⋯ menu then offers Send to Route
// Card and opens the same dialog, so `asking` is held by the page.
import type { JobCardListItem } from '@innovic/shared';
import { useSaveKey } from '@/lib/use-save-key';
import { Banner, ConfirmDialog, useToast } from '@/ui/feedback';
import { useCloseRouteCardNotice, useSendJobCardToRouteCard } from '../api';
import { toastRouteCardWriteBack } from '../lib/jc-route-card-note';

export function JcRouteCardNotice({
  jc,
  canSendRight,
  asking,
  onAskingChange,
}: {
  jc: JobCardListItem;
  /** The login may edit this Job Card, and the card is not stopped or cancelled. */
  canSendRight: boolean;
  /** The Send to Route Card question is open. */
  asking: boolean;
  onAskingChange: (asking: boolean) => void;
}): React.JSX.Element | null {
  const toast = useToast();
  const saveKey = useSaveKey();
  const send = useSendJobCardToRouteCard(jc.id, saveKey);
  const closeSaveKey = useSaveKey();
  const close = useCloseRouteCardNotice(jc.id, closeSaveKey);

  const sync = jc.routeCardSync;
  if (!sync?.differs) return null;
  const code = jc.routeCardCode ?? '';
  // Replacing a newer Rev drops whatever was added since: say so before asking.
  const movedOn =
    jc.routeCardBuiltRevision !== null &&
    jc.routeCardRevision !== null &&
    jc.routeCardBuiltRevision !== jc.routeCardRevision
      ? ` This Job Card is on Route Card Rev ${jc.routeCardBuiltRevision}, the card is now on Route Card Rev ${jc.routeCardRevision}; changes made to the card since will be replaced.`
      : '';

  // A refusal stays in the dialog with the server's words (ConfirmDialog).
  const confirmSend = async (): Promise<void> => {
    const { routeCardWriteBack } = await send.mutateAsync();
    onAskingChange(false);
    if (routeCardWriteBack) toastRouteCardWriteBack(toast, routeCardWriteBack);
    else toast.info(`Route Card ${code} already has this Job Card's operations.`);
  };

  return (
    <>
      {sync.closed ? null : (
        <Banner tone="warn">
          <div
            style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)', flexWrap: 'wrap' }}
          >
            <span style={{ flex: 1 }}>
              Differs from Route Card <span className="mono fw-700">{code}</span>
              {sync.blockedReason ? ` — ${sync.blockedReason}` : ''}
            </span>
            {sync.canSend && canSendRight ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={send.isPending || close.isPending}
                onClick={() => onAskingChange(true)}
              >
                Send to Route Card
              </button>
            ) : null}
            {canSendRight ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                title="Hide this line. The Route Card is not changed."
                disabled={close.isPending}
                onClick={() =>
                  close.mutate(undefined, { onError: (err) => toast.error(err.message) })
                }
              >
                Close
              </button>
            ) : null}
          </div>
        </Banner>
      )}
      {asking ? (
        <ConfirmDialog
          title={`Send to Route Card ${code}?`}
          message={`This replaces the operations on ${code} with this Job Card's. With approval on it goes to the approver.${movedOn}`}
          confirmLabel="Yes, send"
          pendingLabel="Sending…"
          tone="primary"
          onConfirm={confirmSend}
          onCancel={() => onAskingChange(false)}
        />
      ) : null}
    </>
  );
}
