// Cancel Plans (ADR-373): the ticked Plans of ONE order, one reason, one save, all or
// none. The rules are in ../lib/cancel-plans.ts; this file is the screen.

import {
  PLAN_CANCEL_BATCH_MAX,
  type CancelPlansRefusal,
  type PlanningDetailResponse,
} from '@innovic/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '@/lib/api';
import { fmtQty } from '@/lib/qty-format';
import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';
import { soNoWithInternal } from '@/lib/so-number';
import { useSaveKey } from '@/lib/use-save-key';
import { useCancelPlans, usePlanCancelChecks } from '@/modules/cancel-requests/api';
import { Button } from '@/ui/core';
import { DataTable, ROW_TINT, type DataTableColumn } from '@/ui/data';
import { Banner, Modal, useToast } from '@/ui/feedback';
import { FormField } from '@/ui/forms';
import {
  acceptQty,
  canCancelRow,
  cancelButtonText,
  cancelPayload,
  cancelPlanRows,
  cancelProblems,
  footerText,
  rowItem,
  rowNotes,
  syncTicks,
  tickAllPlans,
  tickOffReason,
  tickPlan,
  tickedRows,
  type CancelPlanRow,
  type PlanTicks,
} from '../lib/cancel-plans';
import { planCount } from '../lib/plan-lines';
import { planStatusOf } from './plan-chip';

interface Props {
  so: PlanningDetailResponse;
  onClose: () => void;
  onSaved: () => void;
  /** The server refused: read the lines again, so the rows show today's figures. */
  onRefused: () => void;
}

/** The Plans the last save was refused for. */
function refusedIds(e: unknown): ReadonlySet<string> {
  const list = e instanceof ApiError && Array.isArray(e.details) ? e.details : [];
  return new Set((list as CancelPlansRefusal[]).map((r) => r.planId));
}

