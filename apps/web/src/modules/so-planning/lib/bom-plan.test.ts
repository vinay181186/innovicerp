// ADR-375: the rules of the BOM Planning box, then the box itself (one save).
import {
  createPlansBatchInputSchema,
  type CreatePlansBatchInput,
  type PlanningBomChild,
  type PlanningBomResponse,
} from '@innovic/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement as h } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { ToastProvider } from '@/ui/feedback';
import { BomPlanningModal } from '../components/bom-planning-modal';
import {
  batchPayload,
  bomSavedMessage,
  boxProblems,
  editEntry,
  isTickable,
  openingEntries,
  partProblems,
  qtyTextOf,
  saveLabel,
  syncEntries,
  tickOnly,
  tickableCount,
  tickedParts,
} from './bom-plan';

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

function part(n: number, over: Partial<PlanningBomChild> = {}): PlanningBomChild {
  return {
    childItemId: id(n),
    childItemCode: `PART-${n}`,
    childItemName: `Part ${n}`,
    qtyPerSet: 2,
    totalNeed: 10,
    stockQty: 4,
    shortfall: 6,
    bomType: 'manufacture',
    customerPart: null,
    availableQty: 4,
    plannedQty: 0,
    toPlanQty: 10,
    existingPlan: null,
    ...over,
  };
}
const buy = (n: number, over: Partial<PlanningBomChild> = {}) =>
  part(n, { bomType: 'purchase', ...over });
const outsource = (n: number) => part(n, { bomType: 'outsource' });
const customer = (n: number) => part(n, { bomType: 'party_supplied', toPlanQty: 0 });

function bom(children: PlanningBomChild[], over: Partial<PlanningBomResponse> = {}) {
  const data: PlanningBomResponse = {
    soLineId: id(7001),
    soCode: 'SO-575',
    soInternalNo: null,
    bomMasterId: id(8001),
    bomNo: 'BOM-1',
    bomRev: 1,
    parentItemCode: 'EQUIP',
    parentItemRevision: '0',
    parentClientPoLineNo: '10',
    parentItemName: 'Equipment',
    orderQty: 5,
    dueDate: '2027-03-31',
    supportsAssemblyPlan: false,
    hasAssemblyPlan: false,
    children,
    ...over,
  };
  return data;
}

/** SO 575: 100 Make + 175 Buy. */
const so575 = (): PlanningBomChild[] =>
  Array.from({ length: 275 }, (_, i) => (i < 100 ? part(i + 1) : buy(i + 1)));

const COMMON = {
  startDate: '2027-01-02',
  endDate: '2027-02-20',
  dispatchDate: '2027-03-31',
  remarks: '',
};
const TODAY = '2027-01-02';

describe('which parts are ticked', () => {
  it('opens with every part ticked at its To Plan, free stock not taken off', () => {
    const parts = [part(1), buy(2), outsource(3), customer(4), part(5, { toPlanQty: 0 })];
    const entries = openingEntries(parts);
    expect(tickedParts(parts, entries).map((c) => c.childItemCode)).toEqual([
      'PART-1',
      'PART-2',
      'PART-3',
    ]);
    expect(qtyTextOf(parts[0]!, entries.get(id(1)))).toBe('10');
  });

  it('a partly planned part stays tickable for its balance only', () => {
    const c = part(1, { plannedQty: 7, toPlanQty: 3 });
    const entries = openingEntries([c]);
    expect(isTickable(c)).toBe(true);
    expect(batchPayload(bom([c]), 'S', entries, COMMON, false, TODAY).plans[0]?.planQty).toBe(3);
    expect(partProblems(c, editEntry(entries, id(1), { qtyText: '4' }).get(id(1)))).toEqual([
      'Plan Qty 4 is more than To Plan 3.',
    ]);
  });

  it('a customer part is never tickable, whatever its figures say', () => {
    expect(isTickable(part(1, { bomType: 'party_supplied', toPlanQty: 5 }))).toBe(false);
  });

  it('All Make and All Buy tick that type and untick the rest', () => {
    const parts = [...so575(), outsource(276), customer(277), buy(278, { toPlanQty: 0 })];
    const entries = openingEntries(parts);
    expect(tickableCount(parts, 'manufacture')).toBe(100);
    expect(tickableCount(parts, 'purchase')).toBe(175);
    const types = (which: 'manufacture' | 'purchase'): string[] =>
      tickedParts(parts, tickOnly(entries, parts, which)).map((c) => c.bomType);
    expect(types('manufacture')).toEqual(Array(100).fill('manufacture'));
    expect(types('purchase')).toEqual(Array(175).fill('purchase'));
    const none = tickOnly(entries, parts, 'none');
    expect(tickedParts(parts, none)).toEqual([]);
    expect(tickedParts(parts, tickOnly(none, parts, 'all'))).toHaveLength(276);
  });
});

