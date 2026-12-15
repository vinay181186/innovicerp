// Customer JWSO Status (ADR-336) — display helpers only. Which lines show and
// every figure come from the shared functions; this file groups the lines per
// view, lists the picker options and words the print rows.

import {
  type CjsDocRow,
  type CustomerJwsoFilter,
  type CustomerJwsoLine,
  type CustomerJwsoSummary,
  CJS_PENDING_LABELS,
  ROUTE_CARD_APPROVAL_LABEL,
  cjsCustomerKey,
  cjsDocRows,
  cjsItemKey,
  cjsItemLabel,
  cjsNotPlannedQty,
  lineQty,
  summariseCustomerJwso,
} from '@innovic/shared';
import { fmtDate } from '@/lib/date';
import { fmtQty } from '@/lib/qty-format';
import { statusLabel } from '@/ui/core/StatusBadge';

export const CJS_VIEWS = ['customer', 'jwso', 'item'] as const;
export type CjsView = (typeof CJS_VIEWS)[number];
export const VIEW_LABELS: Record<CjsView, string> = {
  customer: 'Customer-wise',
  jwso: 'JWSO-wise',
  item: 'Item-wise',
};

/** A document not made yet (docs/NAMING.md, ADR-336). */
export const PENDING_TEXT = 'Pending';

export interface CjsGroup {
  key: string;
  /** The group's first line: its JWSO / customer / item facts. */
  first: CustomerJwsoLine;
  lines: CustomerJwsoLine[];
  sum: CustomerJwsoSummary;
}

const KEY_OF: Record<CjsView, (l: CustomerJwsoLine) => string> = {
  customer: cjsCustomerKey,
  jwso: (l) => l.jwId,
  item: cjsItemKey,
};

/** One group per customer / JWSO / item, in the order the lines came (newest first). */
export function groupLines(view: CjsView, lines: readonly CustomerJwsoLine[]): CjsGroup[] {
  const by = new Map<string, CustomerJwsoLine[]>();
  for (const l of lines) {
    const key = KEY_OF[view](l);
    const list = by.get(key);
    if (list) list.push(l);
    else by.set(key, [l]);
  }
  return [...by].flatMap(([key, ls]) => {
    const first = ls[0];
    return first ? [{ key, first, lines: ls, sum: summariseCustomerJwso(ls) }] : [];
  });
}

const NOUN: Record<CjsView, [string, string]> = {
  customer: ['customer', 'customers'],
  jwso: ['JWSO', 'JWSOs'],
  item: ['item', 'items'],
};

function linesText(n: number): string {
  return `${n} line${n === 1 ? '' : 's'}`;
}

/** "5 JWSOs · 10 lines" */
export function countText(view: CjsView, groups: number, lines: number): string {
  return `${groups} ${NOUN[view][groups === 1 ? 0 : 1]} · ${linesText(lines)}`;
}

// ---------- pickers (from the loaded rows, so no other page's right is needed) ----------

export interface CjsOption {
  id: string;
  code: string | null;
  name: string;
}

function options(
  lines: readonly CustomerJwsoLine[],
  key: (l: CustomerJwsoLine) => string,
  make: (l: CustomerJwsoLine) => Omit<CjsOption, 'id'>,
): CjsOption[] {
  const by = new Map<string, CjsOption>();
  for (const l of lines) {
    const id = key(l);
    if (!by.has(id)) by.set(id, { id, ...make(l) });
  }
  return [...by.values()];
}

export function customerOptions(lines: readonly CustomerJwsoLine[]): CjsOption[] {
  return options(lines, cjsCustomerKey, (l) => ({
    code: l.clientCode,
    name: l.customerName ?? '—',
  })).sort((a, b) => a.name.localeCompare(b.name));
}

/** The items of the picked customer; of everyone when none is picked. */
export function itemOptions(
  lines: readonly CustomerJwsoLine[],
  customer: string | undefined,
): CjsOption[] {
  return options(
    customer ? lines.filter((l) => cjsCustomerKey(l) === customer) : lines,
    cjsItemKey,
    (l) => ({ code: cjsItemLabel(l) || null, name: l.partName ?? '—' }),
  ).sort((a, b) => (a.code ?? '').localeCompare(b.code ?? ''));
}

/** "CODE — Name", as the picker shows a picked row. */
export function optionText(o: CjsOption | undefined): string | undefined {
  if (!o) return undefined;
  return o.code ? `${o.code} — ${o.name}` : o.name;
}

