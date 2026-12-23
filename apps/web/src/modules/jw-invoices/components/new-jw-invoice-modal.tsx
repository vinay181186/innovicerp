// New JW Invoice (Labour) modal — bills the processing / labour charge for a Job
// Work Order line (qty × line rate + GST from the JWSO header). NO material
// value: the client owns the material. Split out of jw-invoice-view.tsx so both
// files clear the 400-line rule; behaviour, hooks, validation and money display
// are identical to the original screen.

import { computeGstTotals, type CreateJwInvoiceInput } from '@innovic/shared';
import { Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { PartyFacts } from '@/components/shared/party-facts';
import { Modal, useToast } from '@/ui/feedback';
import { SearchableSelect } from '@/ui/forms';
import { todayLocal } from '@/lib/date';
import { useSaveKey } from '@/lib/use-save-key';
import { roundedRuleTaxRows } from '@/modules/invoices/lib/gst-split';
import { signedRoundOff } from '@/modules/sales-orders/lib/gst-rows';
import { useJobWorkOrder, useJobWorkOrdersList } from '../../job-work-orders/api';
import { useCreateJwInvoice, useJwInvoiceableLines } from '../api';
import { Field, PreviewCell } from './jw-invoice-form-fields';

function money(n: number): string {
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function NewJwInvoiceModal({
  onClose,
  initialJwId,
}: {
  onClose: () => void;
  /** JWSO pre-picked from `?jw=` (JWSO detail → "JW Invoice"). */
  initialJwId?: string | undefined;
}): React.JSX.Element {
  const [date, setDate] = useState(todayLocal());
  const [jwSearch, setJwSearch] = useState('');
  const [jwId, setJwId] = useState<string | null>(() => initialJwId ?? null);
  const [lineId, setLineId] = useState<string | null>(null);
  // Filled with the line's To Invoice when a line is picked.
  const [qty, setQty] = useState('');
  const [rate, setRate] = useState('');
  const [remarks, setRemarks] = useState('');
  // '' = Auto: the server decides from the Place of Supply (the customer's
  // State vs ours; SEZ / Overseas → IGST — plan D2). A manual choice is only
  // accepted while the Place of Supply is unknown. Totals do not change.
  const [taxType, setTaxType] = useState<'' | 'sgst_cgst' | 'igst'>('');
  const [err, setErr] = useState<string | null>(null);

  // ADR-104: NO status filter — see jw-returns. A JWSO closes at final QC, so
  // filtering to `open` hid every finished job from the one screen that bills
  // it. IN-JW-00004 sat complete with 0 invoices because of this.
  const jwQuery = useJobWorkOrdersList({
    search: jwSearch.trim() || undefined,
    limit: 50,
    offset: 0,
  });
  const jwHeaders = jwQuery.data?.items ?? [];

  // Lines + gstPercent come from the JWSO detail once a header is picked.
  const jwDetailQ = useJobWorkOrder(jwId ?? undefined);
  const jwLines = jwDetailQ.data?.lines ?? [];
  const gstPct = Number(jwDetailQ.data?.gstPercent ?? 0);
  // The picked JWSO's customer — Customer · GSTIN · Customer Address, read-only.
  const jwCustomer = jwId && jwDetailQ.data?.id === jwId ? jwDetailQ.data : null;

  // To Invoice (Returned − Invoiced) per line — the limit the server checks.
  const billableQ = useJwInvoiceableLines(jwId ?? undefined);
  const toInvoiceById = useMemo(
    () => new Map((billableQ.data?.lines ?? []).map((b) => [b.jobWorkOrderLineId, b])),
    [billableQ.data],
  );
  const pickedBillable = lineId ? toInvoiceById.get(lineId) : undefined;

  const saveKey = useSaveKey();
  const createMut = useCreateJwInvoice(saveKey);
  const toast = useToast();

  // A line with nothing left to invoice cannot be picked, so it is not offered.
  const lineOptions = jwLines
    .filter((l) => {
      const b = toInvoiceById.get(l.id);
      return b ? b.toInvoiceQty > 0 : true;
    })
    .map((l) => {
      const b = toInvoiceById.get(l.id);
      return {
        id: l.id,
        code: `L${l.lineNo}`,
        name: `${l.partName} · rate ${l.rate ?? ''}${b ? ` · To Invoice ${b.toInvoiceQty}` : ''}`,
      };
    });
  const pickedLineOption = lineOptions.find((o) => o.id === lineId);

  const onPickLine = (id: string): void => {
    setLineId(id || null);
    const line = jwLines.find((l) => l.id === id);
    const billable = toInvoiceById.get(id);
    setQty(billable && billable.toInvoiceQty > 0 ? String(billable.toInvoiceQty) : '');
    // Prefill the (editable) rate from the JW line's processing charge. Null
    // only when the picker can't see prices (they can't reach this create flow),
    // so fall back to blank.
    if (line) setRate(line.rate ?? '');
  };

  const qtyNum = Number(qty);
  const rateNum = Number(rate);
  // ADR-248 — the same roll-up the server stores: Taxable in whole paise, GST
  // rounded to paise, Total brought to the rupee — so Taxable + tax rows +
  // Round-off = Total exactly. The split needs the tax type: a manual choice,
  // else the JWSO's own stored Tax Type (ADR-243, decided by the same customer
  // State rule the save uses). Only when neither is known does the preview keep
  // one GST cell; the server splits it by the customer's State on save.
  const previewTaxType = taxType || jwDetailQ.data?.taxType || null;
  const totals = computeGstTotals({
    subtotal: Number.isFinite(qtyNum) && Number.isFinite(rateNum) ? qtyNum * rateNum : 0,
    gstPercent: gstPct,
    taxType: previewTaxType,
  });
  const taxCells = previewTaxType
    ? roundedRuleTaxRows(totals.gstPercent, totals.gstTotal, previewTaxType)
    : [{ label: `GST (${totals.gstPercent}%)`, amount: totals.gstTotal }];

  const onSave = (): void => {
    setErr(null);
    if (!jwId) {
      setErr('Select a JWSO');
      return;
    }
    if (!lineId) {
      setErr('Select a JW line');
      return;
    }
    if (!qty.trim() || !Number.isInteger(qtyNum) || qtyNum <= 0) {
      setErr('Invoice Qty: whole numbers only, 1 or more.');
      return;
    }
    if (pickedBillable && qtyNum > pickedBillable.toInvoiceQty) {
      setErr(
        `Invoice Qty (${qtyNum}) cannot be more than To Invoice (${pickedBillable.toInvoiceQty}).`,
      );
      return;
    }
    const input: CreateJwInvoiceInput = {
      invoiceDate: date,
      jobWorkOrderLineId: lineId,
      qty: qtyNum,
      ...(taxType ? { taxType } : {}),
    };
    if (Number.isFinite(rateNum) && rate.trim()) input.rate = rateNum;
    if (remarks.trim()) input.remarks = remarks.trim();

    createMut.mutate(input, {
      onSuccess: (saved) => {
        toast.ok(`JW Invoice ${saved.code} saved`);
        onClose();
      },
      onError: (e) =>
        setErr(
          e instanceof Error ? e.message : 'Could not save Invoice. Check the lines and try again.',
        ),
    });
  };

  return (
    <Modal
      title="🧾 New JW Invoice (Labour)"
      onClose={onClose}
      maxWidth="min(720px, 96vw)"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={createMut.isPending}
            onClick={onSave}
          >
            {createMut.isPending ? (
              <>
                <Loader2 size={14} className="inline animate-spin" /> Saving…
              </>
            ) : (
              'Save Invoice'
            )}
          </button>
        </>
      }
    >
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--sp-3)' }}>
        <div style={{ gridColumn: 'span 2' }}>
          <Field
            label={
              <>
                JWSO No.<span className="req">★</span>
              </>
            }
          >
            <SearchableSelect
              id="jwinv-jwso"
              value={jwId}
              onChange={(id) => {
                setJwId(id);
                setLineId(null);
                setRate('');
                setQty('');
              }}
              onSearch={setJwSearch}
              loading={jwQuery.isFetching}
              error={jwQuery.error}
              // The pre-picked JWSO may sit outside the first 50 the picker
              // lists, so its label comes from the loaded detail.
              valueLabel={
                jwId && jwDetailQ.data?.id === jwId
                  ? `${jwDetailQ.data.code} — ${jwDetailQ.data.customerName ?? ''}`
                  : undefined
              }
              placeholder="🔍 Select JWSO — type number or customer…"
              options={jwHeaders.map((j) => ({
                id: j.jwId,
                code: j.code,
                name: j.customerName ?? '',
              }))}
            />
          </Field>
        </div>

        <PartyFacts
          kind="client"
          id={jwCustomer?.clientId}
          name={jwCustomer?.customerName}
          show={['party', 'gstin', 'address']}
          cellClassNames={{ party: '', gstin: '', address: 'form-span-2' }}
        />

        <div style={{ gridColumn: 'span 2' }}>
          <Field
            label={
              <>
                Ln<span className="req">★</span>
              </>
            }
          >
            <SearchableSelect
              value={lineId}
              disabled={!jwId || jwDetailQ.isFetching || billableQ.isFetching}
              onChange={(id) => onPickLine(id ?? '')}
              options={lineOptions}
              valueLabel={
                pickedLineOption ? `${pickedLineOption.code} — ${pickedLineOption.name}` : undefined
              }
              error={jwDetailQ.error ?? billableQ.error}
              placeholder={
                !jwId
                  ? 'Select a JWSO first…'
                  : jwDetailQ.isFetching || billableQ.isFetching
                    ? 'Loading lines…'
                    : jwDetailQ.isError || billableQ.isError
                      ? (() => {
                          const e = jwDetailQ.error ?? billableQ.error;
                          return e instanceof Error ? e.message : 'Could not load the lines.';
                        })()
                      : jwLines.length === 0
                        ? 'No lines on this JWSO'
                        : 'Select a line…'
              }
            />
          </Field>
        </div>

        <Field label="Invoice Date">
          <input
            type="date"
            className="innovic-input"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field
          label={
            <>
              Invoice Qty<span className="req">★</span>
              {pickedBillable ? ` (To Invoice ${pickedBillable.toInvoiceQty})` : null}
            </>
          }
        >
          <input
            type="number"
            min={1}
            step={1}
            max={pickedBillable?.toInvoiceQty}
            className="innovic-input"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            placeholder="0"
            style={{ fontWeight: 700, color: 'var(--green2)' }}
          />
        </Field>

        <Field label="Rate (per unit)">
          <input
            type="number"
            min={0}
            className="innovic-input"
            value={rate}
            onChange={(e) => setRate(e.target.value)}
            placeholder="0.00"
          />
        </Field>
        <Field label="Tax Type">
          <select
            className="innovic-input"
            value={taxType}
            onChange={(e) =>
              setTaxType(
                e.target.value === 'igst'
                  ? 'igst'
                  : e.target.value === 'sgst_cgst'
                    ? 'sgst_cgst'
                    : '',
              )
            }
            style={{ width: '100%' }}
          >
            <option value="">Auto (from customer&apos;s State)</option>
            <option value="sgst_cgst">SGST + CGST</option>
            <option value="igst">IGST</option>
          </select>
        </Field>
        <Field label="Remarks">
          <input
            type="text"
            className="innovic-input"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Optional note…"
          />
        </Field>
      </div>

      {/* Live preview — Taxable = qty × rate; GST from the JWSO header %. */}
      <div
        style={{
          marginTop: 'var(--sp-4)',
          border: '1px solid var(--border2)',
          borderRadius: 'var(--radius)',
          padding: 'var(--sp-3)',
          background: 'var(--bg3)',
          display: 'grid',
          gridTemplateColumns: `repeat(${taxCells.length + 3}, 1fr)`,
          gap: 'var(--sp-3)',
        }}
      >
        <PreviewCell label="Taxable" value={money(totals.subtotal)} />
        {taxCells.map((c) => (
          <PreviewCell key={c.label} label={c.label} value={money(c.amount)} />
        ))}
        <PreviewCell label="Round-off" value={signedRoundOff(totals.roundOff)} />
        <PreviewCell label="Total" value={money(totals.grandTotal)} accent />
        <div className="text3" style={{ fontSize: 'var(--fs-xs)', gridColumn: '1 / -1' }}>
          qty × rate = taxable · + GST from JWSO
          {previewTaxType ? null : ' · Split by customer state on save'}
        </div>
      </div>

      {err ? (
        <div
          style={{
            marginTop: 'var(--sp-3)',
            padding: 'var(--sp-2)',
            background: 'var(--red3)',
            color: 'var(--red2)',
            borderRadius: 'var(--radius-sm)',
            fontSize: 'var(--fs-sm)',
          }}
        >
          {err}
        </div>
      ) : null}
    </Modal>
  );
}
