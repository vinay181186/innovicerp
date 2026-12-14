// Plan operation boxes (line approval phase 2) — the pure half: labels as on
// the Job Card, what is / is not a change, the add box's row-set ref, and the
// rebuilt op list approval replays through updatePlanTx. No database.
// Run via `pnpm --filter @innovic/api test:unit`.

import { describe, expect, it } from 'vitest';
import type { PlanOpInput } from '@innovic/shared';
import { diffFields, valuesEqual } from '../../lib/audit-trail';
import {
  type PlanOpRow,
  addedOpCarriesPrice,
  planOpDiffFields,
  planOpsAfter,
  planOpsBefore,
  proposedOpRows,
  rebuildPlanOps,
  requestOpSeqs,
} from './plan-op-boxes';

const op = (seq: number, operation: string, patch: Partial<PlanOpRow> = {}): PlanOpRow => ({
  id: `uuid-${seq}`,
  opSeq: seq,
  operation,
  opType: 'process',
  machineId: null,
  machineCodeText: null,
  machineCode: null,
  cycleTimeMin: '5.00',
  program: null,
  toolNo: null,
  toolDetails: null,
  qcRequired: false,
  outsourceVendorId: null,
  outsourceVendorText: null,
  outsourceVendorCode: null,
  outsourceCost: '0.00',
  ...patch,
});

const CURRENT = [op(1, 'turn'), op(2, 'mill', { cycleTimeMin: '8.00', program: 'P-7' })];
const noCodes = { machineCodeById: new Map<string, string>(), vendorCodeById: new Map() };

function changes(payloadOps: PlanOpInput[], current = CURRENT, showMoney = true) {
  const seqs = requestOpSeqs(undefined, current);
  const rows = proposedOpRows(payloadOps, seqs);
  const before = planOpsBefore(current, rows, [...seqs], undefined);
  const after = planOpsAfter(current, rows, noCodes, showMoney);
  return diffFields(before, after, planOpDiffFields(current, rows));
}

describe('plan op boxes — what is a change', () => {
  it('an unchanged resend is no box (program omitted = restored by the writer)', () => {
    expect(
      changes([
        { opSeq: 1, operation: 'turn', cycleTimeMin: 5 },
        { opSeq: 2, operation: 'mill', cycleTimeMin: 8 },
      ]),
    ).toEqual([]);
  });

  it('a cycle-time change is one box, labelled as the Job Card labels it', () => {
    const c = changes([
      { opSeq: 1, operation: 'turn', cycleTimeMin: 5 },
      { opSeq: 2, operation: 'mill', cycleTimeMin: 12 },
    ]);
    expect(c.map((x) => [x.field, x.label, x.before, x.after])).toEqual([
      ['op:2:cycleTimeMin', 'Op 20 mill · Cycle Time (min)', 8, 12],
    ]);
  });

  it('type and QC read as words', () => {
    const c = changes([
      { opSeq: 1, operation: 'turn', cycleTimeMin: 5, opType: 'qc', qcRequired: true },
      { opSeq: 2, operation: 'mill', cycleTimeMin: 8 },
    ]);
    expect(c.map((x) => [x.field, x.before, x.after])).toEqual([
      ['op:1:opType', 'Process', 'QC'],
      ['op:1:qcRequired', 'No', 'Yes'],
    ]);
  });

  it('add and remove: "Op 30 drill (added)", "Op 20 mill (removed)", add before = the row-set ref', () => {
    const c = changes([
      { opSeq: 1, operation: 'turn', cycleTimeMin: 5 },
      { opSeq: 3, operation: 'drill' },
    ]);
    const add = c.find((x) => x.field === 'op:add:1')!;
    const remove = c.find((x) => x.field === 'op:remove:2')!;
    expect(add.label).toBe('Op 30 drill (added)');
    expect(String(add.before)).toMatch(/^2 ops on the order \(ref [0-9a-f]{6}\)$/);
    expect(remove.label).toBe('Op 20 mill (removed)');
    expect(c).toHaveLength(2);
  });

  it('a price-blind caller never stages Cost/pc (their form posts 0)', () => {
    const current = [op(1, 'plate', { opType: 'outsource', outsourceCost: '40.00' })];
    expect(
      changes(
        [{ opSeq: 1, operation: 'plate', opType: 'outsource', cycleTimeMin: 5, outsourceCost: 0 }],
        current,
        false,
      ),
    ).toEqual([]);
  });
});

describe('plan op boxes — drift', () => {
  it('another op added since the request moves the add box’s before (superseded)', () => {
    const rows = proposedOpRows(
      [
        { opSeq: 1, operation: 'turn' },
        { opSeq: 2, operation: 'mill' },
        { opSeq: 3, operation: 'drill' },
      ],
      new Set(['1', '2']),
    );
    const atRequest = planOpsBefore(CURRENT, rows, ['1', '2'], undefined)['op:add:1'];
    const now = planOpsBefore([...CURRENT, op(4, 'deburr')], rows, ['1', '2'], undefined)[
      'op:add:1'
    ];
    expect(valuesEqual(atRequest, now)).toBe(false);
  });

  it('this request’s own approved removal is not drift for its add box', () => {
    const rows = proposedOpRows(
      [
        { opSeq: 1, operation: 'turn' },
        { opSeq: 3, operation: 'drill' },
      ],
      new Set(['1', '2']),
    );
    const atRequest = planOpsBefore(CURRENT, rows, ['1', '2'], undefined)['op:add:1'];
    const afterOwnRemove = planOpsBefore([CURRENT[0]!], rows, ['1', '2'], ['op:remove:2'])[
      'op:add:1'
    ];
    expect(valuesEqual(atRequest, afterOwnRemove)).toBe(true);
  });
});

describe('plan op boxes — the rebuilt op list', () => {
  const proposed = proposedOpRows(
    [
      { opSeq: 1, operation: 'turn OD', cycleTimeMin: 6 },
      { opSeq: 3, operation: 'drill', cycleTimeMin: 4 },
    ],
    new Set(['1', '2']),
  );

  it('only approved boxes are written; everything else keeps its current value', () => {
    const ops = rebuildPlanOps(['op:1:operation'], CURRENT, proposed);
    expect(ops.map((o) => [o.opSeq, o.operation, o.cycleTimeMin, o.program])).toEqual([
      [1, 'turn OD', 5, null],
      [2, 'mill', 8, 'P-7'],
    ]);
    expect(ops.every((o) => !('id' in o))).toBe(true);
  });

  it('approved add + approved remove', () => {
    const ops = rebuildPlanOps(['op:add:1', 'op:remove:2'], CURRENT, proposed);
    expect(ops.map((o) => [o.opSeq, o.operation])).toEqual([
      [1, 'turn'],
      [3, 'drill'],
    ]);
  });

  it('a rejected removal keeps the op', () => {
    expect(rebuildPlanOps(['op:add:1'], CURRENT, proposed).map((o) => o.opSeq)).toEqual([1, 2, 3]);
  });

  it('an op added with a Cost/pc carries a price; one without does not', () => {
    const rows = proposedOpRows(
      [
        { opSeq: 3, operation: 'plate', opType: 'outsource', outsourceCost: 25 },
        { opSeq: 4, operation: 'pack' },
      ],
      new Set(['1', '2']),
    );
    expect(addedOpCarriesPrice('op:add:1', rows)).toBe(true);
    expect(addedOpCarriesPrice('op:add:2', rows)).toBe(false);
    expect(addedOpCarriesPrice('op:1:operation', rows)).toBe(false);
  });
});