export function CancelPlansModal({ so, onClose, onSaved, onRefused }: Props): JSX.Element {
  const checks = usePlanCancelChecks(so.soId);
  // A failed background refresh keeps the last answer (SAV-8); "gone" or "not allowed" does not.
  const checked = hardError(checks) ? undefined : checks.data?.plans;
  const rows = useMemo(() => cancelPlanRows(so.lines, checked), [so.lines, checked]);
  const [stored, setStored] = useState<PlanTicks>(() => new Map());
  // `ticks` is right on the very render a refresh arrives; the effect then keeps it.
  const [told, setTold] = useState<ReadonlySet<string>>(() => new Set());
  const ticks = useMemo(() => acceptQty(syncTicks(stored, rows), rows, told), [stored, rows, told]);
  useEffect(() => setStored((prev) => acceptQty(syncTicks(prev, rows), rows, told)), [rows, told]);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const saveKey = useSaveKey();
  const cancelPlans = useCancelPlans(so.soId, saveKey);
  const sending = useRef(false);
  const lastSent = useRef('');
  const toast = useToast();

  const busy = cancelPlans.isPending;
  const tickable = rows.filter(canCancelRow).length;
  const ticked = tickedRows(rows, ticks);
  const none = ticked.length === 0;

  const submit = async (): Promise<void> => {
    if (sending.current) return;
    const problems = cancelProblems(ticked, reason);
    if (problems.length > 0) {
      setError(problems.join('\n'));
      return;
    }
    setError(null);
    setTold(new Set());
    sending.current = true;
    try {
      const input = cancelPayload(ticked, ticks, reason);
      // After a lost answer the key is kept, so the same save cannot run twice. Different
      // Plans or another reason are a NEW save and need a new key.
      const body = JSON.stringify(input);
      if (lastSent.current && lastSent.current !== body) saveKey.rotate();
      lastSent.current = body;
      const { cancelled } = await cancelPlans.mutateAsync(input);
      toast.ok(`${planCount(cancelled.length)} cancelled`);
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not cancel the Plans. Try again.');
      setTold(refusedIds(e));
      onRefused();
      void checks.refetch();
    } finally {
      sending.current = false;
    }
  };

  const columns: DataTableColumn<CancelPlanRow>[] = [
    {
      id: 'tick',
      label: 'Tick',
      header: (
        <input
          type="checkbox"
          aria-label="Tick all"
          checked={!none && ticked.length >= Math.min(tickable, PLAN_CANCEL_BATCH_MAX)}
          disabled={busy || tickable === 0}
          onChange={(e) => {
            const on = e.target.checked;
            setStored((prev) => tickAllPlans(prev, rows, on));
          }}
        />
      ),
      kind: 'control',
      render: (r) => {
        const off = tickOffReason(r, ticks);
        return (
          <input
            type="checkbox"
            aria-label={`Tick ${r.plan.code}`}
            checked={ticks.has(r.plan.id)}
            disabled={busy || off !== null}
            {...(off ? { title: off } : {})}
            onChange={(e) => {
              const on = e.target.checked;
              setStored((prev) => tickPlan(prev, r, on));
            }}
          />
        );
      },
    },
    {
      header: 'Plan No.',
      kind: 'code',
      nowrap: true,
      render: (r) => (
        <span className="mono fw-700" style={{ color: 'var(--text)' }}>
          {r.plan.code}
        </span>
      ),
    },
    { header: 'Ln', className: 'mono', nowrap: true, render: (r) => r.line.lineNo },
    {
      header: 'POL',
      className: 'mono',
      nowrap: true,
      render: (r) => r.line.clientPoLineNo ?? '—',
    },
    {
      header: 'Item Code',
      kind: 'code',
      nowrap: true,
      render: (r) => (
        <span className="mono fw-700" style={{ color: 'var(--text)' }}>
          {rowItem(r).code}
        </span>
      ),
    },
    {
      header: 'Item Name',
      kind: 'text',
      render: (r) => (
        <span
          style={{
            display: 'block',
            maxWidth: '32ch',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {rowItem(r).name ?? '—'}
        </span>
      ),
      title: (r) => rowItem(r).name ?? '',
    },
    {
      header: 'Plan Qty',
      kind: 'num',
      className: 'mono fw-700',
      render: (r) => fmtQty(r.plan.planQty),
    },
    {
      header: 'Plan Status',
      kind: 'badge',
      nowrap: true,
      render: (r) => {
        const status = planStatusOf(r.plan);
        return (
          <span className="fw-700" style={{ color: status.color }}>
            {status.label}
          </span>
        );
      },
    },
    {
      header: 'Reserved',
      kind: 'num',
      className: 'mono',
      render: (r) => fmtQty(r.line.reservedQty),
      title: () => 'Stock reserved to this line',
    },
  ];

  /** Under the row, in words: why it cannot be cancelled, or what changed. */
  const rowNote = (r: CancelPlanRow): JSX.Element | null => {
    const notes = rowNotes(r, ticks);
    if (notes.length === 0) return null;
    return (
      <div
        style={{
          padding: 'var(--sp-1) var(--sp-3)',
          fontSize: 'var(--fs-xs)',
          color: 'var(--text2)',
          whiteSpace: 'pre-line',
        }}
      >
        {notes.join('\n')}
      </div>
    );
  };

  const footer = (
    <>
      <span className="text3" style={{ marginRight: 'auto', fontSize: 'var(--fs-sm)' }}>
        {footerText(rows, ticks)}
      </span>
      <Button variant="ghost" onClick={onClose} disabled={busy}>
        Close
      </Button>
      <Button
        variant="danger"
        onClick={() => void submit()}
        loading={busy}
        disabled={none}
        {...(none ? { title: 'Tick at least one Plan' } : {})}
      >
        {busy ? 'Cancelling…' : cancelButtonText(ticked)}
      </Button>
    </>
  );

  return (
    <Modal
      title={`Cancel Plans — ${soNoWithInternal(so.soCode, so.soInternalNo)}`}
      size="lg"
      onClose={onClose}
      confirmExit={!none || reason.trim() !== ''}
      closeLocked={busy}
      footer={footer}
      // Same as Plan All Pending: only the rows scroll, the reason and buttons stay in view.
      bodyStyle={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--sp-3)',
        maxHeight: 'calc(96vh - 100px)',
        overflowY: 'auto',
      }}
    >
      <div className="form-grid-12" style={{ flexShrink: 0 }}>
        <FormField label="Reason" required size="full" htmlFor="cancel-plans-reason">
          <textarea
            id="cancel-plans-reason"
            className="innovic-input"
            rows={2}
            maxLength={500}
            disabled={busy}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
      </div>
      {checks.isError && !checked ? (
        <div style={{ flexShrink: 0 }}>
          <Banner tone="error" role="alert" flush>
            <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--sp-3)' }}>
              <span>{checks.error.message}</span>
              <Button
                size="sm"
                variant="ghost"
                loading={checks.isFetching}
                onClick={() => void checks.refetch()}
              >
                Try again
              </Button>
            </div>
          </Banner>
        </div>
      ) : (
        <RefreshFailedNote show={checks.isError} />
      )}
      {tickable > PLAN_CANCEL_BATCH_MAX ? (
        <div style={{ flexShrink: 0 }}>
          <Banner tone="info" flush>
            {tickable} Plans can be cancelled and one save takes {PLAN_CANCEL_BATCH_MAX}. Cancel{' '}
            {PLAN_CANCEL_BATCH_MAX}, then open this box again for the rest.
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
          rows={rows}
          rowKey={(r) => r.plan.id}
          editable
          autoWidth
          maxHeight="none"
          rowClassName={(r) => (r.check?.blockedReason ? ROW_TINT.cancelled : undefined)}
          renderExpanded={rowNote}
          emptyText="No Plan is left to cancel."
        />
      </div>
      {ticked.some((r) => r.line.reservedQty > 0) ? (
        <div className="text2" style={{ flexShrink: 0, fontSize: 'var(--fs-sm)' }}>
          Stock reserved for these lines stays reserved.
        </div>
      ) : null}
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
