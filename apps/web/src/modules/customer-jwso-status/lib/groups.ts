// Customer JWSO Status (ADR-337) — display helpers only. Which lines show and
// every figure come from the shared functions; this file groups the lines per
// view, lists the picker options. Print: lib/export.ts.

import {
  type CjsDocRow,
  type CustomerJwsoLine,
  type CustomerJwsoSummary,
  cjsCustomerKey,
  cjsItemKey,
  cjsItemLabel,
  summariseCustomerJwso,
} from '@innovic/shared';
import { fmtQty } from '@/lib/qty-format';

export const CJS_VIEWS = ['customer', 'jwso', 'item'] as const;
export type CjsView = (typeof CJS_VIEWS)[number];
export const VIEW_LABELS: Record<CjsView, string> = {
  customer: 'Customer-wise',
  jwso: 'JWSO-wise',
  item: 'Item-wise',
};

/** A document not made yet (docs/NAMING.md, ADR-337). */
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

// ---------- document words (screen and print) ----------

/** A Job Card's finished pieces: no card = 0, a child part = "—" (never added to the line). */
export function jcCompletedText(d: CjsDocRow): string {
  return d.jc ? fmtQty(d.jc.completedQty) : '0';
}

/** A missing order is pending only while there is no Job Card either: an older
 *  Job Card raised without a Production Order never gets one. */
export function proIsPending(d: CjsDocRow): boolean {
  return !d.pro && !d.jc;
}
