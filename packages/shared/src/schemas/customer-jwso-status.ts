// Customer JWSO Status (ADR-337, owner 2026-12-15).
//
// Reports › Customer JWSO Status: JWSO lines by customer, by JWSO or by item,
// each with its Plan, Route Card, Production Order and Job Card. The server
// sends every live JWSO line once; the screen, the Excel and the print all
// filter and count with the functions below (§26.3), so they cannot disagree.
// The line figures are the ADR-333 reader's (jwso-line-status/figures.ts).

import { z } from 'zod';
import { ROUTE_CARD_APPROVAL_STATUSES } from '../enums/route-card-approval';
import { PRODUCTION_ORDER_STATUSES } from '../enums/production-order-status';
import { jwsoLineRowSchema, lineQty, planQtyOf } from './jwso-line-status';
import { sfTodayIst } from './list-query';

/** Page right: one View row under Reports in Access Control. */
export const CUSTOMER_JWSO_STATUS_FORM = 'customerjwsostatus_view' as const;
export const CUSTOMER_JWSO_STATUS_TITLE = 'Customer JWSO Status';

// ---------- rows ----------

/** The Route Card of exactly this Item + Drawing Rev. */
export const cjsRouteCardSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  status: z.enum(ROUTE_CARD_APPROVAL_STATUSES),
});
export type CjsRouteCard = z.infer<typeof cjsRouteCardSchema>;

export const cjsJobCardSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  /** v_jc_status.computed_status: open / qc_pending / complete / closed / no_ops. */
  status: z.string(),
  /** Finished pieces, capped at the JC qty. Null = a child-part JC: its pieces
   *  are another item, so they are never added to the line. */
  completedQty: z.number().nonnegative().nullable(),
});
export type CjsJobCard = z.infer<typeof cjsJobCardSchema>;

export const cjsProductionOrderSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  status: z.enum(PRODUCTION_ORDER_STATUSES),
});
export type CjsProductionOrder = z.infer<typeof cjsProductionOrderSchema>;

/** One step of work: a Production Order with its Job Card, or (older work) a
 *  Job Card raised without a Production Order. */
export const cjsWorkSchema = z.object({
  pro: cjsProductionOrderSchema.nullable(),
  jc: cjsJobCardSchema.nullable(),
});
export type CjsWork = z.infer<typeof cjsWorkSchema>;

export const cjsPlanSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  qty: z.number().nonnegative(),
  rc: cjsRouteCardSchema.nullable(),
  work: z.array(cjsWorkSchema),
});
export type CjsPlan = z.infer<typeof cjsPlanSchema>;

/** One live JWSO line: the ADR-333 figures plus its documents. */
export const customerJwsoLineSchema = jwsoLineRowSchema.extend({
  clientId: z.string().uuid().nullable(),
  clientCode: z.string().nullable(),
  itemId: z.string().uuid().nullable(),
  /** job_work_orders.status: open / closed / dispatched. */
  jwStatus: z.string(),
  clientPoNo: z.string().nullable(),
  /** The card of the line's own Item + Rev (used while the line has no plan). */
  lineRc: cjsRouteCardSchema.nullable(),
  plans: z.array(cjsPlanSchema),
  /** Work on the line that belongs to no counted plan. */
  otherWork: z.array(cjsWorkSchema),
});
export type CustomerJwsoLine = z.infer<typeof customerJwsoLineSchema>;

// GET /customer-jwso-status  → newest JWSO first, then line no.
export const customerJwsoStatusResponseSchema = z.object({
  rows: z.array(customerJwsoLineSchema),
});
export type CustomerJwsoStatusResponse = z.infer<typeof customerJwsoStatusResponseSchema>;

// ---------- filter ----------

export const CJS_STATUS_CHOICES = ['all', 'open', 'closed'] as const;
export type CjsStatusChoice = (typeof CJS_STATUS_CHOICES)[number];
export const CJS_PENDING_CHOICES = ['all', 'plan', 'rc', 'pro', 'jc', 'dispatch'] as const;
export type CjsPendingChoice = (typeof CJS_PENDING_CHOICES)[number];
export const CJS_PENDING_LABELS: Record<CjsPendingChoice, string> = {
  all: 'All',
  plan: 'Plan',
  rc: 'RC',
  pro: 'PRO',
  jc: 'JC',
  dispatch: 'Dispatch',
};

// GET /customer-jwso-status/export.xlsx?customer&item&status&pending&search
export const customerJwsoFilterSchema = z.object({
  customer: z.string().max(200).optional(),
  item: z.string().max(200).optional(),
  status: z.enum(CJS_STATUS_CHOICES).default('all'),
  pending: z.enum(CJS_PENDING_CHOICES).default('all'),
  search: z.string().max(200).optional(),
});
export type CustomerJwsoFilter = z.infer<typeof customerJwsoFilterSchema>;

