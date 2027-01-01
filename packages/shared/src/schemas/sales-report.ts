// SO Sales Report / JWSO Sales Report (ADR-354, owner 2026-12-25).
//
// Two Reports pages, one contract. The server sends every order line that is
// not fully delivered once; the screen, the Excel and the print filter, sort
// and total it with the functions below (§26.3), so they cannot disagree.
//
// Level: one SO / JWSO line. Left out by the server: cancelled, deleted, short
// closed and fully delivered lines.

import { z } from 'zod';
import { PRODUCTION_ORDER_STATUSES } from '../enums/production-order-status';
import { lineBasicValue } from '../lib/line-value';
import { sfAddDays, sfPresetRange } from './list-query';

export const SALES_REPORT_KINDS = ['SO', 'JWSO'] as const;
export type SalesReportKind = (typeof SALES_REPORT_KINDS)[number];

/** Each page: its View row under Reports in Access Control, its title, and the
 *  order page whose See ₹ right shows the prices. */
export const SALES_REPORT_PAGES = {
  SO: { form: 'sosalesreport_view', title: 'SO Sales Report', priceForm: 'so_create' },
  JWSO: { form: 'jwsosalesreport_view', title: 'JWSO Sales Report', priceForm: 'jw_create' },
} as const satisfies Record<SalesReportKind, { form: string; title: string; priceForm: string }>;

// ---------- rows ----------

export const salesReportProSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  status: z.enum(PRODUCTION_ORDER_STATUSES),
  orderQty: z.number().nonnegative(),
  /** Pieces closed into stock. */
  closedQty: z.number().nonnegative(),
});
export type SalesReportPro = z.infer<typeof salesReportProSchema>;

export const salesReportRowSchema = z.object({
  lineId: z.string().uuid(),
  orderId: z.string().uuid(),
  orderCode: z.string(),
  /** The typed SO / JWSO date of the order. */
  orderDate: z.string().nullable(),
  /** Client master id; null = an old order with a typed name. */
  customerId: z.string().uuid().nullable(),
  customerName: z.string(),
  clientPoLineNo: z.string().nullable(),
  /** CODE/REV. */
  itemCode: z.string().nullable(),
  itemName: z.string().nullable(),
  /** Order line status: open / closed / … */
  lineStatus: z.string(),
  /** Latest planned end of the line's live plans. */
  plannedEndDate: z.string().nullable(),
  /** Latest PRO Target Date of the line's live PROs; null = no PRO. */
  proTargetDate: z.string().nullable(),
  /** The order line's due date. */
  customerDeliveryDate: z.string().nullable(),
  orderQty: z.number().nonnegative(),
  /** Live plans of the line; an equipment line counts complete sets (ADR-221). */
  planQty: z.number().nonnegative(),
  /** Closed into stock by the line's PROs; an equipment line in complete sets. */
  proClosedQty: z.number().nonnegative(),
  /** Equipment line whose closed qty comes from its parts' PROs, not its own:
   *  parts in stock are not the finished equipment. */
  partsOnly: z.boolean(),
  /** Null = the reader may not see prices. */
  unitPrice: z.number().nullable(),
  pros: z.array(salesReportProSchema),
});
export type SalesReportRow = z.infer<typeof salesReportRowSchema>;

// GET /sales-report?kind=SO|JWSO
export const salesReportQuerySchema = z.object({ kind: z.enum(SALES_REPORT_KINDS) });
export type SalesReportQuery = z.infer<typeof salesReportQuerySchema>;

export const salesReportResponseSchema = z.object({
  /** False → every unitPrice is null and no screen, print or Excel shows price. */
  priceVisible: z.boolean(),
  rows: z.array(salesReportRowSchema),
});
export type SalesReportResponse = z.infer<typeof salesReportResponseSchema>;

// ---------- figures of one line ----------

/** Planned and not yet closed into stock. */
export function salesPendingQty(r: SalesReportRow): number {
  return Math.max(0, r.planQty - r.proClosedQty);
}

/** Order Qty × Unit Price; null when the price is hidden. */
export function salesTotalPrice(r: SalesReportRow): number | null {
  return r.unitPrice === null ? null : lineBasicValue(r.orderQty, r.unitPrice);
}

const dayNo = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** Days past the Planned End Date (owner 2026-12-25); null when the line has none. */
export function salesOverdueDays(r: SalesReportRow, today: string): number | null {
  if (!r.plannedEndDate) return null;
  return Math.max(0, dayNo(today) - dayNo(r.plannedEndDate));
}

