// BOM Planning (ADR-375): every part of one equipment or assembly line, in one box and
// one save. `mode='equipment'` = an Equipment SO with a BOM; `mode='assembly'` = an item
// with a BOM on its SO line. The rules are in ../lib/bom-plan.ts; this file is the screen.
// What the user typed is kept apart from the parts, so a refresh behind the open box
// brings new figures and never overwrites an entry (SAV-8).

import type { CreatePlansBatchInput, PlanningBomChild, PlanningBomResponse } from '@innovic/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { todayLocal } from '@/lib/date';
import { itemCodeWithRev } from '@/lib/item-code';
import { soNoWithInternal } from '@/lib/so-number';
import { isDefiniteAnswer, useSaveKey } from '@/lib/use-save-key';
import { useCreatePlansBatch } from '@/modules/plans/api';
import { useVendorsList } from '@/modules/vendors/api';
import { Button } from '@/ui/core';
import { DataTable, ROW_TINT, type DataTableColumn } from '@/ui/data';
import { Banner, Modal, useToast } from '@/ui/feedback';
import { CheckField, FormField, SearchableSelect } from '@/ui/forms';
import { usePlanningBom } from '../api';
import {
  BOM_TYPE_TEXT,
  batchPayload,
  bomSavedMessage,
  boxProblems,
  editEntry,
  isTickable,
  openingEntries,
  partProblems,
  qtyTextOf,
  saveLabel,
  syncEntries,
  tickOnly,
  tickableCount,
  tickedParts,
  type BomPartEntries,
  type BomPartEntry,
} from '../lib/bom-plan';

interface Props {
  mode: 'equipment' | 'assembly';
  soId: string;
  soCode: string;
  soLineId: string;
  onClose: () => void;
  onSaved: () => void;
}

const titleOf = (mode: Props['mode'], soNo: string): string =>
  `${mode === 'equipment' ? 'Plan Equipment BOM' : 'BOM Planning'} — ${soNo}`;

export function BomPlanningModal(props: Props): JSX.Element {
  const { mode, soId, soCode, soLineId, onClose } = props;
  const { data, isFetching, error, refetch } = usePlanningBom(soId, soLineId);
  // The box opens on today's figures: figures kept from an earlier visit would leave a
  // part that can be planned again unticked. Once open, it stays open through a refresh.
  const opened = useRef(false);
  if (data && !isFetching) opened.current = true;

  if (!data || !opened.current) {
    return (
      <Modal title={titleOf(mode, soCode)} size="lg" onClose={onClose}>
        {error && !isFetching ? (
          <Banner tone="error" role="alert" flush>
            {error instanceof Error ? error.message : 'Could not load the BOM. Try again.'}
          </Banner>
        ) : (
          <div className="empty-state">Loading BOM…</div>
        )}
      </Modal>
    );
  }
  return <BomPlanBox {...props} data={data} onRefused={() => void refetch()} />;
}

