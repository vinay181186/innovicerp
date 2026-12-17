// Customer JWSO Status (ADR-337) — an opened JWSO / Item row: its lines, one row
// per Production Order / Job Card beside the plan they came from (cjsDocRows).
// A line's own facts show on its first row only.

import {
  type CjsDocRow,
  type CustomerJwsoLine,
  cjsDocRows,
  cjsItemLabel,
  cjsNotPlannedQty,
  lineQty,
} from '@innovic/shared';
import { Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { fmtQty } from '@/lib/qty-format';
import { twoLineHead } from '@/modules/jwso-line-status/components/columns';
import { RcApprovalBadge } from '@/modules/route-cards/components/rc-approval-badge';
import { Badge, StatusBadge } from '@/ui/core';
import { DataTable, type DataTableColumn, type DataTableColumnKind } from '@/ui/data';
import { PENDING_TEXT, jcCompletedText, proIsPending } from '../lib/groups';

export interface LineDocRow {
  key: string;
  line: CustomerJwsoLine;
  d: CjsDocRow;
}
type Row = LineDocRow;
type Col = DataTableColumn<Row>;

const pending = <Badge tone="grey">{PENDING_TEXT}</Badge>;
const red = (v: number): React.ReactNode =>
  v > 0 ? <span className="cjs-red">{fmtQty(v)}</span> : fmtQty(v, '0');

function col(
  head: string,
  kind: DataTableColumnKind,
  render: (r: Row) => React.ReactNode,
  extra: Partial<Col> = {},
): Col {
  return { header: twoLineHead(head), label: head, kind, nowrap: true, render, ...extra };
}

/** A fact of the line: on its first row only. */
function lineCol(
  head: string,
  kind: DataTableColumnKind,
  render: (l: CustomerJwsoLine) => React.ReactNode,
  extra: Partial<Col> = {},
): Col {
  return col(head, kind, (r) => (r.d.first ? render(r.line) : ''), extra);
}

function nameCol(head: string, get: (l: CustomerJwsoLine) => string | null): Col {
  return lineCol(head, 'text', (l) => get(l) ?? '—', {
    className: 'cjs-name',
    title: (r) => (r.d.first ? (get(r.line) ?? '') : ''),
  });
}

/** A document number: the first column of its block. */
function noCol(head: string, render: (d: CjsDocRow) => React.ReactNode): Col {
  return col(head, 'code', (r) => render(r.d), {
    className: 'mono cjs-grp',
    headClassName: 'cjs-grp',
  });
}

const POL = lineCol(
  'POL',
  'code',
  (l) => <span style={{ color: 'var(--purple)' }}>{l.clientPoLineNo ?? '—'}</span>,
  { className: 'mono fw-700', headColor: 'var(--purple)' },
);
const ORDER_QTY = lineCol('Order Qty', 'num', (l) => fmtQty(l.orderQty, '0'));
const NOT_PLANNED = lineCol('Not Planned', 'num', (l) => red(cjsNotPlannedQty(l)));

const PLAN: Col[] = [
  noCol('Plan No.', ({ plan }) =>
    plan ? (
      <Link to="/plans/$id" params={{ id: plan.id }} className="dt-open">
        {plan.code}
      </Link>
    ) : (
      '—'
    ),
  ),
  col('Plan Qty', 'num', ({ d }) => (d.planQty === null ? '' : fmtQty(d.planQty, '0'))),
];

const DOCS: Col[] = [
  noCol('RC No.', ({ rc, rcRepeat }) => {
    if (rcRepeat) return '';
    if (!rc) return '—';
    return (
      <Link to="/route-cards/$id" params={{ id: rc.id }} className="dt-open">
        {rc.code}
      </Link>
    );
  }),
  col('RC Status', 'badge', ({ d: { rc, rcRepeat } }) => {
    if (rcRepeat) return '';
    if (!rc) return pending;
    return <RcApprovalBadge status={rc.status} />;
  }),
  noCol('PRO No.', ({ pro }) =>
    pro ? (
      <Link to="/production-orders/$id" params={{ id: pro.id }} className="dt-open">
        {pro.code}
      </Link>
    ) : (
      '—'
    ),
  ),
  col('PRO Status', 'badge', ({ d }) => {
    if (d.pro) return <StatusBadge kind="prodorder" status={d.pro.status} />;
    return proIsPending(d) ? pending : '—';
  }),
  noCol('JC No.', ({ jc }) =>
    jc ? (
      <Link to="/job-cards/$id" params={{ id: jc.id }} className="dt-open">
        {jc.code}
      </Link>
    ) : (
      '—'
    ),
  ),
  col('JC Status', 'badge', ({ d }) =>
    d.jc ? <StatusBadge kind="jc" status={d.jc.status} /> : pending,
  ),
  col('Completed Qty', 'num', ({ d }) => jcCompletedText(d), {
    className: 'cjs-grp',
    headClassName: 'cjs-grp',
    title: ({ d }) =>
      d.jc && d.jc.completedQty === null ? 'Child part Job Card, qty not added to the line' : '',
  }),
  lineCol('Balance Qty', 'num', (l) => red(lineQty(l).balanceQty)),
  lineCol('Dispatch Qty', 'num', (l) => fmtQty(l.returnedQty, '0')),
];

/** Screen and Excel (lib/excel.ts). */
export const LINE_DOC_COLUMNS: Record<'jwso' | 'item', Col[]> = {
  jwso: [
    POL,
    lineCol(
      'Item Code',
      'code',
      (l) => (
        <span style={{ color: 'var(--text)', fontWeight: 700 }}>{cjsItemLabel(l) || '—'}</span>
      ),
      { className: 'td-code' },
    ),
    nameCol('Item Name', (l) => l.partName),
    ORDER_QTY,
    ...PLAN,
    NOT_PLANNED,
    ...DOCS,
  ],
  item: [
    lineCol(
      'JWSO No.',
      'code',
      (l) => (
        <Link to="/job-work-orders/$id" params={{ id: l.jwId }} className="dt-open">
          {l.jwCode}
        </Link>
      ),
      { className: 'mono' },
    ),
    lineCol('JWSO Status', 'badge', (l) => <StatusBadge kind="so" status={l.jwStatus} />),
    nameCol('Customer', (l) => l.customerName),
    POL,
    ORDER_QTY,
    ...PLAN,
    ...DOCS,
  ],
};

export function lineDocRows(lines: readonly CustomerJwsoLine[]): Row[] {
  return lines.flatMap((line) =>
    cjsDocRows(line).map((d, i): Row => ({ key: `${line.jwLineId}-${i}`, line, d })),
  );
}

export function LineDocuments({
  view,
  lines,
}: {
  view: 'jwso' | 'item';
  lines: CustomerJwsoLine[];
}): React.JSX.Element {
  const rows = useMemo(() => lineDocRows(lines), [lines]);
  return (
    <div className="cjs-sub">
      <DataTable<Row>
        columns={LINE_DOC_COLUMNS[view]}
        rows={rows}
        rowKey={(r) => r.key}
        rowClassName={(r) => (r.d.first ? 'cjs-line' : undefined)}
        density="compact"
        autoWidth
        sortFilter={false}
        maxHeight="none"
      />
    </div>
  );
}
