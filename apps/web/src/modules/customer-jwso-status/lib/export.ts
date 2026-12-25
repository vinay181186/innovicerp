// Customer JWSO Status (ADR-337) — print / PDF: the report sheet (ADR-338) over
// the lines on screen. A customer heading unless one is picked, a row per JWSO,
// one tall box per line fact with its plans and documents beside it.

import {
  type CjsDocRow,
  CJS_PENDING_LABELS,
  CUSTOMER_JWSO_STATUS_TITLE,
  type Company,
  type CustomerJwsoFilter,
  type CustomerJwsoLine,
  ROUTE_CARD_APPROVAL_LABEL,
  cjsCustomerKey,
  cjsDocRows,
  cjsItemLabel,
  cjsNotPlannedQty,
  lineQty,
  summariseCustomerJwso,
} from '@innovic/shared';
import { fmtDate, todayIst } from '@/lib/date';
import {
  type ReportCell,
  type ReportColumn,
  type ReportFilter,
  type ReportLine,
  type ReportSheet,
  groupInOrder,
  openReportSheet,
  splitTallLine,
} from '@/lib/print/report-sheet';
import { fmtQty } from '@/lib/qty-format';
import { firstWord, reportFileName } from '@/lib/report-file-name';
import { statusLabel } from '@/ui/core/StatusBadge';
import { PENDING_TEXT, proIsPending } from './groups';

export const PRINT_COLUMNS: readonly ReportColumn[] = [
  { label: 'POL', group: 'Order', ctr: true, whole: true },
  { label: 'Item Code', group: 'Order' },
  { label: 'Item Name', group: 'Order' },
  { label: 'Order Qty', group: 'Order', ctr: true, whole: true },
  { label: 'Plan No.', group: 'Plan', whole: true },
  { label: 'Plan Qty', group: 'Plan', ctr: true, whole: true },
  { label: 'Not Planned', group: 'Plan', ctr: true, whole: true },
  { label: 'RC No.', group: 'Route Card', whole: true },
  { label: 'RC Status', group: 'Route Card', whole: true },
  { label: 'PRO No.', group: 'Production Order', whole: true },
  { label: 'PRO Status', group: 'Production Order', whole: true },
  { label: 'JC No.', group: 'Job Card', whole: true },
  { label: 'JC Status', group: 'Job Card', whole: true },
  { label: 'Completed', group: 'Qty', ctr: true, whole: true },
  { label: 'Balance', group: 'Qty', ctr: true, whole: true },
  { label: 'Dispatch', group: 'Qty', ctr: true, whole: true },
];
/** Columns that say one thing about the line, whatever its documents. */
const LINE_CELLS: ReadonlySet<number> = new Set([0, 1, 2, 3, 6, 13, 14, 15]);
const PLAN_CELLS = [4, 5];
const RC_CELLS = [7, 8];

const qty = (n: number): string => fmtQty(n, '0');
/** Still to be done reads bold, so it shows on a black and white print. */
const status = (text: string, open = text === PENDING_TEXT): ReportCell => ({ text, bold: open });

/** One line's boxes: a row per Production Order / Job Card beside its plan. */
export function printLine(l: CustomerJwsoLine): ReportLine[] {
  const docs = cjsDocRows(l);
  const rows = docs.map((d): ReportCell[] => [
    { text: l.clientPoLineNo ?? '—' },
    { text: cjsItemLabel(l) || '—', bold: true },
    { text: l.partName ?? '—' },
    { text: qty(l.orderQty) },
    { text: d.plan?.code ?? '—' },
    // Null on a plan's later rows (its qty stands once) and on work with no plan.
    { text: d.planQty !== null ? qty(d.planQty) : d.plan ? '' : '—' },
    { text: qty(cjsNotPlannedQty(l)) },
    { text: d.rc?.code ?? '—' },
    d.rc
      ? status(ROUTE_CARD_APPROVAL_LABEL[d.rc.status], d.rc.status !== 'approved')
      : status(PENDING_TEXT),
    { text: d.pro?.code ?? '—' },
    d.pro
      ? status(statusLabel('prodorder', d.pro.status))
      : status(proIsPending(d) ? PENDING_TEXT : '—'),
    { text: d.jc?.code ?? '—' },
    d.jc
      ? status(statusLabel('jc', d.jc.status), d.jc.status === 'qc_pending')
      : status(PENDING_TEXT),
    { text: qty(l.completedQty) },
    { text: qty(lineQty(l).balanceQty) },
    { text: qty(l.returnedQty) },
  ]);
  let at = 0;
  return splitTallLine(rows, LINE_CELLS).map((part) => {
    const own = docs.slice(at, at + part.length);
    at += part.length;
    // A plan with many orders, and a card used by many plans, is one tall box.
    const merge = (cells: number[], same: (above: CjsDocRow, d: CjsDocRow) => boolean): void => {
      let top = 0;
      own.forEach((d, i) => {
        const above = own[i - 1];
        if (!above || !same(above, d)) {
          top = i;
          return;
        }
        for (const c of cells) {
          const head = part[top]?.[c];
          if (head) head.rows = i - top + 1;
          part[i]![c] = null;
        }
      });
    };
    merge(PLAN_CELLS, (above, d) => above.plan?.id === d.plan?.id);
    merge(RC_CELLS, (_above, d) => d.rcRepeat);
    return part;
  });
}

