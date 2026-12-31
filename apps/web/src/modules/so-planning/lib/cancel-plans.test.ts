// ADR-373: the rules of the Cancel Plans box, then the box itself (one save).
import {
  cancelPlansInputSchema,
  type CancelPlansInput,
  type PlanCancelCheck,
  type PlanningDetailResponse,
  type PlanningLine,
  type PlanningPlanSummary,
} from '@innovic/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement as h, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { ToastProvider } from '@/ui/feedback';
import { CancelPlansModal } from '../components/cancel-plans-modal';
import {
  acceptQty,
  backToPlanQty,
  canCancelRow,
  cancelButtonText,
  cancelPayload,
  cancelPlanRows,
  cancelProblems,
  footerText,
  rowItem,
  rowNotes,
  syncTicks,
  tickAllPlans,
  tickOffReason,
  tickPlan,
  tickedRows,
  type CancelPlanRow,
  type PlanTicks,
} from './cancel-plans';

const api = vi.hoisted(() => ({ fetch: vi.fn() }));
vi.mock('@/lib/env', () => ({
  env: {
    VITE_API_URL: 'http://api.test',
    VITE_SUPABASE_URL: 'http://supabase.test',
    VITE_SUPABASE_ANON_KEY: 'test',
  },
}));
vi.mock('@/lib/api', async (original) => ({
  ...(await original<typeof import('@/lib/api')>()),
  apiFetch: api.fetch,
}));

const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const codeOf = (n: number): string => `PLN-${String(n).padStart(4, '0')}`;

const plan = (n: number, over: Partial<PlanningPlanSummary> = {}): PlanningPlanSummary =>
  ({
    id: id(n),
    code: codeOf(n),
    planQty: 10,
    planStatus: 'planned',
    opsSource: 'route_card',
    derivedStatus: 'gen_production_order',
    bomChildCode: null,
    itemCode: null,
    itemCodeText: null,
    itemName: null,
    itemNameText: null,
    ...over,
  }) as PlanningPlanSummary;

/** A line fully planned by its own plans, unless `over` says otherwise. */
function line(
  lineNo: number,
  plans: PlanningPlanSummary[],
  over: Partial<PlanningLine> = {},
): PlanningLine {
  const own = plans.reduce((s, p) => s + (p.bomChildCode === null ? p.planQty : 0), 0);
  return {
    soLineId: id(9000 + lineNo),
    lineNo,
    clientPoLineNo: String(lineNo * 10),
    itemCode: `PART-${lineNo}`,
    itemRevision: null,
    drawingRev: '1',
    itemName: `Part ${lineNo}`,
    orderQty: own,
    totalPlanned: own,
    directJcQty: 0,
    remaining: 0,
    reservedQty: 0,
    shortClosed: false,
    hasEquipmentBom: false,
    plans,
    ...over,
  } as unknown as PlanningLine;
}

const okChecks = (lines: PlanningLine[], blocked: Record<number, string> = {}): PlanCancelCheck[] =>
  lines.flatMap((l) =>
    l.plans.map((p) => ({
      planId: p.id,
      planCode: p.code,
      planQty: p.planQty,
      blockedReason: Object.entries(blocked).find(([n]) => id(Number(n)) === p.id)?.[1] ?? null,
    })),
  );
const rowsOf = (lines: PlanningLine[], blocked: Record<number, string> = {}): CancelPlanRow[] =>
  cancelPlanRows(lines, okChecks(lines, blocked));
const many = (count: number): PlanningLine[] =>
  Array.from({ length: count }, (_, i) => line(i + 1, [plan(i + 1)]));
const NONE: PlanTicks = new Map();
const all = (rows: CancelPlanRow[]): PlanTicks => tickAllPlans(NONE, rows, true);

describe('which Plans', () => {
  it('every Plan, by line and then Plan code', () => {
    const rows = rowsOf([line(2, [plan(5)]), line(1, [plan(12), plan(3)])]);
    expect(rows.map((r) => r.plan.code)).toEqual(['PLN-0003', 'PLN-0012', 'PLN-0005']);
  });

  it('a BOM part shows its own bare code; a line Plan shows CODE/REV', () => {
    const child = plan(2, { bomChildCode: 'CH-1', itemCode: 'CH-1', itemName: 'Child' });
    const rows = rowsOf([line(1, [plan(1), child])]);
    expect(rows.map(rowItem)).toEqual([
      { code: 'PART-1/1', name: 'Part 1' },
      { code: 'CH-1', name: 'Child' },
    ]);
  });

  it('a Plan that is blocked, or has no check yet, cannot be ticked', () => {
    const lines = many(3);
    const [, second] = okChecks(lines);
    const rows = cancelPlanRows(lines, [
      { ...okChecks(lines)[0]!, blockedReason: 'It has PRO IN-PRO-1.' },
      second!,
    ]);
    expect(rows.map(canCancelRow)).toEqual([false, true, false]);
    expect(tickedRows(rows, all(rows)).map((r) => r.plan.code)).toEqual(['PLN-0002']);
    expect(tickPlan(NONE, rows[0]!, true).size).toBe(0);
    expect(tickOffReason(rows[2]!, NONE)).toBe('Not checked yet');
    expect(all(cancelPlanRows(lines, undefined)).size).toBe(0);
  });
});

