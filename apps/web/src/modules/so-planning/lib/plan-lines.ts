// The rules of the Plan All Pending box (ADR-369): which lines, how one date fills
// them, what is refused before the save, and what is sent. No React, so it is tested
// alone (plan-lines.test.ts). The server checks everything again.

import {
  PLANS_BATCH_MAX,
  type CreatePlanInput,
  type PlanDetail,
  type PlanningDetailResponse,
  type PlanningLine,
} from '@innovic/shared';
import { docDrawingRev, itemCodeWithRev } from '@/lib/item-code';
import type { BadgeTone } from '@/ui/core';
import { canCreatePlanForLine } from '../components/planning-line-menu';

/** The most Plans one save takes (`createPlansBatchInputSchema`). */
export const PLAN_BATCH_MAX = PLANS_BATCH_MAX;

/** What the user ticked and typed on one line. Kept by line id, apart from the
 *  line itself, so a refresh can bring new figures without touching it (SAV-8). */
export interface PlanLineEntry {
  checked: boolean;
  /** Plan Qty as typed. null = not touched: the line's full To Plan, also after a
   *  refresh changed it. */
  qtyText: string | null;
  /** Customer Dispatch Date. null = not set here: the line's own Due Date. */
  date: string | null;
}
export type PlanLineEntries = ReadonlyMap<string, PlanLineEntry>;

export interface PlanLinesCommon {
  startDate: string;
  endDate: string;
  remarks: string;
}

/** The lines in the box: the same rule as the row's own "Plan" item. */
export function linesForBox(lines: PlanningLine[], perms: { entry: boolean }): PlanningLine[] {
  return lines.filter((l) => canCreatePlanForLine(l, perms)).sort((a, b) => a.lineNo - b.lineNo);
}

/** False when the server would refuse the line whatever its qty. */
export function isTickable(line: PlanningLine): boolean {
  return !line.planBlockedReason;
}

const dueDateOf = (line: PlanningLine): string => line.dueDate?.slice(0, 10) ?? '';

/** The Due Date every line that can be planned shares, or '' when they differ. */
export function commonDueDate(lines: PlanningLine[]): string {
  const dates = new Set(lines.filter(isTickable).map(dueDateOf));
  const [only = ''] = dates;
  return dates.size === 1 ? only : '';
}

const untouched: PlanLineEntry = { checked: false, qtyText: null, date: null };

/** The box as it opens: every line at its full To Plan, ticked if it can be planned. */
export function openingEntries(lines: PlanningLine[]): PlanLineEntries {
  const entries = new Map(lines.map((l) => [l.soLineId, untouched]));
  return tickAll(entries, lines, true, commonDueDate(lines));
}

/** After a refresh: a line that left is dropped, a line now refused is unticked, a line
 *  that is new comes in unticked. Everything typed stays. Same map back if nothing moved. */
export function syncEntries(entries: PlanLineEntries, lines: PlanningLine[]): PlanLineEntries {
  let changed = entries.size !== lines.length;
  const next = new Map<string, PlanLineEntry>();
  for (const line of lines) {
    const was = entries.get(line.soLineId);
    const now = !was
      ? untouched
      : was.checked && !isTickable(line)
        ? { ...was, checked: false }
        : was;
    if (now !== was) changed = true;
    next.set(line.soLineId, now);
  }
  return changed ? next : entries;
}

export function editEntry(
  entries: PlanLineEntries,
  id: string,
  patch: Partial<PlanLineEntry>,
): PlanLineEntries {
  const was = entries.get(id);
  return was ? new Map(entries).set(id, { ...was, ...patch }) : entries;
}

/** A line ticked now takes the date at the top, if there is one. */
export function tickLine(
  entries: PlanLineEntries,
  id: string,
  on: boolean,
  topDate: string,
): PlanLineEntries {
  return editEntry(entries, id, on && topDate ? { checked: on, date: topDate } : { checked: on });
}

/** Tick-all stops at the most one save takes. A line already ticked keeps its date. */
export function tickAll(
  entries: PlanLineEntries,
  lines: PlanningLine[],
  on: boolean,
  topDate: string,
): PlanLineEntries {
  const wanted = new Set(
    on
      ? lines
          .filter(isTickable)
          .slice(0, PLAN_BATCH_MAX)
          .map((l) => l.soLineId)
      : [],
  );
  let next = entries;
  for (const [id, e] of entries) {
    if (e.checked !== wanted.has(id)) next = tickLine(next, id, wanted.has(id), topDate);
  }
  return next;
}

/** The date at the top was typed: every ticked line takes it, over an earlier change on
 *  the line. Cleared: every line goes back to its own Due Date. */
export function applyTopDate(entries: PlanLineEntries, topDate: string): PlanLineEntries {
  return new Map(
    [...entries].map(([id, e]) => [
      id,
      topDate === '' ? { ...e, date: null } : e.checked ? { ...e, date: topDate } : e,
    ]),
  );
}

export function dispatchDateOf(line: PlanningLine, entry: PlanLineEntry): string {
  return entry.date ?? dueDateOf(line);
}

