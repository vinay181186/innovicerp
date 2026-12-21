// "QC Hold 2" (ADR-340) — the orange badge beside a QC Pending figure. The
// hover lists every open hold. Not the Job Card operation's "On hold" badge
// (ADR-291, jc-op-hold.tsx), which stops the whole operation.

import { type QcHold, qcHoldQtyOf } from '@innovic/shared';
import { qcHoldText } from '../lib/qc-hold-rules';

export function QcHoldBadge({ holds }: { holds: readonly QcHold[] }): React.JSX.Element | null {
  if (holds.length === 0) return null;
  return (
    <span className="badge b-orange" title={holds.map(qcHoldText).join('\n')}>
      QC Hold {qcHoldQtyOf(holds)}
    </span>
  );
}

/** A QC Pending figure with its hold badge beside it. */
export function QcPendingWithHold({
  qty,
  holds,
}: {
  qty: number;
  holds: readonly QcHold[];
}): React.JSX.Element {
  return (
    <>
      {qty}
      {holds.length > 0 ? (
        <>
          {' '}
          <QcHoldBadge holds={holds} />
        </>
      ) : null}
    </>
  );
}
