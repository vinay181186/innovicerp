// Hold Qty / Hold Reason (ADR-340) as the two one-line QC entry forms draw
// them (Incoming QC and the QC Call Register operation entry). The Party GRN
// pop-up is a table and draws its own cells.

import type { QcHold } from '@innovic/shared';
import { ALL_ON_QC_HOLD } from '../lib/qc-hold-rules';
import { QcPendingWithHold } from './qc-hold-badge';

/** "QC Pending 3 [QC Hold 2]" above the boxes, and why they are switched off
 *  when everything is held. Draws nothing on a line without a hold. */
export function QcHoldLineNote({
  qcPending,
  holds,
  allHeld,
}: {
  qcPending: number;
  holds: readonly QcHold[];
  allHeld: boolean;
}): React.JSX.Element | null {
  if (holds.length === 0) return null;
  return (
    <div role="note" style={{ fontSize: 'var(--fs-sm)', marginBottom: 'var(--sp-2)' }}>
      QC Pending{' '}
      <span className="mono fw-700">
        <QcPendingWithHold qty={qcPending} holds={holds} />
      </span>
      {allHeld ? <div style={{ color: 'var(--orange2)' }}>{ALL_ON_QC_HOLD}</div> : null}
    </div>
  );
}

export function QcHoldQtyField({
  value,
  onChange,
  max,
  step,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  max: number;
  /** 'any' on a KGS / MTR GRN line; whole pieces otherwise. */
  step?: 'any' | undefined;
  disabled: boolean;
}): React.JSX.Element {
  return (
    <label className="form-grp">
      <span className="form-label" style={{ fontSize: 'var(--fs-xs)', color: 'var(--orange2)' }}>
        Hold Qty
      </span>
      <input
        type="number"
        className="innovic-input"
        min={0}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        placeholder="0"
        style={{
          fontSize: 18,
          fontWeight: 800,
          color: 'var(--orange2)',
          border: '2px solid var(--orange)',
          textAlign: 'center',
        }}
      />
    </label>
  );
}

export function QcHoldReasonField({
  value,
  onChange,
  holding,
}: {
  value: string;
  onChange: (v: string) => void;
  /** Hold Qty > 0: the reason opens and is required. */
  holding: boolean;
}): React.JSX.Element {
  return (
    <label className="form-grp form-full">
      <span className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>
        Hold Reason
        {holding ? <span className="req">★</span> : null}
      </span>
      <input
        className="innovic-input"
        value={value}
        maxLength={500}
        autoComplete="off"
        disabled={!holding}
        onChange={(e) => onChange(e.target.value)}
        placeholder={holding ? 'Why are these pieces held?' : ''}
      />
    </label>
  );
}
