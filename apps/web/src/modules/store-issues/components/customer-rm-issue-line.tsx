// ADR-332 (D2-2) — Customer RM mode of the Item Issue form. A Job-Work Job
// Card's material is the customer's -RM item; it is issued as a Customer
// Material Issue (IN-PMI-#####) through POST /party-material-issues, never as a
// store slip. This is the ONE locked line that replaces the lines editor.
// The figures shown (Required / Issued / Returned to Store / To Issue /
// Customer Store Balance) come from the JC Material read — the SAME reader the
// JC Material tab uses (§26.3). GET /party-material-issues/issuable only gives
// the ids, the refusal and the Qty cap (min of JC need and JWSO-line balance).
import type { JcCustomerMaterial, PartyMaterialIssuable } from '@innovic/shared';
import { type DataTableColumn, DataTable } from '@/ui/data';
import { Input } from '@/ui/forms';

/** Why nothing can be issued, or null when a qty may be typed. */
export function customerRmBlockReason(
  iss: PartyMaterialIssuable | undefined,
  jcCode: string | undefined,
): string | null {
  if (!iss) return null;
  if (iss.blockedReason) return iss.blockedReason;
  if (iss.issuable > 0) return null;
  if (iss.orderQty > 0 && iss.netIssuedQty >= iss.orderQty)
    return `${jcCode ?? 'This Job Card'} already has all ${iss.orderQty} pieces of material issued.`;
  return `Nothing can be issued — accepted and not yet issued on the JWSO line ${iss.lineBalance}, Job Card still needs ${iss.jcRemaining}.`;
}

/** Typed qty → a whole number within To Issue, or the message to show. */
export function parseCustomerRmQty(
  qtyText: string,
  iss: PartyMaterialIssuable,
): { ok: true; qty: number } | { ok: false; error: string } {
  const q = Number(qtyText);
  if (!qtyText.trim() || !Number.isFinite(q) || q <= 0)
    return { ok: false, error: 'Enter the Issue Qty (more than 0).' };
  if (!Number.isInteger(q)) return { ok: false, error: 'Issue Qty is whole pieces — no decimals.' };
  if (q > iss.issuable)
    return { ok: false, error: `Issue Qty ${q} is more than To Issue ${iss.issuable}.` };
  return { ok: true, qty: q };
}

interface Props {
  issuable: PartyMaterialIssuable | undefined;
  /** JcMaterial.customerMaterial — the figures shown (same as the JC Material tab). */
  figures: JcCustomerMaterial | null | undefined;
  loading: boolean;
  error: Error | null;
  jcCode: string | undefined;
  qtyText: string;
  onQtyChange: (v: string) => void;
  canEnter: boolean;
}

type Row = JcCustomerMaterial & { cap: number };

export function CustomerRmIssueLine({
  issuable,
  figures,
  loading,
  error,
  jcCode,
  qtyText,
  onQtyChange,
  canEnter,
}: Props): React.JSX.Element {
  const block = customerRmBlockReason(issuable, jcCode);
  const cap = issuable?.issuable ?? 0;
  // The JC still needs more than can be issued now: the JWSO line has not
  // received / accepted enough customer material yet.
  const short = !block && figures != null && cap > 0 && cap < figures.toIssueQty;
  const columns: DataTableColumn<Row>[] = [
    {
      id: 'rm_code',
      header: 'Customer RM',
      nowrap: true,
      render: (r) => (
        <span className="td-code mono fw-700" style={{ color: 'var(--text)' }}>
          {r.rmItemCode ?? '—'}
        </span>
      ),
    },
    {
      id: 'rm_name',
      header: 'Item Name',
      ellipsis: true,
      render: (r) => r.rmItemName || '—',
      title: (r) => r.rmItemName ?? '',
    },
    { id: 'uom', header: 'UOM', nowrap: true, className: 'text3', render: (r) => r.uom || '—' },
    {
      id: 'required',
      header: 'Required',
      kind: 'num',
      nowrap: true,
      className: 'mono',
      render: (r) => r.requiredQty,
    },
    {
      id: 'issued',
      header: 'Issued',
      kind: 'num',
      nowrap: true,
      className: 'mono',
      render: (r) => r.issuedQty,
    },
    {
      id: 'returned',
      header: 'Returned to Store',
      kind: 'num',
      nowrap: true,
      className: 'mono',
      render: (r) => r.returnedToStoreQty,
    },
    {
      id: 'to_issue',
      header: 'To Issue',
      kind: 'num',
      nowrap: true,
      className: 'mono fw-700',
      render: (r) => r.toIssueQty,
    },
    {
      id: 'party_stock',
      header: 'Customer Store Balance',
      kind: 'num',
      nowrap: true,
      className: 'mono',
      render: (r) => r.partyStockQty,
    },
    {
      id: 'issue_qty',
      header: 'Issue Qty',
      kind: 'num',
      nowrap: true,
      render: (r) =>
        block || !canEnter ? (
          <span className="text3">—</span>
        ) : (
          <Input
            type="number"
            min={1}
            max={r.cap}
            step={1}
            mono
            className="fw-700"
            style={{ textAlign: 'center' }}
            fieldWidth="xs"
            value={qtyText}
            onChange={(e) => onQtyChange(e.target.value)}
            onWheel={(e) => e.currentTarget.blur()}
            aria-label={`Issue Qty for ${r.rmItemCode ?? 'Customer RM'}`}
          />
        ),
    },
  ];

  return (
    <div>
      <DataTable
        editable
        columns={columns}
        rows={figures ? [{ ...figures, cap }] : []}
        rowKey={() => 'customer-rm'}
        loading={loading}
        empty={error ? error.message : 'Could not read the customer RM for this Job Card.'}
      />
      {block ? (
        <div
          role="alert"
          style={{ color: 'var(--red2)', fontSize: 'var(--fs-sm)', marginTop: 'var(--sp-2)' }}
        >
          {block}
        </div>
      ) : null}
      {short ? (
        <div className="text3" style={{ fontSize: 'var(--fs-sm)', marginTop: 'var(--sp-2)' }}>
          Only {cap} can be issued now — the rest is not yet received / accepted from the customer.
        </div>
      ) : null}
      {figures && !canEnter ? (
        <div className="text3" style={{ fontSize: 'var(--fs-sm)', marginTop: 'var(--sp-2)' }}>
          Your access does not include Customer Material entry.
        </div>
      ) : null}
    </div>
  );
}
