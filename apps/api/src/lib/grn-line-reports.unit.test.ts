// ADR-372: which report of an Incoming QC save goes where, without a database. Run via
// `pnpm --filter @innovic/api test:unit`.

import { describe, expect, it } from 'vitest';
import { placeLineReports, reportsOfSave } from './grn-line-reports';

const r = (storagePath: string, fileName = `${storagePath}.pdf`) => ({ storagePath, fileName });

describe('reportsOfSave', () => {
  it('no report, or a blank path → nothing', () => {
    expect(reportsOfSave({})).toEqual([]);
    expect(reportsOfSave({ qcReportPath: '  ', qcReportName: 'x.pdf' })).toEqual([]);
  });

  it('the first report, then the others as picked', () => {
    expect(
      reportsOfSave({
        qcReportPath: 'a',
        qcReportName: 'a.pdf',
        extraReports: [r('c'), r('b')],
      }),
    ).toEqual([r('a'), r('c'), r('b')]);
  });

  it('a missing name is the last part of the path', () => {
    expect(reportsOfSave({ qcReportPath: 'co/qc/a.pdf' })).toEqual([r('co/qc/a.pdf', 'a.pdf')]);
  });
});

describe('placeLineReports', () => {
  it('a line with no report: the first file on the line, the rest as rows', () => {
    expect(placeLineReports([r('a'), r('b'), r('c')], null, [])).toEqual({
      first: r('a'),
      rest: [r('b'), r('c')],
    });
  });

  it('a later part inspection only adds', () => {
    expect(placeLineReports([r('b'), r('c')], 'a', [])).toEqual({
      first: null,
      rest: [r('b'), r('c')],
    });
  });

  it('a file the line already holds is not added again', () => {
    expect(placeLineReports([r('a'), r('b'), r('c'), r('c')], 'a', ['b'])).toEqual({
      first: null,
      rest: [r('c')],
    });
  });

  it('nothing picked → nothing to write', () => {
    expect(placeLineReports([], null, [])).toEqual({ first: null, rest: [] });
    expect(placeLineReports([], 'a', ['b'])).toEqual({ first: null, rest: [] });
  });
});
