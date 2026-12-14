// Edit-approval on a live PO — Phase 3 line-set boxes (`line:add:<n>`,
// `line:remove:<lineId>`), pure: the writer and the price check are mocked and
// the one read applyEdit makes (the PO's current lines) is served by a tiny fake
// transaction. Run it via `pnpm --filter @innovic/api test:unit`.

import { describe, expect, it, vi } from 'vitest';
import type { PurchaseOrderLineInput, UpdatePurchaseOrderInput } from '@innovic/shared';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { diffFields } from '../../lib/audit-trail';
import type { DocEditTarget } from '../document-edits/registry';

const writer = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('./service', () => ({
  updatePurchaseOrderTx: vi.fn((_tx: unknown, _id: string, input: unknown) => {
    writer.calls.push(input);
    return Promise.resolve({});
  }),
}));
vi.mock('../../lib/access', () => ({ canSeeFormPrice: vi.fn(() => Promise.resolve(true)) }));

const { poEditRegistryEntry: entry } = await import('./po-edit-registry');

const user: AuthContext = {
  id: 'u-1',
  email: 'buyer@innovic.test',
  companyId: 'c-1',
  role: 'manager',
  isActive: true,
};

/** Every select resolves to the next queued result, whatever the chain. */
function fakeTx(results: unknown[][]): DbTransaction {
  const select = (): unknown => {
    const b: Record<string, unknown> = {};
    for (const m of ['from', 'where', 'leftJoin', 'orderBy', 'limit', 'for']) b[m] = () => b;
    b['then'] = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve(results.shift() ?? []).then(res, rej);
    return b;
  };
  return { select } as unknown as DbTransaction;
}

const line = (id: string, lineNo: number, code: string, qty: string) => ({
  id,
  lineNo,
  itemId: null,
  itemCodeText: code,
  itemCode: code,
  itemName: code,
  qty,
  rate: '10.00',
  dueDate: null,
  ramRemark: null,
  lineRemarks: null,
  sourcePrId: null,
  sourcePrCode: null,
  sourceSoLineId: null,
  sourceJcOpId: null,
  sourceNcId: null,
});

const targetOf = (lines: ReturnType<typeof line>[]): DocEditTarget => ({
  doc: {
    poDate: '2026-10-01',
    vendorId: null,
    vendorCodeText: 'VEN-A',
    vendorCode: 'VEN-A',
    poType: 'standard',
    dueDate: null,
    prCodeText: null,
    remarks: null,
    approvalRemarks: null,
    sgstPct: '9.00',
    cgstPct: '9.00',
    igstPct: '0.00',
    lines,
  },
  updatedAt: '2026-10-01T00:00:00.000Z',
  docCode: 'IN-MPO-00001/R1',
  isLive: true,
});

const L1 = line('l-1', 1, 'BRK-01', '10.000');
const L2 = line('l-2', 2, 'BRK-02', '5.000');
const target = targetOf([L1, L2]);

const kept = (l: typeof L1): PurchaseOrderLineInput => ({
  id: l.id,
  itemCodeText: l.itemCodeText,
  itemName: l.itemName,
  qty: Number(l.qty),
  rate: 10,
});

/** Keep line 1, drop line 2, add NUT-02 × 4 — as frozen by the precheck. */
const staged = {
  header: {},
  lines: [kept(L1), { itemCodeText: 'NUT-02', itemName: 'Nut', qty: 4, rate: 0 }],
  boxItemCodes: {},
  boxRowIds: { line: ['l-1', 'l-2'] },
} as UpdatePurchaseOrderInput;

async function changesFor(input: UpdatePurchaseOrderInput, t: DocEditTarget = target) {
  const after = await entry.afterSnapshot(fakeTx([]), 'c-1', input, user, t);
  return diffFields(entry.beforeSnapshot(t, input, new Set()), after, entry.diffFields(t, input));
}

