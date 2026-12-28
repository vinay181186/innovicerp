// Edit Job Card — one operation ROW of the read-only operations table
// (jc-edit-ops-table.tsx). Nothing is typed here: the Operation name opens the
// pop-up that holds every editable field of the op (jc-edit-op-popup.tsx,
// owner 2026-12-26). The figures are the op-flow read's, as on the detail page.
//
// Rules the ⋯ menu keeps:
//   - started op: no re-sequence, no removal
//   - the trailing system-added Final Inspection (ADR-227) stays last: no Move,
//     no Remove, nothing added below it
//   - nothing is added above a started op: it would be renumbered, which the
//     server refuses
import type { JcOpEnriched } from '@innovic/shared';
import { fmtOpSrNo } from '@innovic/shared';
import type { OpFlowRow } from '@/modules/flow-views/types';
import { RowMenu } from '@/ui/data';
import { cx } from '@/ui/forms/class-names';
import { OP_STATUS } from '../lib/jc-op-labels';
import { endsWithPinnedFinalQc } from '../lib/jc-pinned-final-qc';
import { doneLabel } from './jc-ops-table-notes';

/** Editable op row shape. `hasStarted` locks re-sequence/removal/retype;
 *  `available` drives the ADR-081 outsource-balance action. Structurally the
 *  same values `buildJcWriteInput` consumes — it maps the fields it saves one
 *  by one, so the display-only `rowKey` and `machineGroupId` never reach the
 *  server. */
export interface JcOpEditValues {
  /** DISPLAY-ONLY, never saved: a stable React key for the row — the op id for
   *  a saved op, a client-made `new-N` for one added on this screen — so a
   *  pop-up opened on an op stays on that op when rows move or are removed
   *  (as Create's JcCreateOp.rowKey). */
  rowKey: string;
  id?: string;
  /** DISPLAY-ONLY, never saved: the op's STORED `jc_ops.op_seq`, as loaded.
   *  Absent on a row added on this screen (it has no stored number yet). This
   *  is what the Op No. cell shows, because every refusal the server sends back
   *  quotes the STORED number — "Cannot move Op 20 — it already has logged
   *  work." — and a number worked out from the row's position on screen would
   *  point the person at a different row than the message means. Save renumbers
   *  the routing from the on-screen order, so this value can go stale the moment
   *  a row is removed; that is accepted, because it is the number the server
   *  will name until the save succeeds. */
  opSeq?: number;
  // DISPLAY-ONLY, never saved: the Machine GROUP that narrows this row's machine
  // list, exactly as SO Planning / Route Card do. jc_ops has no group column —
  // the machine carries its group in the master, so the group is re-read from the
  // picked machine each time the screen opens (the host back-fills it on load).
  machineGroupId: string | null;
  machineCode: string;
  operation: string;
  opType: 'process' | 'qc' | 'outsource';
  cycleTimeMin: number;
  program: string;
  toolNo: string;
  toolDetails: string;
  qcRequired: boolean;
  outsourceVendorCode: string;
  // null = money hidden for this viewer (masked server-side); the cost input is
  // then not drawn.
  outsourceCost: number | null;
  hasStarted: boolean;
  available: number;
}

export type JcOpKind = JcOpEditValues['opType'];

/** Columns of the edit table. */
export const EDIT_COLS = 12;

/** ADR-227: the ONE reason the pinned Final Inspection gives for what it will
 *  not let the person do — rename it, change its type, remove it. The server's
 *  own words for all three are "Final Inspection is added by the system and
 *  cannot be renamed / removed here." */
export const PINNED_FINAL_QC_REASON = 'Final Inspection is added by the system';

/** Which side of the ⋯ menu's row a new op goes. */
export type JcAddSide = 'above' | 'below';

/** Why no op can be added at index `at` (above row i = i, below it = i + 1);
 *  undefined = it can. Every op from `at` on would be renumbered. `row` is the
 *  ⋯ menu's own row, so the reason can say "This" or "A later". The menu greys
 *  with it and addOp (jc-status-content.tsx) refuses with it. */
export function addAtBlockedReason(
  ops: readonly JcOpEditValues[],
  at: number,
  flowOps: readonly OpFlowRow[],
  row: number,
): string | undefined {
  if (at === ops.length && endsWithPinnedFinalQc(ops)) return 'Final Inspection stays last';
  const who = (i: number): string => (i === row ? 'This operation' : 'A later operation');
  const started = ops.findIndex((o, i) => i >= at && o.hasStarted);
  if (started >= 0) return `${who(started)} has started`;
  // The server never renumbers an op whose pieces went out (jcOpMoveRefusal).
  const sent = new Set(
    flowOps.filter((f) => f.sentToVendorQty > 0 || f.returnedToVendorQty > 0).map((f) => f.jcOpId),
  );
  const onDc = ops.findIndex((o, i) => i >= at && o.id && sent.has(o.id));
  return onDc >= 0 ? `${who(onDc)} is on a Delivery Challan` : undefined;
}