describe('the most one save takes', () => {
  it('tick all stops at 200, and one more tick is refused', () => {
    const rows = rowsOf(many(205));
    const ticks = all(rows);
    expect(ticks.size).toBe(200);
    expect(ticks.has(id(201))).toBe(false);
    expect(tickOffReason(rows[200]!, ticks)).toBe('One save takes 200 Plans');
    expect(tickPlan(ticks, rows[200]!, true).size).toBe(200);
    expect(tickOffReason(rows[0]!, ticks)).toBeNull();
    // One given back makes room for one.
    expect(tickPlan(tickPlan(ticks, rows[0]!, false), rows[200]!, true).has(id(201))).toBe(true);
  });

  it('tick all keeps a Plan ticked by hand; off clears all', () => {
    const rows = rowsOf(many(205));
    const ticks = tickAllPlans(tickPlan(NONE, rows[204]!, true), rows, true);
    expect(ticks.size).toBe(200);
    expect(ticks.has(id(205))).toBe(true);
    expect(tickAllPlans(ticks, rows, false).size).toBe(0);
  });
});

describe('what goes back to To Plan', () => {
  it('leaves out a line closed short, a BOM part Plan and an equipment line that counts sets', () => {
    const rows = rowsOf([
      line(1, [plan(1), plan(2, { planQty: 5 })]),
      line(2, [plan(3)], { shortClosed: true }),
      line(3, [plan(4, { bomChildCode: 'CH-1', planQty: 40 })], { orderQty: 10, remaining: 10 }),
      line(4, [plan(5), plan(6, { bomChildCode: 'CH-1' })], { hasEquipmentBom: true }),
      // A spare on the same Equipment SO: an ordinary line.
      line(5, [plan(7, { planQty: 3 })], { hasEquipmentBom: true }),
    ]);
    expect(backToPlanQty(rows)).toBe(18);
    expect(footerText(rows, all(rows))).toBe(
      '7 of 7 Plans ticked · 18 goes back to To Plan · 2 Plans for BOM parts',
    );
  });

  it('a line planned above its order qty gets back only what it is then short of', () => {
    const rows = rowsOf([line(1, [plan(1), plan(2)], { orderQty: 12 })]);
    expect(backToPlanQty([rows[0]!])).toBe(2);
    expect(backToPlanQty(rows)).toBe(12);
  });

  it('adds to a To Plan that is not 0, and counts Job Cards made on the line', () => {
    const rows = rowsOf([line(1, [plan(1)], { orderQty: 30, directJcQty: 5, remaining: 15 })]);
    expect(backToPlanQty(rows)).toBe(10);
  });
});

describe('words', () => {
  it('button and footer, for one and for many', () => {
    const rows = rowsOf([line(1, [plan(1)]), line(2, [plan(2, { planQty: 12302 })])]);
    expect(cancelButtonText(rows)).toBe('Cancel 2 Plans (12,312)');
    expect(cancelButtonText(rows.slice(0, 1))).toBe('Cancel 1 Plan (10)');
    expect(cancelButtonText([])).toBe('Cancel 0 Plans');
    expect(footerText(rows, NONE)).toBe('0 of 2 Plans ticked');
    expect(footerText(rowsOf(many(1), { 1: 'No.' }), NONE)).toBe(
      '0 of 1 Plan ticked · 1 cannot be cancelled',
    );
  });

  it('names the Plan once in its reason', () => {
    const rows = rowsOf(many(3), {
      1: 'It has PRO IN-PRO-1.',
      2: 'PLN-0002 has PRO IN-PRO-2.',
      3: 'PLN-00031 is not this one.',
    });
    expect(rows.flatMap((r) => rowNotes(r, NONE))).toEqual([
      'PLN-0001: It has PRO IN-PRO-1.',
      'PLN-0002 has PRO IN-PRO-2.',
      'PLN-0003: PLN-00031 is not this one.',
    ]);
  });

  it('a line closed short says its qty does not go back', () => {
    const [row] = rowsOf([line(1, [plan(1)], { shortClosed: true })]);
    expect(canCancelRow(row!)).toBe(true);
    expect(rowNotes(row!, NONE)).toEqual([
      'Line closed short: its qty does not go back to To Plan',
    ]);
  });
});

