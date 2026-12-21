// Incoming QC on a Party GRN (ADR-203, owner D4) — the separate step after the
// receipt. PART QC (0233, owner 2026-10-31): one row per line with QC Pending
// > 0 (the server's qcPendingQty) — received 60, inspect 6 now and 54 later.
// Received, Inspected So Far and QC Pending are read-only; Accepted prefills to
// the QC Pending (owner D2) and Deviated keeps what the user typed (default 0)
// — typing Accepted 6 sends 6 + 0 and leaves 54 pending. A line left at 0 / 0 is skipped (inspect it later);
// at least one line must carry a qty. Accepted + Deviated <= QC Pending, and a
// reason is required when anything is deviated — the shared refine
// (partyGrnQcLineInputSchema) plus the server's limit, shown before Save. Only
// the accepted qty enters the customer-material register; deviated pieces are
// HELD until a Customer Material Return sends them back.
//
// Opened from the list's row ⋯ "Incoming QC", which is shown only to a user
// holding qc_incoming · entry. The server checks the same permission. The QC
// Call Register opens it too, for one Party GRN line (`onlyLineId`): the popup
// then lists and posts that line alone.
//
// QC HOLD (ADR-340) — the third decision: Hold Qty + Hold Reason keep pieces
// back, undecided. They stay in QC Pending, so a line can take at most
// QC Pending − its open QC Hold, and that is what Accepted prefills to.

import { type PartyGrnListItem, type PartyGrnQcInput } from '@innovic/shared';
import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, useToast } from '@/ui/feedback';
import { useSaveKey } from '@/lib/use-save-key';
import {
  ALL_ON_QC_HOLD,
  HOLD_ONLY_KEEPS_NO_REMARKS,
  openQcHolds,
  overQcLimitText,
} from '@/modules/qc-holds/lib/qc-hold-rules';
import { usePartyGrnDetail, useQcPartyGrn } from '../api';
import { qcPendingQtyOf } from '../lib/qc-state';
import {
  inspectableOf,
  isPristine,
  newEntry,
  PartyGrnQcLineRow,
  type QcEntry,
} from './party-grn-qc-line-row';

/** The GRN header facts the popup shows — a list row carries them, and the
 *  QC Call Register builds the same shape off its Party GRN row. */
export type PartyGrnQcHeader = Pick<
  PartyGrnListItem,
  'id' | 'code' | 'jwCodeText' | 'clientName' | 'clientCodeText'
> & {
  /** ADR-307 — SO No. of an Equipment SO receipt; optional (the QC Call
   *  Register does not send it — the loaded detail fills it then). */
  soCode?: string | null | undefined;
};