// ---------- print ----------

/** The filters in words, under the print title. */
export function filterText(
  f: CustomerJwsoFilter,
  customerName: string | undefined,
  itemCode: string | undefined,
  lines: number,
): string {
  const term = f.search?.trim();
  return [
    f.customer ? `Customer: ${customerName ?? '—'}` : 'All customers',
    f.item ? `Item: ${itemCode ?? '—'}` : '',
    f.status === 'all' ? '' : `JWSO Status: ${f.status === 'open' ? 'Open' : 'Closed'}`,
    f.pending === 'all' ? '' : `Pending: ${CJS_PENDING_LABELS[f.pending]}`,
    term ? `Search: ${term}` : '',
    linesText(lines),
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The print's columns. `ctr`: centred (ADR-280). */
export const PRINT_HEADS: readonly { label: string; ctr?: true }[] = [
  { label: 'Sr No', ctr: true },
  { label: 'JWSO No.' },
  { label: 'Created On', ctr: true },
  { label: 'JWSO Status', ctr: true },
  { label: 'Client PO No.' },
  { label: 'POL', ctr: true },
  { label: 'Item Code' },
  { label: 'Item Name' },
  { label: 'Order Qty', ctr: true },
  { label: 'Plan No.' },
  { label: 'Plan Qty', ctr: true },
  { label: 'Not Pln.', ctr: true },
  { label: 'RC No.' },
  { label: 'RC Status', ctr: true },
  { label: 'PRO No.' },
  { label: 'PRO Status', ctr: true },
  { label: 'JC No.' },
  { label: 'JC Status', ctr: true },
  { label: 'Compl. Qty', ctr: true },
  { label: 'Balance Qty', ctr: true },
  { label: 'Disp. Qty', ctr: true },
];

const qty = (n: number): string => fmtQty(n, '0');

/** A Job Card's finished pieces: no card = 0, a child part = "—" (never added to the line). */
export function jcCompletedText(d: CjsDocRow): string {
  return d.jc ? fmtQty(d.jc.completedQty) : '0';
}

/** A missing order is pending only while there is no Job Card either: an older
 *  Job Card raised without a Production Order never gets one. */
export function proIsPending(d: CjsDocRow): boolean {
  return !d.pro && !d.jc;
}

/** One printed row per document row; the line's own facts on its first row only. */
export function printRows(lines: readonly CustomerJwsoLine[]): string[][] {
  return lines.flatMap((l, li) =>
    cjsDocRows(l).map((d) => {
      const once = (v: string): string => (d.first ? v : '');
      return [
        once(String(li + 1)),
        once(l.jwCode),
        once(fmtDate(l.jwCreatedAt)),
        once(statusLabel('so', l.jwStatus)),
        once(l.clientPoNo ?? '—'),
        once(l.clientPoLineNo ?? '—'),
        once(cjsItemLabel(l) || '—'),
        once(l.partName ?? '—'),
        once(qty(l.orderQty)),
        d.plan?.code ?? '—',
        d.planQty === null ? '' : qty(d.planQty),
        once(qty(cjsNotPlannedQty(l))),
        d.rcRepeat ? '' : (d.rc?.code ?? '—'),
        d.rcRepeat ? '' : d.rc ? ROUTE_CARD_APPROVAL_LABEL[d.rc.status] : PENDING_TEXT,
        d.pro?.code ?? '—',
        d.pro ? statusLabel('prodorder', d.pro.status) : proIsPending(d) ? PENDING_TEXT : '—',
        d.jc?.code ?? '—',
        d.jc ? statusLabel('jc', d.jc.status) : PENDING_TEXT,
        jcCompletedText(d),
        once(qty(lineQty(l).balanceQty)),
        once(qty(l.returnedQty)),
      ];
    }),
  );
}

/** The print's Total row: the summary of the lines, not a sum of the printed rows. */
export function printTotalRow(lines: readonly CustomerJwsoLine[]): string[] {
  const t = summariseCustomerJwso(lines);
  const at: Record<string, string> = {
    'JWSO No.': 'Total',
    'Order Qty': qty(t.orderQty),
    'Plan Qty': qty(t.planQty),
    'Not Pln.': qty(t.notPlannedQty),
    'Compl. Qty': qty(t.completedQty),
    'Balance Qty': qty(t.balanceQty),
    'Disp. Qty': qty(t.dispatchQty),
  };
  return PRINT_HEADS.map((h) => at[h.label] ?? '');
}
