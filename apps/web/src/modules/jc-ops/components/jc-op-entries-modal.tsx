// JC Operations — "who made what, on which machine" (owner 2026-11-30).
//
// Opened from the Actual Machine cell. Shows, for ONE operation, the qty each
// machine made (v_op_machine_output, the same reader as the cell — §26.3) and
// every op_log entry behind it, newest first, with the day it was typed in.
// Read-only: corrections stay on the Operation Log (Reverse) and Op Entry.
//
// Days After Log Date = IST day of created_at − log_date. An entry whose Log
// Date is before the JC Date is flagged red: pieces cannot be made before the
// Job Card exists (§26.8).

import type { JcOpsBoardRow, OpLog } from '@innovic/shared';
import { SHIFT_LABELS, opSrNo } from '@innovic/shared';
import { useMemo, useState } from 'react';
import { daysBetweenLocal, fmtDate, fmtTime12, istDateOf } from '@/lib/date';
import { formatMachineQty } from '@/components/shared/machine-split';
import { useOpLog, useOpMachineOutput } from '@/modules/op-entry/api';
import { DataTable, type DataTableColumn } from '@/ui/data';
import { TABLE_KEYS } from '@/ui/data/table-keys';
import { Modal } from '@/ui/feedback';

/** Days after its Log Date that an entry counts as typed in late. */
const LATE_AFTER_DAYS = 3;
/** The op-log read's own ceiling (listOpLogQuerySchema max). */
const ENTRY_LIMIT = 500;

type EntryRow = OpLog & {
  reversalOfId?: string | null;
  srNo: number;
  machine: string;
  /** Same key as the machine buttons (machineId, else code): the view credits
   *  an unstamped entry to the op's planned machine, and so does this. */
  machineKey: string;
  daysAfter: number | null;
  beforeJc: boolean;
};

const TYPE_LABEL: Record<OpLog['logType'], string> = {
  start: 'Start',
  complete: 'Completed',
  qc: 'QC Inspection',
};
const TYPE_BADGE: Record<OpLog['logType'], string> = {
  start: 'b-amber',
  complete: 'b-green',
  qc: 'b-purple',
};

const COLUMNS: DataTableColumn<EntryRow>[] = [
  { id: 'sr', header: 'Sr No', kind: 'num', render: (r) => r.srNo },
  {
    id: 'log_date',
    header: 'Log Date',
    kind: 'date',
    className: 'mono',
    filterValue: (r) => r.logDate,
    render: (r) => (
      <span
        style={r.beforeJc ? { color: 'var(--red2)', fontWeight: 700 } : undefined}
        title={r.beforeJc ? 'Log Date is before the JC Date' : undefined}
      >
        {fmtDate(r.logDate)}
      </span>
    ),
  },
  {
    id: 'created_on',
    header: 'Created On',
    kind: 'date',
    className: 'mono',
    filterValue: (r) => r.createdAt,
    render: (r) => (
      <span style={{ display: 'inline-block', lineHeight: 1.2 }}>
        {fmtDate(r.createdAt)}
        <span style={{ display: 'block', fontSize: 'var(--fs-xs)', color: 'var(--text3)' }}>
          {fmtTime12(r.createdAt)}
        </span>
      </span>
    ),
  },
  {
    id: 'days_after',
    header: 'Days After Log Date',
    kind: 'num',
    filterValue: (r) => String(r.daysAfter ?? ''),
    render: (r) =>
      r.daysAfter == null ? (
        '—'
      ) : r.daysAfter > LATE_AFTER_DAYS ? (
        <span style={{ color: 'var(--orange2)', fontWeight: 700 }}>{r.daysAfter}</span>
      ) : (
        <span className="text3">{r.daysAfter}</span>
      ),
  },
  {
    id: 'shift',
    header: 'Shift',
    kind: 'badge',
    filterValue: (r) => SHIFT_LABELS[r.shift] ?? r.shift,
    render: (r) => SHIFT_LABELS[r.shift] ?? r.shift,
  },
  {
    id: 'machine',
    header: 'Actual Machine',
    kind: 'code',
    className: 'mono fw-700',
    filterValue: (r) => r.machine,
    render: (r) => r.machine,
  },
  {
    id: 'log_type',
    header: 'Log Type',
    kind: 'badge',
    filterValue: (r) => (r.reversalOfId ? 'Cancellation' : TYPE_LABEL[r.logType]),
    render: (r) =>
      r.reversalOfId ? (
        <span className="badge b-red">Cancellation</span>
      ) : (
        <span className={`badge ${TYPE_BADGE[r.logType]}`}>{TYPE_LABEL[r.logType]}</span>
      ),
  },
  {
    id: 'operator',
    header: 'Operator',
    kind: 'text',
    align: 'left',
    ellipsis: true,
    filterValue: (r) => r.operatorName ?? '',
    title: (r) => r.operatorName ?? '',
    render: (r) => r.operatorName ?? '—',
  },
  {
    // Only a production entry makes pieces: Start and QC Inspection rows show
    // '—' so the column adds up to the machine buttons (§26.3). A Reversal is red.
    id: 'qty',
    header: 'Completed',
    kind: 'num',
    className: 'mono fw-700',
    render: (r) =>
      r.logType !== 'complete' ? (
        '—'
      ) : (
        <span style={{ color: r.qty < 0 ? 'var(--red2)' : 'var(--green2)' }}>{r.qty}</span>
      ),
  },
  {
    id: 'reject',
    header: 'Production Deviated',
    kind: 'num',
    className: 'mono',
    render: (r) => (r.rejectQty ? <span style={{ color: 'var(--red2)' }}>{r.rejectQty}</span> : ''),
  },
];