/** Planned to finish after the date the customer asked for. */
export function salesPlannedLate(r: SalesReportRow): boolean {
  return (
    !!r.plannedEndDate && !!r.customerDeliveryDate && r.plannedEndDate > r.customerDeliveryDate
  );
}

export const SALES_PRO_STATES = [
  'none',
  'open',
  'partially_closed',
  'closed',
  'short_closed',
] as const;
export type SalesProState = (typeof SALES_PRO_STATES)[number];
export const SALES_PRO_STATE_LABEL: Record<SalesProState, string> = {
  none: 'No PRO',
  open: 'Open',
  partially_closed: 'Partly Closed',
  closed: 'Fully Closed',
  short_closed: 'Short Closed',
};

/** The line's PROs as one status. Fully Closed only when the whole order qty
 *  and everything planned is in stock, as the finished item. */
export function salesProState(r: SalesReportRow): SalesProState {
  if (r.pros.length === 0) return 'none';
  if (!r.partsOnly && r.proClosedQty > 0 && r.proClosedQty >= Math.max(r.orderQty, r.planQty))
    return 'closed';
  if (r.pros.some((p) => p.closedQty > 0)) return 'partially_closed';
  if (r.pros.every((p) => p.status === 'short_closed')) return 'short_closed';
  return 'open';
}

// ---------- period ----------

export const SALES_PERIODS = [
  'this_week',
  'next_week',
  'this_month',
  'next_month',
  'no_date',
] as const;
export type SalesPeriod = (typeof SALES_PERIODS)[number];
export const SALES_PERIOD_LABEL: Record<SalesPeriod, string> = {
  this_week: 'Current Week',
  next_week: 'Next Week',
  this_month: 'Current Month',
  next_month: 'Next Month',
  no_date: 'No Planned Date',
};

/** The period's own dates, both inclusive. `from` null = everything earlier
 *  too: Current Week / Month carry the lines still left from before. A week
 *  runs Sunday to Saturday. Null = lines with no planned end date. */
export function salesPeriodRange(
  period: SalesPeriod,
  today: string,
): { from: string | null; to: string } | null {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const saturday = sfAddDays(today, 6 - weekday);
  const monthEnd = sfPresetRange('thisMonth', today)[1];
  switch (period) {
    case 'this_week':
      return { from: null, to: saturday };
    case 'next_week':
      return { from: sfAddDays(saturday, 1), to: sfAddDays(saturday, 7) };
    case 'this_month':
      return { from: null, to: monthEnd };
    case 'next_month': {
      const [from, to] = sfPresetRange('thisMonth', sfAddDays(monthEnd, 1));
      return { from, to };
    }
    case 'no_date':
      return null;
  }
}

/** Only the Next periods let the user type other dates. */
export function salesPeriodHasDates(period: SalesPeriod): boolean {
  return period === 'next_week' || period === 'next_month';
}

// ---------- month and week of the PRO Target Date (owner 2027-01-01) ----------

export const SALES_WEEKS = ['W1', 'W2', 'W3', 'W4', 'W5'] as const;
export type SalesWeek = (typeof SALES_WEEKS)[number];
/** The days of the month each week holds; W5 is 29 to the month end. */
export const SALES_WEEK_LABEL: Record<SalesWeek, string> = {
  W1: 'W1 (1-7)',
  W2: 'W2 (8-14)',
  W3: 'W3 (15-21)',
  W4: 'W4 (22-28)',
  W5: 'W5 (29-31)',
};

/** Week of the month of a yyyy-mm-dd day: 1-7 W1, 8-14 W2 … 29-31 W5. */
export function salesWeek(day: string | null): SalesWeek | null {
  return day ? (SALES_WEEKS[Math.ceil(Number(day.slice(8, 10)) / 7) - 1] ?? null) : null;
}

const MONTH_NAMES = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');

/** yyyy-mm of a yyyy-mm-dd day. */
export function salesMonth(day: string | null): string | null {
  return day ? day.slice(0, 7) : null;
}

