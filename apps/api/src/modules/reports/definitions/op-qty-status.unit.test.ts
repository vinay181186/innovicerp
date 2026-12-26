import { describe, expect, it } from 'vitest';
import {
  buildOpQtyRows,
  OP_QTY_COLUMNS,
  type OpQtyFacts,
  opQtyStageKey,
} from './op-qty-status-rows';

const facts = (over: Partial<OpQtyFacts>): OpQtyFacts => ({
  opType: 'process',
  vendor: null,
  machine: null,
  available: 0,
  reworkPending: 0,
  readyToSend: 0,
  atVendor: 0,
  inQc: 0,
  qcPending: 0,
  opHold: 0,
  grnHold: 0,
  ncOpen: 0,
  ...over,
});

describe('JC Operation Qty Status', () => {
  it("shows the owner's 18 columns in the owner's order", () => {
    expect(OP_QTY_COLUMNS.map((c) => c.label)).toEqual([
      'SO No.',
      'POL',
      'Item Code',
      'Item Name',
      'JC No.',
      'JC Qty',
      'Op No.',
      'Operation',
      'OSP / In-house',
      'Vendor / Machine',
      'Ready to Start',
      'To Send to Vendor',
      'At Vendor',
      'Incoming QC',
      'In-process QC',
      'QC Hold',
      'Rework / NC',
      'Total at this Op',
    ]);
  });

  it('IN-JC-26-00010 Op 30: 4 at the vendor, 14 in Incoming QC, 18 in all', () => {
    const rows = buildOpQtyRows(
      facts({ opType: 'outsource', vendor: 'V', available: 0, atVendor: 4, inQc: 14 }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      osp_in_house: 'OSP',
      vendor_machine: 'V',
      at_vendor_qty: 4,
      incoming_qc_qty: 14,
      in_process_qc_qty: 0,
      total_at_op_qty: 18,
    });
  });

  it('counts a QC operation once, as In-process QC', () => {
    const [r] = buildOpQtyRows(facts({ opType: 'qc', available: 9, qcPending: 9 }));
    expect(r).toMatchObject({ ready_to_start_qty: 0, in_process_qc_qty: 9, total_at_op_qty: 9 });
  });

  it('moves held pieces out of the QC they were waiting in', () => {
    const [osp] = buildOpQtyRows(facts({ opType: 'outsource', inQc: 14, grnHold: 5 }));
    expect(osp).toMatchObject({ incoming_qc_qty: 9, qc_hold_qty: 5, total_at_op_qty: 14 });
    const [qc] = buildOpQtyRows(facts({ opType: 'qc', qcPending: 6, opHold: 6 }));
    expect(qc).toMatchObject({ in_process_qc_qty: 0, qc_hold_qty: 6, total_at_op_qty: 6 });
  });

  it('gives an in-house operation with pieces sent out a second, OSP row', () => {
    const rows = buildOpQtyRows(
      facts({ machine: 'M1', vendor: 'V', available: 10, atVendor: 5, inQc: 3 }),
    );
    expect(rows.map((r) => [r.osp_in_house, r.vendor_machine, r.total_at_op_qty])).toEqual([
      ['In-house', 'M1', 10],
      ['OSP', 'V', 8],
    ]);
  });

  it('has no row for an operation with no pieces, and names a missing machine', () => {
    expect(buildOpQtyRows(facts({}))).toEqual([]);
    expect(buildOpQtyRows(facts({ available: 1 }))[0]?.vendor_machine).toBe('Not assigned');
  });

  it('reads the Stage filter by its label and ignores an unknown one', () => {
    expect(opQtyStageKey('Incoming QC')).toBe('incoming_qc_qty');
    expect(opQtyStageKey('nope')).toBeNull();
    expect(opQtyStageKey(undefined)).toBeNull();
  });
});
