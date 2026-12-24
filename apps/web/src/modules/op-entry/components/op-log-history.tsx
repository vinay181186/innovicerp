// Op-log history — CARD layout (no horizontal scroll). One card per log entry
// so it fits the narrow Recent-log sidebar; the old .innovic-table version ran
// 10 columns wide and scrolled sideways.
//
// Date and time are editable in place (ADR-127). Nothing else is: qty, reject,
// machine and operator are frozen by a DB trigger, not merely by this UI.
//
// Under ADR-130 an operator's edit does not take effect on save — it becomes a
// request and the row keeps showing its ORIGINAL date/time with a ⏳ marker
// until a manager decides. A manager/admin editing here still applies
// immediately (they are the approver), and can decide a pending request from
// this card without walking to Settings → Approvals.
//
// ADR-197 — each card names the operator on the floor AND the logged-in user
// who typed the entry (Created By). A reversal (an opposite entry added by
// Reverse on the Operation Log; negative qty / reject) reads "Reversal" with
// its reason instead of the plain type label.

import { Icon } from '@/ui/core';
import { SHIFT_LABELS, type OpLog, type OpLogTimeChangeRequest } from '@innovic/shared';
import { Check, Clock, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { fmtClock, fmtDate, fmtDateAndTime, fmtDateTime, todayIst } from '@/lib/date';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { useDecideOpLogTimeChange, useOpLogTimeChangeRequests, useUpdateOpLogTiming } from '../api';
import { useToast } from '@/ui/feedback';

/** GET /op-entry/op-log rows carry three fields the shared OpLog type does not
 *  declare yet (ADR-197). Optional so a plain OpLog[] still fits. */
type OpLogRow = OpLog & {
  createdByName?: string | null;
  reversalOfId?: string | null;
  reversalReason?: string | null;
};

function isReversal(l: OpLogRow): boolean {
  return Boolean(l.reversalOfId) || l.qty < 0 || l.rejectQty < 0;
}

interface Props {
  logs: OpLogRow[];
  isLoading: boolean;
  /** Scopes the pending-change lookup to this operation. Omit and no ⏳
   *  markers are fetched — the cards still edit normally. */
  jcOpId?: string;
}

const TYPE_LABEL: Record<OpLog['logType'], string> = {
  start: 'Start',
  complete: 'Completed',
  qc: 'QC Inspection',
};

// Card type-badge palette — tokens only (no hard-coded hex).
const TYPE_STYLE: Record<OpLog['logType'], { bg: string; fg: string }> = {
  start: { bg: 'var(--amber3)', fg: 'var(--amber)' },
  complete: { bg: 'var(--green3)', fg: 'var(--green)' },
  qc: { bg: 'var(--bg4)', fg: 'var(--cyan)' },
};

const hhmm = (t: string | null): string => (t ? t.slice(0, 5) : '');

function whenLabel(date: string, time: string | null): string {
  return fmtDateAndTime(date, time);
}

export function OpLogHistory({ logs, isLoading, jcOpId }: Props): React.JSX.Element {
  // ADR-232 (owner D7): rights follow the page the entry belongs to. A QC
  // entry is the QC Call Register's (qc_submit); a production entry is Op
  // Entry's (op_entry). Correcting the date/time needs that page's Edit right;
  // deciding someone else's correction needs its Approve right.
  const { data: eff } = useMyAccess();
  const qcPerms = effectiveFormPerms(eff, 'qc_submit');
  const prodPerms = effectiveFormPerms(eff, 'op_entry');
  const permsFor = (l: OpLog): typeof qcPerms => (l.logType === 'qc' ? qcPerms : prodPerms);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftDate, setDraftDate] = useState('');
  const [draftTime, setDraftTime] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const toast = useToast();
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const retime = useUpdateOpLogTiming();
  const decide = useDecideOpLogTimeChange();
  const pending = useOpLogTimeChangeRequests(
    { status: 'pending', ...(jcOpId ? { jcOpId } : {}), limit: 200 },
    { enabled: Boolean(jcOpId) },
  );
  const pendingByLog = new Map<string, OpLogTimeChangeRequest>(
    (pending.data ?? []).map((r) => [r.opLogId, r]),
  );

  function beginEdit(l: OpLog): void {
    setEditingId(l.id);
    setDraftDate(l.logDate);
    setDraftTime(hhmm(l.startTime));
    setReason('');
    setNotice(null);
  }

  function save(id: string): void {
    // The fourth date box in this module, and the one that corrects the other
    // three. A retime can push a row into the future exactly as an original
    // entry can, so it is bounded the same way. The server refuses it too
    // (assertNotFutureDate in op-entry/service.ts) -- this is the early word.
    if (draftDate > todayIst()) {
      setNotice('Log Date cannot be in the future.');
      return;
    }
    retime.mutate(
      { id, logDate: draftDate, logTime: draftTime || null, ...(reason ? { reason } : {}) },
      {
        onSuccess: (res) => {
          setEditingId(null);
          setNotice(null);
          toast.ok(
            res.applied
              ? 'Log Date and time saved'
              : `Sent for approval — the entry still shows ${whenLabel(
                  res.opLog.logDate,
                  res.opLog.startTime,
                )} until a manager approves it.`,
          );
        },
      },
    );
  }

  const busy = retime.isPending || decide.isPending;

  return (
    <div
      className="panel-body"
      style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-2)' }}
    >
      {notice ? (
        <div
          style={{
            background: 'var(--bg3)',
            border: '1px solid var(--amber)',
            borderRadius: 'var(--radius)',
            padding: '6px 10px',
            fontSize: 'var(--fs-xs)',
            color: 'var(--amber2)',
          }}
        >
          ⏳ {notice}
        </div>
      ) : null}

      {isLoading ? (
        <div className="empty-state">
          <Loader2 className="mr-2 inline h-4 w-4 animate-spin" />
          Loading log…
        </div>
      ) : logs.length === 0 ? (
        <div className="empty-state">No log entries yet.</div>
      ) : (
        logs.map((l) => {
          const editing = editingId === l.id;
          const req = pendingByLog.get(l.id) ?? null;
          const reversal = isReversal(l);
          const canApprove = permsFor(l).approve;
          const canEdit = permsFor(l).edit;
          const ts = reversal ? { bg: 'var(--red3)', fg: 'var(--red2)' } : TYPE_STYLE[l.logType];
          return (
            <div
              key={l.id}
              style={{
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius2)',
                background: 'var(--bg2)',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {/* Header: type badge + when (left) · qty/reject + row action (right) */}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  gap: 'var(--sp-2)',
                  flexWrap: 'wrap',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                    minWidth: 0,
                  }}
                >
                  <span
                    style={{
                      background: ts.bg,
                      color: ts.fg,
                      fontSize: 'var(--fs-xs)',
                      fontWeight: 700,
                      padding: '2px 7px',
                      borderRadius: 999,
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {reversal ? 'Cancellation' : TYPE_LABEL[l.logType]}
                  </span>
                  {editing ? (
                    <div style={{ display: 'flex', gap: 'var(--sp-1)', flexWrap: 'wrap' }}>
                      <input
                        className="innovic-input"
                        type="date"
                        aria-label="Entry date"
                        max={todayIst()}
                        value={draftDate}
                        onChange={(e) => setDraftDate(e.target.value)}
                        style={{
                          fontSize: 'var(--fs-xs)',
                          padding: 'var(--sp-0) var(--sp-1)',
                          width: 130,
                        }}
                      />
                      <input
                        className="innovic-input"
                        type="time"
                        aria-label="Entry time"
                        value={draftTime}
                        onChange={(e) => setDraftTime(e.target.value)}
                        style={{
                          fontSize: 'var(--fs-xs)',
                          padding: 'var(--sp-0) var(--sp-1)',
                          width: 100,
                        }}
                      />
                    </div>
                  ) : (
                    <span className="mono" style={{ fontSize: 'var(--fs-sm)', fontWeight: 600 }}>
                      {fmtDate(l.logDate)}
                      {fmtClock(l.startTime) ? ` · ${fmtClock(l.startTime)}` : ''}
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-2)' }}>
                  <span
                    className="mono"
                    style={{
                      fontSize: 'var(--fs-sm)',
                      color: l.qty < 0 ? 'var(--red2)' : undefined,
                    }}
                    title="Completed / Deviated"
                  >
                    {l.qty}
                    {l.rejectQty ? (
                      <span style={{ color: 'var(--red2)' }}> · Deviated {l.rejectQty}</span>
                    ) : null}
                  </span>
                  {/* Row action — edit / approve / reject. Logic preserved from
                      the table version. */}
                  {editing ? null : req && canApprove ? (
                    rejectingId === req.id ? null : (
                      <span style={{ display: 'inline-flex', gap: 'var(--sp-1)' }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          disabled={busy}
                          title={`Approve change to ${whenLabel(
                            req.requestedLogDate,
                            req.requestedStartTime,
                          )}`}
                          onClick={() => decide.mutate({ id: req.id, decision: 'approve' })}
                        >
                          {decide.isPending ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Check className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={busy}
                          title="Reject change"
                          onClick={() => {
                            setRejectingId(req.id);
                            setRejectReason('');
                          }}
                        >
                          <Icon name="x" className="h-3 w-3" />
                        </button>
                      </span>
                    )
                  ) : req ? (
                    <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
                      awaiting approval
                    </span>
                  ) : canEdit ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => beginEdit(l)}
                      title="Edit date/time (qty cannot be changed)"
                    >
                      <Icon name="pencil" className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
              </div>

              {/* Meta: machine (planned · actual, ADR-164) · operator · shift.
                  `machineCode` is the machine this entry's qty was STAMPED
                  with — the actual; `plannedMachineCode` is the op's jc_ops
                  machine. A QC entry carries neither and keeps the bare dash. */}
              <div
                className="text3"
                style={{
                  fontSize: 'var(--fs-xs)',
                  display: 'flex',
                  gap: 6,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                }}
              >
                {(() => {
                  const actual = l.machineCode ?? l.machineCodeText ?? null;
                  const planned = l.plannedMachineCode ?? null;
                  if (!actual && !planned) return <span className="mono">—</span>;
                  const differs =
                    !!actual &&
                    !!planned &&
                    actual.trim().toLowerCase() !== planned.trim().toLowerCase();
                  return (
                    <span style={{ whiteSpace: 'nowrap' }}>
                      Planned <b className="mono">{planned ?? '—'}</b> · Actual{' '}
                      <b className="mono" style={{ color: differs ? 'var(--amber)' : undefined }}>
                        {actual ?? '—'}
                      </b>
                    </span>
                  );
                })()}
                <span>·</span>
                <span>
                  Operator: <span style={{ color: 'var(--text2)' }}>{l.operatorName ?? '—'}</span>
                </span>
                {l.createdByName ? (
                  <>
                    <span>·</span>
                    <span>
                      Created By: <span style={{ color: 'var(--text2)' }}>{l.createdByName}</span>
                    </span>
                  </>
                ) : null}
                <span>·</span>
                <span>{SHIFT_LABELS[l.shift]}</span>
              </div>

              {reversal && l.reversalReason ? (
                <div
                  style={{
                    fontSize: 'var(--fs-xs)',
                    color: 'var(--red2)',
                    wordBreak: 'break-word',
                  }}
                >
                  Reason: {l.reversalReason}
                </div>
              ) : null}

              {/* Remarks + retimed marker (display only, not while editing) */}
              {!editing && (l.remarks || l.timingEditedAt) ? (
                <div
                  className="text3"
                  style={{
                    fontSize: 'var(--fs-xs)',
                    whiteSpace: 'normal',
                    wordBreak: 'break-word',
                  }}
                >
                  {l.remarks ?? ''}
                  {l.timingEditedAt ? (
                    <span
                      className="text3"
                      style={{ fontSize: 'var(--fs-xs)', marginLeft: 'var(--sp-1)' }}
                      title={`Date/time corrected on ${fmtDateTime(l.timingEditedAt)}. Qty unchanged.`}
                    >
                      (retimed)
                    </span>
                  ) : null}
                </div>
              ) : null}

              {/* Pending-change line */}
              {!editing && req ? (
                <div
                  style={{
                    fontSize: 'var(--fs-xs)',
                    color: 'var(--amber2)',
                    wordBreak: 'break-word',
                  }}
                  title={req.reason ?? ''}
                >
                  <Clock className="mr-1 inline h-3 w-3" />
                  change pending →{' '}
                  <span className="mono">
                    {whenLabel(req.requestedLogDate, req.requestedStartTime)}
                  </span>
                  {req.requestedByName ? ` · asked by ${req.requestedByName}` : ''}
                </div>
              ) : null}

              {/* Edit panel: reason + save / cancel */}
              {editing ? (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    className="innovic-input"
                    type="text"
                    aria-label="Reason for the change"
                    placeholder={canApprove ? 'Reason (optional)' : 'Why? (shown to approver)'}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    style={{
                      fontSize: 'var(--fs-xs)',
                      padding: '2px 6px',
                      flex: '1 1 160px',
                      minWidth: 120,
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => save(l.id)}
                    disabled={busy || !draftDate}
                    title={
                      !draftDate
                        ? 'Pick the Log Date first'
                        : canApprove
                          ? 'Save date/time'
                          : 'Send for approval'
                    }
                  >
                    {retime.isPending ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Check className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setEditingId(null)}
                    disabled={busy}
                    title="Cancel"
                  >
                    <Icon name="x" className="h-3 w-3" />
                  </button>
                </div>
              ) : null}

              {/* Reject panel: reason + reject / cancel (manager rejecting a request) */}
              {!editing && req && canApprove && rejectingId === req.id ? (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  <input
                    className="innovic-input"
                    type="text"
                    aria-label="Reason for rejecting"
                    placeholder="Reason (required)"
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    style={{
                      fontSize: 'var(--fs-xs)',
                      padding: '2px 6px',
                      flex: '1 1 140px',
                      minWidth: 120,
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busy || !rejectReason.trim()}
                    title={!rejectReason.trim() ? 'Type the reason first' : undefined}
                    onClick={() =>
                      decide.mutate(
                        { id: req.id, decision: 'reject', decisionReason: rejectReason.trim() },
                        {
                          onSuccess: () => {
                            setRejectingId(null);
                            setRejectReason('');
                          },
                        },
                      )
                    }
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => setRejectingId(null)}
                  >
                    <Icon name="x" className="h-3 w-3" />
                  </button>
                </div>
              ) : null}
            </div>
          );
        })
      )}

      {retime.isError || decide.isError ? (
        <div style={{ color: 'var(--red2)', fontSize: 'var(--fs-xs)', padding: '6px 4px' }}>
          {(retime.error ?? decide.error)?.message}
        </div>
      ) : null}
    </div>
  );
}
