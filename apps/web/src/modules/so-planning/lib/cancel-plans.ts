// The rules of the Cancel Plans box (ADR-373): which Plans, what may be ticked, how a
// refresh meets the ticks, and what is sent. No React, so it is tested alone
// (cancel-plans.test.ts). The server checks everything again.

import {
  PLAN_CANCEL_BATCH_MAX,
  type CancelPlansInput,
  type PlanCancelCheck,
  type PlanningLine,
  type PlanningPlanSummary,
} from '@innovic/shared';
import { docDrawingRev, itemCodeWithRev } from '@/lib/item-code';
import { fmtQty } from '@/lib/qty-format';
import { planChildItemOf } from '../components/plan-chip';
import { planCount } from './plan-lines';

export interface CancelPlanRow {
  plan: PlanningPlanSummary;
  line: PlanningLine;
  /** The server's answer for this Plan. undefined = not checked yet. */
  check: PlanCancelCheck | undefined;
}

/** Ticked Plan id → the Plan Qty on screen when it was ticked. Kept apart from the
 *  rows, so a refresh brings new figures without touching the ticks (SAV-8). */
export type PlanTicks = ReadonlyMap<string, number>;

/** Every live Plan of the order: by line, then Plan code. */
export function cancelPlanRows(
  lines: PlanningLine[],
  checks: PlanCancelCheck[] | undefined,
): CancelPlanRow[] {
  const byId = new Map(checks?.map((c) => [c.planId, c]));
  return [...lines]
    .sort((a, b) => a.lineNo - b.lineNo)
    .flatMap((line) =>
      [...line.plans]
        .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }))
        .map((plan) => ({ plan, line, check: byId.get(plan.id) })),
    );
}

/** Checked by the server, and nothing stops the cancel. */
export function canCancelRow(row: CancelPlanRow): boolean {
  return row.check !== undefined && row.check.blockedReason === null;
}

/** The item the Plan is for. A BOM part shows its own bare code: the Drawing Rev on the
 *  line belongs to the line's item (ADR-216). */
export function rowItem(row: CancelPlanRow): { code: string; name: string | null } {
  return (
    planChildItemOf(row.plan) ?? {
      code: itemCodeWithRev(row.line.itemCode, docDrawingRev(row.line)),
      name: row.line.itemName,
    }
  );
}

export function tickedRows(rows: CancelPlanRow[], ticks: PlanTicks): CancelPlanRow[] {
  return rows.filter((r) => canCancelRow(r) && ticks.has(r.plan.id));
}

/** Why this row's tick box is off, or null when it can be used. */
export function tickOffReason(row: CancelPlanRow, ticks: PlanTicks): string | null {
  if (!row.check) return 'Not checked yet';
  if (row.check.blockedReason !== null) return 'This Plan cannot be cancelled';
  if (!ticks.has(row.plan.id) && ticks.size >= PLAN_CANCEL_BATCH_MAX) {
    return `One save takes ${PLAN_CANCEL_BATCH_MAX} Plans`;
  }
  return null;
}

export function tickPlan(ticks: PlanTicks, row: CancelPlanRow, on: boolean): PlanTicks {
  const next = new Map(ticks);
  if (!on) next.delete(row.plan.id);
  else if (tickOffReason(row, ticks) === null) next.set(row.plan.id, row.plan.planQty);
  return next;
}

/** Tick-all keeps what is ticked and adds from the top, up to the most one save takes. */
export function tickAllPlans(ticks: PlanTicks, rows: CancelPlanRow[], on: boolean): PlanTicks {
  if (!on) return new Map();
  return rows.reduce((t, r) => (t.has(r.plan.id) ? t : tickPlan(t, r, true)), ticks);
}

/** After a refresh: a Plan that left, or cannot be cancelled now, is unticked. Every
 *  other tick stays. Same map back if nothing moved. */
export function syncTicks(ticks: PlanTicks, rows: CancelPlanRow[]): PlanTicks {
  const ok = new Set(rows.filter(canCancelRow).map((r) => r.plan.id));
  const kept = [...ticks].filter(([id]) => ok.has(id));
  return kept.length === ticks.size ? ticks : new Map(kept);
}

/** The server named these Plans in a refusal, so the user has been told their new qty:
 *  their ticks take the qty on screen. Same map back if nothing moved. */
