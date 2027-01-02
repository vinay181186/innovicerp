// ADR-369: the rules of the Plan All Pending box, then the box itself (one save).
import {
  createPlansBatchInputSchema,
  type CreatePlansBatchInput,
  type PlanningDetailResponse,
  type PlanningLine,
} from '@innovic/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement as h, type ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { ToastProvider } from '@/ui/feedback';
import { PlanLinesModal } from '../components/plan-lines-modal';
import {
  applyTopDate,
  boxProblems,
  commonDueDate,
  dispatchDateOf,
  editEntry,
  isTickable,
  linesForBox,
  openingEntries,
  planPayloads,
  qtyProblem,
  qtyTextOf,
  rcStatusOf,
  savedMessage,
  syncEntries,
  tickAll,
  tickLine,
  tickedLines,
  type PlanLineEntries,
} from './plan-lines';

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

function line(lineNo: number, over: Partial<PlanningLine> = {}): PlanningLine {
  return {
    soLineId: id(lineNo),
    itemRevisionId: null,
    drawingRev: '1',
    lineNo,
    clientPoLineNo: String(lineNo * 10),
    createdByName: null,
    itemId: id(9000 + lineNo),
    itemCode: `PART-${lineNo}`,
    itemRevision: null,
    itemName: `Part ${lineNo}`,
    orderQty: 10,
    dueDate: '2027-01-31',
    itemProcurementType: 'make',
    prQty: 0,
    prs: [],
    plans: [],
    totalPlanned: 0,
    directJcQty: 0,
    directJcCodes: [],
    bomChildren: [],
    remaining: 10,
    stockQty: 4,
    reservedQty: 3,
    physicalQty: 7,
    totalReservedQty: 3,
    dispatchedQty: 0,
    availableQty: 4,
    balanceToPlan: 7,
    shortClosed: false,
    lineStatus: 'unplanned',
    hasEquipmentBom: false,
    hasAssemblyBom: false,
    bomMasterId: null,
    bomNo: null,
    bomPartsCount: 0,
    partyGrnStatus: 'none',
    planBlockedReason: null,
    routeCardApprovalStatus: null,
    ...over,
  };
}

const COMMON = { startDate: '2027-01-01', endDate: '2027-01-20', remarks: '' };
const dateOn = (l: PlanningLine, entries: PlanLineEntries): string => {
  const entry = entries.get(l.soLineId);
  return entry ? dispatchDateOf(l, entry) : 'no entry';
};
/** 78 lines, line 41 refused; `over` replaces lines by number. */
const seventyEight = (over: Record<number, Partial<PlanningLine>> = {}): PlanningLine[] =>
  Array.from({ length: 78 }, (_, i) =>
    line(i + 1, i === 40 ? { planBlockedReason: 'Drawing Rev 1 is Obsolete.' } : over[i + 1]),
  );

describe('which lines', () => {
  it('takes what the row menu may plan, in line order', () => {
    const lines = [
      line(3),
      line(1),
      line(2, { itemProcurementType: 'buy' }),
      line(4, { hasEquipmentBom: true }),
      line(5, { remaining: 0 }),
    ];
    expect(linesForBox(lines, { entry: true }).map((l) => l.lineNo)).toEqual([1, 3]);
    expect(linesForBox(lines, { entry: false })).toEqual([]);
  });

  it('78 lines with one refused: 77 ticked at the full To Plan, stock not taken off', () => {
    const lines = seventyEight();
    const entries = openingEntries(lines);
    expect(lines.filter(isTickable)).toHaveLength(77);
    expect(tickedLines(lines, entries)).toHaveLength(77);
    expect(entries.get(id(41))?.checked).toBe(false);
    expect(qtyTextOf(line(1), entries.get(id(1))!)).toBe('10');
  });

  it('ticks the first 500 only, on opening and on tick-all', () => {
    const lines = Array.from({ length: 505 }, (_, i) => line(i + 1));
    const entries = openingEntries(lines);
    expect(tickedLines(lines, entries)).toHaveLength(500);
    expect(entries.get(id(501))?.checked).toBe(false);
    const again = tickAll(tickAll(entries, lines, false, ''), lines, true, '');
    expect(tickedLines(lines, again)).toHaveLength(500);
    expect(boxProblems(lines, tickLine(entries, id(501), true, ''), COMMON)).toEqual([
      'One save takes 500 Plans. 501 lines are ticked.',
    ]);
  });
});

