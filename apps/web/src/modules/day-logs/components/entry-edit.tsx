// The two edits of a SAVED My Day Log entry, drawn inside its ▸ area (ADR-255):
//   EditWorkForm  — ⋯ "Edit Working on": the Working On box + Save / Cancel.
//                   A DIRECT save (PATCH /day-logs/entries/:id/work), no
//                   approval and no mark of any kind on the row. Save is off
//                   while the box is empty, or neither text nor files changed.
//   EditTimesForm — ⋯ "Edit times / SO": Start, Stop, SO / JWSO with Save /
//                   Cancel. A DIRECT save too (ADR-256, PATCH
//                   /day-logs/entries/:id) — no approval; a Super Admin sees
//                   every change on Team Day Logs. Working On is shown
//                   read-only; the current text is sent (the server ignores it
//                   there).
// Both carry the updatedAt the entry had when the edit opened (§20.4).

import type { DayLogEntry, DayLogOrder, UpdateDayLogEntryInput } from '@innovic/shared';
import { fmt12, fmtDuration, parseTime, updateDayLogEntryInputSchema } from '@innovic/shared';
import { useEffect, useRef, useState } from 'react';
import { useSaveKey } from '@/lib/use-save-key';
import { uploadDayLogFile, useUpdateDayLogEntry, useUpdateDayLogWork, type DayQuery } from '../api';
import { type PickedFile, uploadPicked, withPath } from '../lib/files';
import { errText } from '../lib/format';
import { useReportDayDirty } from './day-dirty';
import { spanMinutes } from '../lib/sheet';
import { OrderSelect } from './order-select';
import { TimeField } from './time-field';
import { RowError, WorkBox } from './work-line';
import { useToast } from '@/ui/feedback';

function Buttons({
  label,
  busyLabel,
  busy,
  off,
  offReason,
  onSave,
  onCancel,
  onStop,
}: {
  label: string;
  busyLabel: string;
  busy: boolean;
  off: boolean;
  /** Why Save is grey while `off`. */
  offReason?: string | undefined;
  onSave: () => void;
  onCancel: () => void;
  /** Set while files go up: Cancel is then Stop upload. */
  onStop?: (() => void) | undefined;
}): React.JSX.Element {
  return (
    <div className="dl-btns">
      <button
        type="button"
        className="btn btn-primary btn-sm"
        disabled={busy || off}
        title={off ? offReason : undefined}
        onClick={onSave}
      >
        {busy ? busyLabel : label}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        disabled={busy && !onStop}
        onClick={onStop ?? onCancel}
      >
        {onStop ? 'Stop upload' : 'Cancel'}
      </button>
    </div>
  );
}

export function EditWorkForm({
  e,
  q,
  onDone,
  onBusy,
}: {
  e: DayLogEntry;
  q: DayQuery;
  onDone: () => void;
  /** A save is running: the row must stay open until it settles. */
  onBusy: (busy: boolean) => void;
}): React.JSX.Element {
  const saveKey = useSaveKey();
  const save = useUpdateDayLogWork(q, saveKey);
  const toast = useToast();
  const [desc, setDesc] = useState(e.description);
  const [loadedAt] = useState(e.updatedAt);
  const [err, setErr] = useState<string | null>(null);
  // The files as they were when the edit opened, like updatedAt.
  const [loadedFiles] = useState(e.files ?? []);
  const [removed, setRemoved] = useState<string[]>([]);
  const [picked, setPicked] = useState<PickedFile[]>([]);
  const [sending, setSending] = useState(false);
  // Set in the click itself, before any redraw: a second click does nothing.
  const busy = useRef(false);
  const [upload, setUpload] = useState<AbortController | null>(null);
  // The table can still drop the row (a ▾ filter): the failure then shows as a toast.
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  const text = desc.trim();
  const changed = text !== e.description.trim() || picked.length > 0 || removed.length > 0;
  const off = !text || !changed;
  useReportDayDirty(`work-${e.id}`, changed);

  async function send(): Promise<void> {
    if (busy.current || off) return;
    busy.current = true;
    setSending(true);
    onBusy(true);
    setErr(null);
    try {
      const ctl = new AbortController();
      if (picked.length) setUpload(ctl);
      const addFiles = await uploadPicked(
        picked,
        (f) => uploadDayLogFile(f, ctl.signal),
        (key, path) => setPicked((ps) => withPath(ps, key, path)),
      );
      setUpload(null);
      await save.mutateAsync({
        id: e.id,
        description: text,
        ...(addFiles.length ? { addFiles } : {}),
        ...(removed.length ? { removeFileIds: removed } : {}),
        updatedAt: loadedAt,
      });
      toast.ok('Day Log entry saved');
      onDone();
    } catch (x) {
      setErr(errText(x));
      if (!onScreen.current) toast.error(`Day Log entry not saved. ${errText(x)}`);
    } finally {
      busy.current = false;
      setUpload(null);
      setSending(false);
      onBusy(false);
    }
  }

  return (
    <div>
      <span className="dl-xl">Working On</span>
      <WorkBox
        value={desc}
        onChange={setDesc}
        picked={picked}
        onPicked={setPicked}
        saved={loadedFiles.filter((f) => !removed.includes(f.id))}
        onRemoveSaved={(id) => setRemoved((ids) => [...ids, id])}
        disabled={sending}
      >
        <Buttons
          label="Save"
          busyLabel="Saving…"
          busy={sending}
          off={off}
          offReason={!text ? 'Type what you worked on first' : 'No changes to save'}
          onSave={() => void send()}
          onCancel={onDone}
          onStop={upload ? () => upload.abort() : undefined}
        />
      </WorkBox>
      {err ? <RowError text={err} /> : null}
    </div>
  );
}

