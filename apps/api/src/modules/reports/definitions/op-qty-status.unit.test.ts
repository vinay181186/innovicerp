import { describe, expect, it } from 'vitest';
import {
  buildOpQtyRows,
  OP_QTY_COLUMNS,
  type OpQtyFacts,
  opQtyMatchesSearch,
  opQtyMatchesShow,
  opQtyMatchesTarget,
  opQtyMonth,
  opQtyMonths,
  type OpQtySearchCells,
  opQtyStageKey,
  opRouteText,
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
  it("shows the owner's 24 columns in the owner's order", () => {
    expect(OP_QTY_COLUMNS.map((c) => c.label)).toEqual([
      'SO No.',
      'SO Date',
      'POL',
      'Item Code',
      'Item Name',
      'JC No.',
      'JC Qty',
      'Planned End Date',
      'PRO Target Date',
      'Month',
      'Week No.',
      'Operation Sequence',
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

describe('JC Operation Qty Status Operation Sequence', () => {
  it('lists every operation with the number people see', () => {
    expect(
      opRouteText([
        { seq: 1, name: 'BANDING' },
        { seq: 2, name: '1 setup' },
        { seq: 3, name: 'TPI' },
      ]),
    ).toBe('10: BANDING → 20: 1 setup → 30: TPI');
  });

  it('puts a name on one line and shows a blank one as —', () => {
    expect(
      opRouteText([
        { seq: 1, name: '  CNC \n  Turning ' },
        { seq: 2, name: ' ' },
        { seq: 3, name: null },
      ]),
    ).toBe('10: CNC Turning → 20: — → 30: —');
  });
});

describe('JC Operation Qty Status Show filter', () => {
  it('keeps every row when nothing is picked, also a Job Card without an order', () => {
    expect(['SO', 'JWSO', null].map((k) => opQtyMatchesShow(k, null))).toEqual([true, true, true]);
  });

  it('keeps only the picked kind', () => {
    expect(['SO', 'JWSO', null].map((k) => opQtyMatchesShow(k, 'SO'))).toEqual([
      true,
      false,
      false,
    ]);
    expect(['SO', 'JWSO', null].map((k) => opQtyMatchesShow(k, 'JWSO'))).toEqual([
      false,
      true,
      false,
    ]);
  });
});

describe('JC Operation Qty Status month and week of the PRO Target Date', () => {
  const DEC = 'Dec 2026';

  it('writes the month in words, blank without a date', () => {
    expect(opQtyMonth('2026-12-31')).toBe(DEC);
    expect(opQtyMonth(null)).toBeNull();
  });

  it('changes week after day 7 and day 28', () => {
    const weekHas = (week: string, days: string[]) =>
      days.filter((d) => opQtyMatchesTarget(`2026-12-${d}`, DEC, week));
    const days = ['01', '07', '08', '14', '28', '29', '31'];
    expect(weekHas('W1 (1-7)', days)).toEqual(['01', '07']);
    expect(weekHas('W2 (8-14)', days)).toEqual(['08', '14']);
    expect(weekHas('W4 (22-28)', days)).toEqual(['28']);
    expect(weekHas('W5 (29-31)', days)).toEqual(['29', '31']);
  });

  it('needs both the month and the week', () => {
    expect(opQtyMatchesTarget('2027-01-03', DEC, 'W1 (1-7)')).toBe(false);
    expect(opQtyMatchesTarget('2027-01-03', undefined, 'W1 (1-7)')).toBe(true);
    expect(opQtyMatchesTarget('2026-12-20', DEC, '')).toBe(true);
  });

  it('ignores an unknown week, and finds nothing for an unknown month', () => {
    expect(opQtyMatchesTarget('2026-12-20', undefined, 'W9')).toBe(true);
    expect(opQtyMatchesTarget('2026-12-20', 'nope', undefined)).toBe(false);
  });

  it('shows a row without a date only when neither is picked', () => {
    expect(opQtyMatchesTarget(null, '', '')).toBe(true);
    expect(opQtyMatchesTarget(null, DEC, undefined)).toBe(false);
    expect(opQtyMatchesTarget(null, undefined, 'W1 (1-7)')).toBe(false);
  });

  it('lists each month once, earliest first', () => {
    expect(opQtyMonths(['2027-01-05', null, '2026-12-30', '2026-04-01', '2026-12-02'])).toEqual([
      'Apr 2026',
      DEC,
      'Jan 2027',
    ]);
    expect(opQtyMonths([null])).toEqual([]);
  });
});

describe('JC Operation Qty Status search', () => {
  const cells: OpQtySearchCells = {
    so_code: 'IN-SO-00012',
    client_po_line_no: '20',
    item_code: 'FLG-100/B',
    item_name: 'Flange 50% cut',
    jc_code: 'IN-JC-26-00081',
    op_route: '10: BANDING → 20: CNC Turning',
    operation: 'CNC Turning',
    vendor_machine: 'VMC_01',
  };
  const hit = (
    search: string,
    over: Partial<OpQtySearchCells> = {},
    internal: string | null = null,
  ) => opQtyMatchesSearch({ ...cells, ...over }, internal, search);

  it('finds an item typed exactly as shown, CODE/REV', () => {
    expect(hit('FLG-100/B')).toBe(true);
    expect(hit('FLG-100/C')).toBe(false);
  });

  it('needs every word, each from any column', () => {
    expect(hit('turning 00081')).toBe(true);
    expect(hit('00081   vmc_01')).toBe(true);
    expect(hit('turning 00082')).toBe(false);
  });

  it('finds a word that is only in the Operation Sequence', () => {
    expect(hit('banding')).toBe(true);
    expect(hit('banding', { op_route: null })).toBe(false);
  });

  it('does not find the operation numbers of the route', () => {
    const op_route = '10: BANDING → 990: 4 setup';
    expect(hit('990', { op_route })).toBe(false);
    expect(hit('4 setup', { op_route })).toBe(true);
  });

  it('ignores case, and spaces around the text', () => {
    expect(hit('  fLaNgE ')).toBe(true);
  });

  it('keeps every row when blank', () => {
    expect(hit('')).toBe(true);
    expect(hit('   ')).toBe(true);
  });

  it('reads % and _ as plain characters', () => {
    expect(hit('50%')).toBe(true);
    expect(hit('F%100')).toBe(false);
    expect(hit('VMC_01')).toBe(true);
    expect(hit('VMC_01', { vendor_machine: 'VMC-01' })).toBe(false);
  });

  it('has no match for text in no column', () => {
    expect(hit('grinding')).toBe(false);
  });

  it('treats an empty cell as no text', () => {
    const blank = { so_code: null, client_po_line_no: null, item_code: null, item_name: null };
    expect(hit('turning', blank)).toBe(true);
    expect(hit('null', blank)).toBe(false);
  });

  it('finds the internal SO No.', () => {
    expect(hit('SO-4567', {}, 'SO-4567')).toBe(true);
    expect(hit('SO-4567')).toBe(false);
  });
});
