// THE in-process QC entry form — one job-card operation, accept / reject, QC
// By, remarks and an optional report, posted to POST /op-entry/qc-log via
// op-entry's useSubmitQcLog.
//
// This is the form the QC Call Register used to draw inline inside an expanded
// pending row (routes/index.tsx PendingCall). It now opens as a popup over the
// register (qc-call-inspect-modal.tsx), the same way the Incoming QC page's
// "🔬 Inspect" does (incoming-qc/components/incoming-qc-inspect-form.tsx +
// -modal.tsx). Everything about the entry — state, defaults, validation
// messages, the POST body and the session-user link — lives HERE and nowhere
// else. Moved, not changed: the labels, placeholders, classes and messages are
// the ones the inline form always had.
//
// Two layers on purpose, mirroring the incoming form: `useQcCallInspect` holds
// the state and the submit; `QcCallInspectFormView` draws it; the composed
// `QcCallInspectForm` is what the popup mounts. `onDirtyChange` reports whether
// anything has been typed or attached since the form opened, so a stray ESC or
// click outside can ask before throwing that away.

import {
  SHIFTS,
  SHIFT_LABELS,
  type Shift,
  type SubmitQcLogInput,
  type QcHistoryPendingRow,
  type QcHold,
  qcInspectableQty,
  shortName,
} from '@innovic/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { QcReportAttach } from '@/components/shared/qc-report-attach';
import { SearchableSelect } from '@/ui/forms';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { todayIst } from '@/lib/date';
import { useSession } from '@/lib/session';
import { useSaveKey } from '@/lib/use-save-key';
import { useSubmitQcLog } from '@/modules/op-entry/api';
import { QcReportLaterNote } from '@/modules/op-entry/components/qc-report-later-note';
import {
  QcReportRequiredNote,
  reportMissingReason,
  useQcReportRule,
} from '@/modules/qc-processes/use-qc-report-rule';
import { qcHistoryKeys } from '@/modules/qc-history/api';
import { usePlaceQcOpHold } from '@/modules/qc-holds/api';
import {
  QcHoldLineNote,
  QcHoldQtyField,
  QcHoldReasonField,
} from '@/modules/qc-holds/components/qc-hold-fields';
import {
  ALL_ON_QC_HOLD,
  HOLD_ONLY_KEEPS_NO_REMARKS,
  openQcHolds,
  overQcLimitText,
} from '@/modules/qc-holds/lib/qc-hold-rules';
import { useQcUserOptions } from '@/modules/qc-users/api';
import { NO_SERVER_SEARCH, qcSelectedLabel, toQcSearchOptions } from '@/modules/qc-users/options';
import { tpiKeys } from '@/modules/tpi/api';
import { useToast } from '@/ui/feedback';

function todayIso(): string {
  return todayIst();
}

export interface QcCallInspectState {
  o: QcHistoryPendingRow;
  canEntry: boolean;
  /** True while any field differs from its opening value or a report is
   *  attached. */
  dirty: boolean;
  companyId: string | null;
  logDate: string;
  setLogDate: (v: string) => void;
  shift: Shift;
  setShift: (v: Shift) => void;
  accept: string;
  setAccept: (v: string) => void;
  reject: string;
  setReject: (v: string) => void;
  /** ADR-340 — the third decision: pieces kept back, with a reason. */
  hold: string;
  setHold: (v: string) => void;
  holdReason: string;
  setHoldReason: (v: string) => void;
  /** Open holds already on the operation, and what is left to inspect. */
  holds: readonly QcHold[];
  inspectable: number;
  inspector: string;
  inspectorId: string | null;
  pickInspector: (id: string | null) => void;
  qcOptions: ReturnType<typeof toQcSearchOptions>;
  qcOptionsLoading: boolean;
  remarks: string;
  setRemarks: (v: string) => void;
  qcReportName: string | null;
  setReport: (path: string | null, name: string | null) => void;
  err: string | null;
  submitting: boolean;
  doSubmit: () => Promise<void>;
}

