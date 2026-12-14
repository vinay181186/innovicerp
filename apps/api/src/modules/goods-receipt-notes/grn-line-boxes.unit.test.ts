// GRN line boxes (line approval phase 2) — the pure half: labels, what is / is
// not a change, and the rebuilt line array approval replays through
// updateGoodsReceiptNoteTx. No database: the GRN service is mocked for its
// History line labels, and the transaction is never asked to read (every code
// the payload names is already known).
// Run via `pnpm --filter @innovic/api test:unit`.

import { describe, expect, it, vi } from 'vitest';
import type { GoodsReceiptNoteLineInput } from '@innovic/shared';
import type { DbTransaction } from '../../db/with-user-context';
import { diffFields } from '../../lib/audit-trail';

vi.mock('./service', () => ({
  GRN_LINE_FIELDS: [
    { key: 'itemCode', label: 'Item Code' },
    { key: 'itemName', label: 'Item Name' },
    { key: 'receivedQty', label: 'Received Qty' },
    { key: 'dcRefNo', label: 'Vendor Challan No.' },
    { key: 'remarks', label: 'Remarks' },
  ],
}));

const { grnLineDiffFields, grnLinesAfter, grnLinesBefore, rebuildGrnLines } =
  await import('./grn-line-boxes');
type Row = Parameters<typeof grnLinesBefore>[0][number];

const noReadsTx = {} as DbTransaction;

const line = (id: string, lineNo: number, qty: number, patch: Partial<Row> = {}): Row => ({
  id,
  lineNo,
  purchaseOrderLineId: 'pol-1',
  itemId: 'item-1',
  itemCodeText: null,
  itemName: 'Bracket',
  receivedQty: qty,
  dcRefNo: null,
  remarks: null,
  qcStatus: 'pending',
  qcAcceptedQty: 0,
  qcRejectedQty: 0,
  itemCode: 'BR-01',
  poLine: 'IN-PO-00012 Ln 1',
  ...patch,
});

const CURRENT = [line('l-1', 1, 4, { qcStatus: 'completed', qcAcceptedQty: 4 }), line('l-2', 2, 3)];

const formLine = (
  l: Row,
  patch: Partial<GoodsReceiptNoteLineInput> = {},
): GoodsReceiptNoteLineInput => ({
  id: l.id,
  purchaseOrderLineId: 'pol-1',
  itemCodeText: 'BR-01',
  itemName: l.itemName,
  receivedQty: l.receivedQty,
  qcStatus: l.qcStatus as GoodsReceiptNoteLineInput['qcStatus'],
  qcAcceptedQty: l.qcAcceptedQty,
  qcRejectedQty: l.qcRejectedQty,
  ...patch,
});

async function changes(lines: GoodsReceiptNoteLineInput[]) {
  const payload = { lines, boxRowIds: { line: CURRENT.map((l) => l.id) } };
  const before = grnLinesBefore(CURRENT, payload, undefined);
  const after = await grnLinesAfter(noReadsTx, 'c-1', CURRENT, payload);
  return diffFields(before, after, grnLineDiffFields(CURRENT, payload));
}

describe('GRN line boxes — what is a change', () => {
  it('the form resending every line unchanged is no box', async () => {
    expect(await changes(CURRENT.map((l) => formLine(l)))).toEqual([]);
  });

  it('a qty change and a remark are one box each, "Line <Ln> · <field>"', async () => {
    const c = await changes([
      formLine(CURRENT[0]!),
      formLine(CURRENT[1]!, { receivedQty: 5, remarks: 'short box' }),
    ]);
    expect(c.map((x) => [x.field, x.label, x.before, x.after])).toEqual([
      ['line:l-2:receivedQty', 'Line 2 · Received Qty', 3, 5],
      ['line:l-2:remarks', 'Line 2 · Remarks', null, 'short box'],
    ]);
  });

  it('an omitted Remarks is "leave it alone", never "cleared"', async () => {
    const current = [CURRENT[0]!, line('l-2', 2, 3, { remarks: 'keep me' })];
    const payload = { lines: current.map((l) => formLine(l)) };
    const before = grnLinesBefore(current, payload, undefined);
    const after = await grnLinesAfter(noReadsTx, 'c-1', current, payload);
    expect(diffFields(before, after, grnLineDiffFields(current, payload))).toEqual([]);
  });

  it('add and remove: "Add line · BR-01 × 2", "Remove line 2 · BR-01"', async () => {
    const c = await changes([
      formLine(CURRENT[0]!),
      {
        purchaseOrderLineId: 'pol-1',
        itemCodeText: 'BR-01',
        itemName: 'Bracket',
        receivedQty: 2,
        qcStatus: 'pending',
        qcAcceptedQty: 0,
        qcRejectedQty: 0,
      },
    ]);
    expect(c.map((x) => [x.field, x.label])).toEqual([
      ['line:remove:l-2', 'Remove line 2 · BR-01'],
      ['line:add:1', 'Add line · BR-01 × 2'],
    ]);
  });
});

describe('GRN line boxes — the rebuilt line array', () => {
  const proposed: GoodsReceiptNoteLineInput[] = [
    formLine(CURRENT[0]!),
    formLine(CURRENT[1]!, { receivedQty: 5, remarks: 'short box' }),
    {
      purchaseOrderLineId: 'pol-1',
      itemCodeText: 'BR-01',
      itemName: 'Bracket',
      receivedQty: 2,
      qcStatus: 'pending',
      qcAcceptedQty: 0,
      qcRejectedQty: 0,
    },
  ];

  it('an untouched line carries its QC figures as stored and nothing it would change', () => {
    const rows = rebuildGrnLines([], CURRENT, proposed);
    expect(rows[0]).toEqual({
      id: 'l-1',
      itemName: 'Bracket',
      receivedQty: 4,
      qcStatus: 'completed',
      qcAcceptedQty: 4,
      qcRejectedQty: 0,
    });
    expect(rows).toHaveLength(2);
  });

  it('partial: approve Remarks, reject qty → only Remarks travels', () => {
    const rows = rebuildGrnLines(['line:l-2:remarks'], CURRENT, proposed);
    expect(rows[1]).toMatchObject({ id: 'l-2', receivedQty: 3, remarks: 'short box' });
  });

  it('approved add + approved remove', () => {
    const rows = rebuildGrnLines(['line:add:1', 'line:remove:l-2'], CURRENT, proposed);
    expect(rows.map((r) => r.id ?? 'new')).toEqual(['l-1', 'new']);
  });
});