describe('what is sent', () => {
  it('the ticked Plans at the qty on screen, the reason trimmed', () => {
    const rows = rowsOf(many(2));
    const ticks = tickPlan(NONE, rows[1]!, true);
    const input = cancelPayload(tickedRows(rows, ticks), ticks, ' wrong date ');
    expect(input).toEqual({ reason: 'wrong date', plans: [{ id: id(2), planQty: 10 }] });
    expect(cancelPlansInputSchema.safeParse(input).success).toBe(true);
  });

  it('needs a tick and a reason', () => {
    expect(cancelProblems([], '  ')).toEqual(['Tick at least one Plan.', 'Reason is required.']);
    expect(cancelProblems(rowsOf(many(1)), 'x')).toEqual([]);
  });
});

describe('a refresh behind the open box', () => {
  it('keeps ticks, drops blocked and missing Plans, flags a changed qty', () => {
    const ticks = all(rowsOf(many(3)));
    const now = rowsOf([line(1, [plan(1, { planQty: 20 })]), line(2, [plan(2)])], {
      2: 'It has PRO IN-PRO-1.',
    });
    const synced = syncTicks(ticks, now);
    expect([...synced.keys()]).toEqual([id(1)]);
    expect(rowNotes(now[0]!, synced)).toEqual(['Plan Qty changed from 10 to 20']);
    // Still the ticked qty: the server refuses it and names the Plan.
    const sent = (t: PlanTicks): unknown => cancelPayload(tickedRows(now, t), t, 'x').plans;
    expect(sent(synced)).toEqual([{ id: id(1), planQty: 10 }]);
    expect(acceptQty(synced, now, new Set([id(9)]))).toBe(synced);
    expect(sent(acceptQty(synced, now, new Set([id(1)])))).toEqual([{ id: id(1), planQty: 20 }]);
    // Ticked again: the new qty has been seen.
    const again = tickPlan(tickPlan(synced, now[0]!, false), now[0]!, true);
    expect(rowNotes(now[0]!, again)).toEqual([]);
  });

  it('gives the same map back when nothing moved', () => {
    const ticks = all(rowsOf(many(2)));
    expect(syncTicks(ticks, rowsOf(many(2)))).toBe(ticks);
  });
});

