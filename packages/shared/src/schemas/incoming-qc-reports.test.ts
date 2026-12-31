import { describe, expect, it } from 'vitest';
import { submitIncomingQcInputSchema } from './incoming-qc';

const base = { acceptedQty: 1, rejectedQty: 1, qcInspectedByName: 'QC' };
const file = (n: string) => ({ storagePath: `c/qc-reports/${n}`, fileName: n });

describe('Incoming QC reports (ADR-372)', () => {
  it('takes none, one or several', () => {
    expect(submitIncomingQcInputSchema.safeParse(base).success).toBe(true);
    const one = { ...base, qcReportPath: 'c/qc-reports/a', qcReportName: 'a' };
    expect(submitIncomingQcInputSchema.safeParse(one).success).toBe(true);
    const two = { ...one, extraReports: [file('b')] };
    expect(submitIncomingQcInputSchema.safeParse(two).success).toBe(true);
  });

  it('refuses the others without a first, and the same file twice', () => {
    expect(
      submitIncomingQcInputSchema.safeParse({ ...base, extraReports: [file('b')] }).success,
    ).toBe(false);
    expect(
      submitIncomingQcInputSchema.safeParse({
        ...base,
        qcReportPath: 'c/qc-reports/b',
        extraReports: [file('b')],
      }).success,
    ).toBe(false);
  });
});