/** The first required field still blank: the per-op checks Save makes
 *  (../lib/build-jc-write-input.ts) and the name jcOpInputSchema requires. */
function missingField(op: JcOpEditValues): 'Operation' | 'Machine' | 'Vendor' | null {
  if (!op.operation) return 'Operation';
  if (op.opType === 'outsource') return op.outsourceVendorCode ? null : 'Vendor';
  return op.opType === 'process' && !op.machineCode ? 'Machine' : null;
}

/** Op Status, for the row and the pop-up's title. */
export function JcEditOpStatus({
  op,
  enriched: en,
}: {
  op: JcOpEditValues;
  enriched: JcOpEnriched | undefined;
}): React.JSX.Element {
  const missing = missingField(op);
  if (missing) {
    return (
      <span className="badge b-red" title={`${missing} is needed before you can Save`}>
        Fill {missing}
      </span>
    );
  }
  if (!en) {
    return (
      <span className="text3" title="Not saved yet">
        —
      </span>
    );
  }
  const st = OP_STATUS[en.computedStatus] ?? { label: en.computedStatus, cls: 'b-grey' };
  return <span className={`badge ${st.cls}`}>{st.label}</span>;
}

/** Colour of the Op No.: QC green, outsource purple. */
export function opKindClass(op: JcOpEditValues): string {
  return `jc-ops-k-${op.opType === 'qc' ? 'qc' : op.opType === 'outsource' ? 'osp' : 'mc'}`;
}

/** "CODE — Name", the picker's own row format. */
export function codeAndName(code: string, name: string | null | undefined): string {
  return name?.trim() ? `${code} — ${name.trim()}` : code;
}

/** A quantity cell: muted at zero, "—" where there is no figure. */
function QtyTd({
  v,
  tone = '',
  title,
}: {
  v: number | undefined;
  tone?: string;
  title?: string | undefined;
}): React.JSX.Element {
  return (
    <td className={cx('td-num mono', v ? tone : 'jc-ops-q0')} title={title}>
      {v ?? '—'}
    </td>
  );
}

/** A text cell: one line, cut with … and the full text on hover. */
function TextTd({ v, na, mono }: { v: string; na?: string | undefined; mono?: boolean }) {
  return (
    <td title={v || na}>
      <span className={cx('jc-edit-cut', mono && 'mono', !v && 'text3')}>{v || '—'}</span>
    </td>
  );
}

export interface JcEditOpRowProps {
  op: JcOpEditValues;
  /** The op's STORED sequence (`jc_ops.op_seq`), shown in tens (ADR-227), or
   *  null for a row added on this screen — which shows no number at all.
   *
   *  It is deliberately NOT the row's position. Every refusal the server sends
   *  back names the STORED op ("Cannot move Op 20 — it already has logged
   *  work."), so a position-derived number can point at the wrong row: remove
   *  the first of [Turning 10, Milling 20 (started), Final Inspection 30] and
   *  positions renumber Milling to 10 and the inspection to 20 — the refusal
   *  about Milling then reads as if it were about the inspection. A misleading
   *  number on an error is worse than a repeated one on a label. A brand-new row
   *  has no stored number, so it shows none rather than borrowing a position. */
  seqLabel: number | null;
  enriched: JcOpEnriched | undefined;
  /** The op's figures from the op-flow read; undefined on a row added here. */
  flow: OpFlowRow | undefined;
  /** The picked machine's / vendor's name, when the lists carry it. */
  machineName: string | undefined;
  vendorName: string | undefined;
  isFirst: boolean;
  isLast: boolean;
  /** ADR-227: this row IS the trailing system-added Final Inspection. */
  isPinnedFinalQc: boolean;
  /** ADR-227: the row directly BELOW this one is that Final Inspection — so Move
   *  down would push this operation past the inspection. */
  isAbovePinnedFinalQc: boolean;
  /** Why "Add … Above" / "Add … Below" is off on this row (addAtBlockedReason). */
  addAboveReason: string | undefined;
  addBelowReason: string | undefined;
  flash: boolean;
  rowRef: ((el: HTMLTableRowElement | null) => void) | undefined;
  onOpen: () => void;
  onAddBeside: (kind: JcOpKind, side: JcAddSide) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}

