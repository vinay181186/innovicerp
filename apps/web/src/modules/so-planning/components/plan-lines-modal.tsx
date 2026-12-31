// Plan All Pending (ADR-369): every line of ONE order that still has qty to plan, in
// one box and one save. The rules are in ../lib/plan-lines.ts; this file is the screen.
// What the user typed is kept apart from the lines, so a refresh behind the open box
// brings new figures and never overwrites an entry (SAV-8).

import type { PlanningDetailResponse, PlanningLine } from '@innovic/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { todayLocal } from '@/lib/date';
import { docDrawingRev, itemCodeWithRev } from '@/lib/item-code';
import { soNoWithInternal } from '@/lib/so-number';
import { useSaveKey } from '@/lib/use-save-key';
import { useCreatePlansBatch } from '@/modules/plans/api';
import { Badge, Button } from '@/ui/core';
import { DataTable, ROW_TINT, type DataTableColumn } from '@/ui/data';
import { Banner, Modal, useToast } from '@/ui/feedback';
import { FormField } from '@/ui/forms';
import {
  PLAN_BATCH_MAX,
  applyTopDate,
  boxProblems,
  commonDueDate,
  dispatchDateOf,
  editEntry,
  isTickable,
  lineLabel,
  linesForBox,
  openingEntries,
  planCount,
  planPayloads,
  qtyProblem,
  qtyTextOf,
  rcStatusOf,
  savedMessage,
  syncEntries,
  tickAll,
  tickLine,
  tickedLines,
  type PlanLineEntries,
} from '../lib/plan-lines';

interface Props {
  so: PlanningDetailResponse;
  perms: { entry: boolean };
  onClose: () => void;
  onSaved: () => void;
  /** The server refused: read the lines again, so the rows show today's figures. */
  onRefused: () => void;
}

