// ADR-371 — which report of a QC entry is current, without a database. Run via
// `pnpm --filter @innovic/api test:unit`.

import { describe, expect, it } from 'vitest';
import {
  currentEntryReportsSql,
  type EntryReportVersion,
  entryReportDocType,
  newReportSlotIds,
  orderEntryReports,
  toEntryReports,
} from './qc-entry-reports';

const v = (
  docId: string | null,
  slotId: string | null,
  savedAt: string,
  slotAt: string | null = null,
): EntryReportVersion => ({ docId, slotId, savedAt, slotAt });
const order = (files: EntryReportVersion[]) =>
  orderEntryReports(files).map((o) => [o.file.docId ?? 'entry', o.current]);

describe('orderEntryReports', () => {
  it('no file → nothing', () => {
    expect(orderEntryReports([])).toEqual([]);
  });

  it('keeps the place of a report whose first file was deleted', () => {
    // Slot a began on day 1; only its later version (day 9) is left.
    expect(order([v('b', 'b', '2', '2'), v('a2', 'a', '9', '1'), v(null, null, '1')])).toEqual([
      ['entry', true],
      ['a2', true],
      ['b', true],
    ]);
  });

  it('gives the same answer whatever order the rows arrive in', () => {
    const files = [
      v(null, null, '1'),
      v('m', null, '3'),
      v('a', 'a', '1', '1'),
      v('a2', 'a', '4', '1'),
      v('b', 'b', '1', '1'),
    ];
    const want = [
      ['m', true],
      ['entry', false],
      ['a2', true],
      ['a', false],
      ['b', true],
    ];
    expect(order(files)).toEqual(want);
    expect(order([...files].reverse())).toEqual(want);
  });

  it('exactly one current file per report', () => {
    const out = orderEntryReports([v('a', 'a', '1', '1'), v('a2', 'a', '1', '1')]);
    expect(out.filter((o) => o.current)).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('slot ids come out unique and ascending, so files of one save keep the order picked', () => {
    const ids = newReportSlotIds(49);
    expect(new Set(ids).size).toBe(49);
    expect([...ids].sort()).toEqual(ids);
  });

  it('file type of an entry with no report type', () => {
    expect(entryReportDocType(true)).toBe('TPI Report');
    expect(entryReportDocType(false)).toBe('Inspection Report');
  });

  it('reads the SQL array; anything else is no report', () => {
    expect(toEntryReports([{ storagePath: 'c1/a.pdf', fileName: 'a.pdf' }])).toEqual([
      { storagePath: 'c1/a.pdf', fileName: 'a.pdf' },
    ]);
    expect(toEntryReports(null)).toEqual([]);
  });

  it('refuses an alias that is not one', () => {
    expect(() => currentEntryReportsSql('ol; drop')).toThrow();
  });
});
