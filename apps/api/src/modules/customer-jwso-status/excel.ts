// Customer JWSO Status (ADR-336) — the 3-sheet Excel file: Lines, Documents,
// About. Plain data: one header row at A1, no merged cells, real dates and
// numbers, blank instead of "—". Figures only from the shared functions (§26.3).

import {
  CJS_PENDING_LABELS,
  PRODUCTION_ORDER_STATUS_LABEL,
  ROUTE_CARD_APPROVAL_LABEL,
  cjsCustomerKey,
  cjsDocRows,
  cjsItemKey,
  cjsItemLabel,
  cjsNotPlannedQty,
  cjsWorkOf,
  lineQty,
  planQtyOf,
  sfTodayIst,
  type CjsRouteCard,
  type CjsStatusChoice,
  type CustomerJwsoFilter,
  type CustomerJwsoLine,
  type JcComputedStatus,
} from '@innovic/shared';
import ExcelJS from 'exceljs';
import { DOC_NO_JOINER } from '../jwso-line-status/constants';
import { DATE_FMT, dataSheet, xlDate, type Cell } from '../jwso-line-status/excel';
import { CJS_EXCEL_SHEETS } from './constants';

const [SHEET_LINES, SHEET_DOCS, SHEET_ABOUT] = CJS_EXCEL_SHEETS;

/** A document not raised yet. */
const PENDING = 'Pending';

const JW_STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  closed: 'Closed',
  dispatched: 'Dispatched',
};

const JC_STATUS_LABEL: Record<JcComputedStatus, string> = {
  open: 'Open',
  qc_pending: 'QC Pending',
  complete: 'Completed',
  closed: 'Closed',
  no_ops: 'No Operations',
};

const STATUS_CHOICE_LABEL: Record<CjsStatusChoice, string> = {
  all: 'All',
  open: 'Open',
  closed: 'Closed',
};

const rcStatusLabel = (rc: CjsRouteCard | null): string =>
  rc ? ROUTE_CARD_APPROVAL_LABEL[rc.status] : PENDING;

const jcStatusLabel = (status: string): string =>
  JC_STATUS_LABEL[status as JcComputedStatus] ?? status;

/** Distinct non-blank values in one cell; nothing → a blank cell. */
const joined = (values: ReadonlyArray<string | null | undefined>): string | null =>
  [...new Set(values.filter(Boolean))].join(DOC_NO_JOINER) || null;

/** The chosen filter in words (Activity Log and the About sheet). `all` = the
 *  lines before filtering, so a customer or item is named even when no line is left. */
export function filterInWords(all: readonly CustomerJwsoLine[], f: CustomerJwsoFilter): string {
  const customer = f.customer ? all.find((l) => cjsCustomerKey(l) === f.customer) : undefined;
  const item = f.item ? all.find((l) => cjsItemKey(l) === f.item) : undefined;
  const search = (f.search ?? '').trim();
  return [
    `Customer ${f.customer ? (customer?.customerName ?? 'not found') : 'All'}`,
    `Item ${f.item ? ((item && cjsItemLabel(item)) ?? 'not found') : 'All'}`,
    `JWSO Status ${STATUS_CHOICE_LABEL[f.status]}`,
    `Pending ${CJS_PENDING_LABELS[f.pending]}`,
    ...(search ? [`Search "${search}"`] : []),
  ].join(' · ');
}

const LINE_HEADER = [
  'JWSO No.',
  'JWSO Created On',
  'JWSO Status',
  'Customer',
  'Client PO No.',
  'POL',
  'Item Code',
  'Item Name',
  'Order Qty',
  'Plan No.',
  'Plan Qty',
  'Not Planned Qty',
  'RC No.',
  'RC Status',
  'PRO Count',
  'JC Count',
  'Completed Qty',
  'Balance Qty',
  'Dispatch Qty',
] as const;