/** The NC a QC submit raised (ADR-183) — handed to `onDone` so the register
 *  can name it and link to its disposition instead of closing silently. */
export interface RaisedNc {
  id: string;
  code: string;
}

/** State + submit for one pending job-card operation. */
export function useQcCallInspect(props: {
  o: QcHistoryPendingRow;
  /** After a successful submit — with the NC it raised, if any. */
  onDone: (raisedNc?: RaisedNc) => void;
}): QcCallInspectState {
  const { o, onDone } = props;
  // §20 (owner D11): one idempotency key per QC save — a re-click after a
  // timeout reuses it; a definite answer (success or refusal) spends it. A
  // different operation is a different save, so the key turns over with it.
  const saveKey = useSaveKey();
  useEffect(() => saveKey.rotate(), [saveKey, o.jcOpId]);
  const toast = useToast();
  const submitQc = useSubmitQcLog(saveKey);
  // ADR-340 — a hold-only save goes to its own endpoint, so it has its own key:
  // the server refuses one key on two addresses.
  const holdKey = useSaveKey();
  useEffect(() => holdKey.rotate(), [holdKey, o.jcOpId]);
  const placeHold = usePlaceQcOpHold(holdKey);
  // §20.1 — an instant in-flight latch: isPending only disables the button
  // after a re-render, so a fast double-click could send two requests.
  const inFlight = useRef(false);
  const queryClient = useQueryClient();
  const session = useSession().data;
  const companyId = session?.companyId ?? null;
  // Tier-driven, per department. Recording accept/reject qty is `entry` on
  // qc_submit (QC). op-entry's submitQcLog already refuses without it, but this
  // screen had no check at all — an L1 Viewer was handed the whole form and only
  // discovered the 403 on click. The session below still legitimately prefills
  // the inspector name; only the form is gated.
  const { data: eff } = useMyAccess();
  const canEntry = effectiveFormPerms(eff, 'qc_submit').entry;
  // The date the form OPENED with, captured once. `dirty` below compares
  // against this, not a fresh todayIso() — otherwise an untouched form left
  // open across midnight would start counting as "changed".
  const [openedOn] = useState(todayIso());
  const [logDate, setLogDate] = useState(openedOn);
  const [shift, setShift] = useState<Shift>('day');
  const [accept, setAccept] = useState('');
  const [reject, setReject] = useState('0');
  const [hold, setHold] = useState('0');
  const [holdReason, setHoldReason] = useState('');
  const holds = openQcHolds(o);
  const inspectable = qcInspectableQty(o.qcPending, holds);
  // Seeded with the signed-in person (the common case: the QC person on this
  // screen is the one inspecting). `inspectorId` is the Access Control user
  // behind that name once it is picked from the dropdown; the two are only ever
  // set together.
  const [inspector, setInspector] = useState(shortName(session?.fullName ?? session?.email ?? ''));
  const [inspectorId, setInspectorId] = useState<string | null>(null);
  // People for the "QC By" picker. Legacy L4164 filled this from db.operators
  // (status==='Active'), which named the wrong crowd: operators are shop-floor
  // machinists. It now comes from the QC people the user defines in Access
  // Control, so an inspection can be linked to the person who signed it.
  const qcUsers = useQcUserOptions();
  const qcOptions = useMemo(
    () => toQcSearchOptions(qcUsers.data?.options ?? []),
    [qcUsers.data?.options],
  );
  const [remarks, setRemarks] = useState('');
  const [qcReportPath, setQcReportPath] = useState<string | null>(null);
  const [qcReportName, setQcReportName] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // DIRTY = anything moved off its opening value. The opening values are the
  // defaults above: today's date, day shift, blank accept, reject 0, hold 0
  // with no reason, no picked QC user, no remarks, no report. The pre-filled QC By NAME is not counted
  // on its own — it was put there by the form, not the user — but picking
  // someone in the dropdown is.
  const dirty =
    logDate !== openedOn ||
    shift !== 'day' ||
    accept !== '' ||
    reject !== '0' ||
    hold !== '0' ||
    holdReason !== '' ||
    inspectorId !== null ||
    remarks !== '' ||
    qcReportPath !== null;

  function pickInspector(id: string | null): void {
    setInspectorId(id);
    const picked = qcOptions.find((u) => u.id === id);
    setInspector(picked ? qcSelectedLabel(picked) : '');
  }

  function setReport(path: string | null, name: string | null): void {
    setQcReportPath(path);
    setQcReportName(name);
  }

  /** ADR-340 — nothing accepted or deviated: not an inspection, so no QC date,
   *  inspector or report goes with it. */
  async function saveHoldOnly(holdQty: number, reason: string): Promise<void> {
    if (remarks.trim() || qcReportPath) {
      setErr(HOLD_ONLY_KEEPS_NO_REMARKS);
      return;
    }
    inFlight.current = true;
    try {
      await placeHold.mutateAsync({ jcOpId: o.jcOpId, holdQty, holdReason: reason });
      toast.ok('QC Hold saved');
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save the QC Hold. Try again.');
    } finally {
      inFlight.current = false;
    }
  }

  async function doSubmit(): Promise<void> {
    if (inFlight.current) return;
    setErr(null);
    if (inspectable <= 0) {
      setErr(ALL_ON_QC_HOLD);
      return;
    }
    const acc = Number(accept || '0');
    const rej = Number(reject || '0');
    const held = Number(hold || '0');
    if ([acc, rej, held].some((n) => !Number.isInteger(n) || n < 0)) {
      setErr('Accepted, Deviated and Hold Qty must be whole numbers, 0 or more.');
      return;
    }
    const total = acc + rej + held;
    if (total <= 0) {
      setErr('Enter the Accepted, Deviated and/or Hold Qty.');
      return;
    }
    if (total > inspectable) {
      setErr(overQcLimitText(total, o.qcPending, holds));
      return;
    }
    const reason = holdReason.trim();
    if (held > 0 && !reason) {
      setErr('Hold Reason is required.');
      return;
    }
    if (acc + rej === 0) {
      await saveHoldOnly(held, reason);
      return;
    }
    if (!inspector.trim()) {
      setErr('Inspected By is required.');
      return;
    }
    // Nobody touched the dropdown, so the field still holds the seeded name of
    // the signed-in person. Their own user id is on the session, so link the
    // entry to them — but only when they are genuinely on the QC list, because
    // that list, not this screen's permissions, is what "a QC person" means.
    const seededId = session && qcOptions.some((u) => u.id === session.id) ? session.id : null;
    const qcUserId = inspectorId ?? seededId;
    const input: SubmitQcLogInput = {
      jcOpId: o.jcOpId,
      qty: acc,
      rejectQty: rej,
      logDate,
      shift,
      // The name stays the snapshot of who signed off on the day; the id below
      // is the extra link, sent only when there is a real user behind it.
      operatorName: inspector.trim(),
      ...(qcUserId ? { qcUserId } : {}),
      ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
      ...(qcReportPath ? { qcReportPath, qcReportName } : {}),
      ...(held > 0 ? { holdQty: held, holdReason: reason } : {}),
    };
    inFlight.current = true;
    try {
      const saved = await submitQc.mutateAsync(input);
      toast.ok('QC Inspection saved');
      // useSubmitQcLog refreshes op-entry's own views but not this register's
      // feed, so the row used to linger in Pending until the 60 s poll. Refresh
      // the register (and the TPI tab, which reads the same operations) now,
      // so the row leaves the list the moment the popup closes.
      void queryClient.invalidateQueries({ queryKey: qcHistoryKeys.all });
      void queryClient.invalidateQueries({ queryKey: tpiKeys.all });
      // A reject raises an NC: pass it up so the register names it and links
      // straight to its disposition (ADR-190) — the popup itself closes, as the
      // row may leave the pending feed on this very refetch.
      const nc = saved.ncs[0];
      onDone(nc ? { id: nc.id, code: nc.code } : undefined);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save QC Inspection. Try again.');
    } finally {
      inFlight.current = false;
    }
  }

  return {
    o,
    canEntry,
    dirty,
    companyId,
    logDate,
    setLogDate,
    shift,
    setShift,
    accept,
    setAccept,
    reject,
    setReject,
    hold,
    setHold,
    holdReason,
    setHoldReason,
    holds,
    inspectable,
    inspector,
    inspectorId,
    pickInspector,
    qcOptions,
    qcOptionsLoading: qcUsers.isFetching,
    remarks,
    setRemarks,
    qcReportName,
    setReport,
    err,
    submitting: submitQc.isPending || placeHold.isPending,
    doSubmit,
  };
}