function BomPlanBox({
  mode,
  soCode,
  data,
  onClose,
  onSaved,
  onRefused,
}: Props & { data: PlanningBomResponse; onRefused: () => void }): JSX.Element {
  const parts = data.children;
  const [startDate, setStartDate] = useState(todayLocal);
  // Never filled in: a date nobody chose would show the parts as overdue later.
  const [endDate, setEndDate] = useState('');
  const [dispatchDate, setDispatchDate] = useState(() => data.dueDate?.slice(0, 10) ?? '');
  const [remarks, setRemarks] = useState('');
  const [assemblyTick, setAssemblyTick] = useState(true);
  const [stored, setStored] = useState<BomPartEntries>(() => openingEntries(parts));
  // `entries` is right on the very render a refresh arrives; the effect then keeps it.
  const entries = useMemo(() => syncEntries(stored, parts), [stored, parts]);
  useEffect(() => setStored((prev) => syncEntries(prev, parts)), [parts]);
  const [error, setError] = useState<string | null>(null);
  const saveKey = useSaveKey();
  const createPlans = useCreatePlansBatch(saveKey);
  const sending = useRef(false);
  // A save with no answer may be in the database already. Until the server answers, Save
  // sends exactly this again with the same key, so nothing is planned twice.
  const [unanswered, setUnanswered] = useState<CreatePlansBatchInput | null>(null);
  const toast = useToast();

  const busy = createPlans.isPending;
  const locked = busy || unanswered !== null;
  const withAssembly = data.supportsAssemblyPlan && !data.hasAssemblyPlan && assemblyTick;
  const ticked = tickedParts(parts, entries);
  const buyTicked = ticked.filter((c) => c.bomType === 'purchase').length;
  const planTotal = ticked.length + (withAssembly ? 1 : 0);
  const canSave = planTotal > 0 || unanswered !== null;
  const makeParts = tickableCount(parts, 'manufacture');
  const buyParts = tickableCount(parts, 'purchase');

  const submit = async (): Promise<void> => {
    if (sending.current) return;
    const common = { startDate, endDate, dispatchDate, remarks };
    const problems = unanswered ? [] : boxProblems(parts, entries, common, withAssembly);
    if (problems.length > 0) {
      setError(problems.join('\n'));
      return;
    }
    setError(null);
    sending.current = true;
    const input =
      unanswered ?? batchPayload(data, soCode, entries, common, withAssembly, todayLocal());
    try {
      toast.ok(bomSavedMessage(await createPlans.mutateAsync(input)));
      onSaved();
    } catch (e) {
      const reason = e instanceof Error ? e.message : 'Could not save the Plans. Try again.';
      if (isDefiniteAnswer(e)) {
        setUnanswered(null);
        setError(reason);
        onRefused();
      } else {
        setUnanswered(input);
        setError(
          `${reason}\nTry Save Again sends the same Plans, and nothing is saved twice. To change something, close this box and open it again.`,
        );
      }
    } finally {
      sending.current = false;
    }
  };

  // Kept between renders: typing a date or a remark does not draw every row again.
  const table = useMemo(
    () => <PartsTable parts={parts} entries={entries} busy={locked} onEntries={setStored} />,
    [parts, entries, locked],
  );

  const footer = (
    <>
      <span className="text3" style={{ marginRight: 'auto', fontSize: 'var(--fs-sm)' }}>
        {ticked.length} of {parts.length} {parts.length === 1 ? 'part' : 'parts'} ticked
        {buyTicked > 0 ? ' · Buy parts get a PR with no vendor' : ''}
      </span>
      <Button variant="ghost" onClick={onClose} disabled={busy}>
        Cancel
      </Button>
      <Button
        onClick={() => void submit()}
        loading={busy}
        disabled={!canSave}
        {...(!canSave ? { title: 'Tick at least one part' } : {})}
      >
        {busy ? 'Saving…' : unanswered ? 'Try Save Again' : saveLabel(planTotal, buyTicked)}
      </Button>
    </>
  );

  return (
    <Modal
      title={titleOf(mode, soNoWithInternal(data.soCode, data.soInternalNo))}
      size="lg"
      onClose={onClose}
      closeLocked={busy}
      footer={footer}
      // As in Plan All Pending: only the rows scroll, the fields and Save stay in view.
      bodyStyle={{
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--sp-3)',
        maxHeight: 'calc(96vh - 100px)',
        overflowY: 'auto',
      }}
    >
      <div style={{ flexShrink: 0, fontSize: 'var(--fs-sm)' }}>
        {data.parentClientPoLineNo ? `POL ${data.parentClientPoLineNo} · ` : ''}
        <b className="mono">{itemCodeWithRev(data.parentItemCode, data.parentItemRevision)}</b>{' '}
        {data.parentItemName} · Order Qty <b>{data.orderQty}</b> · {data.bomNo} BOM Rev{' '}
        {data.bomRev}
      </div>
      <div className="form-grid-12" style={{ flexShrink: 0 }}>
        <FormField label="Planned Start Date" required size="sm" htmlFor="bom-plan-start">
          <input
            id="bom-plan-start"
            type="date"
            className="innovic-input"
            disabled={locked}
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </FormField>
        <FormField label="Planned End Date" required size="sm" htmlFor="bom-plan-end">
          <input
            id="bom-plan-end"
            type="date"
            className="innovic-input"
            disabled={locked}
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </FormField>
        <FormField
          label="Customer Dispatch Date"
          size="sm"
          htmlFor="bom-plan-dispatch"
          {...(dispatchDate ? {} : { help: 'Blank: the Due Date of the SO line' })}
        >
          <input
            id="bom-plan-dispatch"
            type="date"
            className="innovic-input"
            disabled={locked}
            value={dispatchDate}
            onChange={(e) => setDispatchDate(e.target.value)}
          />
        </FormField>
        <FormField label="Remarks" size="sm" htmlFor="bom-plan-remarks">
          <input
            id="bom-plan-remarks"
            className="innovic-input"
            maxLength={500}
            disabled={locked}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
          />
        </FormField>
      </div>
      {makeParts + buyParts > 0 ? (
        <div style={{ display: 'flex', gap: 'var(--sp-2)', flexShrink: 0 }}>
          {makeParts > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={locked}
              onClick={() => setStored((prev) => tickOnly(prev, parts, 'manufacture'))}
            >
              {`All Make (${makeParts})`}
            </Button>
          ) : null}
          {buyParts > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              disabled={locked}
              onClick={() => setStored((prev) => tickOnly(prev, parts, 'purchase'))}
            >
              {`All Buy (${buyParts})`}
            </Button>
          ) : null}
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
        {table}
      </div>
      {data.supportsAssemblyPlan ? (
        <div style={{ flexShrink: 0 }}>
          <CheckField
            label={`Final Assembly Job Card${data.hasAssemblyPlan ? ' (already created)' : ''}`}
            checked={data.hasAssemblyPlan || assemblyTick}
            disabled={locked || data.hasAssemblyPlan}
            onChange={setAssemblyTick}
          />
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

function PartsTable({
  parts,
  entries,
  busy,
  onEntries,
}: {
  parts: PlanningBomChild[];
  entries: BomPartEntries;
  busy: boolean;
  onEntries: React.Dispatch<React.SetStateAction<BomPartEntries>>;
}): JSX.Element {
  const tickable = tickableCount(parts);
  const edit = (c: PlanningBomChild, patch: Partial<BomPartEntry>): void =>
    onEntries((prev) => editEntry(prev, c.childItemId, patch));

  const columns: DataTableColumn<PlanningBomChild>[] = [
    {
      id: 'tick',
      label: 'Tick',
      header: (
        <input
          type="checkbox"
          aria-label="Tick all"
          checked={tickable > 0 && tickedParts(parts, entries).length === tickable}
          disabled={busy || tickable === 0}
          onChange={(e) => {
            const which = e.target.checked ? 'all' : 'none';
            onEntries((prev) => tickOnly(prev, parts, which));
          }}
        />
      ),
      kind: 'control',
      render: (c) => (
        <input
          type="checkbox"
          aria-label={`Plan ${c.childItemCode}`}
          checked={entries.get(c.childItemId)?.checked ?? false}
          disabled={busy || !isTickable(c)}
          onChange={(e) => edit(c, { checked: e.target.checked })}
        />
      ),
    },
    { header: 'Sr No', className: 'mono', nowrap: true, render: (_c, i) => i + 1 },
    {
      header: 'Item Code',
      kind: 'code',
      nowrap: true,
      render: (c) => (
        <span
          className="mono fw-700"
          style={{ color: isTickable(c) ? 'var(--text)' : 'var(--text3)' }}
        >
          {c.childItemCode}
        </span>
      ),
    },
    {
      header: 'Item Name',
      kind: 'text',
      render: (c) => (
        <span
          style={{
            display: 'block',
            maxWidth: '32ch',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
        >
          {c.childItemName}
        </span>
      ),
      title: (c) => c.childItemName,
    },
    { header: 'BOM Type', kind: 'badge', nowrap: true, render: (c) => BOM_TYPE_TEXT[c.bomType] },
    { header: 'Qty per Set', kind: 'num', className: 'mono', render: (c) => c.qtyPerSet },
    { header: 'Total Need', kind: 'num', className: 'mono', render: (c) => c.totalNeed },
    {
      header: 'Available',
      kind: 'num',
      className: 'mono',
      render: (c) => c.availableQty,
      title: () => 'Free stock, not taken off To Plan',
    },
    { header: 'Planned', kind: 'num', className: 'mono', render: (c) => c.plannedQty },
    { header: 'To Plan', kind: 'num', className: 'mono fw-700', render: (c) => c.toPlanQty },
    {
      header: 'Plan Qty',
      kind: 'control',
      render: (c) => {
        const entry = entries.get(c.childItemId);
        return (
          <input
            type="number"
            className="innovic-input"
            aria-label={`Plan Qty ${c.childItemCode}`}
            style={{ width: '10ch' }}
            min={1}
            step={1}
            max={c.toPlanQty}
            disabled={busy || !entry?.checked}
            value={isTickable(c) ? qtyTextOf(c, entry) : ''}
            onChange={(e) => edit(c, { qtyText: e.target.value })}
          />
        );
      },
    },
  ];

  /** Under a ticked row: an Outsource part's vendor and process, and what is wrong. */
  const underRow = (c: PlanningBomChild): JSX.Element | null => {
    const entry = entries.get(c.childItemId);
    if (!entry?.checked) return null;
    const problems = partProblems(c, entry);
    if (c.bomType !== 'outsource' && problems.length === 0) return null;
    return (
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 'var(--sp-2)',
          padding: 'var(--sp-1) var(--sp-3)',
          fontSize: 'var(--fs-xs)',
        }}
      >
        {c.bomType === 'outsource' ? (
          <OutsourceInputs part={c} entry={entry} busy={busy} onEdit={(patch) => edit(c, patch)} />
        ) : null}
        {problems.length > 0 ? (
          <span
            style={{ color: 'var(--red2)' }}
          >{`${c.childItemCode}: ${problems.join(' ')}`}</span>
        ) : null}
      </div>
    );
  };

  return (
    <DataTable
      columns={columns}
      rows={parts}
      rowKey={(c) => c.childItemId}
      editable
      autoWidth
      maxHeight="none"
      rowClassName={(c) => (isTickable(c) ? undefined : ROW_TINT.cancelled)}
      renderExpanded={underRow}
      emptyText="This BOM has no parts."
    />
  );
}

function OutsourceInputs({
  part,
  entry,
  busy,
  onEdit,
}: {
  part: PlanningBomChild;
  entry: BomPartEntry;
  busy: boolean;
  onEdit: (patch: Partial<BomPartEntry>) => void;
}): JSX.Element {
  const [search, setSearch] = useState('');
  // Active vendors only (A10): a disabled vendor is not offered for a new pick.
  const vendors = useVendorsList({
    ...(search.trim() ? { search: search.trim() } : {}),
    isActive: true,
    limit: 50,
    offset: 0,
  });
  const options = (vendors.data?.vendors ?? []).map(({ id, code, name }) => ({ id, code, name }));
  return (
    <>
      <div style={{ width: '40ch', maxWidth: '100%' }}>
        <SearchableSelect
          id={`bomplan-vendor-${part.childItemCode}`}
          ariaLabel={`Vendor ${part.childItemCode}`}
          value={entry.vendorId}
          onChange={(id) => {
            const v = options.find((o) => o.id === id);
            onEdit({
              vendorId: id,
              vendorCode: v?.code ?? '',
              vendorLabel: v ? `${v.code} — ${v.name}` : '',
            });
          }}
          onSearch={setSearch}
          loading={vendors.isFetching}
          error={vendors.error}
          disabled={busy}
          options={options}
          placeholder="Search vendor code or name…"
          emptyText="No matching vendor"
          {...(entry.vendorLabel ? { valueLabel: entry.vendorLabel } : {})}
        />
      </div>
      <input
        className="innovic-input"
        style={{ width: '24ch' }}
        aria-label={`Process ${part.childItemCode}`}
        placeholder="Process"
        maxLength={200}
        disabled={busy}
        value={entry.process}
        onChange={(e) => onEdit({ process: e.target.value })}
      />
    </>
  );
}