export function EditTimesForm({
  e,
  q,
  nowMin,
  onSent,
  onCancel,
}: {
  e: DayLogEntry;
  q: DayQuery;
  nowMin: number | null;
  onSent: () => void;
  onCancel: () => void;
}): React.JSX.Element {
  const update = useUpdateDayLogEntry(q);
  const toast = useToast();
  const [start, setStart] = useState(fmt12(e.fromTime));
  const [stop, setStop] = useState(e.toTime ? fmt12(e.toTime) : '');
  const [order, setOrder] = useState<DayLogOrder | null>(e.order);
  const [loadedAt] = useState(e.updatedAt);
  const [err, setErr] = useState<string | null>(null);
  const busy = update.isPending;
  const mins = spanMinutes(start, stop);
  useReportDayDirty(
    `times-${e.id}`,
    start !== fmt12(e.fromTime) ||
      stop !== (e.toTime ? fmt12(e.toTime) : '') ||
      (order?.id ?? null) !== (e.order?.id ?? null),
  );

  async function send(): Promise<void> {
    if (busy) return;
    setErr(null);
    const startTime = parseTime(start);
    const stopTime = parseTime(stop);
    if (!startTime) return setErr('Start time is compulsory — type 930 or pick it.');
    if (!stopTime) return setErr('Stop time is compulsory — type 1030 or pick it.');
    const body: UpdateDayLogEntryInput = {
      kind: 'work',
      // ADR-255: ignored by the server here — Working On is never edited in this flow.
      description: e.description,
      startTime,
      stopTime,
      orderType: order?.type ?? null,
      orderId: order?.id ?? null,
      updatedAt: loadedAt,
    };
    const check = updateDayLogEntryInputSchema.safeParse(body);
    if (!check.success) return setErr(check.error.issues[0]?.message ?? 'Check the row.');
    try {
      await update.mutateAsync({ id: e.id, ...body });
      toast.ok('Day Log entry saved');
      onSent();
    } catch (x) {
      setErr(errText(x));
    }
  }

  return (
    <div>
      <div className="dl-times">
        <label className="dl-fl">
          <span className="dl-xl">Start Time</span>
          <TimeField
            ariaLabel="Start Time"
            value={start}
            onChange={setStart}
            nowMin={nowMin}
            disabled={busy}
            placeholder="Start *"
          />
        </label>
        <label className="dl-fl">
          <span className="dl-xl">Stop Time</span>
          <TimeField
            ariaLabel="Stop Time"
            value={stop}
            onChange={setStop}
            nowMin={nowMin}
            disabled={busy}
            placeholder="Stop *"
          />
        </label>
        <span className="dl-fl">
          <span className="dl-xl">Working Hours</span>
          <span className="mono dl-hrs">{mins !== null ? fmtDuration(mins) : '—'}</span>
        </span>
        <div className="dl-fl">
          <span className="dl-xl">SO / JWSO</span>
          <OrderSelect value={order} disabled={busy} onChange={setOrder} />
        </div>
      </div>
      <span className="dl-xl">Working On</span>
      <div className="dl-full text3">{e.description}</div>
      <Buttons
        label="Save"
        busyLabel="Saving…"
        busy={busy}
        off={false}
        onSave={() => void send()}
        onCancel={onCancel}
      />
      {err ? <RowError text={err} /> : null}
    </div>
  );
}