/** Hook + view in one, for the popup. Draws nothing without qc_submit `entry`. */
export function QcCallInspectForm(props: {
  o: QcHistoryPendingRow;
  /** The form's own Cancel button. */
  onCancel: () => void;
  /** After a successful submit — with the NC it raised, if any. */
  onDone: (raisedNc?: RaisedNc) => void;
  /** Optional — only the popup listens. */
  onDirtyChange?: (dirty: boolean) => void;
}): React.JSX.Element | null {
  const { o, onCancel, onDone, onDirtyChange } = props;
  // D4a (owner rule 2026-10-31): a middle-stage entry saved without its
  // optional (Last Stage Only) report holds the popup on a note with the
  // upload-later link; Close then finishes as before.
  const rule = useQcReportRule(o.operation, 1, o.isLastOp);
  const [later, setLater] = useState<{ nc: RaisedNc | undefined } | null>(null);
  const form = useQcCallInspect({
    o,
    onDone: (nc) => {
      // `form` is this render's state — the values the user submitted.
      if (rule.optionalHere && Number(form.accept || '0') > 0 && form.qcReportName === null)
        setLater({ nc });
      else onDone(nc);
    },
  });
  // Saved: nothing left to lose while the note shows.
  const dirty = form.dirty && !later;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  if (!form.canEntry) return null;
  if (later)
    return (
      <QcReportLaterNote
        jobCardId={o.jobCardId}
        reportName={rule.reportName ?? 'QC'}
        onDone={() => onDone(later.nc)}
      />
    );
  return <QcCallInspectFormView form={form} onCancel={onCancel} />;
}

