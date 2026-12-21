import { describe, expect, it } from 'vitest';
import {
  productionOrderAvailableToClose,
  productionOrderJcFinishStatus,
  productionOrderShortClosedQty,
} from './production-order-status';

describe('productionOrderShortClosedQty (ADR-233)', () => {
  it('is 0 while the order can still produce', () => {
    expect(productionOrderShortClosedQty({ status: 'open', orderQty: 10, creditedQty: null })).toBe(
      0,
    );
    expect(
      productionOrderShortClosedQty({ status: 'partially_closed', orderQty: 10, creditedQty: 6 }),
    ).toBe(0);
  });

  it('is order − stock received once stopped, including lost pieces', () => {
    expect(
      productionOrderShortClosedQty({ status: 'short_closed', orderQty: 10, creditedQty: 6 }),
    ).toBe(4);
    expect(
      productionOrderShortClosedQty({ status: 'short_closed', orderQty: 10, creditedQty: null }),
    ).toBe(10);
    expect(productionOrderShortClosedQty({ status: 'closed', orderQty: 10, creditedQty: 8 })).toBe(
      2,
    );
  });

  it('is 0 for a fully received order and never negative', () => {
    expect(productionOrderShortClosedQty({ status: 'closed', orderQty: 10, creditedQty: 10 })).toBe(
      0,
    );
    expect(productionOrderShortClosedQty({ status: 'closed', orderQty: 10, creditedQty: 12 })).toBe(
      0,
    );
  });
});

describe('productionOrderJcFinishStatus (ADR-342)', () => {
  it.each([
    [0, 'not_finished'],
    [2, 'partly_finished'],
    [3, 'fully_finished'],
    [4, 'fully_finished'],
  ] as const)('%i finished of 3 is %s', (jcFinishedQty, expected) => {
    expect(productionOrderJcFinishStatus({ orderQty: 3, jcFinishedQty })).toBe(expected);
  });
});

describe('productionOrderAvailableToClose (ADR-342)', () => {
  const po = { status: 'open', cancelledAt: null, jcFinishedQty: 2, creditedQty: null } as const;

  it('is finished − stock received while the order is running', () => {
    expect(productionOrderAvailableToClose(po)).toBe(2);
    expect(
      productionOrderAvailableToClose({ ...po, status: 'partially_closed', creditedQty: 2 }),
    ).toBe(0);
    expect(
      productionOrderAvailableToClose({ ...po, status: 'partially_closed', creditedQty: 3 }),
    ).toBe(0);
  });

  it('is 0 once closed, short closed or cancelled', () => {
    expect(productionOrderAvailableToClose({ ...po, status: 'closed' })).toBe(0);
    expect(productionOrderAvailableToClose({ ...po, status: 'short_closed' })).toBe(0);
    expect(productionOrderAvailableToClose({ ...po, cancelledAt: '2026-12-21T00:00:00Z' })).toBe(0);
  });
});