describe('Customer Dispatch Date', () => {
  it('one Due Date for all fills the top; a refused line does not count', () => {
    const refused = line(3, { dueDate: '2027-03-01', planBlockedReason: 'Order not open.' });
    expect(commonDueDate([line(1), line(2), refused])).toBe('2027-01-31');
  });

  it('different or missing Due Dates leave the top blank and each line its own', () => {
    const lines = [line(1), line(2, { dueDate: '2027-02-15' }), line(3, { dueDate: null })];
    expect(commonDueDate(lines)).toBe('');
    expect(commonDueDate([line(1), line(2, { dueDate: null })])).toBe('');
    expect(commonDueDate([line(1, { dueDate: null })])).toBe('');
    const entries = openingEntries(lines);
    expect(lines.map((l) => dateOn(l, entries))).toEqual(['2027-01-31', '2027-02-15', '']);
  });

  it('typed at the top: every ticked line, over an earlier change; cleared: own Due Date', () => {
    const lines = [line(1), line(2, { dueDate: '2027-02-15' }), line(3)];
    let entries = tickLine(openingEntries(lines), id(3), false, '');
    entries = editEntry(entries, id(1), { date: '2027-05-05' });
    entries = applyTopDate(entries, '2027-06-06');
    expect(lines.map((l) => dateOn(l, entries))).toEqual([
      '2027-06-06',
      '2027-06-06',
      '2027-01-31',
    ]);
    // Ticked afterwards: takes the date at the top.
    expect(dateOn(line(3), tickLine(entries, id(3), true, '2027-06-06'))).toBe('2027-06-06');
    entries = applyTopDate(entries, '');
    expect(lines.map((l) => dateOn(l, entries))).toEqual([
      '2027-01-31',
      '2027-02-15',
      '2027-01-31',
    ]);
  });

  it('a date changed on one line stays there; emptied on a line it is sent as none', () => {
    const lines = [line(1), line(2)];
    let entries = editEntry(openingEntries(lines), id(1), { date: '2027-05-05' });
    entries = editEntry(entries, id(2), { date: '' });
    const plans = planPayloads({ source: 'so', soCode: 'S' }, lines, entries, COMMON, '2027-01-01');
    expect(plans.map((p) => p.customerDispatchDate)).toEqual(['2027-05-05', null]);
  });
});

describe('a refresh behind the open box', () => {
  it('keeps what was typed, unticks a refused line, drops one that left, adds a new one unticked', () => {
    const before = [line(1), line(2), line(3)];
    const typed = editEntry(openingEntries(before), id(1), { qtyText: '6', date: '2027-05-05' });
    const shrunk = line(1, { remaining: 5, dueDate: '2027-09-09' });
    const entries = syncEntries(typed, [
      shrunk,
      line(2, { planBlockedReason: 'Drawing Rev 1 is Obsolete.' }),
      line(4),
    ]);
    expect(entries.get(id(1))).toEqual({ checked: true, qtyText: '6', date: '2027-05-05' });
    expect(qtyProblem(shrunk, '6')).toBe('Plan Qty 6 is more than To Plan 5.');
    expect(entries.get(id(2))?.checked).toBe(false);
    expect(entries.has(id(3))).toBe(false);
    expect(entries.get(id(4))?.checked).toBe(false);
  });

  it('a Plan Qty nobody typed follows To Plan, up and down', () => {
    const entries = openingEntries([line(1)]);
    for (const remaining of [15, 6]) {
      const now = line(1, { remaining });
      const synced = syncEntries(entries, [now]);
      expect(boxProblems([now], synced, COMMON)).toEqual([]);
      const so = { source: 'so', soCode: 'S' } as const;
      expect(planPayloads(so, [now], synced, COMMON, '2027-01-01')[0]?.planQty).toBe(remaining);
    }
  });

  it('gives the same map back when nothing moved', () => {
    const entries = openingEntries([line(1), line(2)]);
    expect(syncEntries(entries, [line(1), line(2)])).toBe(entries);
  });
});

describe('checks before the save', () => {
  it.each(['', '0', '-1', '2.5', 'abc'])('Plan Qty "%s" is refused', (text) => {
    expect(qtyProblem(line(1), text)).toBe('Plan Qty must be a whole number, 1 or more.');
  });

  it('1 and the full To Plan pass, one more does not', () => {
    expect(qtyProblem(line(1), '1')).toBeNull();
    expect(qtyProblem(line(1), '10')).toBeNull();
    expect(qtyProblem(line(1), '11')).toBe('Plan Qty 11 is more than To Plan 10.');
  });

  it('names every wrong line and both dates; an unticked line is not checked', () => {
    const lines = [line(1), line(2), line(3)];
    let entries = editEntry(openingEntries(lines), id(1), { qtyText: '0' });
    entries = editEntry(entries, id(2), { qtyText: '11' });
    entries = editEntry(entries, id(3), { qtyText: '', checked: false });
    expect(boxProblems(lines, entries, { ...COMMON, startDate: '', endDate: '' })).toEqual([
      'Planned Start Date is required.',
      'Planned End Date is required.',
      'Ln 1 · PART-1/1: Plan Qty must be a whole number, 1 or more.',
      'Ln 2 · PART-2/1: Plan Qty 11 is more than To Plan 10.',
    ]);
  });

  it('End before Start, and nothing ticked', () => {
    const lines = [line(1)];
    const none = tickAll(openingEntries(lines), lines, false, '');
    expect(boxProblems(lines, none, { ...COMMON, endDate: '2026-12-31' })).toEqual([
      'Tick at least one line.',
      'Planned End Date cannot be before Planned Start Date.',
    ]);
    expect(boxProblems(lines, openingEntries(lines), COMMON)).toEqual([]);
  });
});

