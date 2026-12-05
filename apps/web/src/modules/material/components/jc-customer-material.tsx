// ADR-332 — a Job-Work Job Card's material is the customer's -RM, issued as
// Customer Material Issues (IN-PMI-#####), never from own stock. The JC
// Material tab shows it here instead of the store requirement table: one row
// for the RM (one fact per column, numbers right) and the issues behind it.
import type { JcCustomerMaterial } from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { fmtDate } from '@/lib/date';
import { type DataTableColumn, DataTable } from '@/ui/data';

type Issue = JcCustomerMaterial['issues'][number];

const RM_COLUMNS: DataTableColumn<JcCustomerMaterial>[] = [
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
    align: 'left',
    ellipsis: true,
    render: (r) => r.rmItemName || '—',
    title: (r) => r.rmItemName ?? '',
  },
  {
    id: 'uom',
    header: 'UOM',
    nowrap: true,
    className: 'text3',
    render: (r) => r.uom || '—',
  },
  {
    id: 'required',
    header: 'Required',
    align: 'right',
    nowrap: true,
    className: 'mono',
    render: (r) => r.requiredQty,
  },
  {
    id: 'issued',
    header: 'Issued',
    align: 'right',
    nowrap: true,
    className: 'mono',
    render: (r) => r.issuedQty,
  },
  {
    id: 'returned',
    header: 'Returned to Store',
    align: 'right',
    nowrap: true,
    className: 'mono',
    render: (r) => r.returnedToStoreQty,
  },
  {
    id: 'to_issue',
    header: 'To Issue',
    align: 'right',
    nowrap: true,
    className: 'mono fw-700',
    render: (r) => r.toIssueQty,
  },
  {
    id: 'party_stock',
    header: 'Customer Store Balance',
    align: 'right',
    nowrap: true,
    className: 'mono',
    render: (r) => r.partyStockQty,
  },
];

const ISSUE_COLUMNS: DataTableColumn<Issue>[] = [
  {
    id: 'issue_no',
    header: 'Issue No.',
    nowrap: true,
    render: (i) => (
      <Link
        to="/party-grn"
        search={{ tab: 'issue', search: i.code }}
        className="td-code"
        style={{ color: 'var(--cyan)' }}
      >
        {i.code}
      </Link>
    ),
  },
  {
    id: 'issue_date',
    header: 'Issue Date',
    nowrap: true,
    className: 'text2',
    render: (i) => fmtDate(i.issueDate),
  },
  {
    id: 'issue_qty',
    header: 'Issue Qty',
    align: 'right',
    nowrap: true,
    className: 'mono fw-700',
    render: (i) => i.qty,
  },
  {
    id: 'returned',
    header: 'Returned to Store',
    align: 'right',
    nowrap: true,
    className: 'mono',
    render: (i) => (i.returnedToStoreQty > 0 ? i.returnedToStoreQty : '—'),
  },
  {
    id: 'issued_to',
    header: 'Issued To',
    align: 'left',
    ellipsis: true,
    render: (i) => i.issuedTo || '—',
    title: (i) => i.issuedTo ?? '',
  },
  {
    id: 'purpose',
    header: 'Purpose',
    align: 'left',
    ellipsis: true,
    className: 'text3',
    render: (i) => i.purpose || '—',
    title: (i) => i.purpose ?? '',
  },
];

export function JcCustomerMaterialTable({ cm }: { cm: JcCustomerMaterial }): React.JSX.Element {
  return (
    <div>
      <DataTable columns={RM_COLUMNS} rows={[cm]} rowKey={() => 'rm'} />
      {cm.issues.length > 0 ? (
        <div style={{ marginTop: 'var(--sp-3)' }}>
          <div className="fw-700" style={{ fontSize: 'var(--fs-sm)', marginBottom: 'var(--sp-2)' }}>
            Customer Material Issues
          </div>
          <DataTable columns={ISSUE_COLUMNS} rows={cm.issues} rowKey={(i) => i.id} />
        </div>
      ) : null}
    </div>
  );
}
