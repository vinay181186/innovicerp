// Edit-approval on a BOM — Phase 3 line-set boxes (`line:add:<n>`,
// `line:remove:<childItemId>`), pure: the BOM writer is mocked and the reads
// applyEdit / afterSnapshot make are served by a tiny fake transaction. Run it
// via `pnpm --filter @innovic/api test:unit`.

import { describe, expect, it, vi } from 'vitest';
import type { UpdateBomMasterInput } from '@innovic/shared';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { diffFields } from '../../lib/audit-trail';
import type { DocEditTarget } from '../document-edits/registry';

const writer = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock('./service', () => ({
  updateBomMasterTx: vi.fn((_tx: unknown, _id: string, input: unknown) => {
    writer.calls.push(input);
    return Promise.resolve({});
  }),
}));

const { bomEditRegistryEntry: entry } = await import('./bom-edit-registry');

const user: AuthContext = {
  id: 'u-1',
  email: 'design@innovic.test',
  companyId: 'co-1',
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

const projected = (childItemId: string, lineNo: number, code: string, qty: string) => ({
  childItemId,
  lineNo,
  childItemCode: code,
  qtyPerSet: qty,
  bomType: 'manufacture',
  rawMaterialGradeText: null,
  rawMaterialSizeText: null,
});
const targetOf = (lines: ReturnType<typeof projected>[]): DocEditTarget => ({
  doc: {
    bomNo: 'BOM-0001',
    bomName: 'Pump set',
    parentItemId: 'p-1',
    parentCode: 'PUMP',
    status: 'active',
    lines,
  },
  updatedAt: '2026-10-01T00:00:00.000Z',
  docCode: 'BOM-0001',
  isLive: true,
});
const C1 = projected('c-1', 1, 'SHAFT', '2.000');
const C2 = projected('c-2', 2, 'IMPELLER', '1.000');
const target = targetOf([C1, C2]);

const header = { bomNo: 'BOM-0001', bomName: 'Pump set', parentItemId: 'p-1', status: 'active' };
const row = (childItemId: string, qty: string) => ({
  childItemId,
  qtyPerSet: qty,
  bomType: 'manufacture',
  rawMaterialGradeId: null,
  rawMaterialGradeText: null,
  rawMaterialSizeId: null,
  rawMaterialSizeText: null,
});

/** Keep c-1, drop c-2, add c-3 (BOLT) — as frozen by the precheck. */
const staged = {
  ...header,
  lines: [
    { childItemId: 'c-1', qtyPerSet: 2, bomType: 'manufacture' },
    { childItemId: 'c-3', qtyPerSet: 4, bomType: 'purchase' },
  ],
  boxItemCodes: { 'c-1': 'SHAFT', 'c-3': 'BOLT' },
  boxRowIds: { line: ['c-1', 'c-2'] },
} as unknown as UpdateBomMasterInput;

async function changesFor(input: UpdateBomMasterInput, t: DocEditTarget = target) {
  // afterSnapshot reads the parent code first (served: PUMP).
  const after = await entry.afterSnapshot(
    fakeTx([[{ id: 'p-1', code: 'PUMP' }]]),
    'co-1',
    input,
    user,
    t,
  );
  return diffFields(entry.beforeSnapshot(t, input, new Set()), after, entry.diffFields(t, input));
}

describe('BOM edit-approval — add / remove line boxes', () => {
  it('a new child is ONE add box and a dropped child ONE remove box', async () => {
    const changes = await changesFor(staged);
    expect(changes.map((c) => [c.field, c.label])).toEqual([
      ['line:remove:c-2', 'Remove line 2 · IMPELLER'],
      ['line:add:1', 'Add line · BOLT × 4 · Buy'],
    ]);
    expect(changes.find((c) => c.field === 'line:add:1')?.before).toMatch(
      /^2 lines on the order \(ref [0-9a-f]{6}\)$/,
    );
  });

  it('existing-line qty change keeps its `line:<childItemId>:qty` key and label', async () => {
    const changes = await changesFor({
      ...header,
      lines: [
        { childItemId: 'c-1', qtyPerSet: 3, bomType: 'manufacture' },
        { childItemId: 'c-2', qtyPerSet: 1, bomType: 'manufacture' },
      ],
    } as UpdateBomMasterInput);
    expect(changes.map((c) => [c.field, c.label])).toEqual([
      ['line:c-1:qty', 'Line 1 · Qty per Set'],
    ]);
  });

  it('approve the add only → both current children kept, the new one appended', async () => {
    writer.calls.length = 0;
    const filtered = entry.buildFilteredInput(staged, new Set(['line:add:1']));
    await entry.applyEdit(
      fakeTx([[header], [row('c-1', '2.000'), row('c-2', '1.000')]]),
      'co-1',
      'bom-1',
      filtered,
      'tok',
      user,
    );
    const sent = writer.calls[0] as UpdateBomMasterInput;
    expect(sent.lines.map((l) => l.childItemId)).toEqual(['c-1', 'c-2', 'c-3']);
    expect(sent.lines.every((l) => !('id' in l))).toBe(true);
  });

  it('approve the remove only → the child is left out, nothing added', async () => {
    writer.calls.length = 0;
    const filtered = entry.buildFilteredInput(staged, new Set(['line:remove:c-2']));
    await entry.applyEdit(
      fakeTx([[header], [row('c-1', '2.000'), row('c-2', '1.000')]]),
      'co-1',
      'bom-1',
      filtered,
      'tok',
      user,
    );
    const sent = writer.calls[0] as UpdateBomMasterInput;
    expect(sent.lines.map((l) => l.childItemId)).toEqual(['c-1']);
  });

  it('a line added by someone else changes the add box before → superseded', () => {
    const asked = entry.beforeSnapshot(target, staged, new Set())['line:add:1'];
    const drifted = targetOf([C1, C2, projected('c-9', 3, 'OTHER', '1.000')]);
    expect(entry.beforeSnapshot(drifted, staged, new Set())['line:add:1']).not.toBe(asked);
  });

  it('this request’s own approved remove does NOT supersede its add', () => {
    const asked = entry.beforeSnapshot(target, staged, new Set())['line:add:1'];
    expect(
      entry.beforeSnapshot(targetOf([C1]), staged, new Set(['line:remove:c-2']))['line:add:1'],
    ).toBe(asked);
  });
});
