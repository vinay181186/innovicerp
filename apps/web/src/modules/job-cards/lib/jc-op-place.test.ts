import { describe, expect, it } from 'vitest';
import type { OpFlowRow } from '@/modules/flow-views/types';
import type { JcOpEditValues } from '../components/jc-edit-op-row';
import { moveBlockedReason } from './jc-op-place';

const op = (id: string, extra: Partial<JcOpEditValues> = {}): JcOpEditValues =>
  ({
    id,
    rowKey: id,
    operation: id,
    opType: 'process',
    hasStarted: false,
    ...extra,
  }) as JcOpEditValues;
const flow = (jcOpId: string, sentToVendorQty: number): OpFlowRow =>
  ({ jcOpId, sentToVendorQty, returnedToVendorQty: 0 }) as OpFlowRow;

describe('moveBlockedReason', () => {
  const ops = [op('mir', { hasStarted: true }), op('mpi'), op('coating'), op('full')];

  it('lets an operation pass one that has a PR / PO but no Delivery Challan', () => {
    expect(moveBlockedReason(ops, 3, -1, [flow('coating', 0)])).toBeUndefined();
    expect(moveBlockedReason(ops, 1, 1, [])).toBeUndefined();
  });

  it('blocks both operations of a swap when one has started or is on a Delivery Challan', () => {
    expect(moveBlockedReason(ops, 1, -1, [])).toBe('The operation above has started');
    expect(moveBlockedReason(ops, 0, 1, [])).toBe('This operation has started');
    const sent = [flow('coating', 5)];
    expect(moveBlockedReason(ops, 3, -1, sent)).toBe(
      'The operation above is on a Delivery Challan',
    );
    expect(moveBlockedReason(ops, 1, 1, sent)).toBe('The operation below is on a Delivery Challan');
  });

  it('keeps the ends and the system Final Inspection in place', () => {
    expect(moveBlockedReason(ops, 0, -1, [])).toBe('Already first');
    expect(moveBlockedReason(ops, 3, 1, [])).toBe('Already last');
    const fi = [op('a'), op('fi', { opType: 'qc', operation: 'Final Inspection' })];
    expect(moveBlockedReason(fi, 0, 1, [])).toBe('Final Inspection stays last');
    expect(moveBlockedReason(fi, 1, -1, [])).toBe('Final Inspection stays last');
  });
});
