// New Invoice — pick an SO, then add invoice lines (card-per-line, like the
// dispatch editor). Type an item code to pick from the SO's invoiceable lines;
// Item Name + Order/Dispatched/Billed/Available auto-fill. Invoice up to the
// available (dispatched − invoiced) qty per line.
// `?dispatchId=` (Create Invoice button on the Dispatch Register) preselects the
// dispatch's SO and prefills the lines from that dispatch.

import { Icon } from '@/ui/core';
import {
  type InvoiceTaxType,
  type InvoiceableLine,
  PLACE_OF_SUPPLY_UNKNOWN_NOTE,
  placeOfSupplyLabel,
} from '@innovic/shared';
import { createRoute, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { useExitConfirm } from '@/lib/exit-guard';
import { useFormDraft } from '@/lib/use-form-draft';
import { itemCodeWithRev } from '@/lib/item-code';
import { useSaveKey } from '@/lib/use-save-key';
import { soNoWithInternal } from '@/lib/so-number';
import { PartyFacts } from '@/components/shared/party-facts';
import { authenticatedRoute } from '@/routes/_authenticated';
import { inrFormat } from '@/lib/print/doc-print';
import { todayIst } from '@/lib/date';
import { useDispatchDetail } from '@/modules/customer-dispatches/api';
import { DEFAULT_TERMS_DAYS, GST_OPTIONS } from '@/modules/invoices/constants';
import { Panel } from '@/ui/data';
import { Banner, useToast } from '@/ui/feedback';
import { FormField, FormGrid, SearchableSelect } from '@/ui/forms';
import { FormActions, PageHeader, useSaveShortcut } from '@/ui/layout';
import { InvoiceTotals } from '../components/invoice-totals';
import {
  useCreateInvoice,
  useFinanceSoOptions,
  useInvoiceableSo,
  useNextInvoiceCode,
} from '../api';

export const invoiceNewRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'invoices/new',
  validateSearch: z.object({ dispatchId: z.string().uuid().optional() }),
  component: InvoiceNewPage,
});

const todayStr = (): string => todayIst();

interface LineCard {
  id: number;
  soLineId: string | null;
  qty: string;
  rate: string;
}

// Shared grid: # | POL | Item Code | Item Name | Pending | Invoice Qty |
// Rate | Amount | ▸ More | ×  — 8 data columns; Order / Dispatched / Invoiced
// open under the card with "▸ More". The 50px slot after '#' is POL — the
// CUSTOMER's own purchase-order line number, which sits immediately before the
// item code everywhere.
const GRID = '30px 50px 1.3fr 1.6fr 78px 84px 96px 110px 64px 30px';