export function qtyTextOf(line: PlanningLine, entry: PlanLineEntry): string {
  return entry.qtyText ?? String(line.remaining);
}

export function tickedLines(lines: PlanningLine[], entries: PlanLineEntries): PlanningLine[] {
  return lines.filter((l) => isTickable(l) && entries.get(l.soLineId)?.checked);
}

/** What is wrong with a Plan Qty, or null. BOM Planning uses it too. */
export function qtyProblem(line: Pick<PlanningLine, 'remaining'>, qtyText: string): string | null {
  const raw = qtyText.trim();
  const qty = Number(raw);
  if (raw === '' || !Number.isInteger(qty) || qty < 1) {
    return 'Plan Qty must be a whole number, 1 or more.';
  }
  if (qty > line.remaining) {
    return `Plan Qty ${qty} is more than To Plan ${line.remaining}.`;
  }
  return null;
}

export function lineLabel(line: PlanningLine): string {
  return `Ln ${line.lineNo} · ${itemCodeWithRev(line.itemCode, docDrawingRev(line))}`;
}

/** What is wrong with the planned dates at the top. BOM Planning uses it too. */
export function dateProblems(common: Pick<PlanLinesCommon, 'startDate' | 'endDate'>): string[] {
  const out: string[] = [];
  if (!common.startDate) out.push('Planned Start Date is required.');
  if (!common.endDate) out.push('Planned End Date is required.');
  if (common.startDate && common.endDate && common.endDate < common.startDate) {
    out.push('Planned End Date cannot be before Planned Start Date.');
  }
  return out;
}

/** Everything that stops the save, one sentence each. Empty = send it. */
export function boxProblems(
  lines: PlanningLine[],
  entries: PlanLineEntries,
  common: PlanLinesCommon,
): string[] {
  const out: string[] = [];
  const ticked = tickedLines(lines, entries);
  if (ticked.length === 0) out.push('Tick at least one line.');
  if (ticked.length > PLAN_BATCH_MAX) {
    out.push(`One save takes ${PLAN_BATCH_MAX} Plans. ${ticked.length} lines are ticked.`);
  }
  out.push(...dateProblems(common));
  for (const line of ticked) {
    const entry = entries.get(line.soLineId);
    const problem = entry ? qtyProblem(line, qtyTextOf(line, entry)) : null;
    if (problem) out.push(`${lineLabel(line)}: ${problem}`);
  }
  return out;
}

/** One Plan per ticked line, in line order, exactly as the single Create Plan box sends
 *  it. Raw material is left out, not sent as null: only then does the server fill it
 *  from the Route Card (ADR-218). */
export function planPayloads(
  so: Pick<PlanningDetailResponse, 'source' | 'soCode'>,
  lines: PlanningLine[],
  entries: PlanLineEntries,
  common: PlanLinesCommon,
  today: string,
): CreatePlanInput[] {
  const remarks = common.remarks.trim() || null;
  return tickedLines(lines, entries).flatMap((line) => {
    const entry = entries.get(line.soLineId);
    if (!entry) return [];
    return {
      planDate: today,
      planType: 'manufacture',
      opsSource: 'route_card',
      ...(so.source === 'jw' ? { jwLineId: line.soLineId } : { soLineId: line.soLineId }),
      soCodeText: so.soCode,
      lineNo: line.lineNo,
      itemId: line.itemId ?? null,
      itemCodeText: line.itemCode ?? '',
      // The Plan keeps 200 characters of the name; Item Master allows 255.
      itemNameText: (line.itemName ?? '').slice(0, 200),
      orderQty: line.orderQty,
      planQty: Number(qtyTextOf(line, entry).trim()),
      plannedStartDate: common.startDate,
      plannedEndDate: common.endDate,
      customerDispatchDate: dispatchDateOf(line, entry) || null,
      remarks,
    } satisfies CreatePlanInput;
  });
}

/** Route Card state of the line's Item + Drawing Rev. Informs, never blocks. */
export function rcStatusOf(status: PlanningLine['routeCardApprovalStatus']): {
  label: string;
  tone: BadgeTone;
} {
  if (status === 'approved') return { label: 'RC Ready', tone: 'green' };
  return { label: status ? 'RC Not Approved' : 'RC Pending', tone: 'amber' };
}

export const planCount = (n: number): string => `${n} ${n === 1 ? 'Plan' : 'Plans'}`;

/** "PLN-0101 to PLN-0177", or the one number. */
export function codeRange(codes: readonly string[]): string {
  const sorted = [...codes].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const first = sorted[0] ?? '';
  const last = sorted[sorted.length - 1] ?? '';
  return first === last ? first : `${first} to ${last}`;
}

/** "77 Plans saved: PLN-0101 to PLN-0177", from the server's own answer. */
export function savedMessage(plans: Pick<PlanDetail, 'code'>[]): string {
  return `${planCount(plans.length)} saved: ${codeRange(plans.map((p) => p.code))}`;
}
