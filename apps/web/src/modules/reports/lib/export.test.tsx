// ADR-361: the print and the Excel of the Reports page hold the screen's columns.
import type { ReportColumn, RunReportResponse } from '@innovic/shared';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/api', () => ({ apiFetch: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/date', async (load) => ({
  ...(await load<typeof import('@/lib/date')>()),
  todayIst: () => '2026-12-26',
}));
const { reportExportName, reportFiltersInWords, reportLook, reportPrintSheet } =
  await import('./export');
const { addLookSheet } = await import('@/ui/data/excel-look');
const { reportSheetHtml } = await import('@/lib/print/report-sheet');

const columns: ReportColumn[] = [
  { key: 'jc_code', label: 'JC No.', type: 'text' },
  { key: 'item_code', label: 'Item Code', type: 'text' },
  { key: 'jc_qty', label: 'JC Qty', type: 'number', sum: false },
  { key: 'at_vendor_qty', label: 'At Vendor', type: 'number', header: 'At\nVend.' },
  { key: 'incoming_qc_qty', label: 'Incoming QC', type: 'number' },
  { key: 'qc_status', label: 'QC Status', type: 'text' },
  { key: 'remarks', label: 'Remarks', type: 'text', longText: 'showHide' },
  { key: 'created_at', label: 'Created On', type: 'datetime' },
  { key: 'due_date', label: 'Due Date', type: 'date' },
];
const data: RunReportResponse = {
  slug: 'x',
  title: 'JC Operation Qty Status',
  columns,
  rows: [
    {
      jc_id: 'id1',
      jc_code: 'IN-JC-26-00010',
      item_code: '554117187000/1',
      jc_qty: 18,
      at_vendor_qty: 4,
      incoming_qc_qty: 14.125,
      qc_status: 'in_progress',
      remarks: 'A long remark that the screen folds away',
      created_at: '2026-12-26T09:05:00Z',
      due_date: '2026-12-31',
    },
    {
      jc_id: 'id2',
      jc_code: 'IN-JC-26-00011',
      item_code: 'B<1>',
      jc_qty: 5,
      at_vendor_qty: 0,
      incoming_qc_qty: null,
      qc_status: null,
      remarks: null,
      created_at: null,
      due_date: '0001-01-01',
    },
  ],
  rowCount: 2,
  totals: { at_vendor_qty: 4, incoming_qc_qty: 14.125 },
  numericKeys: ['jc_qty', 'at_vendor_qty', 'incoming_qc_qty'],
  generatedAt: '2026-12-26T09:30:00Z',
  filters: {},
};
const view = {
  definition: {
    title: 'JC Operation Qty Status',
    filters: [
      { key: 'stage', label: 'Stage', kind: 'enum' as const, options: ['Incoming QC'] },
      { key: 'fromDate', label: 'JC Date From', kind: 'date' as const },
      { key: 'toDate', label: 'JC Date To', kind: 'date' as const },
    ],
    rowLink: { column: 'jc_code', route: '/job-cards/$id', idKey: 'jc_id' },
  },
  columns,
  data,
  filters: {},
  colFilters: {},
  layout: null,
};
const LABELS = ['Sr No', ...columns.map((c) => c.label)];

describe('Reports page exports (ADR-361)', () => {
  it('names the file by its filters', () => {
    expect(reportExportName(view)).toBe('JC Operation Qty Status - 26-12-2026');
    const filters = { stage: 'Incoming QC', fromDate: '2026-12-01', toDate: '2026-12-26' };
    expect(reportExportName({ ...view, filters })).toBe(
      'JC Operation Qty Status - Incoming QC - 01-12 to 26-12 - 26-12-2026',
    );
    expect(reportExportName({ ...view, filters: { fromDate: '2026-12-01' } })).toBe(
      'JC Operation Qty Status - JC Date From 01-12-2026 - 26-12-2026',
    );
  });

  it('says every filter in words, the column filters too', () => {
    expect(
      reportFiltersInWords({
        ...view,
        filters: { stage: 'Incoming QC' },
        colFilters: { at_vendor_qty: '>3' },
      }),
    ).toEqual([
      { label: 'Stage', value: 'Incoming QC' },
      { label: 'Column filter', value: 'At Vendor: >3' },
      { label: 'As on', value: '26-12-2026 03:00 PM' },
    ]);
  });

  it('prints every column in order, with its total and no total for a repeated qty', () => {
    const sheet = reportPrintSheet(view);
    const [section] = sheet.sections;
    expect(section?.columns.map((c) => c.label)).toEqual(LABELS);
    expect(section?.total?.cells).toEqual(['', '', '', '', '4', '14.125', '', '', '', '']);
    const html = reportSheetHtml(sheet, null);
    expect(html).toContain('A long remark that the screen folds away');
    expect(html).toContain('B&lt;1&gt;');
    expect(html).not.toContain('id1');
  });

  it('leaves out Total when nothing adds up', () => {
    const sheet = reportPrintSheet({ ...view, data: { ...data, totals: {} } });
    expect(sheet.sections[0]?.total).toBeUndefined();
  });

  it('writes the same table to Excel: numbers, dates, words and totals', () => {
    const ws = addLookSheet(new ExcelJS.Workbook(), reportLook(view));
    const row = (n: number) => LABELS.map((_l, i) => ws.getCell(n, i + 1).value);
    expect(row(4)).toEqual(LABELS.map((l) => l.toUpperCase()));
    expect(row(5)).toEqual([
      1,
      'IN-JC-26-00010',
      '554117187000/1',
      18,
      4,
      14.125,
      'IN PROGRESS',
      'A long remark that the screen folds away',
      '26-12-2026 02:35 PM',
      new Date('2026-12-31T00:00:00Z'),
    ]);
    expect(row(6).slice(4)).toEqual([0, '—', '—', '—', '—', '01-01-0001']);
    expect(row(7)).toEqual(['Total', '', '', '', 4, 14.125, '', '', '', '']);
  });

  it('keeps a month as its words in Excel, never a date', () => {
    const month: ReportColumn = { key: 'pro_month', label: 'Month', type: 'text' };
    const v = {
      ...view,
      columns: [month],
      data: { ...data, columns: [month], rows: [{ pro_month: 'Dec 2026' }], totals: {} },
    };
    const ws = addLookSheet(new ExcelJS.Workbook(), reportLook(v));
    expect(ws.getCell(5, 2).value).toBe('Dec 2026');
  });

  it('follows Columns ▾ in both files', () => {
    const layout = {
      columns: LABELS.map((_l, i) => ({
        columnKey: i === 0 ? 'rpt_rn' : columns[i - 1]!.key,
        position: i,
        hidden: columns[i - 1]?.key === 'remarks',
        pinned: false,
      })),
    } as unknown as NonNullable<Parameters<typeof reportLook>[0]['layout']>;
    const shown = LABELS.filter((l) => l !== 'Remarks');
    const v = { ...view, layout };
    expect(reportPrintSheet(v).sections[0]?.columns.map((c) => c.label)).toEqual(shown);
    expect(reportLook(v).columns.map((c) => c.label)).toEqual(shown);
  });
});