export function acceptQty(
  ticks: PlanTicks,
  rows: CancelPlanRow[],
  told: ReadonlySet<string>,
): PlanTicks {
  const moved = rows.filter(({ plan }) => {
    const seen = ticks.get(plan.id);
    return seen !== undefined && told.has(plan.id) && seen !== plan.planQty;
  });
  if (moved.length === 0) return ticks;
  return new Map([...ticks, ...moved.map((r) => [r.plan.id, r.plan.planQty] as const)]);
}

/** What the user must know about a Plan, under its row. */
export function rowNotes(row: CancelPlanRow, ticks: PlanTicks): string[] {
  const { plan, line, check } = row;
  const blocked = check?.blockedReason;
  if (blocked) {
    const named = blocked.startsWith(plan.code) && !/^\w/.test(blocked.slice(plan.code.length));
    return [named ? blocked : `${plan.code}: ${blocked}`];
  }
  const notes: string[] = [];
  const seen = ticks.get(plan.id);
  if (seen !== undefined && seen !== plan.planQty) {
    notes.push(`Plan Qty changed from ${fmtQty(seen)} to ${fmtQty(plan.planQty)}`);
  }
  if (line.shortClosed) {
    notes.push('Line closed short: its qty does not go back to To Plan');
  }
  return notes;
}

/** How much To Plan of the order lines goes up. Left out: a line closed short (it stays
 *  at 0), a Plan for a BOM part (parts are not line qty) and an equipment line whose parts
 *  are planned (it counts sets). A spare on an Equipment SO is an ordinary line. A line planned above its order qty gets back only what it is then short of. */
export function backToPlanQty(ticked: CancelPlanRow[]): number {
  const byLine = new Map<string, { line: PlanningLine; qty: number }>();
  for (const { plan, line } of ticked) {
    const countsSets = line.hasEquipmentBom && line.plans.some((p) => p.bomChildCode !== null);
    if (line.shortClosed || countsSets || plan.bomChildCode !== null) continue;
    const qty = (byLine.get(line.soLineId)?.qty ?? 0) + plan.planQty;
    byLine.set(line.soLineId, { line, qty });
  }
  let total = 0;
  for (const { line, qty } of byLine.values()) {
    const after = Math.max(0, line.orderQty - (line.totalPlanned - qty) - line.directJcQty);
    total += Math.max(0, after - line.remaining);
  }
  return total;
}

/** "77 of 78 Plans ticked · 1 cannot be cancelled · 12,302 goes back to To Plan". Ticked
 *  BOM part Plans are counted by themselves, as their qty is not in that figure. */
export function footerText(rows: CancelPlanRow[], ticks: PlanTicks): string {
  const ticked = tickedRows(rows, ticks);
  const blocked = rows.filter((r) => r.check && !canCancelRow(r)).length;
  const back = backToPlanQty(ticked);
  const parts = ticked.filter((r) => r.plan.bomChildCode !== null).length;
  return [
    `${ticked.length} of ${planCount(rows.length)} ticked`,
    ...(blocked > 0 ? [`${blocked} cannot be cancelled`] : []),
    ...(back > 0 ? [`${fmtQty(back)} goes back to To Plan`] : []),
    ...(parts > 0 ? [`${planCount(parts)} for BOM parts`] : []),
  ].join(' · ');
}

/** "Cancel 77 Plans (12,312)": how many, and their total Plan Qty. */
export function cancelButtonText(ticked: CancelPlanRow[]): string {
  if (ticked.length === 0) return 'Cancel 0 Plans';
  const qty = ticked.reduce((sum, r) => sum + r.plan.planQty, 0);
  return `Cancel ${planCount(ticked.length)} (${fmtQty(qty)})`;
}

/** Everything that stops the save, one sentence each. Empty = send it. */
export function cancelProblems(ticked: CancelPlanRow[], reason: string): string[] {
  return [
    ...(ticked.length === 0 ? ['Tick at least one Plan.'] : []),
    ...(reason.trim() === '' ? ['Reason is required.'] : []),
  ];
}

/** The qty sent is the one the user ticked, not a newer one a refresh brought: the
 *  server refuses the save if it is no longer true. */
export function cancelPayload(
  ticked: CancelPlanRow[],
  ticks: PlanTicks,
  reason: string,
): CancelPlansInput {
  return {
    reason: reason.trim(),
    plans: ticked.map(({ plan }) => ({
      id: plan.id,
      planQty: ticks.get(plan.id) ?? plan.planQty,
    })),
  };
}
