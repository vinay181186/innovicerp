// ADR-230 v2 — activity entity + route → live-table changes.

import { LIVE_TABLES, isLiveTable } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import {
  ENTITY_LIVE_TABLES,
  ROUTE_LIVE_TABLES,
  resolveLiveChanges,
  routeSegment,
} from './table-map';

describe('resolveLiveChanges', () => {
  it('a QC log on a job card yields the JC row plus jc_ops and op_log', () => {
    const changes = resolveLiveChanges(
      [{ entity: 'JobCard', entityId: 'jc-1' }],
      '/op-entry/qc-log',
    );
    expect(changes).toContainEqual({ table: 'job_cards', id: 'jc-1' });
    expect(changes).toContainEqual({ table: 'jc_ops', id: null });
    expect(changes).toContainEqual({ table: 'op_log', id: null });
    // An id for the table suppresses the anonymous duplicate.
    expect(changes).not.toContainEqual({ table: 'job_cards', id: null });
  });

  it('a write that logged nothing is still announced from its route', () => {
    const changes = resolveLiveChanges([], '/goods-receipt-notes');
    expect(changes.map((c) => c.table).sort()).toEqual(
      [
        'goods_receipt_notes',
        'jc_ops',
        'job_cards',
        'op_log',
        'purchase_order_lines',
        'sales_order_lines',
      ].sort(),
    );
    expect(changes.every((c) => c.id === null)).toBe(true);
  });

  it('never announces a null id on the two watched headers', () => {
    const changes = resolveLiveChanges(
      [
        { entity: 'SalesOrder', entityId: null },
        { entity: 'PurchaseOrder', entityId: null },
      ],
      '/trash/restore',
    );
    expect(changes).not.toContainEqual({ table: 'sales_orders', id: null });
    expect(changes).not.toContainEqual({ table: 'purchase_orders', id: null });
    expect(changes).toContainEqual({ table: 'sales_order_lines', id: null });
  });

  it('deduplicates repeated records', () => {
    const changes = resolveLiveChanges(
      [
        { entity: 'PurchaseOrder', entityId: 'po-1' },
        { entity: 'PurchaseOrder', entityId: 'po-1' },
      ],
      undefined,
    );
    expect(changes).toEqual([
      { table: 'purchase_orders', id: 'po-1' },
      { table: 'purchase_order_lines', id: null },
    ]);
  });

  it('an unrelated entity on an unmapped route announces nothing', () => {
    expect(resolveLiveChanges([{ entity: 'Vendor', entityId: 'v-1' }], '/vendors/:id')).toEqual([]);
  });

  it('every table in both maps is a real live table', () => {
    const named = [
      ...Object.values(ROUTE_LIVE_TABLES).flat(),
      ...Object.values(ENTITY_LIVE_TABLES).flatMap((r) => [
        ...(r.header ? [r.header] : []),
        ...(r.also ?? []),
      ]),
    ];
    expect(named.every(isLiveTable)).toBe(true);
    // And every live table is reachable from at least one write.
    for (const table of LIVE_TABLES) expect(named).toContain(table);
  });
});

describe('routeSegment', () => {
  it('takes the first path segment of the matched route', () => {
    expect(routeSegment('/op-entry/:id/log')).toBe('op-entry');
    expect(routeSegment(undefined)).toBeNull();
    expect(routeSegment('/')).toBeNull();
  });
});
