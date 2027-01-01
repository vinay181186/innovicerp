// ADR-349 — a check's own number columns: where they sit, what they show and
// export; and a check without them keeps exactly the standard columns.
import type { DashCheckRow } from '@innovic/shared';
import { describe, expect, it, vi } from 'vitest';
import { colLabel } from '@/ui/data/data-table-cells';
import { tdClass } from '@/ui/data/data-table-head';

vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

import { checkColumns } from './check-table';

const HEAD: [string, string, string] = ['JC No.', 'JWSO No.', 'JC Date'];
const PLAIN = { head: HEAD };
const WITH_EXTRAS = {
  head: HEAD,
  qtyHead: 'Available to Issue',
  extraCols: [
    { key: 'line', label: 'Line', place: 'item' as const },
    { key: 'jcQty', label: 'JC Qty', place: 'qty' as const },
    { key: 'receivedQty', label: 'Received Qty', place: 'qty' as const },
    { key: 'issuedQty', label: 'Issued Qty', place: 'qty' as const },
  ],
};
const ROW: DashCheckRow = {
  key: 'k1',
  docCode: 'IN-JC-1',
  docHref: '/job-cards/1',
  refCode: 'IN-JWSO-1',
  refHref: null,
  party: 'Customer',
  itemCode: 'ITEM-1',
  itemName: 'Shaft',
  qty: 6,
  uom: 'NOS',
  checkDate: '2026-12-20',
  statusLabel: 'Pending',
  tone: 'due',
  extra: { line: 2, jcQty: 1250, receivedQty: 0, issuedQty: null },
};

const STANDARD_IDS = ['sr_no', 'doc', 'ref', 'item', 'qty', 'date', 'status'];
const column = (id: string) => {
  const found = checkColumns(WITH_EXTRAS).find((c) => c.id === id);
  if (!found) throw new Error(`no column ${id}`);
  return found;
};

describe('checkColumns', () => {
  it('keeps the standard columns when the check has no extras', () => {
    expect(checkColumns(PLAIN).map((c) => c.id)).toEqual(STANDARD_IDS);
    expect(checkColumns({ ...PLAIN, extraCols: [] }).map((c) => c.id)).toEqual(STANDARD_IDS);
    expect(checkColumns(PLAIN).find((c) => c.id === 'qty')?.header).toBe('Qty');
  });

  it('puts the extras before Item and before Qty, in the order given', () => {
    const cols = checkColumns(WITH_EXTRAS);
    expect(cols.map((c) => c.id)).toEqual([
      'sr_no',
      'doc',
      'ref',
      'extra-line',
      'item',
      'extra-jcQty',
      'extra-receivedQty',
      'extra-issuedQty',
      'qty',
      'date',
      'status',
    ]);
    // Columns ▾ and Export read the plain name, not the two-line heading.
    expect(cols.slice(5, 9).map(colLabel)).toEqual([
      'JC Qty',
      'Received Qty',
      'Issued Qty',
      'Available to Issue',
    ]);
  });

  it('aligns the four quantities and the Line number alike', () => {
    const qty = tdClass(column('qty'));
    for (const id of ['extra-line', 'extra-jcQty', 'extra-receivedQty', 'extra-issuedQty']) {
      expect(tdClass(column(id))).toBe(qty);
    }
  });

  it('exports numbers and shows them without a unit; 0 is a figure, not a blank', () => {
    expect(column('extra-line').exportValue?.(ROW)).toBe(2);
    expect(column('extra-jcQty').exportValue?.(ROW)).toBe(1250);
    expect(column('extra-jcQty').render?.(ROW, 0)).toBe('1,250');
    expect(column('extra-receivedQty').exportValue?.(ROW)).toBe(0);
    expect(column('extra-receivedQty').render?.(ROW, 0)).toBe('0');
    expect(column('qty').exportValue?.(ROW)).toBe(6);
  });

  it('a column of words (QC Stage) sits before Item, shows and exports the words', () => {
    const cols = checkColumns({
      head: ['JC No.', 'Report', 'QC Date'],
      extraCols: [{ key: 'qcStage', label: 'QC Stage', place: 'item', text: true }],
    });
    expect(cols.slice(2, 5).map((c) => c.id)).toEqual(['ref', 'extra-qcStage', 'item']);
    const stage = cols[3]!;
    const row = { ...ROW, extra: { qcStage: 'In-Process' } };
    expect(stage.header).toBe('QC Stage');
    expect(stage.render?.(row, 0)).toBe('In-Process');
    expect(stage.exportValue?.(row)).toBe('In-Process');
    expect(stage.render?.({ ...ROW, extra: {} }, 0)).toBe('—');
    expect(cols.find((c) => c.id === 'qty')?.header).toBe('Qty');
  });

  it('shows — and exports an empty cell when the figure is missing', () => {
    const bare = { ...ROW };
    delete bare.extra;
    for (const r of [ROW, { ...ROW, extra: {} }, bare]) {
      expect(column('extra-issuedQty').render?.(r, 0)).toBe('—');
      expect(column('extra-issuedQty').exportValue?.(r)).toBeNull();
      expect(column('extra-issuedQty').filterValue?.(r)).toBeNull();
    }
  });
});
