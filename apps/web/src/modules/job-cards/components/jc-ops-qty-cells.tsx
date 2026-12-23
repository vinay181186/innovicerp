// Job Card operations — the 12 quantity cells (At this operation 7 · With
// vendor 5) and the Check cell, shared by the View table (jc-ops-table-row.tsx)
// and the Edit table (jc-edit-op-row.tsx) so both show the same figures with the
// same words. Figures come from the op-flow read (OpFlowRow); `flow` undefined
// (an op not saved yet) shows "—" in every cell.
import type { OpFlowRow } from '@/modules/flow-views/types';
import { checkText, doneLabel } from './jc-ops-table-notes';

/** A quantity cell: right-aligned mono, muted at zero, a dash where the fact
 *  does not apply (jc-flow-panels.tsx `Qty`, L26-44). */
function QtyTd({
  v,
  na = false,
  tone = '',
  sep = false,
  title,
}: {
  v: number | undefined;
  na?: boolean;
  tone?: string;
  sep?: boolean;
  title?: string | undefined;
}): React.JSX.Element {
  const cls = ['td-num', 'mono', sep ? 'vsep' : ''];
  if (na || v === undefined) cls.push('jc-ops-q0');
  else cls.push(v === 0 ? 'jc-ops-q0' : tone);
  return (
    <td className={cls.filter(Boolean).join(' ')} title={title}>
      {na || v === undefined ? '—' : v}
    </td>
  );
}

const PENDING_TITLE = (o: OpFlowRow): string =>
  // jc-flow-panels.tsx L155-161.
  o.opType === 'qc'
    ? 'Still to inspect at this QC op'
    : o.opType === 'outsource'
      ? 'Not yet sent to the vendor'
      : 'Still to make at this op' + (o.qcRequired ? ' (plus made pieces waiting for its QC)' : '');

/** 13 <td>s: Input · Done · Accepted · Deviated (NC) · Reworked · Rejected ·
 *  Pending · Sent to Vendor · Received · Returned to Vendor · Re-received ·
 *  At Vendor · Check. `hasOsp` false → the 5 vendor cells show "—". */
export function OpQtyCells({
  flow,
  hasOsp,
}: {
  flow: OpFlowRow | undefined;
  hasOsp: boolean;
}): React.JSX.Element {
  return (
    <>
      {/* At this operation — jc-flow-panels.tsx L94-163 */}
      <QtyTd
        v={flow?.inputQty}
        sep
        title="What the previous op passed on (Order Qty on the first op)"
      />
      <QtyTd v={flow?.doneQty} sep title={flow ? doneLabel(flow) : undefined} />
      <QtyTd
        v={flow?.acceptedQty}
        tone="jc-ops-q-good"
        title="Good pieces that move on to the next op"
      />
      <QtyTd
        v={flow?.deviatedQty}
        tone="jc-ops-q-warn"
        sep
        title={
          flow
            ? `Failed inspection → NC for a decision. Production ${flow.productionRejectedQty} · QC ${flow.qcRejectedQty}` +
              (flow.hasOsp ? ` · Incoming QC ${flow.vendorRejectedQty}` : '')
            : undefined
        }
      />
      <QtyTd
        v={flow?.reworkedQty}
        tone="jc-ops-q-rw"
        title="Deviated pieces an NC recovered (rework / repair / use as is / return to vendor) and that were accepted"
      />
      <QtyTd
        v={flow?.rejectedFinalQty}
        tone="jc-ops-q-bad"
        title="Final NC decision: scrap / make fresh, or failed rework / repair"
      />
      <QtyTd
        v={flow?.pendingQty}
        tone="jc-ops-q-warn"
        sep
        title={flow ? PENDING_TITLE(flow) : undefined}
      />
      {/* With vendor (outsource) — jc-flow-panels.tsx L164-190 */}
      <QtyTd v={flow?.sentToVendorQty} na={!hasOsp} sep title="First lot, sent on outward DCs" />
      <QtyTd
        v={flow?.vendorReceivedQty}
        na={!hasOsp}
        title={
          flow
            ? `First lot, received back${flow.inQcQty > 0 ? ` · ${flow.inQcQty} waiting incoming QC` : ''}`
            : undefined
        }
      />
      <QtyTd
        v={flow?.returnedToVendorQty}
        na={!hasOsp}
        title="Deviated pieces sent back to the vendor for rework"
      />
      <QtyTd
        v={flow?.reReceivedQty}
        na={!hasOsp}
        title="Of those, pieces the vendor sent back again"
      />
      <QtyTd
        v={flow?.atVendorQty}
        na={!hasOsp}
        title="Pieces with the vendor right now: Sent to Vendor − Received + Returned to Vendor − Re-received"
      />
      {/* Check — jc-flow-panels.tsx L191-208 */}
      <td className="td-ctr vsep" title={flow ? checkText(flow) : undefined}>
        {!flow ? (
          <span className="text3">—</span>
        ) : flow.unaccountedQty === 0 ? (
          <span className="jc-ops-chk">✓</span>
        ) : (
          <span className="jc-ops-chk is-off mono">⚠ {flow.unaccountedQty}</span>
        )}
      </td>
    </>
  );
}
