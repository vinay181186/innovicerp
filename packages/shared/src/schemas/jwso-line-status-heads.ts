// JWSO Line / Qty Status heads + % Summary (ADR-333) — split from
// jwso-line-status.ts (§12 400-line rule). ONE list drives the screen columns,
// the % Summary and the Excel headings.

import type { JwsoLineWise, JwsoQtyWise } from './jwso-line-status';

// ---------- heads: ONE list drives screen columns, % Summary and Excel headings ----------

export const JWSO_LINE_BLOCKS = [
  'Order',
  'Plan',
  'Customer RM',
  'Route Card',
  'Production',
  'Dispatch',
] as const;
export type JwsoLineBlock = (typeof JWSO_LINE_BLOCKS)[number];

export interface JwsoLineHead<K extends string> {
  key: K;
  label: string;
  block: JwsoLineBlock;
  /** Orange heading: a figure that is still short (owner 05-12). */
  short: boolean;
}

export const JWSO_LINE_WISE_HEADS: readonly JwsoLineHead<keyof JwsoLineWise>[] = [
  { key: 'jwso', label: 'JWSO', block: 'Order', short: false },
  { key: 'lines', label: 'Total Lines', block: 'Order', short: false },
  { key: 'planned', label: 'Planned', block: 'Plan', short: false },
  { key: 'notPlanned', label: 'Not Planned', block: 'Plan', short: true },
  { key: 'pgrnDone', label: 'Party GRN Done', block: 'Customer RM', short: false },
  { key: 'pgrnPartDone', label: 'Party GRN Part Done', block: 'Customer RM', short: true },
  { key: 'pgrnNotDone', label: 'Party GRN Not Done', block: 'Customer RM', short: true },
  { key: 'rcReady', label: 'RC Ready', block: 'Route Card', short: false },
  { key: 'rcPending', label: 'RC Pending', block: 'Route Card', short: true },
  { key: 'newPending', label: 'New Pending', block: 'Route Card', short: true },
  { key: 'duplicate', label: 'Duplicate', block: 'Route Card', short: false },
  { key: 'uniqueNeeded', label: 'Unique Needed', block: 'Route Card', short: false },
  { key: 'uniqueReady', label: 'Unique Ready', block: 'Route Card', short: false },
  { key: 'rcNotApproved', label: 'RC Not Approved', block: 'Route Card', short: true },
  { key: 'jcReleased', label: 'JC Released', block: 'Production', short: false },
  { key: 'jcNotReleased', label: 'JC Not Released', block: 'Production', short: true },
  { key: 'jcNotStarted', label: 'JC Not Started', block: 'Production', short: true },
  { key: 'jcRunning', label: 'JC Running', block: 'Production', short: false },
  { key: 'fullyCompleted', label: 'Fully Completed', block: 'Production', short: false },
  { key: 'linesDispatched', label: 'Lines Dispatched', block: 'Dispatch', short: false },
];

export const JWSO_QTY_WISE_HEADS: readonly JwsoLineHead<keyof JwsoQtyWise>[] = [
  { key: 'jwso', label: 'JWSO', block: 'Order', short: false },
  { key: 'orderQty', label: 'Order Qty', block: 'Order', short: false },
  { key: 'planQty', label: 'Plan Qty', block: 'Plan', short: false },
  { key: 'notPlannedQty', label: 'Not Planned Qty', block: 'Plan', short: true },
  { key: 'rmReceivedQty', label: 'RM Received Qty', block: 'Customer RM', short: false },
  { key: 'rmPendingQty', label: 'RM Pending Qty', block: 'Customer RM', short: true },
  { key: 'rcReadyQty', label: 'RC Ready Qty', block: 'Route Card', short: false },
  { key: 'rcPendingQty', label: 'RC Pending Qty', block: 'Route Card', short: true },
  { key: 'rcNotApprovedQty', label: 'RC Not Approved Qty', block: 'Route Card', short: true },
  { key: 'jcQty', label: 'JC Qty', block: 'Production', short: false },
  { key: 'jcNotReleasedQty', label: 'JC Not Released Qty', block: 'Production', short: true },
  { key: 'inProcessQty', label: 'In Process Qty', block: 'Production', short: false },
  { key: 'completedQty', label: 'Completed Qty', block: 'Production', short: false },
  { key: 'pctCompleted', label: '% Completed', block: 'Production', short: false },
  { key: 'balanceQty', label: 'Balance Qty', block: 'Production', short: true },
  { key: 'dispatchQty', label: 'Dispatch Qty', block: 'Dispatch', short: false },
];

// ---------- % Summary (latest day only; ONE reference per basis) ----------

export interface JwsoPctRow {
  label: string;
  figure: number;
  /** 0–100, one decimal; figure ÷ Total Lines (Lines) or ÷ Order Qty (Qty). */
  pct: number;
  short: boolean;
  /** The first row of each basis is the total itself (100%). */
  isTotal: boolean;
}

/** Counts of Item + Rev, not of lines: no % of Total Lines. */
const NOT_LINE_COUNTS: ReadonlySet<string> = new Set(['jwso', 'uniqueNeeded', 'uniqueReady']);

const pct1 = (v: number, t: number) => (t > 0 ? Math.round((v * 1000) / t) / 10 : 0);

export function pctSummary(s: { lineWise: JwsoLineWise; qtyWise: JwsoQtyWise }): {
  lines: JwsoPctRow[];
  qty: JwsoPctRow[];
} {
  const tl = s.lineWise.lines;
  const tq = s.qtyWise.orderQty;
  const lines = JWSO_LINE_WISE_HEADS.filter((h) => !NOT_LINE_COUNTS.has(h.key)).map((h) => ({
    label: h.label,
    figure: s.lineWise[h.key],
    pct: pct1(s.lineWise[h.key], tl),
    short: h.short,
    isTotal: h.key === 'lines',
  }));
  const qty = JWSO_QTY_WISE_HEADS.filter((h) => h.key !== 'jwso' && h.key !== 'pctCompleted').map(
    (h) => ({
      label: h.label,
      figure: s.qtyWise[h.key],
      pct: pct1(s.qtyWise[h.key], tq),
      short: h.short,
      isTotal: h.key === 'orderQty',
    }),
  );
  return { lines, qty };
}
