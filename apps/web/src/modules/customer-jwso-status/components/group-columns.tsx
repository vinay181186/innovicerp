// Customer JWSO Status (ADR-337) — the main table's columns and band per view.
// Every figure is the group's shared summary; the Total row is the summary of
// all the lines shown (distinct JWSOs), never a sum of the rows.

import {
  type CjsPendingChoice,
  type CjsStatusChoice,
  type CustomerJwsoSummary,
  cjsItemLabel,
} from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { fmtQty } from '@/lib/qty-format';
import { twoLineHead } from '@/modules/jwso-line-status/components/columns';
import { StatusBadge } from '@/ui/core';
import {
  type DataTableColumn,
  type SortableValue,
  createdByColumn,
  leadColumns,
  srNoColumn,
} from '@/ui/data';
import type { DataTableHeadGroup } from '@/ui/data/data-table-types';
import type { CjsGroup, CjsView } from '../lib/groups';

type Col = DataTableColumn<CjsGroup>;
/** Where a click on a Customer-wise cell goes: JWSO-wise of that customer. */
export interface CjsDrill {
  pending?: CjsPendingChoice;
  status?: CjsStatusChoice;
}
type OnDrill = (g: CjsGroup, to: CjsDrill) => void;

interface Figure {
  key: keyof CustomerJwsoSummary;
  head: string;
  /** Name in Columns ▾, where the band above is not seen. */
  label?: string;
  red?: boolean;
  /** First column of its band. */
  grp?: boolean;
  drill?: CjsDrill;
}

const LINES: Figure = { key: 'lines', head: 'Lines' };
const ORDER_QTY: Figure = { key: 'orderQty', head: 'Order Qty' };
const LEAD_FIGURES: Record<CjsView, Figure[]> = {
  customer: [
    { key: 'openJwso', head: 'Open JWSO', drill: { status: 'open' } },
    { key: 'closedJwso', head: 'Closed JWSO', drill: { status: 'closed' } },
    LINES,
    ORDER_QTY,
  ],
  jwso: [LINES, ORDER_QTY],
  item: [{ key: 'jwso', head: 'JWSOs' }, LINES, ORDER_QTY],
};

const pendingFigure = (
  key: keyof CustomerJwsoSummary,
  label: string,
  pending: CjsPendingChoice,
): Figure => ({ key, head: 'Pending', label, red: true, grp: true, drill: { pending } });

const FIGURES: Figure[] = [
  { ...pendingFigure('notPlanned', 'Not Planned', 'plan'), head: 'Not Planned' },
  { key: 'planned', head: 'Planned' },
  pendingFigure('rcPending', 'RC Pending', 'rc'),
  { key: 'rcApproved', head: 'Approved', label: 'RC Approved' },
  pendingFigure('proPending', 'PRO Pending', 'pro'),
  { key: 'proOpen', head: 'Open', label: 'PRO Open' },
  { key: 'proClosed', head: 'Closed', label: 'PRO Closed' },
  { key: 'jcOpen', head: 'Open', label: 'JC Open', grp: true, drill: { pending: 'jc' } },
  { key: 'jcQcPending', head: 'QC Pending', label: 'JC QC Pending', drill: { pending: 'jc' } },
  { key: 'jcCompleted', head: 'Completed', label: 'JC Completed' },
  { key: 'completedQty', head: 'Completed Qty', grp: true },
  { key: 'balanceQty', head: 'Balance Qty', red: true },
  { key: 'dispatchQty', head: 'Dispatch Qty' },
];

/** The band above the headings. JWSO-wise ends with an unnamed cell for
 *  Created By (off until ticked in Columns ▾). */
export function groupBand(view: CjsView): DataTableHeadGroup[] {
  const lead = { customer: 6, jwso: 8, item: 6 }[view];
  const name = { customer: 'CUSTOMER', jwso: 'ORDER', item: 'ITEM' }[view];
  const cell = (span: number, label: string, band: string): DataTableHeadGroup => ({
    span,
    label,
    className: `cjs-band cjs-band-${band}`,
  });
  return [
    cell(lead, name, 'lead'),
    cell(2, 'PLAN', 'plan'),
    cell(2, 'ROUTE CARD', 'rc'),
    cell(3, 'PRODUCTION ORDER', 'pro'),
    cell(3, 'JOB CARD', 'jc'),
    cell(3, 'QTY', 'qty'),
    ...(view === 'jwso' ? [cell(1, '', 'lead')] : []),
  ];
}

function Go({
  children,
  onGo,
}: {
  children: React.ReactNode;
  onGo: () => void;
}): React.JSX.Element {
  return (
    <button type="button" className="cjs-go dt-open" onClick={onGo}>
      {children}
    </button>
  );
}

function redIf(red: boolean | undefined, v: number): React.ReactNode {
  const text = fmtQty(v, '0');
  return red && v > 0 ? <span className="cjs-red">{text}</span> : text;
}

