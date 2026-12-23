// Invoice detail — ports legacy _viewInvoice (L21273, verified) plus the
// _addPayment form (L21243). Legacy renders both as modals off renderInvoices
// (L21096, the router's only `invoices` key L2457); the port is a route with a
// real URL, and add-payment is an inline panel rather than a second modal.
//
// Legacy deltas kept deliberately (do NOT "fix" without reading these):
//  - Legacy's plain lines table (L21303: # / Item / Name / Qty / Rate / Amount)
//    is replaced by the A4 paper preview — the same markup the print emits
//    (user direction 2026-06-06: screen = print; the same direction drives
//    lib/print/letterhead.ts, which names Invoice explicitly). No column is
//    lost: the preview carries Sl/Description/Qty/UOM/Rate/Amount.
//  - Action buttons stay in the page header. Legacy puts them at the end of the
//    modal body (L21306); after a 1123px-tall A4 preview that would bury them.
//  - Status renders as a badge in place of legacy's "(status)" parenthetical
//    in the modal title (L21311). It is the SHARED StatusBadge kind="invoice"
//    (unpaid red / partial amber / paid green) — the same component and the
//    same map the invoices list uses, so one invoice cannot read one colour
//    here and another there. The inline `b-green : b-amber : b-red` ternary
//    this file used to carry is what caused exactly that.
//
// Money: every figure here is server-owned (subtotal/gstAmount/grandTotal/
// totalPaid/balance from service.ts rowToInvoice). `balance` is NOT re-derived
// in the browser — legacy computes it client-side at L21275, we do not.
//
// Known divergence (reported, not fixed here — needs the one shared IST/date
// helper): dates render as raw ISO. Legacy fmt() (L1484) shows "15 Jul 26" and
// the sibling list.tsx carries its own copy of that helper; adding a second
// copy here would be one more of the ~12 divergent fmt()s. All three date
// columns (invoice_date / due_date / payment_date) are `date`, not timestamptz,
// so no UTC-shift bug exists at these render sites.