describe('a refresh behind the open box', () => {
  it('keeps what was typed, unticks a fully planned part, adds a new one unticked', () => {
    const before = [part(1), part(2), part(3)];
    const typed = editEntry(openingEntries(before), id(1), { qtyText: '6' });
    const now = [part(1, { toPlanQty: 5 }), part(2, { toPlanQty: 0 }), part(4)];
    const entries = syncEntries(typed, now);
    expect(entries.get(id(1))).toMatchObject({ checked: true, qtyText: '6' });
    expect(entries.get(id(2))?.checked).toBe(false);
    expect(entries.has(id(3))).toBe(false);
    expect(entries.get(id(4))?.checked).toBe(false);
    expect(syncEntries(entries, now)).toBe(entries);
  });
});

describe('checks before the save', () => {
  it.each(['', '0', '-1', '2.5'])('Plan Qty "%s" is refused, naming the part', (qtyText) => {
    const parts = [part(1)];
    const entries = editEntry(openingEntries(parts), id(1), { qtyText });
    expect(boxProblems(parts, entries, COMMON, false)).toEqual([
      'PART-1: Plan Qty must be a whole number, 1 or more.',
    ]);
  });

  it('over To Plan is refused; an unticked part is not checked', () => {
    const parts = [part(1), part(2)];
    let entries = editEntry(openingEntries(parts), id(1), { qtyText: '11' });
    entries = editEntry(entries, id(2), { qtyText: '0', checked: false });
    expect(boxProblems(parts, entries, COMMON, false)).toEqual([
      'PART-1: Plan Qty 11 is more than To Plan 10.',
    ]);
  });

  it('dates, nothing ticked, and an Outsource part with no vendor or process', () => {
    const parts = [outsource(1)];
    const entries = editEntry(openingEntries(parts), id(1), { process: ' ' });
    expect(boxProblems(parts, entries, { ...COMMON, endDate: '' }, false)).toEqual([
      'Planned End Date is required.',
      'PART-1: Pick a vendor.',
      'PART-1: Type the process.',
    ]);
    const none = tickOnly(entries, parts, 'none');
    expect(boxProblems(parts, none, { ...COMMON, endDate: '2027-01-01' }, false)).toEqual([
      'Tick at least one part.',
      'Planned End Date cannot be before Planned Start Date.',
    ]);
    expect(boxProblems(parts, none, COMMON, true)).toEqual([]);
  });

  it('500 Plans go in one save; the assembly Plan counts too', () => {
    const parts = Array.from({ length: 500 }, (_, i) => part(i + 1));
    const entries = openingEntries(parts);
    expect(boxProblems(parts, entries, COMMON, false)).toEqual([]);
    expect(boxProblems(parts, entries, COMMON, true)).toEqual([
      'One save takes 500 Plans. 501 are ticked.',
    ]);
  });
});