function figureCol(f: Figure, total: CustomerJwsoSummary, onDrill: OnDrill | null): Col {
  const cls = f.grp ? 'cjs-grp' : undefined;
  const { drill } = f;
  return {
    id: f.key,
    header: twoLineHead(f.head),
    label: f.label ?? f.head,
    kind: 'num',
    nowrap: true,
    // The table measures its rows only: keep room for a longer Total.
    minWidth: fmtQty(total[f.key], '0').length * 9 + 12,
    headClassName: cls,
    className: cls,
    sortField: f.key,
    render: (g) => {
      const v = g.sum[f.key];
      const shown = redIf(f.red, v);
      return drill && onDrill && v > 0 ? <Go onGo={() => onDrill(g, drill)}>{shown}</Go> : shown;
    },
    total: redIf(f.red, total[f.key]),
  };
}

function nameCol(id: string, head: string, get: (g: CjsGroup) => string | null): Col {
  return {
    id,
    header: twoLineHead(head),
    label: head,
    kind: 'text',
    ellipsis: true,
    sortField: id,
    render: (g) => get(g) ?? '—',
    title: (g) => get(g) ?? '',
  };
}

function leadOf(view: CjsView, onDrill: OnDrill): Col[] {
  if (view === 'customer')
    return [
      srNoColumn<CjsGroup>(1),
      {
        ...nameCol('customer', 'Customer', (g) => g.first.customerName),
        render: (g) => <Go onGo={() => onDrill(g, {})}>{g.first.customerName ?? '—'}</Go>,
        total: 'Total',
      },
    ];
  if (view === 'item')
    return [
      srNoColumn<CjsGroup>(1),
      {
        id: 'item_code',
        header: 'Item Code',
        kind: 'code',
        className: 'td-code',
        nowrap: true,
        sortField: 'item_code',
        render: (g) => (
          <span style={{ color: 'var(--text)', fontWeight: 700 }}>
            {cjsItemLabel(g.first) || '—'}
          </span>
        ),
        total: 'Total',
      },
      nameCol('item_name', 'Item Name', (g) => g.first.partName),
    ];
  return [
    // ADR-261 locked lead block: Sr No · JWSO No. · Created On.
    ...leadColumns<CjsGroup>({
      firstRowNo: 1,
      so: 'jwso',
      soNo: (g) => g.first.jwCode,
      createdOn: (g) => g.first.jwCreatedAt,
      overrides: {
        so_no: {
          sortField: 'so_no',
          total: 'Total',
          render: (g) => (
            <Link
              to="/job-work-orders/$id"
              params={{ id: g.first.jwId }}
              className="dt-open"
              onClick={(e) => e.stopPropagation()}
            >
              {g.first.jwCode}
            </Link>
          ),
        },
        created_on: { sortField: 'created_on' },
      },
    }),
    {
      id: 'jwso_status',
      header: twoLineHead('JWSO Status'),
      label: 'JWSO Status',
      kind: 'badge',
      nowrap: true,
      sortField: 'jwso_status',
      render: (g) => <StatusBadge kind="so" status={g.first.jwStatus} />,
    },
    nameCol('client_po_no', 'Client PO No.', (g) => g.first.clientPoNo),
    nameCol('customer', 'Customer', (g) => g.first.customerName),
  ];
}

export function groupColumns(view: CjsView, total: CustomerJwsoSummary, onDrill: OnDrill): Col[] {
  return [
    ...leadOf(view, onDrill),
    ...[...LEAD_FIGURES[view], ...FIGURES].map((f) =>
      figureCol(f, total, view === 'customer' ? onDrill : null),
    ),
    // ADR-261: Created By last. Off by default: the approved layout has no room for it.
    ...(view === 'jwso'
      ? [
          createdByColumn<CjsGroup>({
            createdByName: (g) => g.first.jwCreatedByName,
            overrides: { hiddenByDefault: true, sortField: 'created_by' },
          }),
        ]
      : []),
  ];
}

/** What each heading sorts on, by `sortField`. */
export const GROUP_SORT: Record<string, (g: CjsGroup) => SortableValue> = {
  customer: (g) => g.first.customerName,
  item_code: (g) => cjsItemLabel(g.first),
  item_name: (g) => g.first.partName,
  so_no: (g) => g.first.jwCode,
  created_on: (g) => g.first.jwCreatedAt,
  jwso_status: (g) => g.first.jwStatus,
  client_po_no: (g) => g.first.clientPoNo,
  created_by: (g) => g.first.jwCreatedByName,
  ...Object.fromEntries(
    [...Object.values(LEAD_FIGURES).flat(), ...FIGURES].map((f) => [
      f.key,
      (g: CjsGroup) => g.sum[f.key],
    ]),
  ),
};