export function PlanLinesModal({ so, perms, onClose, onSaved, onRefused }: Props): JSX.Element {
  const canEnter = perms.entry;
  const lines = useMemo(() => linesForBox(so.lines, { entry: canEnter }), [so.lines, canEnter]);
  const [startDate, setStartDate] = useState(todayLocal);
  // Never filled in: a date nobody chose would show the lines as overdue later.
  const [endDate, setEndDate] = useState('');
  const [topDate, setTopDate] = useState(() => commonDueDate(lines));
  const [remarks, setRemarks] = useState('');
  const [stored, setStored] = useState<PlanLineEntries>(() => openingEntries(lines));
  // `entries` is right on the very render a refresh arrives; the effect then keeps it.
  const entries = useMemo(() => syncEntries(stored, lines), [stored, lines]);
  useEffect(() => setStored((prev) => syncEntries(prev, lines)), [lines]);
  const [error, setError] = useState<string | null>(null);
  const saveKey = useSaveKey();
  const createPlans = useCreatePlansBatch(saveKey);
  const sending = useRef(false);
  const lastSent = useRef('');
  const toast = useToast();

  const busy = createPlans.isPending;
  const tickable = lines.filter(isTickable).length;
  const blocked = lines.length - tickable;
  const ticked = tickedLines(lines, entries).length;

  const submit = async (): Promise<void> => {
    if (sending.current) return;
    const common = { startDate, endDate, remarks };
    const problems = boxProblems(lines, entries, common);
    if (problems.length > 0) {
      setError(problems.join('\n'));
      return;
    }
    setError(null);
    sending.current = true;
    try {
      const input = { plans: planPayloads(so, lines, entries, common, todayLocal()) };
      // After a lost answer the key is kept, so the same save cannot run twice. Different
      // lines or dates are a NEW save: with the old key the server would answer with the
      // first one and these would never be planned.
      const body = JSON.stringify(input);
      if (lastSent.current && lastSent.current !== body) saveKey.rotate();
      lastSent.current = body;
      const { plans } = await createPlans.mutateAsync(input);
      toast.ok(savedMessage(plans));
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the Plans. Try again.');
      onRefused();
    } finally {
      sending.current = false;
    }
  };

  const columns: DataTableColumn<PlanningLine>[] = [
    {
      id: 'tick',
      label: 'Tick',
      header: (
        <input
          type="checkbox"
          aria-label="Tick all"
          checked={ticked > 0 && ticked >= Math.min(tickable, PLAN_BATCH_MAX)}
          disabled={busy || tickable === 0}
          onChange={(e) => {
            const on = e.target.checked;
            setStored((prev) => tickAll(prev, lines, on, topDate));
          }}
        />
      ),
      kind: 'control',
      render: (l) => (
        <input
          type="checkbox"
          aria-label={`Plan ${lineLabel(l)}`}
          checked={entries.get(l.soLineId)?.checked ?? false}
          disabled={busy || !isTickable(l)}
          onChange={(e) => {
            const on = e.target.checked;
            setStored((prev) => tickLine(prev, l.soLineId, on, topDate));
          }}
        />
      ),
    },
    { header: 'Ln', className: 'mono', nowrap: true, render: (l) => l.lineNo },
    { header: 'POL', className: 'mono', nowrap: true, render: (l) => l.clientPoLineNo ?? '—' },
    {
      header: 'Item Code',
      kind: 'code',
      nowrap: true,
      render: (l) => (
        <span
          className="mono fw-700"
          style={{ color: isTickable(l) ? 'var(--text)' : 'var(--text3)' }}
        >
          {itemCodeWithRev(l.itemCode, docDrawingRev(l))}
        </span>
      ),
    },
    {
      header: 'Item Name',
      kind: 'text',
      render: (l) => (
        <span
          style={{
            display: 'block',
            maxWidth: '32ch',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {l.itemName ?? '—'}
        </span>
      ),
      title: (l) => l.itemName ?? '',
    },
    { header: 'To Plan', kind: 'num', className: 'mono fw-700', render: (l) => l.remaining },
    {
      header: 'Reserved',
      kind: 'num',
      className: 'mono',
      render: (l) => l.reservedQty,
      title: () => 'Stock reserved to this line',
    },
    {
      header: 'Available',
      kind: 'num',
      className: 'mono',
      render: (l) => l.availableQty,
      title: () => 'Physical − Reserved: free stock',
    },
    {
      header: 'RC Status',
      kind: 'badge',
      nowrap: true,
      render: (l) => {
        const rc = rcStatusOf(l.routeCardApprovalStatus);
        return <Badge tone={rc.tone}>{rc.label}</Badge>;
      },
    },
    {
      header: 'Plan Qty',
      kind: 'control',
      render: (l) => {
        const entry = entries.get(l.soLineId);
        return (
          <input
            type="number"
            className="innovic-input"
            aria-label={`Plan Qty ${lineLabel(l)}`}
            style={{ width: '10ch' }}
            min={1}
            step={1}
            max={l.remaining}
            disabled={busy || !entry?.checked}
            value={entry ? qtyTextOf(l, entry) : ''}
            onChange={(e) => {
              const qtyText = e.target.value;
              setStored((prev) => editEntry(prev, l.soLineId, { qtyText }));
            }}
          />
        );
      },
    },
    {
      header: 'Customer Dispatch Date',
      kind: 'control',
      render: (l) => {
        const entry = entries.get(l.soLineId);
        return (
          <input
            type="date"
            className="innovic-input"
            aria-label={`Customer Dispatch Date ${lineLabel(l)}`}
            style={{ width: '16ch' }}
            disabled={busy || !entry?.checked}
            value={entry ? dispatchDateOf(l, entry) : ''}
            onChange={(e) => {
              const date = e.target.value;
              setStored((prev) => editEntry(prev, l.soLineId, { date }));
            }}
          />
        );
      },
    },
  ];

  /** Under the row, in words: why it cannot be planned, or what is wrong with its qty. */
  const rowNote = (l: PlanningLine): JSX.Element | null => {
    const entry = entries.get(l.soLineId);
    const note =
      l.planBlockedReason ?? (entry?.checked ? qtyProblem(l, qtyTextOf(l, entry)) : null);
    if (!note) return null;
    return (
      <div
        style={{
          padding: 'var(--sp-1) var(--sp-3)',
          fontSize: 'var(--fs-xs)',
          color: l.planBlockedReason ? 'var(--text2)' : 'var(--red2)',
        }}
      >
        Ln {l.lineNo}: {note}
      </div>
    );
  };

  const footer = (
    <>
      <span className="text3" style={{ marginRight: 'auto', fontSize: 'var(--fs-sm)' }}>
        {ticked} of {lines.length} {lines.length === 1 ? 'line' : 'lines'} ticked
        {blocked > 0 ? ` · ${blocked} cannot be planned` : ''}
      </span>
      <Button variant="ghost" onClick={onClose} disabled={busy}>
        Cancel
      </Button>
      <Button
        onClick={() => void submit()}
        loading={busy}
        disabled={ticked === 0}
        {...(ticked === 0 ? { title: 'Tick at least one line' } : {})}
      >
        {busy ? 'Saving…' : `Save ${planCount(ticked)}`}
      </Button>
    </>
  );

  return (
    <Modal
      title={`Plan All Pending — ${soNoWithInternal(so.soCode, so.soInternalNo)}`}
      size="lg"
      onClose={onClose}
      closeLocked={busy}
      footer={footer}
      // The pop-up is at most 96vh with its title and footer bands (under 100px): the body
      // takes the rest and only the rows scroll, so the fields and Save stay in view.
      bodyStyle={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--sp-3)',
        maxHeight: 'calc(96vh - 100px)',
        overflowY: 'auto',
      }}
    >
      <div className="form-grid-12" style={{ flexShrink: 0 }}>
        <FormField label="Planned Start Date" required size="sm" htmlFor="plan-lines-start">
          <input
            id="plan-lines-start"
            type="date"
            className="innovic-input"
            disabled={busy}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </FormField>
        <FormField label="Planned End Date" required size="sm" htmlFor="plan-lines-end">
          <input
            id="plan-lines-end"
            type="date"
            className="innovic-input"
            disabled={busy}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </FormField>
        <FormField
          label="Customer Dispatch Date"
          size="sm"
          htmlFor="plan-lines-dispatch"
          help={topDate ? 'Fills every ticked line' : 'Blank: each line keeps its own Due Date'}
        >
          <input
            id="plan-lines-dispatch"
            type="date"
            className="innovic-input"
            disabled={busy}
            value={topDate}
            onChange={(e) => {
              const date = e.target.value;
              setTopDate(date);
              setStored((prev) => applyTopDate(prev, date));
            }}
          />
        </FormField>
        <FormField label="Remarks" size="sm" htmlFor="plan-lines-remarks">
          <input
            id="plan-lines-remarks"
            className="innovic-input"
            maxLength={500}
            disabled={busy}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
          />
        </FormField>
      </div>
      {tickable > PLAN_BATCH_MAX ? (
        <div style={{ flexShrink: 0 }}>
          <Banner tone="info" flush>
            {tickable} lines can be planned and one save takes {PLAN_BATCH_MAX}. The first{' '}
            {PLAN_BATCH_MAX} are ticked; save them, then open this box again for the rest.
          </Banner>
        </div>
      ) : null}
      {/* Shrinks to the room left, never under six rows; the table scrolls inside it. */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          minHeight: 'min(calc(var(--tbl-row-h) * 7), 40vh)',
        }}
      >
        <DataTable
          columns={columns}
          rows={lines}
          rowKey={(l) => l.soLineId}
          editable
          autoWidth
          maxHeight="none"
          rowClassName={(l) => (isTickable(l) ? undefined : ROW_TINT.cancelled)}
          renderExpanded={rowNote}
          emptyText="No line is left to plan."
        />
      </div>
      {error ? (
        <div style={{ flexShrink: 0 }}>
          <Banner tone="error" role="alert" flush onDismiss={() => setError(null)}>
            <div
              style={{
                whiteSpace: 'pre-line',
                overflowWrap: 'anywhere',
                maxHeight: '20vh',
                overflowY: 'auto',
              }}
            >
              {error}
            </div>
          </Banner>
        </div>
      ) : null}
    </Modal>
  );
}