describe('the box', () => {
  const onSaved = vi.fn();
  const onRefused = vi.fn();
  let client: QueryClient;
  let checks: () => Promise<unknown>;
  let save: () => Promise<unknown>;
  const box = (lines: PlanningLine[]): ReactElement => {
    const so = { source: 'so', soId: id(1), soCode: 'SO-571', lines };
    const modal = h(CancelPlansModal, {
      so: so as unknown as PlanningDetailResponse,
      onClose: vi.fn(),
      onSaved,
      onRefused,
    });
    return h(QueryClientProvider, { client }, h(ToastProvider, null, modal));
  };
  const input = (name: string | RegExp): HTMLInputElement => screen.getByLabelText(name);
  const posts = (): Array<{ json: CancelPlansInput; headers: Record<string, string> }> =>
    api.fetch.mock.calls.filter(([, init]) => init?.method === 'POST').map(([, init]) => init);
  const ready = (code: string): Promise<void> =>
    waitFor(() => expect(input(`Tick ${code}`).disabled).toBe(false));
  const typeReason = (value: string): void => {
    fireEvent.change(input(/^Reason/), { target: { value } });
  };

  beforeEach(() => {
    client = new QueryClient();
    onSaved.mockReset();
    onRefused.mockReset();
    api.fetch.mockReset();
    api.fetch.mockImplementation((_url: string, init?: { method?: string }) =>
      init?.method === 'POST' ? save() : checks(),
    );
  });

  it('opens with nothing ticked, ticks all that can be cancelled, sends one POST', async () => {
    const lines = many(78);
    lines[0]!.reservedQty = 4;
    checks = () => Promise.resolve({ plans: okChecks(lines, { 41: 'It has PRO IN-PRO-1.' }) });
    save = () =>
      Promise.resolve({ cancelled: many(77).map((l) => ({ id: l.soLineId, code: 'P' })) });
    render(box(lines));
    expect(input('Tick PLN-0001').disabled).toBe(true);
    await ready('PLN-0001');
    expect(screen.getByText('PLN-0041: It has PRO IN-PRO-1.')).toBeTruthy();
    expect(screen.getByText<HTMLButtonElement>('Cancel 0 Plans').closest('button')?.disabled).toBe(
      true,
    );
    expect(screen.queryByText(/stays reserved/)).toBeNull();

    fireEvent.click(input('Tick all'));
    expect(input('Tick PLN-0041').checked).toBe(false);
    expect(screen.getByText('Stock reserved for these lines stays reserved.')).toBeTruthy();
    fireEvent.click(screen.getByText('Cancel 77 Plans (770)'));
    expect(screen.getByText('Reason is required.')).toBeTruthy();
    expect(posts()).toHaveLength(0);

    typeReason('Wrong dates');
    const button = screen.getByText('Cancel 77 Plans (770)');
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.json.plans).toHaveLength(77);
    expect(screen.getByText('77 Plans cancelled')).toBeTruthy();
  });

  it('a qty changed by a refresh is refused once, then saved at the new qty', async () => {
    const lines = many(2);
    checks = () => Promise.resolve({ plans: okChecks(lines) });
    const refusal = [{ planId: lines[0]!.plans[0]!.id, planCode: 'PLN-0001', reason: 'x' }];
    save = () => Promise.reject(new ApiError(409, 'conflict', 'Plan Qty is now 20.', refusal));
    const view = render(box(lines));
    await ready('PLN-0001');
    fireEvent.click(input('Tick all'));
    typeReason('Wrong dates');
    const later = many(2);
    later[0]!.plans[0]!.planQty = 20;
    view.rerender(box(later));
    fireEvent.click(screen.getByText('Cancel 2 Plans (30)'));
    await waitFor(() => expect(screen.getByText('Plan Qty is now 20.')).toBeTruthy());
    expect(posts()[0]?.json.plans.map((p) => p.planQty)).toEqual([10, 10]);
    save = () => Promise.resolve({ cancelled: [{ id: '1', code: 'P' }] });
    await ready('PLN-0001');
    fireEvent.click(screen.getByText('Cancel 2 Plans (30)'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(posts()[1]?.json.plans.map((p) => p.planQty)).toEqual([20, 10]);
  });

  it('a refused save keeps ticks and reason, and reads the order and the checks again', async () => {
    const lines = many(2);
    checks = () => Promise.resolve({ plans: okChecks(lines) });
    save = () => Promise.reject(new ApiError(409, 'conflict', 'PLN-0002 has a PRO.\nNothing.'));
    render(box(lines));
    await ready('PLN-0001');
    fireEvent.click(input('Tick all'));
    typeReason('Wrong dates');
    const before = api.fetch.mock.calls.length;
    fireEvent.click(screen.getByText('Cancel 2 Plans (20)'));
    expect(await screen.findByText(/PLN-0002 has a PRO/)).toBeTruthy();
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(input(/^Reason/).value).toBe('Wrong dates');
    expect(input('Tick PLN-0002').checked).toBe(true);
    await waitFor(() => expect(api.fetch.mock.calls.length).toBeGreaterThan(before + 1));
  });

  it('checks that do not load: the server message, nothing tickable, Try again', async () => {
    const lines = many(1);
    checks = () => Promise.reject(new ApiError(500, 'internal', 'The server is busy.'));
    render(box(lines));
    expect(await screen.findByText('The server is busy.')).toBeTruthy();
    expect(input('Tick PLN-0001').disabled).toBe(true);
    checks = () => Promise.resolve({ plans: okChecks(lines) });
    fireEvent.click(screen.getByText('Try again'));
    await ready('PLN-0001');
    expect(screen.queryByText('The server is busy.')).toBeNull();
  });

  it('after a lost answer: the same save keeps its key, a different one gets a new key', async () => {
    const lines = many(2);
    checks = () => Promise.resolve({ plans: okChecks(lines) });
    save = () => Promise.reject(new ApiError(0, 'network_error', 'No connection'));
    render(box(lines));
    await ready('PLN-0001');
    fireEvent.click(input('Tick all'));
    typeReason('Wrong dates');
    for (const [n, label] of [
      [1, 'Cancel 2 Plans (20)'],
      [2, 'Cancel 2 Plans (20)'],
      [3, 'Cancel 1 Plan (10)'],
    ] as const) {
      if (n === 3) fireEvent.click(input('Tick PLN-0002'));
      fireEvent.click(await screen.findByText(label));
      await waitFor(() => expect(onRefused).toHaveBeenCalledTimes(n));
    }
    const keys = posts().map((p) => p.headers['idempotency-key']);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
  });
});
