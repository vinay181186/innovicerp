import { describe, expect, it, vi } from 'vitest';
import { partyUsageSchema } from '@innovic/shared';
import { PARTY_USAGE_SOURCES, partyInUseMessage, taxOnSave, usageFromCounts } from './party-usage';

describe('taxOnSave — tax split lock (owner D2)', () => {
  const stored = { taxType: 'igst' as string | null, placeOfSupply: '27' as string | null };
  const live = { taxType: 'sgst_cgst' as string | null, placeOfSupply: '24' as string | null };

  it('re-decides from the live customer while no invoice exists', async () => {
    const decide = vi.fn(async () => live);
    expect(await taxOnSave(false, stored, decide)).toEqual(live);
    expect(decide).toHaveBeenCalledOnce();
  });

  it('keeps the stored split once an invoice exists, without reading the customer', async () => {
    const decide = vi.fn(async () => live);
    expect(await taxOnSave(true, stored, decide)).toEqual(stored);
    expect(decide).not.toHaveBeenCalled();
  });

  it('decides when locked but nothing was ever stored (old order)', async () => {
    const decide = vi.fn(async () => live);
    expect(await taxOnSave(true, { taxType: null, placeOfSupply: null }, decide)).toEqual(live);
  });
});

describe('usageFromCounts', () => {
  const sources = PARTY_USAGE_SOURCES.client;

  it('keeps only types in use, in menu order, and totals them', () => {
    const u = usageFromCounts(sources, [
      { i: 2, n: 1, c: 0 },
      { i: 0, n: 4, c: 1 },
      { i: 1, n: 0, c: 0 },
    ]);
    expect(u.rows.map((r) => r.doc)).toEqual(['Sales Order', 'Tax Invoice']);
    expect(u.rows[0]).toEqual({
      doc: 'Sales Order',
      count: 4,
      cancelled: 1,
      keepsIssuedCopy: false,
    });
    expect(u.rows[1]?.keepsIssuedCopy).toBe(true);
    expect(u.total).toBe(5);
    expect(partyUsageSchema.parse(u)).toEqual(u);
  });

  it('is empty for an unused party', () => {
    expect(usageFromCounts(sources, [])).toEqual({ rows: [], total: 0 });
  });

  it('reads counts that arrive as strings', () => {
    const u = usageFromCounts(sources, [{ i: 0, n: '3', c: '0' } as never]);
    expect(u.total).toBe(3);
  });
});

describe('partyInUseMessage', () => {
  it('names each document type and its count', () => {
    expect(
      partyInUseMessage({
        rows: [
          { doc: 'Sales Order', count: 4, cancelled: 0, keepsIssuedCopy: false },
          { doc: 'Purchase Order', count: 2, cancelled: 0, keepsIssuedCopy: false },
        ],
        total: 6,
      }),
    ).toBe('Used on 4 Sales Order, 2 Purchase Order — set Status Inactive instead.');
  });
});

describe('PARTY_USAGE_SOURCES', () => {
  it('one row per document label, and only legal copies keep the issued name', () => {
    for (const list of Object.values(PARTY_USAGE_SOURCES)) {
      const docs = list.map((s) => s.doc);
      expect(new Set(docs).size).toBe(docs.length);
    }
    const keeps = PARTY_USAGE_SOURCES.client.filter((s) => s.keepsIssuedCopy).map((s) => s.doc);
    expect(keeps).toEqual(['Tax Invoice', 'JW Invoice', 'JW Return', 'Customer Dispatch']);
    expect(PARTY_USAGE_SOURCES.vendor.some((s) => s.keepsIssuedCopy)).toBe(false);
  });
});