/** The markup. Same classes, labels and messages as the inline register form
 *  has always had — this IS that form, moved. */
export function QcCallInspectFormView(props: {
  form: QcCallInspectState;
  onCancel: () => void;
}): React.JSX.Element {
  const { form, onCancel } = props;
  const { o, inspectable } = form;
  // ADR-340 — every waiting piece is held: nothing to enter until a release.
  const allHeld = inspectable <= 0;
  // ADR-252 — this QC step's report may be compulsory.
  const qcReportRule = useQcReportRule(o.operation, Number(form.accept || '0'), o.isLastOp);
  const hasReport = form.qcReportName !== null;
  const qcReportMissing = reportMissingReason(qcReportRule, hasReport);

  return (
    <div style={{ padding: '14px 16px', borderTop: '2px solid var(--green)' }}>
      {/* The popup header above already names the JC, op and item. */}
      <QcHoldLineNote qcPending={o.qcPending} holds={form.holds} allHeld={allHeld} />
      {/* Three to a row: QC Date · Shift · Inspected By, then the three decisions. */}
      <div className="form-grid-3">
        <div className="form-grp">
          <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>
            QC Date
          </label>
          <input
            type="date"
            className="innovic-input"
            value={form.logDate}
            onChange={(e) => form.setLogDate(e.target.value)}
          />
        </div>
        <div className="form-grp">
          <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>
            Shift
          </label>
          <select
            className="innovic-select"
            value={form.shift}
            onChange={(e) => form.setShift(e.target.value as Shift)}
          >
            {SHIFTS.map((s) => (
              <option key={s} value={s}>
                {SHIFT_LABELS[s]}
              </option>
            ))}
          </select>
        </div>
        <div className="form-grp">
          <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>
            👤 Inspected By<span className="req">★</span>
          </label>
          {/* The whole QC list comes back in one small response, so the
              picker filters it in the browser and there is no ?search= to
              round-trip. */}
          <SearchableSelect
            value={form.inspectorId}
            onChange={form.pickInspector}
            options={form.qcOptions}
            onSearch={NO_SERVER_SEARCH}
            loading={form.qcOptionsLoading}
            valueLabel={form.inspector}
            selectedLabel={qcSelectedLabel}
            placeholder="🔍 Select QC person…"
            emptyText="No QC users — set them up in Access Control"
          />
        </div>
        <div className="form-grp">
          <label
            className="form-label"
            style={{ fontSize: 'var(--fs-xs)', color: 'var(--green2)' }}
          >
            ✅ Accepted (max {inspectable})
          </label>
          <input
            type="number"
            className="innovic-input"
            min={0}
            max={inspectable}
            disabled={allHeld}
            value={form.accept}
            onChange={(e) => form.setAccept(e.target.value)}
            placeholder="0"
            style={{
              fontSize: 18,
              fontWeight: 800,
              color: 'var(--green2)',
              border: '2px solid var(--green)',
              textAlign: 'center',
            }}
          />
        </div>
        <div className="form-grp">
          <label className="form-label" style={{ fontSize: 'var(--fs-xs)', color: 'var(--red2)' }}>
            ❌ Deviated
          </label>
          <input
            type="number"
            className="innovic-input"
            min={0}
            max={inspectable}
            disabled={allHeld}
            value={form.reject}
            onChange={(e) => form.setReject(e.target.value)}
            placeholder="0"
            style={{
              fontSize: 18,
              fontWeight: 800,
              color: 'var(--red2)',
              border: '2px solid var(--red)',
              textAlign: 'center',
            }}
          />
        </div>
        <QcHoldQtyField
          value={form.hold}
          onChange={form.setHold}
          max={inspectable}
          disabled={allHeld}
        />
        <QcHoldReasonField
          value={form.holdReason}
          onChange={form.setHoldReason}
          holding={!allHeld && Number(form.hold) > 0}
        />
        <div className="form-grp form-full">
          <label className="form-label" style={{ fontSize: 'var(--fs-xs)' }}>
            Remarks
          </label>
          <input
            className="innovic-input"
            value={form.remarks}
            onChange={(e) => form.setRemarks(e.target.value)}
            placeholder="Observations…"
          />
        </div>
        <div className="form-grp form-full">
          <QcReportRequiredNote rule={qcReportRule} hasReport={hasReport} />
          <QcReportAttach
            companyId={form.companyId}
            fileName={form.qcReportName}
            onUploaded={(path, name) => form.setReport(path, name)}
            onClear={() => form.setReport(null, null)}
          />
        </div>
      </div>
      {form.err ? (
        <div
          role="alert"
          style={{ color: 'var(--red2)', fontSize: 'var(--fs-sm)', marginTop: 'var(--sp-2)' }}
        >
          {form.err}
        </div>
      ) : null}
      <div
        style={{ display: 'flex', gap: 'var(--sp-2)', justifyContent: 'flex-end', marginTop: 10 }}
      >
        <button type="button" className="btn btn-ghost btn-sm" data-modal-exit onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={form.submitting || allHeld || qcReportMissing !== null}
          title={allHeld ? ALL_ON_QC_HOLD : (qcReportMissing ?? undefined)}
          onClick={() => void form.doSubmit()}
        >
          {form.submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}Submit Inspection
        </button>
      </div>
    </div>
  );
}
