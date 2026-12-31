import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const GRN = {
  grnNo: 'GRN-1',
  clientPoLineNo: '10',
  itemCode: 'ITEM-A',
  itemRevision: null,
  vendorName: 'Vendor',
  receivedQty: 5,
  accepted: 5,
  rejected: 0,
  pending: 0,
  status: 'done',
  qcReportPath: 'p1',
  qcReportName: 'one.pdf',
  reports: [
    { storagePath: 'p1', fileName: 'one.pdf' },
    { storagePath: 'p2', fileName: 'two.pdf' },
  ],
};
const line = (id: string, lineNo: number, partName: string, grnDetail: unknown[]): unknown => ({
  soLineId: id,
  lineNo,
  partName,
  itemCode: partName,
  itemRevision: null,
  clientPoLineNo: '10',
  createdAt: '2026-12-30T05:00:00.000Z',
  createdByName: 'Asha',
  orderQty: 5,
  hasAnyQc: true,
  jcQc: [],
  qcOpsTotal: 0,
  qcOpsPassed: 0,
  grnTotal: 1,
  grnDone: 1,
  tpiCount: 0,
  docCount: 0,
  docUploaded: 0,
  overall: 'passed',
  overallPct: 100,
  grnDetail,
  tpiDetail: [],
  docDetail: [],
});

vi.mock('@/lib/api', () => ({ api: {} }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/use-ui-settings', () => ({
  useTableDensity: () => ({ density: 'comfortable', setDensity: () => undefined }),
}));
vi.mock('@/ui/layout', () => ({
  ListHeader: ({ searchSlot }: { searchSlot: React.ReactNode }) => <div>{searchSlot}</div>,
  PageState: () => null,
}));
vi.mock('@/modules/order-options/components/order-select', () => ({
  OrderSelect: ({ onChange }: { onChange: (o: { id: string; code: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'so', code: 'SO-1' })}>
      Pick SO
    </button>
  ),
}));
vi.mock('@/modules/so-qc-status/api', () => ({
  soQcStatusKeys: { all: ['so-qc-status'] },
  useSoQcStatus: () => ({
    data: {
      so: { code: 'SO-1', internalSoNo: null, status: 'open', soDate: '2026-12-01' },
      lines: [line('a', 1, 'With QC', [GRN]), line('b', 2, 'No detail', [])],
    },
  }),
}));

import { SoStatusView } from './so-status-view';

vi.stubGlobal(
  'ResizeObserver',
  class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
);

const rowOf = (text: string): HTMLElement => {
  const row = screen.getAllByText(text)[0]?.closest('tr');
  if (!row) throw new Error(`No row ${text}`);
  return row;
};

describe('SO Status rows', () => {
  it('a row click opens and closes the details; the Reports button does not', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SoStatusView tabs={null} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('Pick SO'));
    expect(screen.queryByText('GRN-1')).toBeNull();
    fireEvent.click(rowOf('With QC'));
    expect(screen.getByText('GRN-1')).toBeTruthy();
    fireEvent.click(screen.getByText(/Reports \(2\)/));
    expect(screen.getByText('two.pdf')).toBeTruthy();
    expect(screen.getByText('GRN-1')).toBeTruthy();
    fireEvent.click(rowOf('With QC'));
    expect(screen.queryByText('GRN-1')).toBeNull();
  });

  it('a line with no details has nothing to click', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SoStatusView tabs={null} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByText('Pick SO'));
    expect(rowOf('No detail').tabIndex).toBe(-1);
    expect(rowOf('With QC').tabIndex).toBe(0);
  });
});