const currentRow = (l: typeof L1) => ({
  id: l.id,
  lineNo: l.lineNo,
  itemId: null,
  itemCodeText: l.itemCodeText,
  itemName: l.itemName,
  qty: l.qty,
  rate: l.rate,
  dueDate: null,
  sourcePrId: null,
  sourceJcOpId: null,
  sourceSoLineId: null,
  ramRemark: null,
  lineRemarks: null,
});

describe('PO edit-approval — add / remove line boxes', () => {
  it('a new line is ONE add box and a dropped line ONE remove box', async () => {
    const changes = await changesFor(staged);
    expect(changes.map((c) => [c.field, c.label])).toEqual([
      ['line:remove:l-2', 'Remove line 2 · BRK-02'],
      ['line:add:1', 'Add line · NUT-02 × 4'],
    ]);
    const remove = changes.find((c) => c.field === 'line:remove:l-2')!;
    expect(remove.before).toBe('BRK-02 × 5');
    expect(remove.after).toBeNull();
    const add = changes.find((c) => c.field === 'line:add:1')!;
    expect(add.before).toMatch(/^2 lines on the order \(ref [0-9a-f]{6}\)$/);
    expect(add.after).toBe('NUT-02 × 4');
  });

  it('a request staged before Phase 3 (no frozen extras, every line kept) has only attr boxes', async () => {
    const legacy: UpdatePurchaseOrderInput = {
      header: {},
      lines: [{ ...kept(L1), qty: 12 }, kept(L2)],
    };
    const changes = await changesFor(legacy);
    expect(changes.map((c) => c.field)).toEqual(['line:l-1:qty']);
  });

  it('approve the add only → current lines kept, the new line appended without an id', async () => {
    writer.calls.length = 0;
    const filtered = entry.buildFilteredInput(staged, new Set(['line:add:1']));
    await entry.applyEdit(
      fakeTx([[currentRow(L1), currentRow(L2)]]),
      'c-1',
      'po-1',
      filtered,
      'tok',
      user,
    );
    const sent = writer.calls[0] as UpdatePurchaseOrderInput;
    expect(sent.lines?.map((l) => l.id ?? l.itemCodeText)).toEqual(['l-1', 'l-2', 'NUT-02']);
  });

  it('approve the remove only → the line is left out, nothing added', async () => {
    writer.calls.length = 0;
    const filtered = entry.buildFilteredInput(staged, new Set(['line:remove:l-2']));
    await entry.applyEdit(
      fakeTx([[currentRow(L1), currentRow(L2)]]),
      'c-1',
      'po-1',
      filtered,
      'tok',
      user,
    );
    const sent = writer.calls[0] as UpdatePurchaseOrderInput;
    expect(sent.lines?.map((l) => l.id)).toEqual(['l-1']);
  });

  it('both rejected → nothing to apply', () => {
    expect(entry.buildFilteredInput(staged, new Set())).toBeNull();
  });

  it('a line added by someone else changes the add box before → superseded', () => {
    const asked = entry.beforeSnapshot(target, staged, new Set())['line:add:1'];
    const drifted = targetOf([L1, L2, line('l-9', 3, 'OTHER', '1.000')]);
    expect(entry.beforeSnapshot(drifted, staged, new Set())['line:add:1']).not.toBe(asked);
  });

  it('this request’s own approved remove does NOT supersede its add', () => {
    const asked = entry.beforeSnapshot(target, staged, new Set())['line:add:1'];
    const afterOwnRemove = targetOf([L1]);
    expect(
      entry.beforeSnapshot(afterOwnRemove, staged, new Set(['line:remove:l-2']))['line:add:1'],
    ).toBe(asked);
  });

  it('an added line with a rate needs price sight to approve; a zero-rate one does not', () => {
    const priced = {
      ...staged,
      lines: [kept(L1), { itemCodeText: 'NUT-02', itemName: 'Nut', qty: 4, rate: 25 }],
    };
    expect(entry.carriesPrice?.('line:add:1', priced)).toBe(true);
    expect(entry.carriesPrice?.('line:add:1', staged)).toBe(false);
    expect(entry.carriesPrice?.('line:remove:l-2', priced)).toBe(false);
    expect(entry.carriesPrice?.('line:l-1:qty', priced)).toBe(false);
  });
});
