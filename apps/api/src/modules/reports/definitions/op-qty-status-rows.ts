// JC Operation Qty Status (ADR-360) — one operation's figures → its report rows.
// No database here: every rule about which stage a piece is counted in is below.

import {
  fmtOpSrNo,
  type ReportColumn,
  SALES_WEEK_LABEL,
  SALES_WEEKS,
  salesMonth,
  salesMonthLabel,
  salesWeek,
} from '@innovic/shared';

export const WORK_PLACES = ['OSP', 'In-house'] as const;
export type WorkPlace = (typeof WORK_PLACES)[number];

/** Show filter: the kind of order the Job Card was made from. */
export const OP_QTY_SHOW = ['SO', 'JWSO'] as const;
export type OpQtyShow = (typeof OP_QTY_SHOW)[number];

/** No Show picked = every row. A Job Card without an order shows only then. */
export function opQtyMatchesShow(orderKind: string | null, show: OpQtyShow | null): boolean {
  return !show || orderKind === show;
}

/** The stage columns, in the owner's order. */
export const OP_QTY_STAGES = [
  { key: 'ready_to_start_qty', label: 'Ready to Start', header: 'Ready to\nStart' },
  { key: 'to_send_qty', label: 'To Send to Vendor', header: 'To Send\nto Vendor' },
  { key: 'at_vendor_qty', label: 'At Vendor', header: 'At\nVendor' },
  { key: 'incoming_qc_qty', label: 'Incoming QC', header: 'Incoming\nQC' },
  { key: 'in_process_qc_qty', label: 'In-process QC', header: 'In-process\nQC' },
  { key: 'qc_hold_qty', label: 'QC Hold', header: 'QC\nHold' },
  { key: 'rework_nc_qty', label: 'Rework / NC', header: 'Rework /\nNC' },
] as const;
export type OpQtyStageKey = (typeof OP_QTY_STAGES)[number]['key'];

/** Month of a PRO Target Date in words (`Dec 2026`), as the column shows it. */
export function opQtyMonth(targetDate: string | null): string | null {
  const month = salesMonth(targetDate);
  return month && salesMonthLabel(month);
}

/** The Week filter's choices: `W2 (8-14)`. */
export const OP_QTY_WEEKS = SALES_WEEKS.map((w) => SALES_WEEK_LABEL[w]);

/** Month and Week filters. An unknown week = no filter; an unknown month finds
 *  nothing. A row without a PRO Target Date shows only when neither is picked. */
export function opQtyMatchesTarget(
  targetDate: string | null,
  month: string | undefined,
  week: string | undefined,
): boolean {
  const pickedWeek = SALES_WEEKS.find((w) => SALES_WEEK_LABEL[w] === week);
  return (
    (!month || opQtyMonth(targetDate) === month) &&
    (!pickedWeek || salesWeek(targetDate) === pickedWeek)
  );
}

/** The Month filter's choices, earliest first. */
export function opQtyMonths(targetDates: Iterable<string | null>): string[] {
  const months = new Set([...targetDates].flatMap((d) => salesMonth(d) ?? []));
  return [...months].sort().map(salesMonthLabel);
}

/** The owner's 24 columns, in the owner's order. */
export const OP_QTY_COLUMNS: ReportColumn[] = [
  { key: 'so_code', label: 'SO No.', type: 'text' },
  { key: 'so_date', label: 'SO Date', type: 'date' },
  { key: 'client_po_line_no', label: 'POL', type: 'text' },
  { key: 'item_code', label: 'Item Code', type: 'text' },
  { key: 'item_name', label: 'Item Name', type: 'text' },
  { key: 'jc_code', label: 'JC No.', type: 'text' },
  // Repeats on every operation of the card, so it is never totalled.
  { key: 'jc_qty', label: 'JC Qty', type: 'number', sum: false },
  {
    key: 'planned_end_date',
    label: 'Planned End Date',
    header: 'Planned\nEnd Date',
    type: 'date',
  },
  {
    key: 'pro_target_date',
    label: 'PRO Target Date',
    header: 'PRO Target\nDate',
    type: 'date',
  },
  { key: 'pro_month', label: 'Month', type: 'text' },
  { key: 'pro_week', label: 'Week No.', header: 'Week\nNo.', type: 'text' },
  // The Job Card's complete route, the same on each of its rows.
  {
    key: 'op_route',
    label: 'Operation Sequence',
    header: 'Operation\nSequence',
    type: 'text',
    longText: 'showHide',
    startClosed: true,
  },
  { key: 'op_no', label: 'Op No.', type: 'text' },
  { key: 'operation', label: 'Operation', type: 'text' },
  { key: 'osp_in_house', label: 'OSP / In-house', header: 'OSP /\nIn-house', type: 'text' },
  {
    key: 'vendor_machine',
    label: 'Vendor / Machine',
    header: 'Vendor /\nMachine',
    type: 'text',
  },
  ...OP_QTY_STAGES.map((s) => ({
    key: s.key,
    label: s.label,
    header: s.header,
    type: 'number' as const,
  })),
  {
    key: 'total_at_op_qty',
    label: 'Total at this Op',
    header: 'Total at\nthis Op',
    type: 'number',
  },
];