/** The summary of the lines, not a sum of the printed rows. */
export function printTotal(lines: readonly CustomerJwsoLine[]): string[] {
  const t = summariseCustomerJwso(lines);
  const at: Record<string, number> = {
    'Order Qty': t.orderQty,
    'Plan Qty': t.planQty,
    'Not Planned': t.notPlannedQty,
    Completed: t.completedQty,
    Balance: t.balanceQty,
    Dispatch: t.dispatchQty,
  };
  return PRINT_COLUMNS.map(({ label }) => {
    const n = at[label];
    return n === undefined ? '' : qty(n);
  });
}

/** Names of the picked customer and item. */
export interface PickedNames {
  customer?: string | undefined;
  item?: string | undefined;
}

/** Every filter of the page, "All" when it is off. */
export function printFilters(
  f: CustomerJwsoFilter,
  names: PickedNames,
  asOn = fmtDate(todayIst()),
): ReportFilter[] {
  const term = f.search?.trim();
  const jwso = { all: 'All', open: 'Open', closed: 'Closed' }[f.status];
  return [
    { label: 'Customer', value: f.customer ? (names.customer ?? '—') : 'All', main: !!f.customer },
    { label: 'Item', value: f.item ? (names.item ?? '—') : 'All' },
    { label: 'JWSO Status', value: jwso },
    { label: 'Pending', value: CJS_PENDING_LABELS[f.pending] },
    ...(term ? [{ label: 'Search', value: term }] : []),
    { label: 'As on', value: asOn },
  ];
}

/** File name of the print, PDF and Excel (ADR-355). */
export function customerJwsoFileName(f: CustomerJwsoFilter, names: PickedNames): string {
  return reportFileName(CUSTOMER_JWSO_STATUS_TITLE, [
    f.customer && firstWord(names.customer),
    f.item && names.item,
    f.status !== 'all' && { open: 'Open', closed: 'Closed' }[f.status],
    f.pending !== 'all' && `${CJS_PENDING_LABELS[f.pending]} Pending`,
  ]);
}

export function customerJwsoSheet(
  lines: readonly CustomerJwsoLine[],
  f: CustomerJwsoFilter,
  names: PickedNames,
): ReportSheet {
  const customers = groupInOrder(lines, cjsCustomerKey);
  const many = customers.length > 1;
  const jwsos = summariseCustomerJwso(lines).jwso;
  return {
    title: CUSTOMER_JWSO_STATUS_TITLE,
    fileName: customerJwsoFileName(f, names),
    filters: printFilters(f, names),
    count: `${jwsos} JWSO${jwsos === 1 ? '' : 's'}, ${lines.length} line${lines.length === 1 ? '' : 's'}`,
    sections: [
      {
        columns: PRINT_COLUMNS,
        parts: customers.map((own) => {
          const name = own[0]?.customerName ?? '—';
          return {
            title: f.customer ? undefined : name,
            blocks: groupInOrder(own, (l) => l.jwId).map((jw) => ({
              heading: {
                title: jw[0]!.jwCode,
                facts: [
                  `Created On ${fmtDate(jw[0]!.jwCreatedAt)}`,
                  `Client PO No. ${jw[0]!.clientPoNo ?? '—'}`,
                  statusLabel('so', jw[0]!.jwStatus),
                ],
              },
              lines: jw.flatMap(printLine),
            })),
            total: many ? { label: `Total — ${name}`, cells: printTotal(own) } : undefined,
          };
        }),
        total: { label: many ? 'Grand Total' : 'Total', cells: printTotal(lines) },
      },
    ],
  };
}

/** The filtered lines in the Preview box. False when the print could not open. */
export function printCustomerJwso(
  lines: readonly CustomerJwsoLine[],
  f: CustomerJwsoFilter,
  names: PickedNames,
  company: Company | null | undefined,
): boolean {
  return openReportSheet(customerJwsoSheet(lines, f, names), company);
}
