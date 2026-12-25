// JWSO Line / Qty Status (ADR-333) and SO Line / Qty Status (ADR-358) — the
// table columns. The figure columns come from the shared head lists (one list
// drives screen, % Summary and Excel).

import {
  JWSO_LINE_STAGE_LABELS,
  type JwsoLineBlock,
  type JwsoLineHead,
  type JwsoLineRow,
  type JwsoLineStage,
  type JwsoPctRow,
  lineQty,
  lineStage,
  planQtyOf,
  rmReceivedOf,
} from '@innovic/shared';
import { fmtDate } from '@/lib/date';
import { fmtQty } from '@/lib/qty-format';
import {
  type DataTableColumn,
  ProgressBar,
  createdByColumn,
  leadColumns,
  srNoColumn,
} from '@/ui/data';
import { twoLineHead } from '@/ui/data/two-line-head';
import { type RcPendingMap, duplicateOfText, rcCountText } from '../lib/rc-choice';
import { RC_STATE_LABEL, RM_STATUS_LABEL, blockClass } from '../lib/days';
import { JWSO_LINE_REPORT, type LineDay, type LineReport } from '../lib/line-report';

const SHORT = 'jls-short';

/** Day tables: Sr No | Date (opens the day) | the heads, in shared order. */
export function dayFigureColumns(
  heads: readonly JwsoLineHead<string>[],
  get: (d: LineDay) => Record<string, number>,
): DataTableColumn<LineDay>[] {
  return [
    srNoColumn<LineDay>(1),
    {
      id: 'date',
      header: 'Date',
      kind: 'date',
      nowrap: true,
      opensRow: true,
      render: (d) => fmtDate(d.date),
      title: (d) => `Open ${fmtDate(d.date)}`,
    },
    ...heads.map((h, i) => {
      const grpStart = i === 0 || heads[i - 1]?.block !== h.block;
      const cls = [h.short ? SHORT : '', grpStart ? `jls-grp ${blockClass(h.block)}` : '']
        .filter(Boolean)
        .join(' ');
      return {
        id: h.key,
        header: twoLineHead(h.label),
        label: h.label,
        kind: 'num' as const,
        nowrap: true,
        headClassName: cls || undefined,
        className: cls || undefined,
        render: (d: LineDay) =>
          h.key === 'pctCompleted' ? `${get(d)[h.key]}%` : fmtQty(get(d)[h.key], '0'),
        filterValue: (d: LineDay) => get(d)[h.key],
        exportValue: (d: LineDay) => get(d)[h.key] ?? null,
      };
    }),
  ];
}

/** % Summary panel: "<unit> Head" | figure | "% of <total>" with a bar. */
export function pctColumns(
  unit: 'Lines' | 'Qty',
  totalLabel: string,
): DataTableColumn<JwsoPctRow>[] {
  return [
    {
      id: 'head',
      header: `${unit} Head`,
      kind: 'code',
      nowrap: true,
      render: (r) => <span className={r.short ? SHORT : undefined}>{r.label}</span>,
      filterValue: (r) => r.label,
    },
    {
      id: 'figure',
      header: unit,
      kind: 'num',
      nowrap: true,
      render: (r) => fmtQty(r.figure, '0'),
      filterValue: (r) => r.figure,
    },
    {
      id: 'pct',
      header: `% of ${totalLabel}`,
      kind: 'text',
      label: `% of ${totalLabel}`,
      render: (r) => (
        <span className="jls-bar">
          <ProgressBar
            value={r.pct}
            color={r.short ? 'var(--orange)' : 'var(--blue)'}
            label={r.label}
            className="jls-bar-track"
          />
          <span className="jls-bar-pct mono">{r.pct.toFixed(1)}%</span>
        </span>
      ),
      filterValue: (r) => r.pct,
      exportValue: (r) => r.pct,
    },
  ];
}