/** yyyy-mm in words: 2026-12 → Dec 2026. */
export function salesMonthLabel(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1] ?? ''} ${month.slice(0, 4)}`.trim();
}

/** A month in words (`Dec 2026`) → a number in calendar order; null = not one. */
export function monthWordsNo(text: string): number | null {
  const m = /^([A-Z][a-z]{2}) (\d{4})$/.exec(text);
  const at = m ? MONTH_NAMES.indexOf(m[1] ?? '') : -1;
  return m && at >= 0 ? Number(m[2]) * 12 + at : null;
}

/** The months the lines have a PRO Target Date in, earliest first. */
export function salesMonthsOf(rows: readonly SalesReportRow[]): string[] {
  return [...new Set(rows.flatMap((r) => salesMonth(r.proTargetDate) ?? []))].sort();
}

// ---------- filter, order, totals ----------

/** `open_none` = Open and No PRO: how the page opens (owner 2026-12-25).
 *  `pending` = everything not Fully Closed. */
export const SALES_PRO_CHOICES = ['open_none', 'pending', 'all', ...SALES_PRO_STATES] as const;
export type SalesProChoice = (typeof SALES_PRO_CHOICES)[number];
export const SALES_DEFAULT_PRO: SalesProChoice = 'open_none';
export const SALES_PRO_CHOICE_LABEL: Record<SalesProChoice, string> = {
  open_none: 'Open + No PRO',
  pending: 'Not Fully Closed',
  all: 'All',
  ...SALES_PRO_STATE_LABEL,
};

export interface SalesReportFilter {
  period: SalesPeriod;
  /** Typed dates of a Next period; left out = the period's own. */
  from?: string | undefined;
  to?: string | undefined;
  customer?: string | undefined;
  /** yyyy-mm of the PRO Target Date. Picked = used instead of the period. */
  month?: string | undefined;
  /** Week of the PRO Target Date, inside the month or the period. */
  week?: SalesWeek | undefined;
  pro: SalesProChoice;
  search?: string | undefined;
}

/** The dates the filter really uses. */
export function salesFilterRange(
  f: SalesReportFilter,
  today: string,
): { from: string | null; to: string } | null {
  const own = salesPeriodRange(f.period, today);
  if (!own || !salesPeriodHasDates(f.period)) return own;
  return { from: f.from ?? own.from, to: f.to ?? own.to };
}

/** A customer's key: its master id, else the typed name of an old order. */
export function salesCustomerKey(r: SalesReportRow): string {
  return r.customerId ?? `name:${r.customerName.trim().toLowerCase()}`;
}

const inPeriod = (r: SalesReportRow, range: ReturnType<typeof salesFilterRange>): boolean =>
  range === null
    ? r.plannedEndDate === null && r.lineStatus === 'open'
    : r.plannedEndDate !== null &&
      (range.from === null || r.plannedEndDate >= range.from) &&
      r.plannedEndDate <= range.to;

const byText = (a: string | null, b: string | null): number =>
  (a ?? '').localeCompare(b ?? '', 'en', { numeric: true });

function matchesPro(state: SalesProState, choice: SalesProChoice): boolean {
  if (choice === 'all') return true;
  if (choice === 'open_none') return state === 'open' || state === 'none';
  if (choice === 'pending') return state !== 'closed';
  return state === choice;
}

/** THE filter of both reports, earliest Planned End Date first. */
export function filterSalesReport(
  rows: readonly SalesReportRow[],
  f: SalesReportFilter,
  today: string,
): SalesReportRow[] {
  const range = salesFilterRange(f, today);
  const term = (f.search ?? '').trim().toLowerCase();
  return rows
    .filter((r) => {
      const state = salesProState(r);
      return (
        (f.month ? salesMonth(r.proTargetDate) === f.month : inPeriod(r, range)) &&
        (!f.week || salesWeek(r.proTargetDate) === f.week) &&
        (!f.customer || salesCustomerKey(r) === f.customer) &&
        matchesPro(state, f.pro) &&
        (!term ||
          [
            r.customerName,
            r.orderCode,
            r.clientPoLineNo,
            r.itemCode,
            r.itemName,
            ...r.pros.map((p) => p.code),
          ].some((v) => v?.toLowerCase().includes(term)))
      );
    })
    .sort(
      (a, b) =>
        byText(a.plannedEndDate, b.plannedEndDate) ||
        byText(a.orderCode, b.orderCode) ||
        byText(a.clientPoLineNo, b.clientPoLineNo),
    );
}

export interface SalesReportTotals {
  lines: number;
  planQty: number;
  proClosedQty: number;
  pendingQty: number;
  /** Null when the price is hidden. */
  totalPrice: number | null;
}

/** THE totals row of any set of lines. */
export function totalSalesReport(rows: readonly SalesReportRow[]): SalesReportTotals {
  const sum = (f: (r: SalesReportRow) => number): number =>
    Math.round(rows.reduce((n, r) => n + f(r), 0) * 1000) / 1000;
  return {
    lines: rows.length,
    planQty: sum((r) => r.planQty),
    proClosedQty: sum((r) => r.proClosedQty),
    pendingQty: sum(salesPendingQty),
    totalPrice: rows.some((r) => r.unitPrice === null)
      ? null
      : Math.round(sum((r) => salesTotalPrice(r) ?? 0) * 100) / 100,
  };
}