describe('what is sent', () => {
  const common = {
    planDate: TODAY,
    soLineId: id(7001),
    soCodeText: 'SO-575',
    plannedStartDate: '2027-01-02',
    plannedEndDate: '2027-02-20',
    customerDispatchDate: '2027-03-31',
    remarks: 'urgent',
    bomMasterId: id(8001),
    bomParentCode: 'EQUIP',
  };
  const item = (n: number) => ({
    itemId: id(n),
    itemCodeText: `PART-${n}`,
    itemNameText: `Part ${n}`,
    bomChildCode: `PART-${n}`,
    orderQty: 10,
    planQty: 10,
  });

  it('Make, Buy, Outsource and the assembly Plan', () => {
    const data = bom([part(1), buy(2), outsource(3), customer(4)], { supportsAssemblyPlan: true });
    const entries = editEntry(openingEntries(data.children), id(3), {
      vendorId: id(99),
      vendorCode: 'V-1',
      process: ' Plating ',
    });
    const input = batchPayload(
      data,
      'SO-575',
      entries,
      { ...COMMON, remarks: ' urgent ' },
      true,
      TODAY,
    );
    expect(input).toEqual({
      raiseBuyPartPrs: true,
      plans: [
        { ...common, ...item(1), planType: 'manufacture', opsSource: 'route_card' },
        { ...common, ...item(2), planType: 'direct_purchase', dpVendorCodeText: 'TBD' },
        {
          ...common,
          ...item(3),
          planType: 'full_outsource',
          foVendorId: id(99),
          foVendorCodeText: 'V-1',
          foProcess: 'Plating',
        },
        {
          ...common,
          planType: 'assembly',
          itemCodeText: 'EQUIP',
          itemNameText: 'Equipment',
          orderQty: 5,
          planQty: 5,
        },
      ],
    });
    expect(createPlansBatchInputSchema.safeParse(input).success).toBe(true);
  });

  it('asks for PRs only when a Buy part is ticked', () => {
    const data = bom([part(1), buy(2)]);
    const entries = tickOnly(openingEntries(data.children), data.children, 'manufacture');
    const input = batchPayload(data, 'S', entries, COMMON, false, TODAY);
    expect(input.plans).toHaveLength(1);
    expect(input).not.toHaveProperty('raiseBuyPartPrs');
  });

  it('a blank Customer Dispatch Date is the Due Date of the SO line', () => {
    const send = (dueDate: string | null) => {
      const data = bom([part(1)], { dueDate });
      const blank = { ...COMMON, dispatchDate: '' };
      return batchPayload(data, 'S', openingEntries(data.children), blank, false, TODAY).plans[0]
        ?.customerDispatchDate;
    };
    expect(send('2027-03-31')).toBe('2027-03-31');
    expect(send(null)).toBeNull();
  });

  it('a part-piece need is rounded up and a long name cut, as the contract wants', () => {
    const data = bom([part(1, { totalNeed: 7.5, toPlanQty: 8, childItemName: 'x'.repeat(255) })]);
    const input = batchPayload(data, 'S', openingEntries(data.children), COMMON, false, TODAY);
    expect(input.plans[0]).toMatchObject({ orderQty: 8, planQty: 8 });
    expect(createPlansBatchInputSchema.safeParse(input).success).toBe(true);
  });

  it('a decimal qty per set does not add a piece', () => {
    const data = bom([part(1, { qtyPerSet: 0.55, totalNeed: 0.55 * 100, toPlanQty: 55 })]);
    const input = batchPayload(data, 'S', openingEntries(data.children), COMMON, false, TODAY);
    expect(input.plans[0]).toMatchObject({ orderQty: 55, planQty: 55 });
  });

  it('275 parts pass the shared contract, with no raw-material field', () => {
    const data = bom(so575());
    const input = batchPayload(data, 'S', openingEntries(data.children), COMMON, false, TODAY);
    expect(createPlansBatchInputSchema.safeParse(input).success).toBe(true);
    expect(input.plans).toHaveLength(275);
    const keys = input.plans.flatMap((p) => Object.keys(p));
    expect(keys.filter((k) => k.startsWith('rawMaterial') || k.startsWith('rm'))).toEqual([]);
  });
});

describe('words', () => {
  it('the Save button', () => {
    expect(saveLabel(1, 0)).toBe('Save 1 Plan');
    expect(saveLabel(100, 0)).toBe('Save 100 Plans');
    expect(saveLabel(275, 175)).toBe('Save 275 Plans + 175 PRs');
    expect(saveLabel(1, 1)).toBe('Save 1 Plan + 1 PR');
  });

  it('the saved message', () => {
    const plans = [{ code: 'PLN-0102' }, { code: 'PLN-0101' }];
    expect(bomSavedMessage({ plans, prCodes: [] })).toBe('2 Plans saved: PLN-0101 to PLN-0102');
    expect(bomSavedMessage({ plans, prCodes: ['PR-7', 'PR-8'] })).toBe(
      '2 Plans saved: PLN-0101 to PLN-0102, 2 PRs: PR-7 to PR-8',
    );
  });
});