function lineCells(l: CustomerJwsoLine): Cell[] {
  // The plans' cards; a line with no plan shows the card of its own Item + Rev.
  const cards = l.plans.length > 0 ? l.plans.map((p) => p.rc) : [l.lineRc];
  const work = cjsWorkOf(l);
  return [
    l.jwCode,
    xlDate(sfTodayIst(new Date(l.jwCreatedAt))),
    JW_STATUS_LABEL[l.jwStatus] ?? l.jwStatus,
    l.customerName,
    l.clientPoNo,
    l.clientPoLineNo,
    cjsItemLabel(l) || null,
    l.partName,
    l.orderQty,
    joined(l.plans.map((p) => p.code)),
    planQtyOf(l),
    cjsNotPlannedQty(l),
    joined(cards.map((rc) => rc?.code)),
    joined(cards.map(rcStatusLabel)),
    work.filter((w) => w.pro).length,
    work.filter((w) => w.jc).length,
    l.completedQty,
    lineQty(l).balanceQty,
    l.returnedQty,
  ];
}

const DOC_HEADER = [
  'JWSO No.',
  'Customer',
  'POL',
  'Item Code',
  'Item Name',
  'Plan No.',
  'Plan Qty',
  'RC No.',
  'RC Status',
  'PRO No.',
  'PRO Status',
  'JC No.',
  'JC Status',
  'JC Completed Qty',
] as const;

function docCells(l: CustomerJwsoLine): Cell[][] {
  return cjsDocRows(l)
    .filter((d) => d.plan || d.pro || d.jc)
    .map((d) => [
      l.jwCode,
      l.customerName,
      l.clientPoLineNo,
      cjsItemLabel(l) || null,
      l.partName,
      d.plan?.code ?? null,
      d.planQty,
      d.rc?.code ?? null,
      rcStatusLabel(d.rc),
      d.pro?.code ?? null,
      // A Job Card raised without a Production Order needs none: nothing is pending.
      d.pro ? PRODUCTION_ORDER_STATUS_LABEL[d.pro.status] : d.jc ? null : PENDING,
      d.jc?.code ?? null,
      d.jc ? jcStatusLabel(d.jc.status) : PENDING,
      d.jc?.completedQty ?? null,
    ]);
}

const aboutLines = (filterWords: string, today: string): string[] => [
  'Customer JWSO Status — Innovic ERP export (Reports › Customer JWSO Status).',
  `Made on: ${today.split('-').reverse().join('-')}`,
  `Filters used: ${filterWords}`,
  'Lines: one row per JWSO line, newest JWSO first. Closed JWSOs are included. Cancelled and deleted JWSOs and lines are left out.',
  'Documents: one row per Production Order or Job Card, beside its plan. A line with no plan, PRO or JC has no row here. Plan Qty is on the first row of a plan only, so it adds up correctly.',
  'Plans: cancelled and deleted plans are left out. Plan Qty of a line with Job Cards but no plan = its JC qty.',
  'Not Planned Qty: Order Qty less Plan Qty; 0 once the line has no balance.',
  'RC: the Route Card of exactly the same Item and Drawing Rev. Pending = no such card, or the plan does not use a Route Card.',
  'PRO Count: cancelled and deleted Production Orders are left out; closed and short closed are included.',
  'JC Count: cancelled and deleted Job Cards and rework / repair Job Cards are left out; child-part Job Cards are included.',
  'Completed Qty: finished pieces of the line’s own item, never more than Order Qty. JC Completed Qty is blank on a child-part Job Card, because its pieces are another item.',
  'Order Qty of a short-closed line = the qty completed, so its Balance Qty is 0.',
  'Balance Qty = Order Qty less Completed Qty. Dispatch Qty = pieces sent back to the customer.',
];

/** The workbook of the filtered lines. */
export async function buildCustomerJwsoWorkbook(
  rows: readonly CustomerJwsoLine[],
  filterWords: string,
  today: string,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();

  const lines = dataSheet(wb, SHEET_LINES, 'Lines', LINE_HEADER, rows.map(lineCells), {
    2: DATE_FMT,
    5: '@',
    6: '@',
    7: '@',
  });
  for (const col of [4, 8]) lines.getColumn(col).width = 28;

  const docs = dataSheet(wb, SHEET_DOCS, 'Documents', DOC_HEADER, rows.flatMap(docCells), {
    3: '@',
    4: '@',
  });
  for (const col of [2, 5]) docs.getColumn(col).width = 28;

  const about = wb.addWorksheet(SHEET_ABOUT);
  for (const line of aboutLines(filterWords, today)) about.addRow([line]);
  about.getColumn(1).width = 160;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