const STAGE_BADGE: Record<JwsoLineStage, string> = {
  not_planned: 'b-orange',
  planned_no_jc: 'b-purple',
  jc_not_started: 'b-amber',
  jc_running: 'b-blue',
  fully_completed: 'b-green',
};

function qtyCol(
  id: string,
  header: string,
  get: (r: JwsoLineRow) => number,
  opts: { short?: boolean; grp?: string } = {},
): DataTableColumn<JwsoLineRow> {
  const cls = [opts.grp ? `jls-grp ${opts.grp}` : ''].filter(Boolean).join(' ');
  return {
    id,
    header: twoLineHead(header),
    label: header,
    kind: 'num',
    nowrap: true,
    headClassName: [opts.short ? SHORT : '', cls].filter(Boolean).join(' ') || undefined,
    className: cls || undefined,
    render: (r) => {
      const v = get(r);
      return opts.short && v > 0 ? <span className="jls-red">{fmtQty(v)}</span> : fmtQty(v, '0');
    },
    filterValue: get,
    exportValue: get,
    total: (rows) =>
      fmtQty(
        rows.reduce((n, r) => n + get(r), 0),
        '0',
      ),
  };
}

function textCol(
  id: string,
  header: string,
  get: (r: JwsoLineRow) => string | null,
  extra: Partial<DataTableColumn<JwsoLineRow>> = {},
): DataTableColumn<JwsoLineRow> {
  return {
    id,
    header: twoLineHead(header),
    label: header,
    kind: 'text',
    ellipsis: true,
    render: (r) => get(r) ?? '—',
    filterValue: (r) => get(r) ?? '',
    title: (r) => get(r) ?? '',
    ...extra,
  };
}

/** The Customer RM block: only a report with customer RM draws it. */
function customerRmColumns(): DataTableColumn<JwsoLineRow>[] {
  return [
    qtyCol('rm_received_qty', 'RM Received Qty', rmReceivedOf, {
      grp: blockClass('Customer RM'),
    }),
    {
      id: 'rm_status',
      header: twoLineHead('Party GRN Status'),
      label: 'Party GRN Status',
      kind: 'badge',
      nowrap: true,
      render: (r) =>
        r.rmStatus === 'done' || r.rmStatus === 'none' ? (
          RM_STATUS_LABEL[r.rmStatus]
        ) : (
          <span className="jls-red">{RM_STATUS_LABEL[r.rmStatus]}</span>
        ),
      filterValue: (r) => RM_STATUS_LABEL[r.rmStatus],
    },
  ];
}

/** The day page: one row per JWSO / SO line, with a Total row. `rc` = the day's
 *  rcPendingLines (RC Count, Duplicate Of). */