/** A customer's key: its master id, else the typed name of an old JWSO. */
export function cjsCustomerKey(l: CustomerJwsoLine): string {
  return l.clientId ?? `name:${(l.customerName ?? '').trim().toLowerCase()}`;
}

/** CODE/REV as shown everywhere. */
export function cjsItemLabel(l: CustomerJwsoLine): string {
  const code = l.itemCode ?? '';
  return code && l.drawingRev ? `${code}/${l.drawingRev}` : code;
}

/** An item's key: the item and its Drawing Rev (one row per CODE/REV). */
export function cjsItemKey(l: CustomerJwsoLine): string {
  return `${l.itemId ?? (l.itemCode ?? '').trim().toLowerCase()}|${l.drawingRev ?? ''}`;
}

/** Created On as the IST day, dd-mm-yyyy. */
export function cjsCreatedOn(l: CustomerJwsoLine): string {
  return sfTodayIst(new Date(l.jwCreatedAt)).split('-').reverse().join('-');
}

/** Closed covers Dispatched: nothing more is made on either. */
export function cjsIsClosed(l: CustomerJwsoLine): boolean {
  return l.jwStatus === 'closed' || l.jwStatus === 'dispatched';
}

// ---------- what is pending on one line ----------

export const cjsWorkOf = (l: CustomerJwsoLine): CjsWork[] => [
  ...l.plans.flatMap((p) => p.work),
  ...l.otherWork,
];

/** Pieces still to be made. A line that owes nothing has no Plan / RC / PRO pending. */
const owes = (l: CustomerJwsoLine): boolean => lineQty(l).balanceQty > 0;

/** Qty still to plan; 0 once the line owes nothing. */
export function cjsNotPlannedQty(l: CustomerJwsoLine): number {
  return owes(l) ? lineQty(l).notPlannedQty : 0;
}

/** Every plan's card is approved, as its row shows; no plan → the line's own card. */
export function cjsRcApproved(l: CustomerJwsoLine): boolean {
  if (l.plans.length === 0) return l.lineRc?.status === 'approved';
  return l.plans.every((p) => p.rc?.status === 'approved');
}

/** A plan with no live order (a short-closed one gives its pieces back), or an
 *  unplanned line with no Job Card. */
function proPending(l: CustomerJwsoLine): boolean {
  if (!owes(l)) return false;
  if (l.plans.length === 0) return l.jcCount === 0;
  return l.plans.some((p) => p.work.every((w) => w.pro?.status === 'short_closed'));
}

const jcDone = (j: CjsJobCard): boolean => j.status === 'complete' || j.status === 'closed';

export function cjsIsPending(l: CustomerJwsoLine, what: CjsPendingChoice): boolean {
  switch (what) {
    case 'all':
      return true;
    case 'plan':
      return cjsNotPlannedQty(l) > 0;
    case 'rc':
      return owes(l) && !cjsRcApproved(l);
    case 'pro':
      return proPending(l);
    case 'jc':
      return cjsWorkOf(l).some((w) => w.jc !== null && !jcDone(w.jc));
    case 'dispatch':
      return l.completedQty > l.returnedQty;
  }
}

