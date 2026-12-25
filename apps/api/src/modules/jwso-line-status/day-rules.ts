// JWSO Line / Qty Status (ADR-333) — the pure rules, no database. The service,
// the Excel builder and the unit tests share them.

import {
  JWSO_LINE_STATUS_MAX_DAYS,
  summariseJwsoLines,
  type JwsoLineRow,
  type JwsoLineStatusDay,
  type JwsoRcState,
} from '@innovic/shared';
import { dayCount, daysNewestFirst } from '../so-jwso-status/day-rules';

export { dayProblem, daysNewestFirst } from '../so-jwso-status/day-rules';

/** Why a From→To range is refused, or null when it is fine. */
export function rangeProblem(from: string, to: string, today: string): string | null {
  if (Number.isNaN(Date.parse(`${from}T00:00:00Z`)) || Number.isNaN(Date.parse(`${to}T00:00:00Z`)))
    return 'Use real dates (YYYY-MM-DD)';
  if (from > to) return 'From must be on or before To';
  if (to > today) return 'To cannot be after today';
  if (dayCount(from, to) > JWSO_LINE_STATUS_MAX_DAYS)
    return `Pick at most ${JWSO_LINE_STATUS_MAX_DAYS} days`;
  return null;
}

/** Rows grouped by day → one summary per day, newest first. A day with no
 *  rows is LEFT OUT (never zeros, ADR-330). Figures only from the shared
 *  summariser (§26.3). */
export function daysFromRows(
  from: string,
  to: string,
  byDay: ReadonlyMap<string, readonly JwsoLineRow[]>,
): JwsoLineStatusDay[] {
  const out: JwsoLineStatusDay[] = [];
  for (const date of daysNewestFirst(from, to)) {
    const rows = byDay.get(date);
    if (!rows || rows.length === 0) continue;
    out.push({ date, ...summariseJwsoLines(rows) });
  }
  return out;
}

/** The "always holds" checks of the About sheet. Returns the broken ones
 *  (empty = all hold). Used by the unit tests and the TEST check. */
export function brokenChecks(rows: readonly JwsoLineRow[]): string[] {
  const { lineWise: L, qtyWise: Q } = summariseJwsoLines(rows);
  const near = (a: number, b: number) => Math.abs(a - b) < 0.0005;
  const checks: Array<[string, boolean]> = [
    ['Planned + Not Planned = Lines', L.planned + L.notPlanned === L.lines],
    [
      'PGRN Done + Part + Not Done = Lines',
      L.pgrnDone + L.pgrnPartDone + L.pgrnNotDone === L.lines,
    ],
    ['RC Ready + RC Pending = Planned', L.rcReady + L.rcPending === L.planned],
    ['New Pending + Duplicate = RC Pending', L.newPending + L.duplicate === L.rcPending],
    ['Unique Ready + New Pending = Unique Needed', L.uniqueReady + L.newPending === L.uniqueNeeded],
    ['JC Released + Not Released = Planned', L.jcReleased + L.jcNotReleased === L.planned],
    [
      'Not Started + Running + Fully Completed = JC Released',
      L.jcNotStarted + L.jcRunning + L.fullyCompleted === L.jcReleased,
    ],
    [
      'RM Received + RM Pending Qty = Order Qty',
      near(Q.rmReceivedQty + Q.rmPendingQty, Q.orderQty),
    ],
    ['RC Ready + RC Pending Qty = Plan Qty', near(Q.rcReadyQty + Q.rcPendingQty, Q.planQty)],
    ['Completed + Balance = Order Qty', near(Q.completedQty + Q.balanceQty, Q.orderQty)],
  ];
  return checks.filter(([, ok]) => !ok).map(([name]) => name);
}

/** Route Card state of one line from its plans (see figures.ts header). */
export function rcStateOf(
  planCount: number,
  rcNeed: number,
  hasCard: boolean | null,
  approved: boolean | null,
): JwsoRcState {
  if (planCount === 0) return 'none';
  if (rcNeed === 0 || !hasCard) return 'pending';
  return approved ? 'ready' : 'not_approved';
}

export interface JcProgress {
  count: number;
  /** Σ JC qty of the line's OWN-item JCs only (§26.2). */
  qty: number;
  started: boolean;
  /** Σ per-JC min(doneQty, JC qty) over own-item JCs — not yet capped at the line. */
  completed: number;
}

/** One counted JC as the progress fold needs it. */
export interface JcFact {
  jcId: string;
  lineId: string;
  ownItem: boolean;
  orderQty: number;
  doneQty: number;
  started: boolean;
}

/** Pure fold of JC facts into per-line progress (unit-tested). */
export function foldJcProgress(facts: readonly JcFact[]): Map<string, JcProgress> {
  const out = new Map<string, JcProgress>();
  for (const f of facts) {
    const cur = out.get(f.lineId) ?? { count: 0, qty: 0, started: false, completed: 0 };
    cur.count += 1;
    if (f.started) cur.started = true;
    if (f.ownItem) {
      cur.qty += f.orderQty;
      cur.completed += Math.min(Math.max(f.doneQty, 0), f.orderQty);
    }
    out.set(f.lineId, cur);
  }
  return out;
}