describe('the box', () => {
  const onSaved = vi.fn();
  const input = (name: string | RegExp): HTMLInputElement => screen.getByLabelText(name);
  const type = (name: string | RegExp, value: string): void => {
    fireEvent.change(input(name), { target: { value } });
  };
  /** GET answers `data`, POST runs `post`. */
  const serve = (data: () => PlanningBomResponse, post: () => unknown): void => {
    api.fetch.mockImplementation((url: string) =>
      Promise.resolve().then(() => (url === '/plans/batch' ? post() : data())),
    );
  };
  const posts = (): CreatePlansBatchInput[] =>
    (api.fetch.mock.calls as [string, { json: CreatePlansBatchInput }][])
      .filter(([url]) => url === '/plans/batch')
      .map(([, init]) => init.json);
  const open = (): void => {
    const modal = h(BomPlanningModal, {
      mode: 'equipment',
      soId: id(6001),
      soCode: 'SO-575',
      soLineId: id(7001),
      onClose: vi.fn(),
      onSaved,
    });
    const client = new QueryClient();
    render(h(QueryClientProvider, { client }, h(ToastProvider, null, modal)));
  };

  beforeEach(() => {
    api.fetch.mockReset();
    onSaved.mockReset();
  });

  it('275 parts: one date, one click, one POST', async () => {
    serve(
      () => bom(so575()),
      () => ({
        plans: [{ code: 'PLN-0001' }, { code: 'PLN-0275' }],
        prCodes: ['PR-0001', 'PR-0175'],
      }),
    );
    open();
    const save = await screen.findByText('Save 275 Plans + 175 PRs');
    expect(input('Tick all').checked).toBe(true);
    expect(input(/^Customer Dispatch Date/).value).toBe('2027-03-31');
    fireEvent.click(screen.getByText('All Make (100)'));
    expect(screen.getByText('Save 100 Plans')).toBeTruthy();
    fireEvent.click(input('Tick all'));
    fireEvent.click(save);
    expect(screen.getByText('Planned End Date is required.')).toBeTruthy();
    expect(posts()).toHaveLength(0);

    type(/^Planned End Date/, '2099-01-01');
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.plans).toHaveLength(275);
    expect(posts()[0]?.raiseBuyPartPrs).toBe(true);
    expect(
      screen.getByText('2 Plans saved: PLN-0001 to PLN-0275, 2 PRs: PR-0001 to PR-0175'),
    ).toBeTruthy();
  }, 30_000); // 275 rows drawn several times: about 5 s in jsdom

  it('no answer: the same Plans go again with the same key, whatever the BOM says now', async () => {
    let toPlanQty = 20;
    let tries = 0;
    serve(
      () => bom([buy(1, { toPlanQty })]),
      () => {
        toPlanQty = 15;
        tries += 1;
        if (tries === 1) throw new ApiError(0, 'timeout', 'No answer.');
        return { plans: [{ code: 'PLN-0001' }], prCodes: ['PR-0001'] };
      },
    );
    open();
    await screen.findByText('Save 1 Plan + 1 PR');
    type(/^Planned End Date/, '2099-01-01');
    type('Plan Qty PART-1', '5');
    fireEvent.click(screen.getByText('Save 1 Plan + 1 PR'));
    const again = await screen.findByText('Try Save Again');
    expect(input('Plan Qty PART-1').disabled).toBe(true);
    expect(input(/^Planned End Date/).disabled).toBe(true);
    fireEvent.click(again);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(posts()).toHaveLength(2);
    expect(posts()[1]).toEqual(posts()[0]);
    const keys = (api.fetch.mock.calls as [string, { headers: Record<string, string> }][])
      .filter(([url]) => url === '/plans/batch')
      .map(([, init]) => init.headers['idempotency-key']);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it('a refused save keeps what was typed, shows the reason and reads the BOM again', async () => {
    let toPlanQty = 10;
    serve(
      () => bom([part(1, { toPlanQty }), buy(2)]),
      () => {
        toPlanQty = 5;
        throw new ApiError(409, 'conflict', 'PART-1: 5 left to plan.\nPART-2 is refused.');
      },
    );
    open();
    await screen.findByText('Save 2 Plans + 1 PR');
    type(/^Planned End Date/, '2099-01-01');
    type('Plan Qty PART-1', '7');
    fireEvent.click(screen.getByText('Save 2 Plans + 1 PR'));
    expect(await screen.findByText(/PART-2 is refused/)).toBeTruthy();
    expect(await screen.findByText('PART-1: Plan Qty 7 is more than To Plan 5.')).toBeTruthy();
    expect(input('Plan Qty PART-1').value).toBe('7');
    expect(input('Plan Qty PART-2').value).toBe('10');
    expect(input(/^Planned End Date/).value).toBe('2099-01-01');
    expect(onSaved).not.toHaveBeenCalled();
  });
});
