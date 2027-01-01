// ADR-338 — the report sheet's grid, rows and the PDF's text rules.
import { describe, expect, it } from 'vitest';
import {
  type ReportSection,
  type ReportSheet,
  reportGrid,
  reportSheetHtml,
  splitTallLine,
  textEm,
} from './report-sheet';
import { isPlainText, parseColor } from './sheet-pdf-text';

const section = (n: number, text = '1'): ReportSection => ({
  columns: Array.from({ length: n }, (_, i) => ({ label: `Col ${i}`, whole: true })),
  parts: [{ blocks: [{ lines: [[Array.from({ length: n }, () => ({ text }))]] }] }],
});

describe('reportGrid', () => {
  it('fills the whole width at full size when there is room', () => {
    const g = reportGrid(section(5), 279);
    expect(g.spans.reduce((a, b) => a + b, 0)).toBe(400);
    expect(g.pt).toBe(8);
  });
  it('takes smaller type, never narrower numbers, when it is tight', () => {
    const g = reportGrid(section(20, 'IN-PRO-00131'), 279);
    expect(g.spans.reduce((a, b) => a + b, 0)).toBe(400);
    expect(g.pt).toBeLessThan(8);
    expect(g.pt).toBeGreaterThanOrEqual(5.5);
  });
  it('never makes a column narrower than a word of its heading or of its values', () => {
    // JC Operation Qty Status: 25 columns, no room to spare.
    const heads =
      'Sr No|SO No.|SO Date|POL|PRO No.|PRO Qty|JC No.|Item Code|Item Name|JC Qty|Planned End Date|PRO Target Date|Month|Week No.|Operation Sequence|Op No.|Operation|OSP / In-house|Ready|Running|At Vendor|Incoming QC|In-process QC|QC Hold|Total at this Op';
    const columns = heads.split('|').map((label) => ({ label, whole: label.endsWith(' Date') }));
    const text = (label: string): string =>
      label.endsWith('Date') ? '31-12-2026' : label.endsWith(' No.') ? 'IN-JC-26-00167' : '12';
    const lines = [[columns.map((c) => ({ text: text(c.label) }))]];
    const { spans, pt } = reportGrid({ columns, parts: [{ blocks: [{ lines }] }] }, 285);
    expect(pt).toBeGreaterThanOrEqual(5.5);
    expect(spans.reduce((a, b) => a + b, 0)).toBe(400);
    columns.forEach((c, i) => {
      const word = Math.max(...[...c.label.split(' '), text(c.label)].map(textEm)) * 1.07;
      expect(((spans[i] ?? 0) / 400) * 285).toBeGreaterThanOrEqual(word * pt * (25.4 / 72));
    });
  });
});

describe('a report too wide for the smallest type', () => {
  it('takes the shortfall from the widest column, not from a short heading', () => {
    const labels = ['Sr No', ...Array.from({ length: 27 }, () => 'Total')];
    const columns = labels.map((label, i) => ({ label, whole: i > 1 }));
    const line = labels.map((_, i) => ({ text: i === 1 ? 'E2E-ADR371-BGA8C0/A' : '12-12-2026' }));
    line[0] = { text: '1' };
    const g = reportGrid({ columns, parts: [{ blocks: [{ lines: [[line]] }] }] }, 279);
    expect(g.pt).toBe(5.5);
    expect(g.spans.reduce((a, b) => a + b, 0)).toBe(400);
    expect(((g.spans[0] ?? 0) / 400) * 279).toBeGreaterThan(
      textEm('No') * 1.07 * 5.5 * (25.4 / 72),
    );
  });
});

describe('page room', () => {
  it('a landscape page is filled below the paper height, a portrait one is not', () => {
    const r: ReportSheet = {
      title: 'R',
      fileName: 'R',
      filters: [],
      count: '1 line',
      sections: [section(3)],
    };
    document.body.innerHTML = reportSheetHtml(r, null);
    expect(document.querySelector('.sheet')?.getAttribute('data-page-mm')).toBe('192');
    document.body.innerHTML = reportSheetHtml({ ...r, portrait: true }, null);
    expect(document.querySelector('.sheet')?.hasAttribute('data-page-mm')).toBe(false);
  });
});

