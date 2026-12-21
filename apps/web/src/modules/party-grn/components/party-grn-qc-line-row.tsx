// One line of the Party GRN QC pop-up (party-grn-qc-modal.tsx): what the user
// typed on it, and its table row.

import { type PartyGrnLine, qcInspectableQty } from '@innovic/shared';
import { Fragment } from 'react';
import { QcPendingWithHold } from '@/modules/qc-holds/components/qc-hold-badge';
import { ALL_ON_QC_HOLD, openQcHolds } from '@/modules/qc-holds/lib/qc-hold-rules';
import { qcPendingQtyOf } from '../lib/qc-state';

/** `seed` = the qty Accepted was prefilled with (isPristine compares to it);
 *  `acceptedTyped` = the user typed Accepted, so a Hold Qty leaves it alone. */
export type QcEntry = {
  accepted: string;
  acceptedTyped: boolean;
  rejected: string;
  hold: string;
  holdReason: string;
  reason: string;
  qcRemarks: string;
  seed: string;
};

export const newEntry = (seed: string): QcEntry => ({
  accepted: seed,
  acceptedTyped: false,
  rejected: '0',
  hold: '0',
  holdReason: '',
  reason: '',
  qcRemarks: '',
  seed,
});

export const isPristine = (e: QcEntry): boolean =>
  e.accepted === e.seed &&
  e.rejected === '0' &&
  e.hold === '0' &&
  e.holdReason === '' &&
  e.reason === '' &&
  e.qcRemarks === '';

/** QC Pending less the open QC Hold — what this line can take now. */
export const inspectableOf = (l: PartyGrnLine): number =>
  qcInspectableQty(qcPendingQtyOf(l), openQcHolds(l));

/** A new Hold Qty comes out of a prefilled Accepted nobody typed in. */
function withHold(e: QcEntry, hold: string): QcEntry {
  if (e.acceptedTyped) return { ...e, hold };
  const held = Math.max(0, Number(hold) || 0);
  return { ...e, hold, accepted: String(Math.max(0, Number(e.seed) - held)) };
}

export function PartyGrnQcLineRow({
  line: l,
  entry: e,
  onChange,
}: {
  line: PartyGrnLine;
  /** Undefined for the one render before the pop-up seeds it. */
  entry: QcEntry | undefined;
  onChange: (change: (e: QcEntry) => QcEntry) => void;
}): React.JSX.Element {
  const set = (patch: Partial<QcEntry>): void => onChange((cur) => ({ ...cur, ...patch }));
  const rejectedNum = Number(e?.rejected || '0');
  const holds = openQcHolds(l);
  // ADR-340 — every waiting piece of this line is held.
  const allHeld = inspectableOf(l) <= 0;
  const holding = !allHeld && Number(e?.hold || '0') > 0;
  return (
    <Fragment>
      <tr>
        <td className="td-ctr mono">{l.lineNo}</td>
        <td title={l.rmItemName ?? l.partyMaterialName ?? ''}>
          <span className="mono fw-700" style={{ color: 'var(--text)' }}>
            {l.rmItemCode ?? l.partyMaterialCodeText}
          </span>
        </td>
        <td className="td-num mono fw-700">{l.receivedQty}</td>
        <td className="td-num mono" title={`Accepted ${l.acceptedQty} / Deviated ${l.rejectedQty}`}>
          <span style={{ color: 'var(--green2)' }}>{l.acceptedQty}</span>
          {' / '}
          <span style={{ color: l.rejectedQty > 0 ? 'var(--red2)' : 'var(--text3)' }}>
            {l.rejectedQty}
          </span>
        </td>
        <td className="td-num mono fw-700">
          <QcPendingWithHold qty={qcPendingQtyOf(l)} holds={holds} />
        </td>
        <td className="td-num">
          <input
            type="number"
            min={0}
            step={1}
            className="innovic-input"
            aria-label={`Accepted Qty, line ${l.lineNo}`}
            disabled={allHeld}
            value={allHeld ? '0' : (e?.accepted ?? '')}
            // Deviated is never auto-filled: Accepted 6 on a 60 line
            // sends 6 + 0 and leaves 54 pending.
            onChange={(ev) => set({ accepted: ev.target.value, acceptedTyped: true })}
            style={{ maxWidth: '12ch' }}
          />
        </td>
        <td className="td-num">
          <input
            type="number"
            min={0}
            step={1}
            className="innovic-input"
            aria-label={`Deviated Qty, line ${l.lineNo}`}
            disabled={allHeld}
            value={allHeld ? '0' : (e?.rejected ?? '0')}
            onChange={(ev) => set({ rejected: ev.target.value })}
            style={{ maxWidth: '12ch' }}
          />
        </td>
        <td>
          <input
            type="text"
            className="innovic-input"
            aria-label={`Deviation Reason, line ${l.lineNo}`}
            autoComplete="off"
            disabled={allHeld || !(rejectedNum > 0)}
            placeholder={rejectedNum > 0 ? 'Required' : ''}
            value={e?.reason ?? ''}
            onChange={(ev) => set({ reason: ev.target.value })}
          />
        </td>
        <td className="td-num">
          <input
            type="number"
            min={0}
            step={1}
            className="innovic-input"
            aria-label={`Hold Qty, line ${l.lineNo}`}
            disabled={allHeld}
            value={allHeld ? '0' : (e?.hold ?? '0')}
            onChange={(ev) => {
              const hold = ev.target.value;
              onChange((cur) => withHold(cur, hold));
            }}
            style={{ maxWidth: '12ch' }}
          />
        </td>
        <td>
          <input
            type="text"
            className="innovic-input"
            aria-label={`Hold Reason, line ${l.lineNo}`}
            autoComplete="off"
            maxLength={500}
            disabled={!holding}
            placeholder={holding ? 'Required' : ''}
            value={e?.holdReason ?? ''}
            onChange={(ev) => set({ holdReason: ev.target.value })}
          />
        </td>
        <td>
          <input
            type="text"
            className="innovic-input"
            aria-label={`QC Remarks, line ${l.lineNo}`}
            autoComplete="off"
            maxLength={2000}
            placeholder="Observations…"
            disabled={allHeld}
            value={e?.qcRemarks ?? ''}
            onChange={(ev) => set({ qcRemarks: ev.target.value })}
          />
        </td>
      </tr>
      {allHeld ? (
        <tr>
          <td colSpan={11} style={{ color: 'var(--orange2)' }}>
            Line {l.lineNo}: {ALL_ON_QC_HOLD}
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}
