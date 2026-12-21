// Release QC Hold (ADR-340) — lists the open holds of one line / operation,
// asks for a Release Note, then POST /qc-holds/release. The released pieces are
// inspected as usual. A refusal (409: already released, by whom) shows in the
// dialog.

import type { QcHold } from '@innovic/shared';
import { useRef, useState } from 'react';
import { fmtDateTime } from '@/lib/date';
import { useSaveKey } from '@/lib/use-save-key';
import type { RowMenuItem } from '@/ui/data';
import { ConfirmDialog, useToast } from '@/ui/feedback';
import { CheckField, Textarea } from '@/ui/forms';
import { useReleaseQcHolds } from '../api';

/** What the dialog is open on. */
export interface QcHoldReleaseTarget {
  holds: readonly QcHold[];
  /** "IN-JC-00045 · Op 20 DIR" or "IN-GRN-00012 Ln 1". */
  what: string;
}

/** The ⋯ item: left out when the row has no hold or the user lacks Entry. */
export function releaseQcHoldItem(
  target: QcHoldReleaseTarget,
  allowed: boolean,
  open: (t: QcHoldReleaseTarget) => void,
): RowMenuItem {
  return {
    key: 'release-qc-hold',
    label: 'Release QC Hold',
    icon: 'play',
    group: 'workflow',
    hidden: !allowed || target.holds.length === 0,
    onSelect: () => open(target),
  };
}

export function ReleaseQcHoldDialog({
  target,
  onClose,
}: {
  target: QcHoldReleaseTarget;
  onClose: () => void;
}): React.JSX.Element {
  const { holds, what } = target;
  const [note, setNote] = useState('');
  // Several holds: each has a tick, all ticked at first.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set(holds.map((h) => h.id)));
  const saveKey = useSaveKey();
  const release = useReleaseQcHolds(saveKey);
  const toast = useToast();
  // §20.1 — a second click while the first is on its way joins it.
  const inFlight = useRef<Promise<void> | null>(null);

  const facts = (h: QcHold): React.JSX.Element => (
    <span style={{ overflowWrap: 'anywhere' }}>
      <span className="mono fw-700">{h.holdQty}</span> · {h.qcHoldReason}
      <span className="text3" style={{ display: 'block', fontSize: 'var(--fs-xs)' }}>
        Held by {h.qcHeldByName ?? '—'} · {fmtDateTime(h.qcHeldAt)}
      </span>
    </span>
  );

  const save = async (): Promise<void> => {
    const holdIds = holds.filter((h) => ticked.has(h.id)).map((h) => h.id);
    if (holdIds.length === 0) throw new Error('Tick at least one QC Hold to release.');
    const releaseNote = note.trim();
    if (!releaseNote) throw new Error('Release Note is required.');
    await release.mutateAsync({ holdIds, releaseNote });
    toast.ok('QC Hold released');
    onClose();
  };

  return (
    <ConfirmDialog
      title="Release QC Hold?"
      message={
        // ConfirmDialog draws the message inside a <p>: spans and labels only.
        <>
          <span style={{ display: 'block' }}>{what}. Released pieces can be inspected again.</span>
          <span
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--sp-2)',
              marginTop: 'var(--sp-2)',
              maxHeight: '40vh',
              overflowY: 'auto',
            }}
          >
            {holds.map((h) =>
              holds.length > 1 ? (
                <CheckField
                  key={h.id}
                  label={facts(h)}
                  checked={ticked.has(h.id)}
                  onChange={(on) =>
                    setTicked((prev) => {
                      const next = new Set(prev);
                      if (on) next.add(h.id);
                      else next.delete(h.id);
                      return next;
                    })
                  }
                />
              ) : (
                <span key={h.id}>{facts(h)}</span>
              ),
            )}
          </span>
          <label className="form-grp" style={{ marginTop: 'var(--sp-3)' }}>
            <span className="form-label">
              Release Note<span className="req">★</span>
            </span>
            <Textarea
              rows={3}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Why can these pieces be inspected now?"
            />
          </label>
        </>
      }
      confirmLabel="Release QC Hold"
      pendingLabel="Releasing…"
      tone="primary"
      onCancel={onClose}
      onConfirm={() => {
        inFlight.current ??= save().finally(() => {
          inFlight.current = null;
        });
        return inFlight.current;
      }}
    />
  );
}