export interface RouteOp {
  seq: number;
  name: string | null;
}

/** A Job Card's operations, in order, as one text: `10: BANDING → 20: TPI`. */
export function opRouteText(ops: readonly RouteOp[]): string {
  return ops
    .map((o) => `${fmtOpSrNo(o.seq)}: ${(o.name ?? '').replace(/\s+/g, ' ').trim() || '—'}`)
    .join(' → ');
}

/** The column of a Stage filter value; blank or unknown → null (no filter). */
export function opQtyStageKey(label: string | undefined): OpQtyStageKey | null {
  return OP_QTY_STAGES.find((s) => s.label === label)?.key ?? null;
}

/** The columns the Search box looks at, as the grid shows them. */
export interface OpQtySearchCells {
  so_code: string | null;
  client_po_line_no: string | null;
  item_code: string | null;
  item_name: string | null;
  jc_code: string | null;
  op_route: string | null;
  operation: string | null;
  vendor_machine: string | null;
}

/** Every word typed must appear somewhere in the row (any column, any case);
 *  blank = every row. The internal SO No. is searched too, as on other lists.
 *  The route is searched by its operation names: its numbers (`10: `) are on
 *  every row, so a search for POL 10 would otherwise find them all. */
export function opQtyMatchesSearch(
  r: OpQtySearchCells,
  soInternalNo: string | null,
  search: string,
): boolean {
  const text = [
    r.so_code,
    soInternalNo,
    r.client_po_line_no,
    r.item_code,
    r.item_name,
    r.jc_code,
    r.op_route?.replace(/(^|→ )\d+: /g, '$1'),
    r.operation,
    r.vendor_machine,
  ]
    .map((cell) => cell ?? '')
    .join(' ')
    .toLowerCase();
  return search
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export interface OpQtyFacts {
  opType: string;
  vendor: string | null;
  machine: string | null;
  /** v_jc_op_status.available — includes reworkPending. */
  available: number;
  reworkPending: number;
  /** v_osp_wip.ready_to_send_qty (outsource operations only). */
  readyToSend: number;
  atVendor: number;
  /** Received from the vendor, QC not done — includes grnHold. */
  inQc: number;
  /** QC pending on the Job Card — includes opHold. */
  qcPending: number;
  opHold: number;
  grnHold: number;
  ncOpen: number;
}

export type OpQtyRow = Record<OpQtyStageKey, number> & {
  osp_in_house: WorkPlace;
  vendor_machine: string;
  total_at_op_qty: number;
};

const NOT_ASSIGNED = 'Not assigned';
const round3 = (n: number): number => Math.round(n * 1000) / 1000;

function row(place: WorkPlace, party: string | null, q: Partial<Record<OpQtyStageKey, number>>) {
  const out = {
    osp_in_house: place,
    vendor_machine: party?.trim() || NOT_ASSIGNED,
    total_at_op_qty: 0,
  } as OpQtyRow;
  for (const { key } of OP_QTY_STAGES) {
    out[key] = round3(Math.max(0, q[key] ?? 0));
    out.total_at_op_qty = round3(out.total_at_op_qty + out[key]);
  }
  return out;
}

/** The rows of one operation; an operation holding no pieces has none. An
 *  in-house operation with some pieces sent out gets a second, OSP row, so the
 *  vendor's pieces never sit under a machine. */
export function buildOpQtyRows(f: OpQtyFacts): OpQtyRow[] {
  const grnHold = Math.min(f.grnHold, f.inQc);
  const opHold = Math.min(f.opHold, f.qcPending);
  const vendorSide = {
    at_vendor_qty: f.atVendor,
    incoming_qc_qty: f.inQc - grnHold,
  };
  const rows: OpQtyRow[] = [];
  if (f.opType === 'outsource') {
    rows.push(
      row('OSP', f.vendor, {
        ...vendorSide,
        to_send_qty: f.readyToSend,
        in_process_qc_qty: f.qcPending - opHold,
        qc_hold_qty: grnHold + opHold,
        rework_nc_qty: f.ncOpen,
      }),
    );
  } else {
    rows.push(
      row('In-house', f.machine, {
        // On a QC operation "available" is the QC pending qty itself.
        ready_to_start_qty: f.opType === 'qc' ? 0 : f.available - f.reworkPending,
        in_process_qc_qty: f.qcPending - opHold,
        qc_hold_qty: opHold,
        rework_nc_qty: f.ncOpen,
      }),
      row('OSP', f.vendor, { ...vendorSide, qc_hold_qty: grnHold }),
    );
  }
  return rows.filter((r) => r.total_at_op_qty > 0);
}
