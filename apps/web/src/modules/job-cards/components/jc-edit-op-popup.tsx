// Edit Job Card — the operation POP-UP (owner-approved mockup, 2026-12-26).
// The Operation name in the table opens it; every editable field of that op is
// here, then its 12 quantities and its last logs, read-only.
//
// Typing goes straight into the page's state, exactly as the row's boxes did:
// nothing is saved here, Save Changes on the page is still the one save.
//   Done / × / Esc / outside click → close, the typing stays
//   Undo changes                   → the op as it was when the pop-up opened on it
//   ‹ Previous op / Next op ›      → step (not ↑ ↓: number boxes and lists use them)
//
// Locks:
//   - started op: in-house ↔ outsource is locked (ADR-081); with pieces
//     available, 🏭 Outsource Available opens the balance pop-up instead
//   - QC op: no machine, program, tool or outsource
//   - the system's own Final Inspection is read-only as a whole (ADR-227): the
//     server re-derives it on every save, so anything typed would be thrown away
//   - cost is not drawn when the server masks money (outsourceCost === null)
import type { JcOpEnriched, OpLog } from '@innovic/shared';
import { fmtOpSrNo, SHIFT_LABELS } from '@innovic/shared';
import { useEffect, useRef, useState } from 'react';
import { QcProcessPicker } from '@/components/shared/qc-process-picker';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { fmtDate } from '@/lib/date';
import type { OpFlowRow } from '@/modules/flow-views/types';
import { MachineGroupPicker } from '@/modules/machines/components/machine-group-picker';
import { Modal } from '@/ui/feedback';
import { FormField, SearchableSelect } from '@/ui/forms';
import { cx } from '@/ui/forms/class-names';
import {
  codeAndName,
  JcEditOpStatus,
  type JcOpEditValues,
  opKindClass,
  PINNED_FINAL_QC_REASON,
} from './jc-edit-op-row';
import { LogRemark } from './jc-ops-table-logs';
import { checkText } from './jc-ops-table-notes';

export interface JcOpPickers {
  machines: { id: string; code: string; name: string }[];
  machineOptions: { id: string; code: string; name: string; machineGroupId: string | null }[];
  machineGroupCodeById: Map<string, string>;
  onMachineSearch: (term: string) => void;
  vendorOptions: { id: string; code: string; name: string }[];
  onVendorSearch: (term: string) => void;
  vendorsLoading: boolean;
}

/** What the pop-up can change, and so what Undo puts back. Never the server's
 *  facts (hasStarted, available, opSeq). */
function editableOf(o: JcOpEditValues) {
  return {
    operation: o.operation,
    opType: o.opType,
    machineGroupId: o.machineGroupId,
    machineCode: o.machineCode,
    outsourceVendorCode: o.outsourceVendorCode,
    outsourceCost: o.outsourceCost,
    cycleTimeMin: o.cycleTimeMin,
    program: o.program,
    toolNo: o.toolNo,
    toolDetails: o.toolDetails,
  } satisfies Partial<JcOpEditValues>;
}

const NEW_OP_NAME = { process: 'Operation', qc: 'QC operation', outsource: 'Outsource operation' };

function Chip({
  k,
  v,
  tone = '',
}: {
  k: string;
  v: number | undefined;
  tone?: string;
}): React.JSX.Element {
  return (
    <span className="jc-pop-chip">
      {k}
      <b className={v ? tone : 'jc-ops-q0'}>{v ?? '—'}</b>
    </span>
  );
}