describe('what is sent', () => {
  const lines = [line(1), line(2)];
  const send = (source: 'so' | 'jw') =>
    planPayloads(
      { source, soCode: 'IN-X-1' },
      lines,
      openingEntries(lines),
      { ...COMMON, remarks: '  urgent ' },
      '2027-01-01',
    );

  it('is what the single Create Plan box sends, and passes the shared contract', () => {
    const plans = send('so');
    expect(plans[0]).toEqual({
      planDate: '2027-01-01',
      planType: 'manufacture',
      opsSource: 'route_card',
      soLineId: id(1),
      soCodeText: 'IN-X-1',
      lineNo: 1,
      itemId: id(9001),
      itemCodeText: 'PART-1',
      itemNameText: 'Part 1',
      orderQty: 10,
      planQty: 10,
      plannedStartDate: '2027-01-01',
      plannedEndDate: '2027-01-20',
      customerDispatchDate: '2027-01-31',
      remarks: 'urgent',
    });
    expect(createPlansBatchInputSchema.safeParse({ plans }).success).toBe(true);
  });

  it('cuts a 255-character Item Name to what a Plan keeps', () => {
    const long = [line(1, { itemName: 'x'.repeat(255) })];
    const so = { source: 'so', soCode: 'S' } as const;
    const plans = planPayloads(so, long, openingEntries(long), COMMON, '2027-01-01');
    expect(createPlansBatchInputSchema.safeParse({ plans }).success).toBe(true);
  });

  it('never carries a raw-material field, not even null', () => {
    const keys = send('so').flatMap((p) => Object.keys(p));
    expect(keys.filter((k) => k.startsWith('rawMaterial') || k.startsWith('rm'))).toEqual([]);
  });

  it('links a JWSO line by jwLineId only', () => {
    const [plan] = send('jw');
    expect(plan?.jwLineId).toBe(id(1));
    expect(plan).not.toHaveProperty('soLineId');
  });
});

describe('words', () => {
  it('RC status', () => {
    expect(rcStatusOf('approved').label).toBe('RC Ready');
    expect(rcStatusOf(null).label).toBe('RC Pending');
    for (const s of ['draft', 'pending', 'rejected'] as const) {
      expect(rcStatusOf(s).label).toBe('RC Not Approved');
    }
  });

  it('saved message', () => {
    expect(savedMessage([{ code: 'PLN-0101' }, { code: 'PLN-0177' }, { code: 'PLN-0102' }])).toBe(
      '3 Plans saved: PLN-0101 to PLN-0177',
    );
    expect(savedMessage([{ code: 'PLN-0101' }])).toBe('1 Plan saved: PLN-0101');
  });
});