function InvoiceNewPage(): React.JSX.Element {
  const navigate = useNavigate();
  const { dispatchId } = invoiceNewRoute.useSearch();
  const { data: soOpts } = useFinanceSoOptions();
  const { data: next } = useNextInvoiceCode();
  const saveKey = useSaveKey();
  const create = useCreateInvoice(saveKey);
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'invoice_create');
  // Where Cancel goes, and where ESC -> Exit goes. Every other way off the
  // screen (Back link, breadcrumb, browser Back) gets "Are you sure?".
  const goBack = useCallback(() => void navigate({ to: '/invoices' }), [navigate]);
  const toast = useToast();

  const [soId, setSoId] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(todayStr());
  const [termsDays, setTermsDays] = useState(String(DEFAULT_TERMS_DAYS));
  const [gstPercent, setGstPercent] = useState('18');
  // Tax Type: how the GST splits on the invoice. The server sends the default
  // (IGST when the customer's GSTIN state is not the company's).
  const [taxType, setTaxType] = useState<InvoiceTaxType>('sgst_cgst');
  const [remarks, setRemarks] = useState('');
  const [cards, setCards] = useState<LineCard[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const nextId = useRef(1);
  const prefilled = useRef(false);

  const { data: inv } = useInvoiceableSo(soId || undefined);

  // ADR-188 — GST % starts from the SO, Payment Terms from the customer's
  // Payment Days (45 when the customer has none). Both stay editable. A value
  // the user typed after picking the SO is never overwritten; picking another
  // SO clears that and fills both again. Refs, not state, so the reset below
  // is seen by the fill effect in the same commit (effects run in order).
  const termsTouched = useRef(false);
  const gstTouched = useRef(false);
  const taxTypeTouched = useRef(false);
  const filledFor = useRef<string | null>(null);
  const [termsSource, setTermsSource] = useState<'customer' | 'default' | null>('default');
  const [gstSource, setGstSource] = useState<'so' | null>(null);
  const [taxTypeSource, setTaxTypeSource] = useState<'gstin' | null>(null);
  // Place of Supply known for the chosen SO's customer (plan D2, 0186).
  const posKnown = !!inv && inv.salesOrderId === soId && !!inv.placeOfSupply;
  // The picked SO's customer — only once the response is for THIS SO.
  const soCustomer = soId && inv?.salesOrderId === soId ? inv : null;
  // Set when a kept draft (ADR-313) puts an SO back: its GST % / Tax Type /
  // Payment Terms were restored too, so the SO fill below must not overwrite them.
  const restoredFor = useRef<string | null>(null);
  useEffect(() => {
    termsTouched.current = false;
    gstTouched.current = false;
    taxTypeTouched.current = false;
    filledFor.current = null;
    if (restoredFor.current !== null && restoredFor.current === soId) {
      filledFor.current = soId;
      restoredFor.current = null;
    }
  }, [soId]);
  useEffect(() => {
    if (!inv || inv.salesOrderId !== soId || filledFor.current === soId) return;
    filledFor.current = soId;
    if (!gstTouched.current) {
      setGstPercent(String(inv.gstPercent));
      setGstSource('so');
    }
    if (!taxTypeTouched.current) {
      setTaxType(inv.taxType);
      setTaxTypeSource('gstin');
    }
    if (!termsTouched.current) {
      setTermsDays(String(inv.paymentDays ?? DEFAULT_TERMS_DAYS));
      setTermsSource(inv.paymentDays != null ? 'customer' : 'default');
    }
  }, [inv, soId]);

  // Invoicing a specific dispatch: preselect its SO + tag the remarks.
  const { data: fromDispatch } = useDispatchDetail(dispatchId);
  useEffect(() => {
    if (!fromDispatch || fromDispatch.status === 'cancelled') return;
    setSoId((prev) => prev || fromDispatch.salesOrderId);
    setRemarks((prev) => prev || `Against dispatch ${fromDispatch.code}`);
  }, [fromDispatch]);

  // ADR-313 — a half-typed invoice survives a tab switch. One draft per
  // ?dispatchId= so an invoice started from another dispatch never shares it.
  const draft = useFormDraft({
    key: `invoice-new:${dispatchId ?? ''}`,
    ready: true,
    values: {
      soId,
      invoiceDate,
      termsDays,
      gstPercent,
      taxType,
      remarks,
      cards,
      termsSource,
      gstSource,
      taxTypeSource,
    },
    apply: (v) => {
      restoredFor.current = v.soId || null;
      // The restored lines are the user's — the dispatch prefill must not replace them.
      if (v.cards.length > 0) prefilled.current = true;
      setSoId(v.soId);
      setInvoiceDate(v.invoiceDate);
      setTermsDays(v.termsDays);
      setGstPercent(v.gstPercent);
      setTaxType(v.taxType);
      setRemarks(v.remarks);
      setCards(v.cards);
      setTermsSource(v.termsSource);
      setGstSource(v.gstSource);
      setTaxTypeSource(v.taxTypeSource);
      nextId.current = Math.max(nextId.current, ...v.cards.map((c) => c.id + 1));
    },
  });
  const exit = useExitConfirm({ onExit: goBack, draft });

  const lines: InvoiceableLine[] = inv?.lines ?? [];

  // One-time prefill of the line cards from the source dispatch (Create Invoice
  // from the Dispatch Register). Manual SO selection leaves cards empty.
  useEffect(() => {
    if (prefilled.current) return;
    if (!inv || !fromDispatch || fromDispatch.status === 'cancelled') return;
    if (fromDispatch.salesOrderId !== inv.salesOrderId) return;
    const dispatchQty = new Map<string, number>();
    for (const dl of fromDispatch.lines) {
      if (dl.salesOrderLineId) {
        dispatchQty.set(dl.salesOrderLineId, (dispatchQty.get(dl.salesOrderLineId) ?? 0) + dl.qty);
      }
    }
    const built: LineCard[] = [];
    for (const l of inv.lines) {
      const dq = dispatchQty.get(l.salesOrderLineId) ?? 0;
      if (dq > 0) {
        built.push({
          id: nextId.current++,
          soLineId: l.salesOrderLineId,
          qty: String(Math.min(dq, l.availableQty)),
          rate: String(l.rate),
        });
      }
    }
    if (built.length > 0) {
      setCards(built);
      prefilled.current = true;
    }
  }, [inv, fromDispatch]);

  function resolveLine(soLineId: string | null): InvoiceableLine | null {
    if (!soLineId) return null;
    return lines.find((l) => l.salesOrderLineId === soLineId) ?? null;
  }
  function addLine(): void {
    setCards((cs) => [...cs, { id: nextId.current++, soLineId: null, qty: '', rate: '' }]);
  }
  function removeLine(id: number): void {
    setCards((cs) => cs.filter((c) => c.id !== id));
  }
  function patchLine(id: number, patch: Partial<LineCard>): void {
    setCards((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function onSoChange(v: string): void {
    setSoId(v);
    setCards([]);
    setErr(null);
    prefilled.current = true; // manual pick: don't run the dispatch prefill
  }

  // Live totals from the current cards (pre-save preview; server recomputes).
  const subtotal = cards.reduce((s, c) => {
    const l = resolveLine(c.soLineId);
    if (!l) return s;
    const qty = Math.max(0, Math.min(l.availableQty, Number(c.qty) || 0));
    return s + qty * (Number(c.rate) || 0);
  }, 0);
  const gstPctNum = Number(gstPercent || 0);

  async function submit(): Promise<void> {
    setErr(null);
    if (!soId) return setErr('SO No. is required.');
    if (cards.length === 0) return setErr('Add at least one line.');
    const byLine = new Map<string, { qty: number; rate: number }>();
    for (const c of cards) {
      const l = resolveLine(c.soLineId);
      if (!l) return setErr('Pick an item on every line (or remove the empty line).');
      const qty = Math.max(0, Math.min(l.availableQty, Number(c.qty) || 0));
      if (qty <= 0) continue;
      byLine.set(l.salesOrderLineId, { qty, rate: Number(c.rate) || 0 });
    }
    const payloadLines = [...byLine.entries()].map(([salesOrderLineId, v]) => ({
      salesOrderLineId,
      qty: v.qty,
      rate: v.rate,
    }));
    if (payloadLines.length === 0) return setErr('Enter an Invoice Qty on at least one line.');
    try {
      const created = await create.mutateAsync({
        salesOrderId: soId,
        invoiceDate,
        paymentTermsDays: Number(termsDays) || 0,
        gstPercent: Number(gstPercent) || 0,
        taxType,
        remarks: remarks || undefined,
        lines: payloadLines,
      });
      toast.ok(`Invoice ${created.code} saved`);
      exit.leave(() => void navigate({ to: '/invoices/$id', params: { id: created.id } }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not save Invoice. Try again.');
    }
  }

  // Ctrl+S runs the same Save as the Save button, only while it is enabled.
  const submitRef = useRef(submit);
  submitRef.current = submit;
  const runSave = useCallback(() => void submitRef.current(), []);
  useSaveShortcut(runSave, !create.isPending);
  const dirty = cards.length > 0 || remarks !== '' || (soId !== '' && !dispatchId);

  // SO picker rows: "SO code — Customer", filtered client-side over the list
  // already loaded (no server search on this endpoint).
  const soOptions = useMemo(
    () =>
      (soOpts?.options ?? []).map((o) => ({
        id: o.salesOrderId,
        code: soNoWithInternal(o.soCode, o.soInternalNo),
        name: o.customer ?? '',
      })),
    [soOpts],
  );
  const soValueLabel = useMemo(() => {
    const o = soOptions.find((x) => x.id === soId);
    return o ? `${o.code} — ${o.name}` : undefined;
  }, [soOptions, soId]);

  // ▸ More — the reference quantities (Order / Dispatched / Billed) per card.
  const [openMore, setOpenMore] = useState<ReadonlySet<number>>(new Set());
  const toggleMore = (id: number): void =>
    setOpenMore((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (eff && !perms.entry) {
    return (
      <div className="empty-state" style={{ color: 'var(--amber2)', padding: 40 }}>
        You do not have permission to create Invoices. Ask an admin.
      </div>
    );
  }

  return (
    <div>
      {exit.dialog}
      <PageHeader title="New Invoice" backLabel="Back to Invoices" onBack={goBack} />
      {draft.band}

      {/* Place of Supply unknown (warn mode) — screen only, never printed. */}
      {inv && inv.salesOrderId === soId && !inv.placeOfSupply ? (
        <Banner tone="warn">{PLACE_OF_SUPPLY_UNKNOWN_NOTE}</Banner>
      ) : null}

      <Panel title="Invoice Details">
        {fromDispatch && fromDispatch.status !== 'cancelled' ? (
          <div style={{ marginBottom: 'var(--sp-3)' }}>
            <span
              style={{
                display: 'inline-block',
                background: 'var(--bg3)',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius)',
                padding: '4px 10px',
                fontSize: 'var(--fs-xs)',
              }}
            >
              From Dispatch <b style={{ color: 'var(--cyan)' }}>{fromDispatch.code}</b>
            </span>
          </div>
        ) : null}
        <FormGrid>
          {/* Row 1 — SO No. · Invoice No. · Invoice Date (6 + 3 + 3). */}
          <FormField label="SO No." required size="lg" htmlFor="invoiceSo">
            <SearchableSelect
              id="invoiceSo"
              value={soId || null}
              // The picker reports null the moment the user starts typing. Only a
              // real pick may change the SO: clearing it wipes every line card.
              onChange={(id) => {
                if (id) onSoChange(id);
              }}
              options={soOptions}
              valueLabel={soValueLabel}
              placeholder="🔍 Type SO number or customer…"
              emptyText="No SOs match."
            />
          </FormField>
          <FormField label="Invoice No." size="sm" htmlFor="invoiceNo">
            <input
              id="invoiceNo"
              className="innovic-input"
              readOnly
              value={next?.code ?? '(auto on save)'}
            />
          </FormField>
          <FormField label="Invoice Date" size="sm" htmlFor="invoiceDate">
            <input
              id="invoiceDate"
              type="date"
              className="innovic-input"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
            />
          </FormField>

          {/* Row 1b — Customer · GSTIN · Customer Address (4 + 4 + 4), read-only
              off the picked SO's customer master. */}
          <PartyFacts
            kind="client"
            id={soCustomer?.clientId}
            name={soCustomer?.customer ?? soOptions.find((x) => x.id === soId)?.name}
            show={['party', 'gstin', 'address']}
          />

          {/* Row 2 — Payment Terms · GST % · Tax Type (3 + 3 + 3); Remarks (6) wraps. */}
          <FormField
            label="Payment Terms (days)"
            size="sm"
            htmlFor="termsDays"
            help={
              termsSource === 'customer'
                ? 'From customer'
                : termsSource === 'default'
                  ? `Default ${DEFAULT_TERMS_DAYS} days`
                  : undefined
            }
          >
            <input
              id="termsDays"
              type="number"
              className="innovic-input"
              min={0}
              style={{ textAlign: 'right' }}
              value={termsDays}
              onChange={(e) => {
                termsTouched.current = true;
                setTermsSource(null);
                setTermsDays(e.target.value);
              }}
            />
          </FormField>
          <FormField
            label="GST %"
            size="sm"
            htmlFor="gstPercent"
            help={gstSource === 'so' ? 'From SO' : undefined}
          >
            <select
              id="gstPercent"
              className="innovic-select"
              value={gstPercent}
              onChange={(e) => {
                gstTouched.current = true;
                setGstSource(null);
                setGstPercent(e.target.value);
              }}
            >
              {/* The SO may carry a rate outside the usual slabs — keep it
                  selectable rather than silently showing the first option. */}
              {(GST_OPTIONS.includes(gstPercent) ? GST_OPTIONS : [...GST_OPTIONS, gstPercent]).map(
                (g) => (
                  <option key={g} value={g}>
                    {g}%
                  </option>
                ),
              )}
            </select>
          </FormField>
          <FormField
            label="Tax Type"
            size="sm"
            htmlFor="invoiceTaxType"
            help={
              posKnown
                ? `From Place of Supply: ${placeOfSupplyLabel(inv?.placeOfSupply)}`
                : taxTypeSource === 'gstin'
                  ? "Place of Supply unknown — the company's State is used"
                  : undefined
            }
          >
            {/* Known Place of Supply → the tax type is decided by it (the server
                refuses a different one); unknown → the user may choose. */}
            <select
              id="invoiceTaxType"
              className="innovic-select"
              disabled={posKnown}
              value={taxType}
              onChange={(e) => {
                taxTypeTouched.current = true;
                setTaxTypeSource(null);
                setTaxType(e.target.value === 'igst' ? 'igst' : 'sgst_cgst');
              }}
            >
              <option value="sgst_cgst">SGST + CGST</option>
              <option value="igst">IGST</option>
            </select>
          </FormField>
          <FormField label="Remarks" size="lg" htmlFor="invoiceRemarks">
            <input
              id="invoiceRemarks"
              className="innovic-input"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </FormField>
        </FormGrid>
      </Panel>

      {soId ? (
        <Panel
          title="Items"
          actions={
            <button type="button" className="btn btn-ghost btn-sm" onClick={addLine}>
              <Icon name="plus" size={14} /> Add Line
            </button>
          }
        >
          {cards.length > 0 ? (
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: GRID,
                gap: 'var(--sp-2)',
                padding: '0 10px 4px',
                fontSize: 'var(--fs-xs)',
                fontWeight: 700,
                color: 'var(--text3)',
              }}
            >
              <span style={{ textAlign: 'center' }}>Ln</span>
              <span style={{ textAlign: 'center', color: 'var(--purple)' }}>POL</span>
              <span>
                Item Code<span className="req">★</span>
              </span>
              <span>Item Name</span>
              <span style={{ textAlign: 'center', color: 'var(--amber2)' }}>To Invoice</span>
              <span style={{ textAlign: 'center', color: 'var(--green2)' }}>
                Invoice Qty<span className="req">★</span>
              </span>
              <span style={{ textAlign: 'right' }}>Rate</span>
              <span style={{ textAlign: 'right' }}>Amount</span>
              <span />
              <span />
            </div>
          ) : null}

          {cards.map((card, idx) => {
            const line = resolveLine(card.soLineId);
            const usedElsewhere = new Set(
              cards.filter((c) => c.id !== card.id && c.soLineId).map((c) => c.soLineId),
            );
            const opts = lines
              .filter((l) => !usedElsewhere.has(l.salesOrderLineId))
              // The dropdown labels each option with the drawing revision —
              // "IN-IT-0007/B" — because two SO lines for the same part at
              // different revisions are otherwise indistinguishable here.
              // What the picker SUBMITS is still the SO line id, so this is
              // a label only; a line with no revision keeps the bare code.
              .map((l) => ({
                id: l.salesOrderLineId,
                code: itemCodeWithRev(l.itemCode, l.itemRevision, '') || null,
                name: l.itemName,
              }));
            // Same clamp the subtotal above uses — a preview only; the server
            // recomputes every amount.
            const lineAmount = line
              ? Math.max(0, Math.min(line.availableQty, Number(card.qty) || 0)) *
                (Number(card.rate) || 0)
              : 0;
            const moreOpen = openMore.has(card.id);
            return (
              <div
                key={card.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: GRID,
                  gap: 'var(--sp-2)',
                  alignItems: 'center',
                  background: 'var(--bg)',
                  border: '1px solid var(--border)',
                  borderRadius: 'var(--radius2)',
                  padding: 10,
                  marginBottom: 'var(--sp-2)',
                }}
              >
                <span
                  className="mono fw-700"
                  style={{ textAlign: 'center', color: 'var(--text3)' }}
                >
                  {idx + 1}
                </span>
                <span
                  className="mono fw-700"
                  style={{ textAlign: 'center', color: 'var(--purple)' }}
                >
                  {line?.clientPoLineNo ?? '—'}
                </span>
                <SearchableSelect
                  value={card.soLineId}
                  onChange={(id) => {
                    const l = id ? lines.find((x) => x.salesOrderLineId === id) : null;
                    patchLine(card.id, { soLineId: id, ...(l ? { rate: String(l.rate) } : {}) });
                  }}
                  onSearch={() => {}}
                  options={opts}
                  placeholder="🔍 code or name…"
                  emptyText="No items to invoice"
                  // Item Code field shows the code only; the adjacent Item
                  // Name field carries the name. The open dropdown still
                  // renders "CODE — Name" so you can search by either.
                  selectedLabel={(o) => o.code ?? o.name}
                  valueLabel={
                    line
                      ? itemCodeWithRev(line.itemCode, line.itemRevision, line.itemName)
                      : undefined
                  }
                />
                <input
                  className="innovic-input"
                  readOnly
                  placeholder="auto-filled"
                  value={line?.itemName ?? ''}
                  style={{ background: 'var(--bg2)', color: 'var(--text2)' }}
                />
                <span className="mono fw-700 amber" style={{ textAlign: 'center' }}>
                  {line ? line.availableQty : '—'}
                </span>
                <input
                  type="number"
                  className="innovic-input fw-700 green"
                  min={0}
                  max={line?.availableQty ?? undefined}
                  value={card.qty}
                  disabled={!line || line.availableQty <= 0}
                  onChange={(e) => patchLine(card.id, { qty: e.target.value })}
                  onBlur={(e) => {
                    if (!line) return;
                    const clamped = Math.max(
                      0,
                      Math.min(line.availableQty, Number(e.target.value) || 0),
                    );
                    patchLine(card.id, {
                      qty: e.target.value.trim() === '' ? '' : String(clamped),
                    });
                  }}
                  style={{ textAlign: 'center' }}
                />
                <input
                  type="number"
                  className="innovic-input"
                  min={0}
                  step="0.01"
                  value={card.rate}
                  disabled={!line}
                  // ADR-185 — an invoice bills at the SO rate (the server
                  // refuses any other); a price change is made on the SO.
                  // A line with no SO rate (0) is priced here.
                  readOnly={Number(line?.rate ?? 0) > 0}
                  title="The SO rate. To bill a different price, change it on the Sales Order."
                  onChange={(e) => patchLine(card.id, { rate: e.target.value })}
                  style={{ textAlign: 'right' }}
                />
                <span className="mono fw-700" style={{ textAlign: 'right' }}>
                  {line ? `₹${inrFormat(lineAmount)}` : '—'}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-expanded={moreOpen}
                  title="Order, Dispatched and Billed qty for this line"
                  onClick={() => toggleMore(card.id)}
                >
                  {moreOpen ? '▾' : '▸ More'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  title="Remove line"
                  onClick={() => removeLine(card.id)}
                  style={{ color: 'var(--red2)' }}
                >
                  <Icon name="x" size={14} />
                </button>
                {moreOpen ? (
                  <div
                    className="text3"
                    style={{
                      gridColumn: '1 / -1',
                      display: 'flex',
                      gap: 'var(--sp-4)',
                      justifyContent: 'flex-end',
                      fontSize: 'var(--fs-xs)',
                    }}
                  >
                    <span>
                      Order Qty <b className="mono text2">{line ? line.orderQty : '—'}</b>
                    </span>
                    <span>
                      Dispatched <b className="mono green">{line ? line.dispatchedQty : '—'}</b>
                    </span>
                    <span>
                      Billed <b className="mono text2">{line ? line.invoicedQty : '—'}</b>
                    </span>
                  </div>
                ) : null}
              </div>
            );
          })}

          {/* Totals — right-aligned under the Amount column, one per row. */}
          <InvoiceTotals subtotal={subtotal} gstPercent={gstPctNum} taxType={taxType} />
        </Panel>
      ) : null}
      <FormActions
        dirty={dirty}
        note={
          err ? (
            <Banner tone="error" role="alert" flush>
              {err}
            </Banner>
          ) : undefined
        }
      >
        <button type="button" className="btn btn-ghost" onClick={() => exit.leave(goBack)}>
          Cancel
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={create.isPending}
          onClick={() => void submit()}
        >
          {create.isPending ? 'Saving…' : 'Save Invoice'}
        </button>
      </FormActions>
    </div>
  );
}