export function PartyGrnQcModal({
  row,
  onlyLineId,
  onClose,
}: {
  row: PartyGrnQcHeader;
  /** Focus one line: only it is listed and posted. Omitted = every line
   *  with QC Pending > 0. */
  onlyLineId?: string | undefined;
  onClose: () => void;
}): React.JSX.Element {
  const toast = useToast();
  const detailQ = usePartyGrnDetail(row.id);
  const soCode = row.soCode ?? detailQ.data?.soCode ?? null;
  const pending = useMemo(
    () =>
      (detailQ.data?.lines ?? [])
        // Part QC (0233): every live line the server says has QC Pending.
        .filter((l) => qcPendingQtyOf(l) > 0 && !l.deletedAt)
        .filter((l) => !onlyLineId || l.id === onlyLineId)
        .sort((a, b) => a.lineNo - b.lineNo),
    [detailQ.data, onlyLineId],
  );
  const [entries, setEntries] = useState<Record<string, QcEntry>>({});
  const [err, setErr] = useState<string | null>(null);
  // ADR-172 — one save key for this popup; a retry after a timeout replays.
  const saveKey = useSaveKey();
  const qcMut = useQcPartyGrn(saveKey);
  // §20.1 — an instant in-flight latch: isPending only disables the button
  // after a re-render, so a fast double-click could send two requests.
  const inFlight = useRef(false);

  // Every waiting piece on every listed line is held: nothing can be saved.
  const allLinesHeld = pending.length > 0 && pending.every((l) => inspectableOf(l) <= 0);

  // Default (owner D2): everything that can be inspected is accepted. Seeded
  // once the lines arrive; a refetch that moves it re-seeds only rows nobody
  // typed in.
  useEffect(() => {
    if (pending.length === 0) return;
    setEntries((prev) => {
      const next = { ...prev };
      for (const l of pending) {
        const seed = String(inspectableOf(l));
        const cur = next[l.id];
        if (!cur || (cur.seed !== seed && isPristine(cur))) next[l.id] = newEntry(seed);
      }
      return next;
    });
  }, [pending]);

  const changeEntry = (id: string, change: (e: QcEntry) => QcEntry): void =>
    setEntries((prev) => ({ ...prev, [id]: change(prev[id] ?? newEntry('')) }));

  const onSave = (): void => {
    setErr(null);
    const lines: PartyGrnQcInput['lines'] = [];
    for (const l of pending) {
      // All on QC Hold: its boxes are switched off, so the line is skipped.
      if (inspectableOf(l) <= 0) continue;
      const e = entries[l.id];
      const accRaw = e?.accepted.trim() ?? '';
      const rejRaw = e?.rejected.trim() ?? '';
      const holdRaw = e?.hold.trim() ?? '';
      // Part QC: a line left at 0 / 0 / 0 (or cleared) is skipped — inspect
      // line 1 now and line 2 later. Only an all-skipped save is refused.
      const zeroOrBlank = (v: string): boolean => v === '' || Number(v) === 0;
      if (zeroOrBlank(accRaw) && zeroOrBlank(rejRaw) && zeroOrBlank(holdRaw)) continue;
      // A blank box is not a 0 — Number('') would quietly read it as one.
      if (accRaw === '' || rejRaw === '') {
        setErr(`Line ${l.lineNo}: Enter Accepted and Deviated (0 if none).`);
        return;
      }
      const accepted = Number(accRaw);
      const rejected = Number(rejRaw);
      const held = Number(holdRaw);
      if (![accepted, rejected, held].every(Number.isInteger)) {
        setErr(`Line ${l.lineNo}: Accepted, Deviated and Hold Qty — whole numbers only.`);
        return;
      }
      if (accepted < 0 || rejected < 0 || held < 0) {
        setErr(`Line ${l.lineNo}: Accepted, Deviated and Hold Qty cannot be negative.`);
        return;
      }
      const total = accepted + rejected + held;
      if (total > inspectableOf(l)) {
        setErr(`Line ${l.lineNo}: ${overQcLimitText(total, qcPendingQtyOf(l), openQcHolds(l))}`);
        return;
      }
      const reason = e?.reason.trim() ?? '';
      const holdReason = e?.holdReason.trim() ?? '';
      const qcRemarks = e?.qcRemarks.trim() ?? '';
      if (rejected > 0 && !reason) {
        setErr(`Line ${l.lineNo}: give a deviation reason — ${rejected} deviated.`);
        return;
      }
      if (held > 0 && !holdReason) {
        setErr(`Line ${l.lineNo}: Hold Reason is required — ${held} on hold.`);
        return;
      }
      if (accepted + rejected === 0 && qcRemarks) {
        setErr(`Line ${l.lineNo}: ${HOLD_ONLY_KEEPS_NO_REMARKS}`);
        return;
      }
      lines.push({
        lineId: l.id,
        acceptedQty: accepted,
        rejectedQty: rejected,
        ...(rejected > 0 ? { rejectReason: reason } : {}),
        ...(held > 0 ? { holdQty: held, holdReason } : {}),
        // QC Remarks — any line, deviated or not; sent only when typed.
        ...(qcRemarks ? { qcRemarks } : {}),
      });
    }
    if (lines.length === 0) {
      setErr(
        pending.length === 0
          ? 'No QC Pending lines yet.'
          : 'Enter the Accepted, Deviated and/or Hold Qty.',
      );
      return;
    }
    const holdOnly = lines.every((l) => l.acceptedQty + l.rejectedQty === 0);
    if (inFlight.current) return;
    inFlight.current = true;
    qcMut.mutate(
      { id: row.id, lines },
      {
        onSettled: () => {
          inFlight.current = false;
        },
        onSuccess: () => {
          toast.ok(holdOnly ? 'QC Hold saved' : `Incoming QC on ${row.code} saved`);
          onClose();
        },
        onError: (e) =>
          setErr(e instanceof Error ? e.message : 'Could not save Incoming QC. Try again.'),
      },
    );
  };

  return (
    <Modal
      title={<>Incoming QC — {row.code}</>}
      onClose={onClose}
      maxWidth="min(1360px, 96vw)"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={qcMut.isPending || pending.length === 0 || allLinesHeld}
            title={
              pending.length === 0
                ? 'No line has QC Pending'
                : allLinesHeld
                  ? ALL_ON_QC_HOLD
                  : undefined
            }
            onClick={onSave}
          >
            {qcMut.isPending ? (
              <>
                <Loader2 size={14} className="inline animate-spin" /> Saving…
              </>
            ) : (
              'Save QC'
            )}
          </button>
        </>
      }
    >
      <div className="text3" style={{ fontSize: 'var(--fs-xs)', marginBottom: 'var(--sp-3)' }}>
        {soCode ? 'SO' : 'JWSO'}{' '}
        <span className="mono fw-700">{soCode ?? row.jwCodeText ?? '—'}</span> ·{' '}
        {row.clientName ?? row.clientCodeText ?? '—'}. Only the accepted qty enters customer stock.
        Deviated pieces raise an NC automatically — QC Head decides Use As Is, Return to Customer or
        Scrap in the NC Register.
      </div>

      {detailQ.isError ? (
        <div className="empty-state" style={{ color: 'var(--red2)', padding: 'var(--sp-2)' }}>
          Could not load lines. Try again.
        </div>
      ) : detailQ.isLoading ? (
        <div className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
          <Loader2 size={13} className="inline animate-spin" /> Loading lines…
        </div>
      ) : pending.length === 0 ? (
        <div className="empty-state" style={{ padding: 14 }}>
          No QC Pending lines yet.
        </div>
      ) : (
        <div className="tbl-wrap">
          <table className="innovic-table">
            <thead>
              <tr>
                <th className="th-ctr">Ln</th>
                <th>Customer RM</th>
                <th className="th-num">Received Qty</th>
                <th className="th-num">Inspected So Far</th>
                <th className="th-num">QC Pending</th>
                <th className="th-num">
                  Accepted Qty<span className="req">★</span>
                </th>
                <th className="th-num">Deviated Qty</th>
                <th>Deviation Reason</th>
                <th className="th-num">Hold Qty</th>
                <th>Hold Reason</th>
                <th>QC Remarks</th>
              </tr>
            </thead>
            <tbody>
              {pending.map((l) => (
                <PartyGrnQcLineRow
                  key={l.id}
                  line={l}
                  entry={entries[l.id]}
                  onChange={(change) => changeEntry(l.id, change)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {err ? (
        <div
          style={{
            marginTop: 'var(--sp-3)',
            color: 'var(--red2)',
            background: 'var(--red3)',
            border: '1px solid var(--red)',
            borderRadius: 'var(--radius)',
            padding: '6px 10px',
            fontSize: 'var(--fs-sm)',
          }}
        >
          {err}
        </div>
      ) : null}
    </Modal>
  );
}
