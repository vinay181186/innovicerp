// Edit Job Card — the operations, as ONE read-only table in the page's one
// filling panel. It fits the panel, so it never scrolls sideways: the fields
// people scan for plus Input, Done, Pending and At Vendor. The Operation name
// opens the pop-up with every field and figure of that op
// (jc-edit-op-popup.tsx, owner 2026-12-26). The figures are the detail page's
// op-flow read, so Edit and View show the same numbers.
//
// The panel bar carries the count and the three Add buttons.
import type { JcOpEnriched } from '@innovic/shared';
import { useMemo } from 'react';
import type { OpFlowRow } from '@/modules/flow-views/types';
import { Panel } from '@/ui/data';
import { endsWithPinnedFinalQc } from '../lib/jc-pinned-final-qc';
import {
  EDIT_COLS,
  JcEditOpRow,
  type JcAddSide,
  type JcOpEditValues,
  type JcOpKind,
} from './jc-edit-op-row';
import { addAtBlockedReason, moveBlockedReason } from '../lib/jc-op-place';
import './jc-ops-table.css';

interface CodeName {
  code: string;
  name: string;
}

export function JcEditOpsTable({
  ops,
  enrichedById,
  flowOps,
  machines,
  vendors,
  flashKey,
  newRowRef,
  onOpen,
  onAdd,
  onMove,
  onRemove,
}: {
  ops: JcOpEditValues[];
  enrichedById: Map<string, JcOpEnriched>;
  /** The op-flow figures (useOpFlow) — the same read the detail page's
   *  Operations table uses; matched to a saved op by `jcOpId`. */
  flowOps: OpFlowRow[];
  /** For the names beside the codes. */
  machines: CodeName[];
  vendors: CodeName[];
  /** rowKey of the operation just added (ringed for a moment), or null. */
  flashKey: string | null;
  /** Scroll target: the row just added. */
  newRowRef: (el: HTMLTableRowElement | null) => void;
  /** The op's rowKey. */
  onOpen: (key: string) => void;
  /** `besideKey` = insert above / below that op; without it, at the end. */
  onAdd: (kind: JcOpKind, besideKey?: string, side?: JcAddSide) => void;
  onMove: (i: number, dir: -1 | 1) => void;
  onRemove: (i: number) => void;
}): React.JSX.Element {
  const flowById = useMemo(() => new Map(flowOps.map((f) => [f.jcOpId, f])), [flowOps]);
  const machineName = useMemo(() => new Map(machines.map((m) => [m.code, m.name])), [machines]);
  const vendorName = useMemo(() => new Map(vendors.map((v) => [v.code, v.name])), [vendors]);
  const opCount = ops.filter((o) => o.opType !== 'qc').length;
  const qcCount = ops.filter((o) => o.opType === 'qc').length;
  // ADR-227: a routing that ends in the system-added Final Inspection keeps it
  // last, so the ⋯ menu does not offer the two swaps that would displace it —
  // Move up on the inspection itself, and Move down on the op directly above
  // it. A QC op the user named themselves is not matched by the predicate and
  // still moves freely.
  const lastIdx = ops.length - 1;
  // ADR-227 — pinned means "the Final Inspection the SERVER added", and the
  // server decides that by the stored row's identity, not by its name. So a row
  // the person has only just typed (no id yet) must NOT be pinned, even if they
  // typed the words "Final Inspection": locking the field someone is still
  // filling in, when the server would have let them rename it, is the screen and
  // the server disagreeing — the exact fault this change exists to remove. The
  // test is the ONE predicate in ../lib/jc-pinned-final-qc.ts, shared with the
  // swap and the add-position in jc-status-content.tsx, so the menu it greys out
  // and the code that refuses the move always say the same thing.
  const pinnedFinalQcLast = endsWithPinnedFinalQc(ops);
  // ADR-227: once that inspection has LOGGED WORK there is nowhere left to put
  // a new operation. Above it would renumber a started op (the server refuses
  // "Cannot move Op N — it already has logged work."), and after it displaces
  // the inspection (TERMINAL_QC_DISPLACED_MESSAGE) — and the inspection cannot
  // be moved back, so the person could never clear either refusal. So the three
  // Add buttons say it up front instead of failing on Save, in the same clipped
  // voice as the ⋯ menu's greyed reasons.
  const addBlockedReason =
    pinnedFinalQcLast && ops[lastIdx]!.hasStarted
      ? 'Final Inspection already has logged work — no operation can be added after it'
      : undefined;
  const addOff = Boolean(addBlockedReason);

  return (
    <Panel
      fill
      bodyPadding="none"
      title={
        <span className="jc-edit-ops-title">
          Operations
          <span className="badge b-blue">{ops.length}</span>
          <span className="jc-edit-ops-count">
            {opCount} op{opCount !== 1 ? 's' : ''}
            {qcCount > 0 ? ` + ${qcCount} QC` : ''}
          </span>
        </span>
      }
      actions={
        <>
          {/* Each wrapper carries the hover text: a disabled button gets none
              (the same pattern as this page's Save Changes). */}
          <span title={addBlockedReason}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={addOff}
              title={addBlockedReason}
              onClick={() => onAdd('process')}
            >
              + Add Op
            </button>
          </span>
          <span title={addBlockedReason}>
            <button
              type="button"
              className="btn btn-sm jc-edit-add-qc"
              disabled={addOff}
              title={addBlockedReason}
              onClick={() => onAdd('qc')}
            >
              + Add QC Op
            </button>
          </span>
          <span title={addBlockedReason}>
            <button
              type="button"
              className="btn btn-sm jc-edit-add-osp"
              disabled={addOff}
              title={addBlockedReason}
              onClick={() => onAdd('outsource')}
            >
              + Add Outsource Op
            </button>
          </span>
        </>
      }
    >
      <div className="tbl-wrap">
        <table className="innovic-table tbl-fixed tbl-nofreeze jc-ops-table jc-edit-ops">
          {/* Operation takes what the fixed columns leave. */}
          <colgroup>
            <col style={{ width: 44 }} />
            <col />
            <col style={{ width: 220 }} />
            <col style={{ width: 88 }} />
            <col style={{ width: 96 }} />
            <col style={{ width: 84 }} />
            <col style={{ width: 60 }} />
            <col style={{ width: 60 }} />
            <col style={{ width: 76 }} />
            <col style={{ width: 72 }} />
            {/* The longest badge, "Received – QC Pending", on one line. */}
            <col style={{ width: 190 }} />
            <col style={{ width: 40 }} />
          </colgroup>
          <thead>
            <tr>
              <th className="th-ctr">Op</th>
              <th>
                Operation<span className="req">★</span>
              </th>
              <th>
                Machine / Vendor<span className="req">★</span>
              </th>
              <th className="th-num">
                Cycle Time
                <br />
                (min)
              </th>
              <th>Program</th>
              <th>Tool No.</th>
              <th className="th-num">Input</th>
              <th className="th-num">Done</th>
              <th className="th-num">Pending</th>
              <th className="th-num">
                At
                <br />
                Vendor
              </th>
              <th className="th-ctr">Op Status</th>
              <th className="th-ctr" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {ops.length === 0 ? (
              <tr>
                <td colSpan={EDIT_COLS} className="text3">
                  No operations yet.
                </td>
              </tr>
            ) : (
              ops.map((o, i) => {
                // Stable per-op key (op id, or a client-made one for a new op).
                const key = o.rowKey;
                // Op No. = the op's STORED op_seq, never its position on screen:
                // the server quotes the stored number in every refusal it sends
                // back ("Cannot move Op 20 — it already has logged work.").
                return (
                  <JcEditOpRow
                    key={key}
                    op={o}
                    seqLabel={o.opSeq ?? null}
                    enriched={o.id ? enrichedById.get(o.id) : undefined}
                    flow={o.id ? flowById.get(o.id) : undefined}
                    machineName={machineName.get(o.machineCode)}
                    vendorName={vendorName.get(o.outsourceVendorCode)}
                    isPinnedFinalQc={pinnedFinalQcLast && i === lastIdx}
                    moveUpReason={moveBlockedReason(ops, i, -1, flowOps)}
                    moveDownReason={moveBlockedReason(ops, i, 1, flowOps)}
                    addAboveReason={addAtBlockedReason(ops, i, flowOps, i)}
                    addBelowReason={addAtBlockedReason(ops, i + 1, flowOps, i)}
                    flash={flashKey === key}
                    rowRef={flashKey === key ? newRowRef : undefined}
                    onOpen={() => onOpen(key)}
                    onAddBeside={(kind, side) => onAdd(kind, key, side)}
                    onMove={(dir) => onMove(i, dir)}
                    onRemove={() => onRemove(i)}
                  />
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
