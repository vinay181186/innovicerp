// ADR-335 — where an Item is used (the Item Master Delete guard). The SQL is
// read on TEST; these cover the pure parts. Run via
// `pnpm --filter @innovic/api test:unit`.

import { describe, expect, it } from 'vitest';
import { partyUsageSchema } from '@innovic/shared';
import { ITEM_USAGE_SOURCES, itemInUseMessage, itemUsageFromCounts } from './item-usage';

describe('itemUsageFromCounts', () => {
  const sources = [
    { doc: 'Sales Order' },
    { doc: 'BOM' },
    { doc: 'Purchase Order' },
    { doc: 'BOM' },
  ];

  it('adds up sources with the same label, keeps first-seen order, drops zeros', () => {
    const usage = itemUsageFromCounts(sources, [
      { i: 0, n: 4, c: 1 },
      { i: 1, n: 1, c: 0 },
      { i: 2, n: 0, c: 0 },
      { i: 3, n: 2, c: 1 },
    ]);
    expect(usage).toEqual({
      rows: [
        { doc: 'Sales Order', count: 4, cancelled: 1, keepsIssuedCopy: false },
        { doc: 'BOM', count: 3, cancelled: 1, keepsIssuedCopy: false },
      ],
      total: 7,
    });
    expect(partyUsageSchema.parse(usage)).toEqual(usage);
  });

  it('an unused item has total 0 and no rows', () => {
    expect(itemUsageFromCounts(sources, [])).toEqual({ rows: [], total: 0 });
  });

  it('reads counts that come back as strings', () => {
    const usage = itemUsageFromCounts(sources, [{ i: '0', n: '2', c: '0' } as never]);
    expect(usage.total).toBe(2);
  });
});

describe('itemInUseMessage', () => {
  it('names every document type and says what to do instead', () => {
    expect(
      itemInUseMessage({
        rows: [
          { doc: 'Sales Order', count: 4, cancelled: 0, keepsIssuedCopy: false },
          { doc: 'Purchase Order', count: 2, cancelled: 0, keepsIssuedCopy: false },
        ],
        total: 6,
      }),
    ).toBe(
      'Used on 4 Sales Order, 2 Purchase Order — cannot delete. Cancel or close those documents instead.',
    );
  });
});

describe('ITEM_USAGE_SOURCES', () => {
  const tables = ITEM_USAGE_SOURCES.map((s) => s.table);

  it('leaves out the item’s own data', () => {
    expect(tables).not.toContain('item_revisions');
    expect(tables).not.toContain('rev_substitutions');
  });

  it('counts stock balances only while stock is on hand', () => {
    for (const t of ['item_stock_balances', 'item_rev_stock_balances']) {
      expect(ITEM_USAGE_SOURCES.find((s) => s.table === t)?.where).toBe('t.on_hand_qty <> 0');
    }
  });

  it('never counts the item’s own row on the items table', () => {
    expect(ITEM_USAGE_SOURCES.find((s) => s.table === 'items')?.notSelf).toBe(true);
  });

  it('uses only plain SQL identifiers (built into the query as raw text)', () => {
    const ident = /^[a-z_]+$/;
    for (const s of ITEM_USAGE_SOURCES) {
      expect(s.table).toMatch(ident);
      for (const c of s.fks) expect(c).toMatch(ident);
      if (s.perParent) expect(s.perParent).toMatch(ident);
    }
  });
});