export function JcEditOpRow({
  op,
  seqLabel,
  enriched,
  flow,
  machineName,
  vendorName,
  isFirst,
  isLast,
  isPinnedFinalQc,
  isAbovePinnedFinalQc,
  addAboveReason,
  addBelowReason,
  flash,
  rowRef,
  onOpen,
  onAddBeside,
  onMove,
  onRemove,
}: JcEditOpRowProps): React.JSX.Element {
  const isQc = op.opType === 'qc';
  const isOut = op.opType === 'outsource';
  const hasOsp = flow?.hasOsp ?? isOut;
  const opNo = seqLabel == null ? '—' : fmtOpSrNo(seqLabel);
  const machineOrVendor = isOut
    ? codeAndName(op.outsourceVendorCode, vendorName)
    : codeAndName(op.machineCode, machineName);
  const addBeside = (side: JcAddSide, kind: JcOpKind, label: string) => ({
    key: `add-${side}-${kind}`,
    label,
    disabledReason: side === 'above' ? addAboveReason : addBelowReason,
    onSelect: () => onAddBeside(kind, side),
  });

  return (
    <tr
      ref={rowRef}
      className={cx(isQc && 'jc-ops-qc', isOut && 'jc-ops-osp', flash && 'jc-edit-flash')}
    >
      <td
        className={cx('td-ctr mono fw-700 jc-ops-opn', opKindClass(op))}
        title={seqLabel == null ? 'This operation is numbered when you Save' : undefined}
      >
        {opNo}
      </td>
      <td>
        <button
          type="button"
          id={`jc-edit-open-${op.id ?? op.rowKey}`}
          className="jc-ops-open jc-edit-cut"
          title={`${op.operation || 'New operation'} — click to edit`}
          aria-haspopup="dialog"
          onClick={onOpen}
        >
          <b>{op.operation || 'New operation'}</b>
        </button>
      </td>
      {isQc ? (
        <td title={isPinnedFinalQc ? PINNED_FINAL_QC_REASON : 'A QC step has no machine'}>
          <span className="badge b-green">QC</span>
        </td>
      ) : (
        <TextTd v={machineOrVendor} />
      )}
      <td className="td-num mono">{op.cycleTimeMin || '—'}</td>
      <TextTd
        mono
        v={isQc ? '' : op.program}
        na={isQc ? 'A QC step carries no program' : undefined}
      />
      <TextTd mono v={isQc ? '' : op.toolNo} na={isQc ? 'A QC step carries no tool' : undefined} />
      {/* The hover text of these four is the detail table's (jc-ops-qty-cells.tsx). */}
      <QtyTd
        v={flow?.inputQty}
        title="What the previous op passed on (Order Qty on the first op)"
      />
      <QtyTd v={flow?.doneQty} title={flow ? doneLabel(flow) : undefined} />
      <QtyTd
        v={flow?.pendingQty}
        tone="jc-ops-q-warn"
        title={
          !flow
            ? undefined
            : flow.opType === 'qc'
              ? 'Still to inspect at this QC op'
              : flow.opType === 'outsource'
                ? 'Not yet sent to the vendor'
                : 'Still to make at this op' +
                  (flow.qcRequired ? ' (plus made pieces waiting for its QC)' : '')
        }
      />
      <QtyTd
        v={hasOsp ? flow?.atVendorQty : undefined}
        title="Pieces with the vendor right now: Sent to Vendor − Received + Returned to Vendor − Re-received"
      />
      <td className="td-ctr">
        <JcEditOpStatus op={op} enriched={enriched} />
      </td>
      <td className="td-ctr">
        <RowMenu
          label={seqLabel == null ? 'New operation actions' : `Op ${opNo} actions`}
          items={[
            addBeside('above', 'process', 'Add Op Above'),
            addBeside('above', 'qc', 'Add QC Op Above'),
            addBeside('above', 'outsource', 'Add Outsource Op Above'),
            addBeside('below', 'process', 'Add Op Below'),
            addBeside('below', 'qc', 'Add QC Op Below'),
            addBeside('below', 'outsource', 'Add Outsource Op Below'),
            {
              key: 'up',
              label: 'Move up',
              onSelect: () => onMove(-1),
              disabledReason: op.hasStarted
                ? 'Started op — cannot re-sequence'
                : isFirst
                  ? 'Already first'
                  : isPinnedFinalQc
                    ? 'Final Inspection stays last'
                    : undefined,
            },
            {
              key: 'down',
              label: 'Move down',
              onSelect: () => onMove(1),
              disabledReason: op.hasStarted
                ? 'Started op — cannot re-sequence'
                : isLast
                  ? 'Already last'
                  : isAbovePinnedFinalQc
                    ? 'Final Inspection stays last'
                    : undefined,
            },
            {
              key: 'remove',
              label: 'Remove',
              icon: 'trash-2',
              group: 'danger',
              onSelect: onRemove,
              // ADR-227: the writer re-derives the system's own Final Inspection,
              // so taking it out is refused.
              disabledReason: op.hasStarted
                ? 'Started op — cannot remove'
                : isPinnedFinalQc
                  ? PINNED_FINAL_QC_REASON
                  : undefined,
            },
          ]}
        />
      </td>
    </tr>
  );
}