describe('splitTallLine', () => {
  const rows = Array.from({ length: 5 }, (_, i) => [{ text: 'A' }, { text: `J${i}` }]);
  it('makes one tall box, and repeats it empty after a cut', () => {
    const parts = splitTallLine(rows, new Set([0]), 3);
    expect(parts.map((p) => p.length)).toEqual([3, 2]);
    expect(parts[0]?.map((r) => r[0])).toEqual([{ text: 'A', rows: 3 }, null, null]);
    expect(parts[1]?.[0]?.[0]).toEqual({ text: '', rows: 2 });
  });
});

describe('reportSheetHtml', () => {
  const s: ReportSheet = {
    title: 'R',
    fileName: 'R',
    filters: [{ label: 'Customer', value: 'A & B', main: true }],
    count: '1 line',
    sections: [
      {
        columns: [
          { label: 'Item', group: 'Order' },
          { label: 'Qty', group: 'Order', ctr: true },
          { label: 'JC' },
        ],
        parts: [
          {
            title: 'A & B',
            blocks: [
              {
                heading: { title: 'JW-1', facts: ['Open'] },
                lines: [
                  [
                    [{ text: 'X', rows: 2 }, { text: '5', rows: 2 }, { text: 'J1' }],
                    [null, null, { text: 'J2' }],
                  ],
                ],
              },
            ],
          },
        ],
        total: { label: 'Total', cells: ['', '5', ''] },
      },
    ],
  };
  it('every row fills the grid, tall boxes counted', () => {
    document.body.innerHTML = reportSheetHtml(s, null);
    const carried = [0, 0];
    for (const tr of document.querySelectorAll('tbody tr')) {
      const tds = [...tr.querySelectorAll('td')];
      const width = tds.reduce((n, c) => n + c.colSpan, 0) + (carried.shift() ?? 0);
      expect(width).toBe(400);
      carried.push(tds.filter((c) => c.rowSpan > 1).reduce((n, c) => n + c.colSpan, 0));
      carried.splice(0, carried.length - 1);
    }
    expect(document.querySelector('.main')?.textContent).toBe('A & B');
    expect(document.querySelectorAll('tr.band td')).toHaveLength(2);
  });
  it('a money column is right aligned in its rows and its total, the others are not', () => {
    const one: ReportSection = {
      columns: [{ label: 'Item' }, { label: 'Qty', ctr: true }, { label: 'Price', right: true }],
      parts: [{ blocks: [{ lines: [[[{ text: 'X' }, { text: '5' }, { text: '10.00' }]]] }] }],
      total: { label: 'Total', cells: ['', '5', '10.00'] },
    };
    document.body.innerHTML = reportSheetHtml({ ...s, sections: [one] }, null);
    const texts = (sel: string) => [...document.querySelectorAll(sel)].map((x) => x.textContent);
    expect(texts('td.rgt')).toEqual(['10.00', '10.00']);
    expect(texts('td.ctr')).toEqual(['5', '5']);
  });
  it('a list of document numbers breaks between numbers, never inside one', () => {
    const one = section(1, 'IN-JC-26-00028, IN-JC-26-00029');
    document.body.innerHTML = reportSheetHtml({ ...s, sections: [one] }, null);
    expect([...document.querySelectorAll('span.one')].map((x) => x.textContent)).toEqual([
      'IN-JC-26-00028,',
      'IN-JC-26-00029',
    ]);
  });
  it('a line is kept whole: every row but its last holds on to the next', () => {
    document.body.innerHTML = reportSheetHtml(s, null);
    const rows = [...document.querySelectorAll('tbody tr:not([class])')];
    // The last one too: the Total stays beside it.
    expect(rows.map((r) => r.hasAttribute('data-keep-next'))).toEqual([true, true]);
  });
});

describe('PDF text', () => {
  it('knows the letters the PDF font has', () => {
    expect(isPlainText('Total — SMS · 12–13 “x” é')).toBe(true);
    expect(isPlainText('₹ 500')).toBe(false);
    expect(isPlainText('ગુજરાતી')).toBe(false);
  });
  it('reads colours, and none when nothing is painted', () => {
    expect(parseColor('rgb(30, 77, 179)')).toEqual([30, 77, 179]);
    expect(parseColor('rgba(0, 0, 0, 0)')).toBeNull();
  });
});