export function JcOpEntriesModal({
  row,
  onClose,
}: {
  row: JcOpsBoardRow;
  onClose: () => void;
}): React.JSX.Element {
  const logs = useOpLog({ jcOpId: row.jcOpId, limit: ENTRY_LIMIT });
  const output = useOpMachineOutput({ jcOpId: row.jcOpId });
  const [machine, setMachine] = useState<string | null>(null);
  const machines = useMemo(() => output.data ?? [], [output.data]);

  const all = useMemo<EntryRow[]>(
    () =>
      (logs.data ?? []).map((l, i) => {
        const created = istDateOf(l.createdAt);
        const mid = l.machineId ?? row.machineId;
        const chip = mid ? machines.find((m) => m.machineId === mid) : undefined;
        const code =
          chip?.machineCode ?? l.machineCode ?? l.machineCodeText ?? row.machineCode ?? '—';
        return {
          ...l,
          srNo: i + 1,
          machine: code,
          machineKey: mid ?? code,
          daysAfter: created ? daysBetweenLocal(l.logDate, created) : null,
          beforeJc: Boolean(row.jcDate && l.logDate < row.jcDate),
        };
      }),
    [logs.data, row.jcDate, row.machineId, row.machineCode, machines],
  );
  const rows = useMemo(() => {
    const shown = machine ? all.filter((r) => r.machineKey === machine) : all;
    return shown.map((r, i) => ({ ...r, srNo: i + 1 }));
  }, [all, machine]);

  const beforeJc = all.filter((r) => r.beforeJc).length;
  const late = all.filter((r) => (r.daysAfter ?? 0) > LATE_AFTER_DAYS).length;
  const capped = (logs.data?.length ?? 0) >= ENTRY_LIMIT;
  const madeTotal = machines.reduce((s, m) => s + m.completedQty, 0);

  return (
    <Modal
      title={`Op ${opSrNo(row.opSeq)} · ${row.jcCode} · ${row.jcItemName ?? ''} — who made what, on which machine`}
      size="lg"
      onClose={onClose}
      confirmExit={false}
      footer={
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--sp-3)' }}>
        <div
          className="text3"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'var(--sp-4)',
            fontSize: 'var(--fs-sm)',
          }}
        >
          <span>
            Planned Machine <b className="mono">{row.machineCode?.trim() || '—'}</b>
          </span>
          <span>
            JC Date <b className="mono">{fmtDate(row.jcDate)}</b>
          </span>
          <span>
            Made on machines <b className="mono">{madeTotal}</b> of{' '}
            <b className="mono">{row.jcOrderQty}</b>
          </span>
        </div>

        <div
          style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--sp-2)', alignItems: 'center' }}
        >
          <span className="form-label" style={{ margin: 0 }}>
            Machine:
          </span>
          <button
            type="button"
            className={`btn btn-sm ${machine ? 'btn-ghost' : 'btn-primary'}`}
            aria-pressed={!machine}
            onClick={() => setMachine(null)}
          >
            All entries
          </button>
          {machines.map((m) => {
            const key = m.machineId ?? m.machineCode;
            return (
              <button
                key={key}
                type="button"
                className={`btn btn-sm ${machine === key ? 'btn-primary' : 'btn-ghost'}`}
                aria-pressed={machine === key}
                onClick={() => setMachine(key)}
              >
                <span className="mono fw-700">
                  {formatMachineQty(m.machineCode, m.completedQty)}
                </span>
                &nbsp;· {m.entryCount} entries · {fmtDate(m.firstLogDate)} to{' '}
                {fmtDate(m.lastLogDate)}
              </button>
            );
          })}
        </div>

        {beforeJc > 0 || late > 0 ? (
          <div
            role="status"
            style={{
              background: 'var(--red3)',
              border: '1px solid var(--sig-critical-bd)',
              color: 'var(--red2)',
              borderRadius: 'var(--radius-sm)',
              padding: 'var(--sp-2) var(--sp-3)',
              fontSize: 'var(--fs-sm)',
            }}
          >
            {beforeJc > 0 ? (
              <b>
                {beforeJc} {beforeJc === 1 ? 'entry has' : 'entries have'} a Log Date before the JC
                Date ({fmtDate(row.jcDate)}).{' '}
              </b>
            ) : null}
            {late > 0
              ? `${late} ${late === 1 ? 'entry was' : 'entries were'} entered more than ${LATE_AFTER_DAYS} days after its Log Date.`
              : null}
          </div>
        ) : null}

        <DataTable<EntryRow>
          tableKey={TABLE_KEYS.jcOpEntries}
          columns={COLUMNS}
          rows={rows}
          rowKey={(r) => r.id}
          loading={logs.isLoading}
          maxHeight={460}
          empty={logs.isError ? 'Could not load the entries. Try again.' : 'No entries yet.'}
        />
        <span className="text3" style={{ fontSize: 'var(--fs-xs)' }}>
          {capped
            ? `Showing the newest ${ENTRY_LIMIT} entries; the machine totals above count all. `
            : ''}
          A machine&apos;s total is the sum of its Completed entries; a Cancellation subtracts.
          Corrections are made on the Operation Log.
        </span>
      </div>
    </Modal>
  );
}