export function JcEditOpPopup({
  op,
  before,
  enriched: en,
  flow,
  logs,
  pickers,
  isPinnedFinalQc,
  isFirst,
  isLast,
  onChange,
  onMachineChange,
  onGroupChange,
  onOutsourceBalance,
  onStep,
  onSave,
  onClose,
}: {
  op: JcOpEditValues;
  /** The op as it was when the pop-up opened on it. */
  before: JcOpEditValues;
  enriched: JcOpEnriched | undefined;
  flow: OpFlowRow | undefined;
  /** Latest first, already cut to 3. */
  logs: OpLog[];
  pickers: JcOpPickers;
  isPinnedFinalQc: boolean;
  isFirst: boolean;
  isLast: boolean;
  onChange: (patch: Partial<JcOpEditValues>) => void;
  onMachineChange: (code: string) => void;
  onGroupChange: (groupId: string | null) => void;
  onOutsourceBalance: () => void;
  onStep: (dir: -1 | 1) => void;
  /** The page's Save (Ctrl+S). */
  onSave: () => void;
  onClose: () => void;
}): React.JSX.Element {
  // ADR-234 — Outsource Available also raises a PR: this page's JC Edit (the
  // route's gate) AND Purchase Request Entry.
  const { data: eff } = useMyAccess();
  const canOutsourceBalance = effectiveFormPerms(eff, 'pr_create').entry;
  const [undos, setUndos] = useState(0);
  const prevRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  // The page's own Ctrl+S (useSaveShortcut) stands down while any pop-up is
  // open. This one holds only page state, so the key saves the page from here.
  // Captured and stopped, so the page's listener can never run a second save.
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== 's') return;
      e.preventDefault();
      e.stopPropagation();
      // "Are you sure you want to exit?" is on top: that question comes first.
      if (e.repeat || document.querySelector('[role="alertdialog"]')) return;
      onSaveRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);

  // At the first / last op the button just pressed goes off; keep the focus in
  // the pop-up by moving it to the other one.
  useEffect(() => {
    const [prev, next] = [prevRef.current, nextRef.current];
    if (prev?.disabled && document.activeElement === prev) next?.focus();
    else if (next?.disabled && document.activeElement === next) prev?.focus();
  }, [op.rowKey]);

  const isQc = op.opType === 'qc';
  const isOut = op.opType === 'outsource';
  const hasOsp = flow?.hasOsp ?? isOut;
  const key = op.id ?? op.rowKey;
  const machine = pickers.machines.find((m) => m.code === op.machineCode);
  const vendor = pickers.vendorOptions.find((v) => v.code === op.outsourceVendorCode);
  const undo = editableOf(before);
  const changed = JSON.stringify(undo) !== JSON.stringify(editableOf(op));
  const pinnedTitle = isPinnedFinalQc ? PINNED_FINAL_QC_REASON : undefined;

  return (
    <Modal
      size="md"
      maxWidth="900px"
      confirmExit={false}
      onClose={onClose}
      title={
        <span className="jc-edit-pop-title">
          <span className={cx('mono jc-ops-opn', opKindClass(op))}>
            {op.opSeq == null ? 'New op' : `Op ${fmtOpSrNo(op.opSeq)}`}
          </span>
          <b title={op.operation || undefined}>{op.operation || NEW_OP_NAME[op.opType]}</b>
          <JcEditOpStatus op={op} enriched={en} />
        </span>
      }
      headerActions={
        <>
          <button
            ref={prevRef}
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={isFirst}
            onClick={() => onStep(-1)}
          >
            ‹ Previous op
          </button>
          <button
            ref={nextRef}
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={isLast}
            onClick={() => onStep(1)}
          >
            Next op ›
          </button>
        </>
      }
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={!changed}
            onClick={() => {
              onChange(undo);
              setUndos((n) => n + 1);
              doneRef.current?.focus();
            }}
          >
            Undo changes
          </button>
          <button ref={doneRef} type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      {/* Keyed on the op and each Undo: a picker keeps its own text, so only a
          fresh one is sure to show the op's value. */}
      <div key={`${op.rowKey}-${undos}`} className="jc-edit">
        <div className="jc-edit-form">
          {/* A QC step's name comes from the QC Process master; an in-house or
              outsource operation name is free text (no master for it). */}
          <FormField
            label={isQc ? 'QC Process' : 'Operation'}
            required
            htmlFor={isQc ? `jc-edit-qcproc-${key}` : `jc-edit-opname-${key}`}
            help={pinnedTitle}
            className="jc-edit-w2"
          >
            {isPinnedFinalQc ? (
              <input
                id={`jc-edit-qcproc-${key}`}
                className="innovic-input"
                readOnly
                value={op.operation}
                title={pinnedTitle}
              />
            ) : isQc ? (
              <QcProcessPicker
                id={`jc-edit-qcproc-${key}`}
                value={op.operation}
                onChange={(code) => onChange({ operation: code })}
              />
            ) : (
              <input
                id={`jc-edit-opname-${key}`}
                className="innovic-input"
                value={op.operation}
                placeholder="Operation name ★"
                onChange={(e) => onChange({ operation: e.target.value })}
              />
            )}
          </FormField>
          {!isQc && !isOut ? (
            // Display-only: narrows the machine list; never saved.
            <FormField label="Group" htmlFor={`jc-edit-mgrp-${key}`}>
              <MachineGroupPicker
                id={`jc-edit-mgrp-${key}`}
                valueId={op.machineGroupId}
                valueText={
                  op.machineGroupId
                    ? (pickers.machineGroupCodeById.get(op.machineGroupId) ?? null)
                    : null
                }
                onChange={onGroupChange}
              />
            </FormField>
          ) : null}
          {isOut ? (
            <FormField
              label="Vendor"
              required
              htmlFor={`jc-edit-vend-${key}`}
              className="jc-edit-w2"
            >
              <SearchableSelect
                id={`jc-edit-vend-${key}`}
                value={vendor?.id ?? null}
                onChange={(id) =>
                  onChange({
                    outsourceVendorCode: id
                      ? (pickers.vendorOptions.find((v) => v.id === id)?.code ?? '')
                      : '',
                  })
                }
                onSearch={pickers.onVendorSearch}
                loading={pickers.vendorsLoading}
                options={pickers.vendorOptions}
                placeholder="🔍 Vendor"
                valueLabel={
                  op.outsourceVendorCode
                    ? codeAndName(op.outsourceVendorCode, vendor?.name)
                    : undefined
                }
                selectedLabel={(v) => (v.code ? codeAndName(v.code, v.name) : v.name)}
              />
            </FormField>
          ) : null}
          {!isQc && !isOut ? (
            <FormField
              label="Machine"
              required
              htmlFor={`jc-edit-mach-${key}`}
              className="jc-edit-w2"
            >
              <SearchableSelect
                id={`jc-edit-mach-${key}`}
                value={machine?.id ?? null}
                onChange={(id) =>
                  onMachineChange(id ? (pickers.machines.find((m) => m.id === id)?.code ?? '') : '')
                }
                onSearch={pickers.onMachineSearch}
                options={
                  op.machineGroupId
                    ? pickers.machineOptions.filter((m) => m.machineGroupId === op.machineGroupId)
                    : pickers.machineOptions
                }
                placeholder={op.machineGroupId ? '🔍 Machine in group ★' : '🔍 Machine ★'}
                valueLabel={op.machineCode ? codeAndName(op.machineCode, machine?.name) : undefined}
                selectedLabel={(m) => (m.code ? codeAndName(m.code, m.name) : m.name)}
              />
            </FormField>
          ) : null}
          <FormField label="Cycle Time (min)" htmlFor={`jc-edit-cycle-${key}`}>
            {/* `readOnly`, not `disabled`, which would half-fade the value. */}
            <input
              id={`jc-edit-cycle-${key}`}
              type="number"
              min={0}
              step="0.01"
              className="innovic-input jc-edit-in-num"
              value={op.cycleTimeMin || ''}
              readOnly={isPinnedFinalQc}
              title={pinnedTitle}
              onChange={(e) => onChange({ cycleTimeMin: Number(e.target.value) })}
            />
          </FormField>
          {isOut && op.outsourceCost !== null ? (
            <FormField label="Cost/pc (₹)" htmlFor={`jc-edit-cost-${key}`}>
              <input
                id={`jc-edit-cost-${key}`}
                type="number"
                min={0}
                step="0.01"
                className="innovic-input jc-edit-in-money"
                value={op.outsourceCost || ''}
                placeholder="₹ Cost/pc"
                onChange={(e) => onChange({ outsourceCost: Number(e.target.value) })}
              />
            </FormField>
          ) : null}
          {!isQc ? (
            <>
              <FormField label="Program" htmlFor={`jc-edit-program-${key}`}>
                <input
                  id={`jc-edit-program-${key}`}
                  className="innovic-input"
                  value={op.program}
                  placeholder="CNC program"
                  onChange={(e) => onChange({ program: e.target.value })}
                />
              </FormField>
              <FormField label="Tool No." htmlFor={`jc-edit-toolno-${key}`}>
                <input
                  id={`jc-edit-toolno-${key}`}
                  className="innovic-input"
                  value={op.toolNo}
                  placeholder="Tool no."
                  maxLength={120}
                  onChange={(e) => onChange({ toolNo: e.target.value })}
                />
              </FormField>
              <FormField
                label="Tool details"
                htmlFor={`jc-edit-tooldet-${key}`}
                className="jc-edit-w2"
              >
                <input
                  id={`jc-edit-tooldet-${key}`}
                  className="innovic-input"
                  value={op.toolDetails}
                  placeholder="Tool details"
                  onChange={(e) => onChange({ toolDetails: e.target.value })}
                />
              </FormField>
              <div className="form-grp">
                <span className="form-label">Outsource</span>
                {canOutsourceBalance && op.hasStarted && !isOut && op.available > 0 && op.id ? (
                  <button
                    type="button"
                    className="btn btn-sm jc-edit-bal"
                    title={`Outsource the ${op.available} pcs available on this operation`}
                    onClick={onOutsourceBalance}
                  >
                    🏭 Outsource Available
                  </button>
                ) : (
                  <label
                    className={cx('jc-edit-osp', isOut && 'is-on', op.hasStarted && 'is-locked')}
                    title={
                      op.hasStarted ? 'Operation started — locked' : 'Outsource this operation'
                    }
                  >
                    <input
                      type="checkbox"
                      checked={isOut}
                      disabled={op.hasStarted}
                      onChange={(e) =>
                        onChange({ opType: e.target.checked ? 'outsource' : 'process' })
                      }
                    />
                    {op.hasStarted ? 'Outsource 🔒' : 'Outsource'}
                  </label>
                )}
              </div>
            </>
          ) : null}
        </div>

        <div className="jc-pop-chips">
          {!isQc && op.qcRequired ? <span className="badge b-green">QC Required</span> : null}
          <Chip k="Input" v={flow?.inputQty} />
          <Chip k="Done" v={flow?.doneQty} />
          <Chip k="Accepted" v={flow?.acceptedQty} tone="jc-ops-q-good" />
          <Chip k="Deviated (NC)" v={flow?.deviatedQty} tone="jc-ops-q-warn" />
          <Chip k="Reworked" v={flow?.reworkedQty} tone="jc-ops-q-rw" />
          <Chip k="Rejected" v={flow?.rejectedFinalQty} tone="jc-ops-q-bad" />
          <Chip k="Pending" v={flow?.pendingQty} tone="jc-ops-q-warn" />
          <Chip k="QC Pending" v={en?.qcPending} tone="jc-ops-q-warn" />
          <Chip k="Sent to Vendor" v={hasOsp ? flow?.sentToVendorQty : undefined} />
          <Chip k="Received" v={hasOsp ? flow?.vendorReceivedQty : undefined} />
          <Chip k="Returned to Vendor" v={hasOsp ? flow?.returnedToVendorQty : undefined} />
          <Chip k="Re-received" v={hasOsp ? flow?.reReceivedQty : undefined} />
          <Chip k="At Vendor" v={hasOsp ? flow?.atVendorQty : undefined} />
          {hasOsp ? <Chip k="Back from Vendor" v={flow?.inQcQty} /> : null}
          <span className="jc-pop-chip" title={flow ? checkText(flow) : undefined}>
            Check
            {!flow ? (
              <b className="jc-ops-q0">—</b>
            ) : flow.unaccountedQty === 0 ? (
              <b className="jc-ops-q-good">✓</b>
            ) : (
              <b className="jc-ops-q-bad">⚠ {flow.unaccountedQty}</b>
            )}
          </span>
        </div>

        <div className="jc-ops-logs">
          <span className="jc-ops-lk">Recent Logs</span>
          {logs.length === 0 ? (
            <span className="text3">No entries</span>
          ) : (
            logs.map((l) => (
              <span key={l.id} title={l.remarks ?? undefined}>
                <span className="mono text3">{fmtDate(l.logDate)}</span> · {SHIFT_LABELS[l.shift]} ·{' '}
                <b className="jc-ops-good">+{l.qty}</b>
                <LogRemark log={l} /> · {l.operatorName ?? ''}
              </span>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
