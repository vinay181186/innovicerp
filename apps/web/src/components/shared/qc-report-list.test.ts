import { QC_ENTRY_REPORTS_PER_SAVE } from '@innovic/shared';
import { describe, expect, it } from 'vitest';
import {
  type QcReportList,
  addReports,
  duplicateKeys,
  hasAttachedReport,
  removeReport,
  reportFields,
  reportsNotReady,
  reportsToStart,
  rowReports,
  updateReport,
} from './qc-report-list';

const pdf = (name: string, body = 'x'): File => new File([body], name);
const pick = (...names: string[]): QcReportList =>
  addReports(
    [],
    names.map((n) => pdf(n)),
  ).list;
const key = (list: QcReportList, i: number): number => list[i]?.key ?? -1;
const attach = (list: QcReportList, i: number, path: string): QcReportList =>
  updateReport(list, key(list, i), { state: 'attached', path });

describe('picking', () => {
  it('names a refused file and keeps the others', () => {
    const { list, errors } = addReports([], [pdf('a.pdf'), pdf('b.exe'), pdf('c.jpg')]);
    expect(list.map((r) => r.file.name)).toEqual(['a.pdf', 'c.jpg']);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('b.exe');
  });
  it('stops at the limit of one save', () => {
    const many = Array.from({ length: QC_ENTRY_REPORTS_PER_SAVE + 1 }, (_, i) => pdf(`${i}.pdf`));
    const { list, errors } = addReports([], many);
    expect(list).toHaveLength(QC_ENTRY_REPORTS_PER_SAVE);
    expect(errors[0]).toContain(`${QC_ENTRY_REPORTS_PER_SAVE}.pdf`);
  });
  it('warns on the same name and size until the user keeps it or removes the other', () => {
    const list = pick('a.pdf', 'a.pdf');
    expect([...duplicateKeys(list)]).toEqual([key(list, 1)]);
    expect(duplicateKeys(updateReport(list, key(list, 1), { kept: true })).size).toBe(0);
    expect(duplicateKeys(removeReport(list, key(list, 0))).size).toBe(0);
    expect(duplicateKeys(addReports(pick('a.pdf'), [pdf('a.pdf', 'xy')]).list).size).toBe(0);
  });
});

describe('uploading', () => {
  it('starts at most three at a time', () => {
    let list = pick('a.pdf', 'b.pdf', 'c.pdf', 'd.pdf');
    expect(reportsToStart(list)).toHaveLength(3);
    for (const r of reportsToStart(list)) list = updateReport(list, r.key, { state: 'uploading' });
    expect(reportsToStart(list)).toHaveLength(0);
    list = attach(list, 0, 'pa');
    expect(reportsToStart(list).map((r) => r.file.name)).toEqual(['d.pdf']);
  });
  it('a file removed while it uploads does not come back', () => {
    const list = pick('a.pdf', 'b.pdf');
    const gone = key(list, 0);
    const after = updateReport(removeReport(list, gone), gone, { state: 'attached', path: 'pa' });
    expect(after.map((r) => r.file.name)).toEqual(['b.pdf']);
    expect(reportFields(after)).toEqual({});
  });
  it('holds Submit while a file uploads or failed', () => {
    const list = attach(pick('a.pdf', 'b.pdf'), 0, 'pa');
    expect(hasAttachedReport(list)).toBe(true);
    expect(reportsNotReady(list)).toContain('still uploading');
    const failed = updateReport(list, key(list, 1), { state: 'failed', error: 'no' });
    expect(reportsNotReady(failed)).toContain('b.pdf');
    expect(reportsNotReady(removeReport(failed, key(failed, 1)))).toBeNull();
    expect(reportsNotReady([])).toBeNull();
  });
  it('waits for an answer when the same file is attached twice', () => {
    let list = attach(attach(pick('a.pdf', 'a.pdf'), 0, 'p1'), 1, 'p2');
    expect(reportsNotReady(list)).toContain('attached twice');
    list = updateReport(list, key(list, 1), { kept: true });
    expect(reportsNotReady(list)).toBeNull();
  });
});

describe('reportFields', () => {
  it('sends the picked order, not the order uploads finish', () => {
    let list = pick('a.pdf', 'b.pdf', 'c.pdf');
    list = attach(attach(attach(list, 2, 'pc'), 1, 'pb'), 0, 'pa');
    expect(reportFields(list)).toEqual({
      qcReportPath: 'pa',
      qcReportName: 'a.pdf',
      extraReports: [
        { storagePath: 'pb', fileName: 'b.pdf' },
        { storagePath: 'pc', fileName: 'c.pdf' },
      ],
    });
  });
  it('removing the first report makes the next one first', () => {
    let list = attach(attach(pick('a.pdf', 'b.pdf'), 0, 'pa'), 1, 'pb');
    list = removeReport(list, key(list, 0));
    expect(reportFields(list)).toEqual({ qcReportPath: 'pb', qcReportName: 'b.pdf' });
  });
  it('sends nothing without a report', () => {
    expect(reportFields([])).toEqual({});
  });
});

describe('rowReports', () => {
  it('falls back to the first report when the row has no list', () => {
    const one = { qcReportPath: 'p', qcReportName: 'n.pdf' };
    expect(rowReports(one)).toEqual([{ storagePath: 'p', fileName: 'n.pdf' }]);
    const reports = [
      { storagePath: 'p', fileName: 'n.pdf' },
      { storagePath: 'q', fileName: 'm.pdf' },
    ];
    expect(rowReports({ ...one, reports })).toEqual(reports);
    expect(rowReports({ reports: [], qcReportPath: null, qcReportName: null })).toEqual([]);
  });
});