function haystack(l: CustomerJwsoLine): string {
  const work = cjsWorkOf(l);
  return [
    l.jwCode,
    cjsCreatedOn(l),
    l.clientPoNo,
    l.clientPoLineNo,
    l.clientCode,
    l.customerName,
    cjsItemLabel(l),
    l.partName,
    l.lineRc?.code,
    ...l.plans.flatMap((p) => [p.code, p.rc?.code]),
    ...work.flatMap((w) => [w.pro?.code, w.jc?.code]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/** THE filter of the report — screen, Excel and print. */
export function filterCustomerJwsoLines(
  rows: readonly CustomerJwsoLine[],
  f: CustomerJwsoFilter,
): CustomerJwsoLine[] {
  const term = (f.search ?? '').trim().toLowerCase();
  return rows.filter(
    (l) =>
      (!f.customer || cjsCustomerKey(l) === f.customer) &&
      (!f.item || cjsItemKey(l) === f.item) &&
      (f.status === 'all' || (f.status === 'closed') === cjsIsClosed(l)) &&
      cjsIsPending(l, f.pending) &&
      (!term || haystack(l).includes(term)),
  );
}

// ---------- counts ----------

export interface CustomerJwsoSummary {
  /** JWSOs (not lines). */
  jwso: number;
  openJwso: number;
  closedJwso: number;
  lines: number;
  orderQty: number;
  /** Lines. */
  notPlanned: number;
  planned: number;
  /** Lines. */
  rcPending: number;
  rcApproved: number;
  /** Lines with a Production Order still to raise. */
  proPending: number;
  /** Production Orders. Open includes Partly Closed; Closed includes Short Closed. */
  proOpen: number;
  proClosed: number;
  /** Job Cards. Open includes a card with no operations yet. */
  jcOpen: number;
  jcQcPending: number;
  jcCompleted: number;
  planQty: number;
  notPlannedQty: number;
  completedQty: number;
  balanceQty: number;
  dispatchQty: number;
}

const q3 = (n: number): number => Math.round(n * 1000) / 1000;

/** THE summariser of any set of lines: a group's row, the Total row, the print. */
export function summariseCustomerJwso(rows: readonly CustomerJwsoLine[]): CustomerJwsoSummary {
  const open = new Set<string>();
  const closed = new Set<string>();
  const s: CustomerJwsoSummary = {
    jwso: 0,
    openJwso: 0,
    closedJwso: 0,
    lines: rows.length,
    orderQty: 0,
    notPlanned: 0,
    planned: 0,
    rcPending: 0,
    rcApproved: 0,
    proPending: 0,
    proOpen: 0,
    proClosed: 0,
    jcOpen: 0,
    jcQcPending: 0,
    jcCompleted: 0,
    planQty: 0,
    notPlannedQty: 0,
    completedQty: 0,
    balanceQty: 0,
    dispatchQty: 0,
  };
  for (const l of rows) {
    (cjsIsClosed(l) ? closed : open).add(l.jwId);
    s.orderQty += l.orderQty;
    s.planQty += planQtyOf(l);
    s.notPlannedQty += cjsNotPlannedQty(l);
    s.completedQty += l.completedQty;
    s.balanceQty += lineQty(l).balanceQty;
    s.dispatchQty += l.returnedQty;
    if (cjsIsPending(l, 'plan')) s.notPlanned++;
    else s.planned++;
    if (cjsRcApproved(l)) s.rcApproved++;
    else if (cjsIsPending(l, 'rc')) s.rcPending++;
    if (cjsIsPending(l, 'pro')) s.proPending++;
    for (const { pro, jc } of cjsWorkOf(l)) {
      if (pro) {
        if (pro.status === 'open' || pro.status === 'partially_closed') s.proOpen++;
        else s.proClosed++;
      }
      if (jc) {
        if (jcDone(jc)) s.jcCompleted++;
        else if (jc.status === 'qc_pending') s.jcQcPending++;
        else s.jcOpen++;
      }
    }
  }
  s.openJwso = open.size;
  s.closedJwso = closed.size;
  s.jwso = open.size + closed.size;
  for (const k of [
    'orderQty',
    'planQty',
    'notPlannedQty',
    'completedQty',
    'balanceQty',
    'dispatchQty',
  ] as const)
    s[k] = q3(s[k]);
  return s;
}

// ---------- document rows under one line ----------

export interface CjsDocRow {
  /** First row of the line: the line-level figures show here only. */
  first: boolean;
  plan: { id: string; code: string } | null;
  /** Null on a plan's second and later rows, so a plan's qty never adds twice.
   *  A line with Job Cards but no plan shows its JC qty, on its first row. */
  planQty: number | null;
  rc: CjsRouteCard | null;
  /** The same card as the row above: the screen leaves it blank. */
  rcRepeat: boolean;
  pro: CjsProductionOrder | null;
  jc: CjsJobCard | null;
}

/** A line's documents, one row per Production Order / Job Card, beside the plan
 *  they came from. Always at least one row. */
export function cjsDocRows(l: CustomerJwsoLine): CjsDocRow[] {
  const none: CjsWork = { pro: null, jc: null };
  const out: CjsDocRow[] = [];
  const add = (
    plan: CjsPlan | null,
    rc: CjsRouteCard | null,
    planQty: number | null,
    w: CjsWork,
  ): void => {
    const prev = out[out.length - 1];
    out.push({
      first: !prev,
      plan: plan ? { id: plan.id, code: plan.code } : null,
      planQty,
      rc,
      rcRepeat: !!prev && (prev.rc?.id ?? null) === (rc?.id ?? null),
      pro: w.pro,
      jc: w.jc,
    });
  };
  for (const p of l.plans)
    (p.work.length ? p.work : [none]).forEach((w, i) => add(p, p.rc, i === 0 ? p.qty : null, w));
  // No plan: the line's Plan Qty is its JC qty (planQtyOf), shown once, as in the total.
  l.otherWork.forEach((w, i) =>
    add(null, l.lineRc, i === 0 && l.plans.length === 0 ? planQtyOf(l) : null, w),
  );
  if (out.length === 0) add(null, l.lineRc, 0, none);
  return out;
}
