// JWSO Line / Qty Status (ADR-333) — display helpers only. Every figure is the
// server's; these resolve the range, name the table choice and turn the shared
// head list into the band above the headings. No weekday text (owner 05-12).

import {
  JWSO_LINE_STATUS_MAX_DAYS,
  type JwsoLineBlock,
  type JwsoLineHead,
  type JwsoRcState,
  type JwsoRmStatus,
} from '@innovic/shared';
import { addDaysLocal, daysBetweenLocal } from '@/lib/date';
import type { DataTableHeadGroup } from '@/ui/data/data-table-types';

/** Which day table(s) the page shows. Default Line-wise (owner 05-12). */
export const TABLE_CHOICES = ['line', 'qty', 'both'] as const;
export type TableChoice = (typeof TABLE_CHOICES)[number];

export const TABLE_OPTIONS: { value: TableChoice; label: string }[] = [
  { value: 'line', label: 'Line-wise' },
  { value: 'qty', label: 'Qty-wise' },
  { value: 'both', label: 'Both' },
];

export interface LineRange {
  from: string;
  to: string;
  table: TableChoice;
  /** % Summary pressed: only the two % panels show, no tables. */
  summary: boolean;
}

/** The range in the address, or the default Last 15 days, To held at today. */
export function resolveRange(
  s: {
    from?: string | undefined;
    to?: string | undefined;
    table?: TableChoice | undefined;
    summary?: boolean | undefined;
  },
  today: string,
): LineRange {
  const from = s.from && s.from <= today ? s.from : addDaysLocal(today, -14);
  const to = s.to && s.to <= today ? s.to : today;
  return { from, to, table: s.table ?? 'line', summary: s.summary ?? false };
}

/** Why the range cannot be asked for, or null. */
export function rangeProblem(r: { from: string; to: string }): string | null {
  const n = daysBetweenLocal(r.from, r.to);
  if (n === null) return 'Pick a From and a To date.';
  if (n < 0) return 'From must be on or before To.';
  if (n >= JWSO_LINE_STATUS_MAX_DAYS) return `Pick at most ${JWSO_LINE_STATUS_MAX_DAYS} days.`;
  return null;
}

const BLOCK_CLASS: Record<JwsoLineBlock, string> = {
  Order: 'jls-band-order',
  Plan: 'jls-band-plan',
  'Customer RM': 'jls-band-rm',
  'Route Card': 'jls-band-rc',
  Production: 'jls-band-prod',
  Dispatch: 'jls-band-disp',
};

/** CSS class of a block's band cell (and the left rule of its first column). */
export function blockClass(block: JwsoLineBlock): string {
  return BLOCK_CLASS[block];
}

/** The band above the headings: `lead` unlabelled columns, then one cell per
 *  run of one block (ORDER · PLAN · CUSTOMER RM · ROUTE CARD · PRODUCTION · DISPATCH). */
export function headBand(
  lead: number,
  blocks: readonly JwsoLineBlock[],
  /** Unlabelled columns after the blocks (Created By on the day page). */
  trail = 0,
): DataTableHeadGroup[] {
  const out: DataTableHeadGroup[] =
    lead > 0 ? [{ span: lead, className: 'jls-band jls-band-lead' }] : [];
  let prev: JwsoLineBlock | null = null;
  for (const b of blocks) {
    const last = out[out.length - 1];
    if (b === prev && last) last.span += 1;
    else out.push({ span: 1, label: b.toUpperCase(), className: `jls-band ${blockClass(b)}` });
    prev = b;
  }
  if (trail > 0) out.push({ span: trail, className: 'jls-band jls-band-lead' });
  return out;
}

/** Blocks of a head list, in order. */
export function headBlocks(heads: readonly JwsoLineHead<string>[]): JwsoLineBlock[] {
  return heads.map((h) => h.block);
}

export const RM_STATUS_LABEL: Record<JwsoRmStatus, string> = {
  done: 'Done',
  part_done: 'Part Done',
  not_done: 'Not Done',
  // No customer RM needed: the summariser counts it as Party GRN Done, nothing pending.
  none: 'Not required',
};

export const RC_STATE_LABEL: Record<JwsoRcState, string> = {
  ready: 'Ready',
  not_approved: 'Not Approved',
  pending: 'Pending',
  none: '—',
};