export function lineColumns(
  rc: RcPendingMap = new Map(),
  report: LineReport = JWSO_LINE_REPORT,
): DataTableColumn<JwsoLineRow>[] {
  return [
    // ADR-261 locked lead block: Sr No · JWSO / SO No. · Created On · POL · Item Code (CODE/REV) · Item Name.
    ...leadColumns<JwsoLineRow>({
      firstRowNo: 1,
      so: report.lead,
      soNo: (r) => r.jwCode,
      createdOn: (r) => r.jwCreatedAt,
      pol: (r) => r.clientPoLineNo,
      itemCode: (r) => r.itemCode,
      itemRev: (r) => r.drawingRev,
      itemName: (r) => r.partName,
      overrides: { so_no: { opensRow: true } },
    }),
    textCol('customer', 'Customer', (r) => r.customerName),
    qtyCol('order_qty', 'Order Qty', (r) => r.orderQty),
    textCol('plan_nos', 'Plan No.', (r) => r.planNos, {
      className: `jls-grp ${blockClass('Plan')}`,
      headClassName: `jls-grp ${blockClass('Plan')}`,
    }),
    qtyCol('plan_qty', 'Plan Qty', planQtyOf),
    qtyCol('not_planned_qty', 'Not Planned Qty', (r) => lineQty(r).notPlannedQty, { short: true }),
    ...(report.customerRm ? customerRmColumns() : []),
    {
      id: 'rc_state',
      header: twoLineHead('RC State'),
      label: 'RC State',
      kind: 'badge',
      nowrap: true,
      className: `jls-grp ${blockClass('Route Card')}`,
      headClassName: `jls-grp ${blockClass('Route Card')}`,
      render: (r) =>
        r.rcState === 'pending' || r.rcState === 'not_approved' ? (
          <span className="jls-red">{RC_STATE_LABEL[r.rcState]}</span>
        ) : (
          RC_STATE_LABEL[r.rcState]
        ),
      filterValue: (r) => RC_STATE_LABEL[r.rcState],
    },
    {
      id: 'rc_count',
      header: twoLineHead('RC Count'),
      label: 'RC Count',
      kind: 'badge',
      nowrap: true,
      render: (r) => {
        const text = rcCountText(r, rc);
        if (!text) return '—';
        return <span className={`badge ${text === 'New' ? 'b-orange' : 'b-grey'}`}>{text}</span>;
      },
      filterValue: (r) => rcCountText(r, rc) ?? '—',
    },
    textCol('duplicate_of', 'Duplicate Of', (r) => duplicateOfText(r, rc), {
      nowrap: true,
      ellipsis: false,
    }),
    textCol('pro_nos', 'PRO No.', (r) => r.proNos, {
      className: `jls-grp ${blockClass('Production')}`,
      headClassName: `jls-grp ${blockClass('Production')}`,
    }),
    textCol('jc_nos', 'JC No.', (r) => r.jcNos),
    qtyCol('jc_qty', 'JC Qty', (r) => r.jcQty),
    qtyCol('jc_not_released_qty', 'JC Not Released Qty', (r) => lineQty(r).jcNotReleasedQty, {
      short: true,
    }),
    qtyCol('completed_qty', 'Completed Qty', (r) => r.completedQty),
    qtyCol('balance_qty', 'Balance Qty', (r) => lineQty(r).balanceQty, { short: true }),
    {
      id: 'stage',
      header: 'Stage',
      kind: 'badge',
      nowrap: true,
      render: (r) => {
        const st = lineStage(r);
        return <span className={`badge ${STAGE_BADGE[st]}`}>{JWSO_LINE_STAGE_LABELS[st]}</span>;
      },
      filterValue: (r) => JWSO_LINE_STAGE_LABELS[lineStage(r)],
    },
    qtyCol('dispatch_qty', 'Dispatch Qty', (r) => r.returnedQty, {
      grp: blockClass('Dispatch'),
    }),
    // ADR-261: Created By (the order's creator) always last; unlabelled band cell.
    createdByColumn<JwsoLineRow>({
      createdByName: (r) => r.jwCreatedByName,
      overrides: { className: 'jls-grp', headClassName: 'jls-grp' },
    }),
  ];
}

/** Blocks of every JWSO day-page column, Sr No included (for the band): ORDER =
 *  the lead block (6) + Customer + Order Qty. Created By (last) is not in a
 *  block: `LINE_TRAIL_COLUMNS` unlabelled band cell. */
export const LINE_TRAIL_COLUMNS = 1;
export const LINE_COLUMN_BLOCKS = [
  ...Array<'Order'>(8).fill('Order'),
  ...Array<'Plan'>(3).fill('Plan'),
  ...Array<'Customer RM'>(2).fill('Customer RM'),
  ...Array<'Route Card'>(3).fill('Route Card'),
  ...Array<'Production'>(7).fill('Production'),
  'Dispatch' as const,
];

/** The blocks of a report's own columns, in the order of `lineColumns`. */
export function lineColumnBlocks(report: LineReport): JwsoLineBlock[] {
  return LINE_COLUMN_BLOCKS.filter((b) => report.customerRm || b !== 'Customer RM');
}