describe('the box', () => {
  const onSaved = vi.fn();
  const onRefused = vi.fn();
  const onClose = vi.fn();
  const client = new QueryClient();
  const box = (lines: PlanningLine[]): ReactElement => {
    const so = { source: 'so', soCode: 'SO-571', lines } as unknown as PlanningDetailResponse;
    const modal = h(PlanLinesModal, {
      so,
      perms: { entry: true },
      onClose,
      onSaved,
      onRefused,
    });
    return h(QueryClientProvider, { client }, h(ToastProvider, null, modal));
  };
  const input = (name: string | RegExp): HTMLInputElement => screen.getByLabelText(name);
  const type = (name: string | RegExp, value: string): void => {
    fireEvent.change(input(name), { target: { value } });
  };

  beforeEach(() => {
    api.fetch.mockReset();
    onSaved.mockReset();
    onRefused.mockReset();
    onClose.mockReset();
  });

  it('shows 78 rows, 77 ticked, the refused one with its reason, and sends one POST', async () => {
    render(box(seventyEight()));
    const ticks = screen.getAllByLabelText<HTMLInputElement>(/^Plan Ln /);
    expect(ticks).toHaveLength(78);
    expect(ticks.filter((t) => t.checked)).toHaveLength(77);
    expect(input('Plan Ln 41 · PART-41/1').disabled).toBe(true);
    expect(screen.getByText('Ln 41: Drawing Rev 1 is Obsolete.')).toBeTruthy();

    fireEvent.click(screen.getByText('Save 77 Plans'));
    expect(screen.getByText('Planned End Date is required.')).toBeTruthy();
    expect(api.fetch).not.toHaveBeenCalled();

    type(/^Planned End Date/, '2099-01-01');
    api.fetch.mockResolvedValue({ plans: [{ code: 'PLN-0101' }, { code: 'PLN-0177' }] });
    const save = screen.getByText('Save 77 Plans');
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(api.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = api.fetch.mock.calls[0] as [string, { json: CreatePlansBatchInput }];
    expect(url).toBe('/plans/batch');
    expect(init.json.plans).toHaveLength(77);
    expect(screen.getByText('2 Plans saved: PLN-0101 to PLN-0177')).toBeTruthy();
  });

  it('keeps entries through a refresh and a refusal', async () => {
    const { rerender } = render(box(seventyEight()));
    type(/^Planned End Date/, '2099-01-01');
    type('Plan Qty Ln 1 · PART-1/1', '7');
    rerender(box(seventyEight({ 1: { remaining: 5 }, 2: { planBlockedReason: 'Refused.' } })));
    expect(input('Plan Qty Ln 1 · PART-1/1').value).toBe('7');
    expect(screen.getByText('Ln 1: Plan Qty 7 is more than To Plan 5.')).toBeTruthy();
    expect(screen.getByText('Save 76 Plans')).toBeTruthy();
    // No longer refused: it does not tick itself again.
    rerender(box(seventyEight()));
    api.fetch.mockRejectedValue(
      new ApiError(409, 'conflict', 'Ln 1 is refused.\nLn 3 is refused.'),
    );
    fireEvent.click(screen.getByText('Save 76 Plans'));
    expect(await screen.findByText(/Ln 3 is refused/)).toBeTruthy();
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onSaved).not.toHaveBeenCalled();
    expect(input('Plan Qty Ln 1 · PART-1/1').value).toBe('7');
    expect(input(/^Planned End Date/).value).toBe('2099-01-01');
  });

  const sent = (): { json: CreatePlansBatchInput; headers: Record<string, string> }[] =>
    (
      api.fetch.mock.calls as [
        string,
        { json: CreatePlansBatchInput; headers: Record<string, string> },
      ][]
    ).map(([, init]) => init);
  const QTY = 'Plan Qty Ln 1 · PART-1/1';
  const loseAnswer = async (): Promise<ReturnType<typeof render>> => {
    const view = render(box([line(1, { remaining: 10 })]));
    type(/^Planned End Date/, '2099-01-01');
    type(QTY, '3');
    api.fetch.mockRejectedValueOnce(new ApiError(0, 'timeout', 'No answer.'));
    fireEvent.click(screen.getByText('Save 1 Plan'));
    await screen.findByText('Try Save Again');
    return view;
  };

  it.each([
    ['the line still has qty to plan', [line(1, { remaining: 7 })]],
    ['the line left the box', []],
  ])('no answer: the same Plans go again with the same key, %s', async (_when, now) => {
    const { rerender } = await loseAnswer();
    expect(input(QTY).disabled).toBe(true);
    expect(input(/^Planned End Date/).disabled).toBe(true);
    rerender(box(now));
    api.fetch.mockResolvedValue({ plans: [{ code: 'PLN-0101' }] });
    fireEvent.click(screen.getByText('Try Save Again'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(sent()).toHaveLength(2);
    expect(sent()[0]?.json.plans[0]?.planQty).toBe(3);
    expect(sent()[1]?.json).toEqual(sent()[0]?.json);
    expect(sent()[0]?.headers['idempotency-key']).toBeTruthy();
    expect(sent()[1]?.headers['idempotency-key']).toBe(sent()[0]?.headers['idempotency-key']);
  });

  it('no answer, then refused: the box opens up again and the next save has a new key', async () => {
    await loseAnswer();
    api.fetch.mockRejectedValue(new ApiError(409, 'conflict', 'Ln 1 is refused.'));
    fireEvent.click(screen.getByText('Try Save Again'));
    await waitFor(() => expect(onRefused).toHaveBeenCalledTimes(1));
    expect(input(QTY).disabled).toBe(false);
    fireEvent.click(await screen.findByText('Save 1 Plan'));
    await waitFor(() => expect(onRefused).toHaveBeenCalledTimes(2));
    expect(sent()[2]?.headers['idempotency-key']).not.toBe(sent()[0]?.headers['idempotency-key']);
  });

  it('closed with no answer: the lines are read again', async () => {
    await loseAnswer();
    expect(onRefused).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Cancel'));
    fireEvent.click(screen.getByRole('button', { name: /^exit/i }));
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
