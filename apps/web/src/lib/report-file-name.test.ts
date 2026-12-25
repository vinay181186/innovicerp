import { describe, expect, it } from 'vitest';
import { firstWord, reportFileName, shortRange } from './report-file-name';

const D = '2026-12-25';

describe('file name of a report', () => {
  it('title, what was picked, date; empty parts left out', () => {
    expect(reportFileName('SO Sales Report', ['Current Week'], D)).toBe(
      'SO Sales Report - Current Week - 25-12-2026',
    );
    expect(reportFileName('SO Sales Report', ['', false, undefined, 'No Price'], D)).toBe(
      'SO Sales Report - No Price - 25-12-2026',
    );
  });
  it('drops characters Windows refuses and keeps the date of a long name', () => {
    expect(reportFileName('SO / JWSO Status', ['a:b'], D)).toBe(
      'SO JWSO Status - a b - 25-12-2026',
    );
    expect(reportFileName('R', ['x'.repeat(300)], D)).toBe(`R - ${'x'.repeat(40)} - 25-12-2026`);
  });
  it('customer is its first word, without M/s', () => {
    expect(firstWord('Elecon Engineering Co.Ltd.')).toBe('Elecon');
    expect(firstWord('M/s. Shakti Works')).toBe('Shakti');
    expect(firstWord('A/B, Pumps')).toBe('A');
    expect(firstWord(undefined)).toBe('');
  });
  it('a range is short', () => {
    expect(shortRange('2026-12-27', '2027-01-02')).toBe('27-12 to 02-01');
    expect(shortRange(D, D)).toBe('25-12');
  });
});