import { RefreshFailedNote, hardError } from '@/lib/refresh-failed-note';
import {
  PAYMENT_MODES,
  PLACE_OF_SUPPLY_UNKNOWN_NOTE,
  type PaymentMode,
  placeOfSupplyLabel,
} from '@innovic/shared';
import { Link, createRoute } from '@tanstack/react-router';
import { Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { useLinkOpen } from '@/lib/use-link-open';
import { useCanOpen } from '@/components/shared/action-link';
import { useHistoryTab } from '@/components/shared/document-history';
import { PartyFacts } from '@/components/shared/party-facts';
import { RelatedDocsTabs } from '@/components/shared/related-docs-tabs';
import { effectiveFormPerms, useMyAccess } from '@/lib/access-control';
import { authenticatedRoute } from '@/routes/_authenticated';
import { fmtDate, todayIst } from '@/lib/date';
import { runPrint } from '@/lib/print/preview-host';
import { soNoWithInternal } from '@/lib/so-number';
import { useMyCompany } from '@/modules/settings/api';
import { StatusBadge } from '@/ui/core';
import { Banner, useToast } from '@/ui/feedback';
import { Cluster, ClusterFact, ClusterGrid } from '@/ui/forms';
import { ActionMenu, DetailHeader } from '@/ui/layout';
import { useAddPayment, useInvoice } from '../api';
import { CancelDocDialog } from '@/modules/cancel-requests/components/cancel-doc-dialog';
import { CancelPendingBanner } from '@/modules/cancel-requests/components/cancel-pending-banner';
import { SHEET_STYLE } from '@/lib/print/sheet-print';
import { invoiceSheetHtml, printInvoice } from '../lib/print';
import { signedRoundOff } from '@/modules/sales-orders/lib/gst-rows';
import { invoiceTaxSplit } from '../lib/gst-split';

/** Invoice status → the words the user reads; the stored codes are unchanged. */
const INVOICE_STATUS_LABEL: Record<string, string> = {
  unpaid: 'Unpaid',
  partial: 'Partly Paid',
  paid: 'Paid',
  // ADR-202 Phase 3 — a reason-logged cancel replaces editing a statutory doc.
  cancelled: 'Cancelled',
};

export const invoiceDetailRoute = createRoute({
  getParentRoute: () => authenticatedRoute,
  path: 'invoices/$id',
  // ADR-312 — ?open=payment opens the Add Payment form once (where its button shows).
  validateSearch: z.object({ open: z.enum(['payment']).optional().catch(undefined) }),
  component: InvoiceDetailPage,
});

// Legacy renderInvoices L21110 / _viewInvoice L21296 render rupees as
// Math.round + en-IN (whole rupees, no paise) on both list and detail. The
// shared inrFormat() is 2dp and is what the print doc uses — a different
// format for a different surface, matching legacy's own split.
const inr = (v: number): string => `₹${Math.round(v).toLocaleString('en-IN')}`;
// Uses the shared todayIst() helper so the payment-date default is today in
// IST, not the UTC "yesterday" before ~05:30 IST.
const todayStr = (): string => todayIst();

function InvoiceDetailPage(): React.JSX.Element {
  const { id } = invoiceDetailRoute.useParams();
  const { data: inv, isLoading, isError, error, isPlaceholderData } = useInvoice(id);
  const { data: company } = useMyCompany();
  const addPayment = useAddPayment(id);
  const toast = useToast();
  // ADR-234 — the SO No. stays as text (no link) for someone who may not open SOs.
  const canOpen = useCanOpen();
  // The preview is the print: the same Innovic Sheet markup + stylesheet, in an
  // iframe so the sheet's paper styles never leak into the app's own CSS.
  const docHtml = useMemo(
    () =>
      inv
        ? `<!DOCTYPE html><html><head><style>${SHEET_STYLE}.no-print{display:none!important}</style></head><body>${invoiceSheetHtml(inv, company)}</body></html>`
        : '',
    [inv, company],
  );
  const [previewHeight, setPreviewHeight] = useState(1123);

  const [payOpen, setPayOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [payDate, setPayDate] = useState(todayStr());
  const [payAmt, setPayAmt] = useState('');
  // TDS / short amount the customer deducted — counts toward settling.
  const [payTds, setPayTds] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('NEFT');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payErr, setPayErr] = useState<string | null>(null);
  const { data: eff } = useMyAccess();
  const perms = effectiveFormPerms(eff, 'invoice_create');
  // ADR-197 — who did what to this invoice. Before the early returns (hooks rule).
  const historyTab = useHistoryTab({ entity: 'Invoice', entityId: inv?.id, refId: inv?.code });
  const linkOpen = invoiceDetailRoute.useSearch().open;
  const navigate = invoiceDetailRoute.useNavigate();
  useLinkOpen(
    linkOpen,
    Boolean(eff && inv),
    () => {
      if (perms.entry && inv && inv.status !== 'paid' && inv.status !== 'cancelled')
        setPayOpen(true);
    },
    () => void navigate({ search: (prev) => ({ ...prev, open: undefined }), replace: true }),
  );

  if (eff && !perms.view) {
    return (
      <div className="empty-state" style={{ color: 'var(--amber2)', padding: 40 }}>
        You do not have permission to view Invoices. Ask an admin.
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="empty-state" style={{ padding: 40 }}>
        <Loader2 className="inline h-4 w-4 animate-spin" /> Loading…
      </div>
    );
  }
  if (!inv || hardError({ isError, error, isPlaceholderData })) {
    return (
      <div className="empty-state" style={{ padding: 40, color: 'var(--red2)' }}>
        {error instanceof Error ? error.message : 'Could not load invoice. Try again.'}
      </div>
    );
  }

  async function submitPayment(): Promise<void> {
    setPayErr(null);
    const amount = Number(payAmt) || 0;
    const tdsAmount = Number(payTds) || 0;
    if (amount < 0 || tdsAmount < 0) return setPayErr('Amounts cannot be less than 0.');
    if (amount <= 0 && tdsAmount <= 0) {
      return setPayErr('Enter an Amount or a TDS / Short Amount.');
    }
    try {
      await addPayment.mutateAsync({
        paymentDate: payDate,
        amount,
        tdsAmount,
        mode: payMode,
        refNo: payRef || undefined,
        notes: payNotes || undefined,
      });
      toast.ok('Payment saved');
      setPayOpen(false);
      setPayAmt('');
      setPayTds('');
      setPayRef('');
      setPayNotes('');
    } catch (e) {
      setPayErr(e instanceof Error ? e.message : 'Could not save payment. Try again.');
    }
  }

  // `balance` is server-owned
  // (service.ts rowToInvoice L64) — never re-derived here.
  // Money hidden for L1 Viewers: the API nulls the amounts, so the whole
  // money facts, the line rate/amount columns, and the payment amounts
  // are dropped.
  // Told by the server, not inferred from a null money field: a null also means
  // "no value yet", so probing it hid money from users entitled to see it.
  const priceHidden = inv.priceVisible === false;
  // ADR-202 Phase 3 — an invoice is never edited; a correction is a reason-logged
  // cancel. ADR-235: the ONE standard Cancel — Edit sends a Cancel Request,
  // Approve decides it. The dialog's server preview says what blocks it (a
  // payment, a later document), so the action is offered to either tick
  // holder while the invoice is live.
  const isCancelled = inv.status === 'cancelled';
  const canCancel = (perms.edit || perms.approve) && !isCancelled;
  const taxSplit = invoiceTaxSplit({
    gstPercent: inv.gstPercent ?? 0,
    gstAmount: inv.gstAmount ?? 0,
    taxType: inv.taxType,
    roundOff: inv.roundOff,
  });
  // Two accounts, each ending on its result: what was billed, then what is left.
  const billFacts: MoneyFact[] = priceHidden
    ? []
    : [
        { label: 'Subtotal', value: inr(inv.subtotal ?? 0) },
        // ADR-248 — invoiceTaxSplit picks the rule: an invoice issued before
        // round-off (roundOff null) shows exactly what it always did; a new one
        // shows CGST then SGST (or IGST) and its Round-off.
        // The label drops the print's "@" ("CGST 9%"), as it always has.
        ...taxSplit.rows.map((l) => ({
          label: l.label.replace(' @ ', ' '),
          value: inr(l.amount),
          color: 'var(--amber2)',
        })),
        ...(taxSplit.roundOff != null
          ? [{ label: 'Round-off', value: signedRoundOff(taxSplit.roundOff) }]
          : []),
      ];
  const paymentFacts: MoneyFact[] = priceHidden
    ? []
    : [
        { label: 'Grand Total', value: inr(inv.grandTotal ?? 0), color: 'var(--green2)' },
        { label: 'Paid', value: inr(inv.totalPaid ?? 0), color: 'var(--green)' },
        ...((inv.totalTds ?? 0) > 0
          ? [{ label: 'TDS / Short', value: inr(inv.totalTds ?? 0), color: 'var(--purple)' }]
          : []),
        {
          label: 'Outstanding Amount',
          value: inr(inv.balance ?? 0),
          color: (inv.balance ?? 0) > 0 ? 'var(--red)' : 'var(--green)',
        },
      ];

  return (
    <div>
      <RefreshFailedNote show={isError} />
      <DetailHeader
        backTo="/invoices"
        backLabel="Back to Invoices"
        renderLink={(p) => <Link {...p} />}
        code={inv.code}
        name="Invoice"
        badges={
          <StatusBadge
            kind="invoice"
            status={inv.status}
            label={INVOICE_STATUS_LABEL[inv.status] ?? inv.status}
          />
        }
        actions={
          /* One primary next step (Add Payment) + the Actions menu for the rest. */
          <>
            <ActionMenu
              items={[
                {
                  // Opens the in-app Preview box (lib/print/preview-host.tsx).
                  label: 'Preview',
                  onClick: () => {
                    if (!printInvoice(inv, company)) toast.error('Allow popups to print.');
                  },
                },
                {
                  label: 'Download PDF',
                  icon: 'download',
                  onClick: () =>
                    void runPrint(
                      'download',
                      { title: 'Tax Invoice', fileName: inv.code },
                      async () => () => printInvoice(inv, company),
                    ),
                },
                {
                  label: 'Cancel Invoice',
                  onClick: () => setCancelOpen(true),
                  danger: true,
                  hidden: !canCancel,
                },
              ]}
            />
            {perms.entry && inv.status !== 'paid' && !isCancelled ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => setPayOpen((v) => !v)}
              >
                💳 Add Payment
              </button>
            ) : null}
          </>
        }
      >
        <ClusterGrid stack>
          <Cluster name="Against">
            <ClusterFact
              label="Customer"
              empty={!inv.clientName}
              title={inv.clientName ?? undefined}
              value={inv.clientName ?? '—'}
            />
            <ClusterFact
              num
              label="SO No."
              value={
                <Link
                  to="/sales-orders/$id"
                  params={{ id: inv.salesOrderId }}
                  className="fw-700"
                  disabled={!canOpen('/sales-orders/$id')}
                  title={
                    canOpen('/sales-orders/$id')
                      ? undefined
                      : 'You do not have access to Sales Orders'
                  }
                >
                  {inv.soCode ? soNoWithInternal(inv.soCode, inv.soInternalNo) : '—'}
                </Link>
              }
            />
            <ClusterFact num label="Due Date" value={fmtDate(inv.dueDate)} />
            <ClusterFact
              label="Place of Supply"
              empty={!inv.placeOfSupply}
              value={inv.placeOfSupply ? placeOfSupplyLabel(inv.placeOfSupply) : '—'}
            />
            {/* GSTIN · Customer Address (1 + 3) — the invoice's SAVED legal copy
                (owner D1); the server already falls back to the live master for
                an invoice raised before 0186, so no fetch here. */}
            <PartyFacts
              as="cluster"
              kind="client"
              id={null}
              copy={{
                gstin: inv.clientGst,
                addressLine1: inv.clientAddressLine1,
                city: inv.clientCity,
                state: inv.clientState,
                pincode: inv.clientPincode,
              }}
              spans={{ address: 3 }}
            />
          </Cluster>
          {billFacts.length > 0 ? <MoneyCluster name="Bill" facts={billFacts} /> : null}
          {paymentFacts.length > 0 ? <MoneyCluster name="Payment" facts={paymentFacts} /> : null}
        </ClusterGrid>
      </DetailHeader>

      <CancelPendingBanner
        docType="invoice"
        docId={inv.id}
        cancelled={isCancelled}
        {...(canCancel ? { onOpen: () => setCancelOpen(true) } : {})}
      />
      {isCancelled ? (
        <div className="mb-2">
          <Banner
            tone="error"
            accent
            title="Cancelled — this invoice is no longer a live tax document"
          >
            {inv.cancelReason ? (
              <div>
                Reason: <b>{inv.cancelReason}</b>
              </div>
            ) : null}
            {inv.cancelledAt ? (
              <div className="text3" style={{ fontSize: 'var(--fs-xs)', marginTop: 'var(--sp-0)' }}>
                Cancelled {inv.cancelledBy ? `by ${inv.cancelledBy} ` : ''}on{' '}
                {fmtDate(inv.cancelledAt)}
              </div>
            ) : null}
          </Banner>
        </div>
      ) : null}

      {/* Screen only — never on the printed (legal) invoice (plan D2). */}
      {!inv.placeOfSupply ? (
        <div className="mb-2">
          <Banner tone="warn">{PLACE_OF_SUPPLY_UNKNOWN_NOTE}</Banner>
        </div>
      ) : null}

      {/* The invoice keeps its own item names; where the item master's name
          has changed since, show it beside (screen only, plan v3 Step 4). */}
      {inv.lines.some((l) => l.masterItemName && l.masterItemName !== l.itemName) ? (
        <div className="text3" style={{ fontSize: 'var(--fs-xs)', marginBottom: 10 }}>
          {inv.lines
            .filter((l) => l.masterItemName && l.masterItemName !== l.itemName)
            .map((l) => (
              <div key={l.id}>
                Ln {l.lineNo} {l.itemName} — Master: {l.masterItemName}
              </div>
            ))}
        </div>
      ) : null}

      {payOpen ? (
        <div className="panel" style={{ marginBottom: 14 }}>
          <div className="panel-hdr">
            <span className="panel-title">Add Payment</span>
          </div>
          <div className="panel-body">
            <div className="form-grid">
              <div className="form-grp">
                <label className="form-label">Payment Date</label>
                <input
                  type="date"
                  className="innovic-input"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                />
              </div>
              <div className="form-grp">
                {/* Amount or TDS / Short Amount — at least one (the server checks). */}
                <label className="form-label">Amount</label>
                <input
                  type="number"
                  className="innovic-input"
                  min="0"
                  step="0.01"
                  value={payAmt}
                  placeholder={String(Math.round(inv.balance ?? 0))}
                  onChange={(e) => setPayAmt(e.target.value)}
                />
              </div>
              <div className="form-grp">
                <label className="form-label">TDS / Short Amount</label>
                <input
                  type="number"
                  className="innovic-input"
                  min="0"
                  step="0.01"
                  value={payTds}
                  placeholder="0"
                  title="Amount the customer deducted (TDS) or paid short. It counts toward settling the invoice."
                  onChange={(e) => setPayTds(e.target.value)}
                />
              </div>
              <div className="form-grp">
                <label className="form-label">Payment Mode</label>
                <select
                  className="innovic-input"
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value as PaymentMode)}
                >
                  {PAYMENT_MODES.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </div>
              <div className="form-grp">
                <label className="form-label">Reference No.</label>
                <input
                  className="innovic-input"
                  placeholder="UTR / Cheque No."
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                />
              </div>
              <div className="form-grp form-full">
                <label className="form-label">Notes</label>
                <input
                  className="innovic-input"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                />
              </div>
            </div>
            {payErr ? (
              <div
                style={{ color: 'var(--red2)', fontSize: 'var(--fs-sm)', marginTop: 'var(--sp-2)' }}
              >
                {payErr}
              </div>
            ) : null}
            <div
              style={{
                display: 'flex',
                gap: 'var(--sp-2)',
                marginTop: 10,
                justifyContent: 'flex-end',
              }}
            >
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setPayOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={addPayment.isPending}
                onClick={() => void submitPayment()}
              >
                {addPayment.isPending ? 'Saving…' : 'Add Payment'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* A4-portrait paper preview — identical markup to the print output. */}
      <iframe
        title={`Invoice ${inv.code} preview`}
        // Self-built, esc()'d sheet HTML shared with the print window.
        srcDoc={docHtml}
        onLoad={(e) => {
          const h = e.currentTarget.contentDocument?.documentElement.scrollHeight;
          if (h) setPreviewHeight(h);
        }}
        style={{
          display: 'block',
          width: '100%',
          maxWidth: 860,
          height: previewHeight,
          margin: '0 auto 14px',
          border: 'none',
          borderRadius: 'var(--radius-sm)',
        }}
      />

      {inv.payments.length > 0 && !priceHidden ? (
        <div className="panel">
          <div className="panel-hdr">
            <span className="panel-title">Payments ({inv.payments.length})</span>
          </div>
          <div className="tbl-wrap">
            <table className="innovic-table">
              <thead>
                <tr>
                  <th className="th-ctr">Payment Date</th>
                  <th className="th-money">Amount</th>
                  <th className="th-money">TDS / Short</th>
                  <th>Mode</th>
                  <th>Reference No.</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {inv.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="td-ctr" style={{ fontSize: 'var(--fs-xs)' }}>
                      {fmtDate(p.paymentDate)}
                    </td>
                    <td className="mono fw-700 td-money" style={{ color: 'var(--green2)' }}>
                      {inr(p.amount ?? 0)}
                    </td>
                    <td className="mono fw-700 td-money" style={{ color: 'var(--purple)' }}>
                      {(p.tdsAmount ?? 0) > 0 ? inr(p.tdsAmount ?? 0) : '—'}
                    </td>
                    <td style={{ fontSize: 'var(--fs-xs)' }}>{p.mode}</td>
                    <td style={{ fontSize: 'var(--fs-xs)', color: 'var(--purple)' }}>
                      {p.refNo ?? ''}
                    </td>
                    <td style={{ fontSize: 'var(--fs-xs)' }} className="text3">
                      {p.notes ?? ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <RelatedDocsTabs module="invoices" id={inv.id} extraTabs={[historyTab]} />

      {cancelOpen ? (
        <CancelDocDialog
          docType="invoice"
          docId={inv.id}
          docCode={inv.code}
          onClose={() => setCancelOpen(false)}
        />
      ) : null}
    </div>
  );
}

type MoneyFact = { label: string; value: string; color?: string };

/** One account row. It has 2 to 4 facts; the last takes what the row has left. */
function MoneyCluster(props: { name: string; facts: MoneyFact[] }): React.JSX.Element {
  const { name, facts } = props;
  const lastSpan = Math.max(1, 5 - facts.length) as 1 | 2 | 3 | 4;
  return (
    <Cluster name={name}>
      {facts.map((s, i) => (
        <ClusterFact
          key={s.label}
          num
          span={i === facts.length - 1 ? lastSpan : 1}
          label={s.label}
          value={s.color ? <span style={{ color: s.color }}>{s.value}</span> : s.value}
        />
      ))}
    </Cluster>
  );
}
