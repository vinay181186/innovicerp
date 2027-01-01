import type { IncomingQcPendingRow } from '@innovic/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const uploads = vi.hoisted(
  () => new Map<string, { ok: (path: string) => void; fail: (e: Error) => void }>(),
);
const save = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: {}, newRequestKey: () => 'key' }));
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/storage', () => ({
  uploadFile: (file: File) =>
    new Promise<string>((ok, fail) => uploads.set(file.name, { ok, fail })),
}));
vi.mock('@/lib/session', () => ({
  useSession: () => ({ data: { companyId: 'co', fullName: 'Asha Shah', email: 'a@b.c' } }),
}));
vi.mock('@/lib/access-control', () => ({
  useMyAccess: () => ({ data: {} }),
  effectiveFormPerms: () => ({ entry: true }),
}));
vi.mock('@/modules/qc-users/api', () => ({
  useQcUserOptions: () => ({ data: { options: [] }, isFetching: false }),
}));
vi.mock('../api', () => ({
  useSubmitIncomingQc: () => ({ mutateAsync: save, isPending: false }),
}));
vi.mock('@/ui/feedback', async (original) => ({
  ...(await original<typeof import('@/ui/feedback')>()),
  useToast: () => ({ ok: vi.fn(), error: vi.fn() }),
}));

import { IncomingQcInspectForm } from './incoming-qc-inspect-form';

const LINE = { grnLineId: 'line-1', pendingQty: 10, qcHolds: [], jcCode: 'JC-1' };

const onDirty = vi.fn();
function open(line: object = LINE): void {
  render(
    <IncomingQcInspectForm
      o={line as unknown as IncomingQcPendingRow}
      onCancel={vi.fn()}
      onDone={vi.fn()}
      onDirtyChange={onDirty}
    />,
  );
}
const pick = (...names: string[]): void => {
  fireEvent.change(screen.getByLabelText('Attach QC Report'), {
    target: { files: names.map((n) => new File(['x'], n)) },
  });
};
const started = (n: number): Promise<void> => vi.waitFor(() => expect(uploads.size).toBe(n));
const type = (index: number, value: string): void => {
  const box = screen.getAllByRole('spinbutton')[index];
  if (!box) throw new Error(`No qty box ${index}`);
  fireEvent.change(box, { target: { value } });
};
const submitButton = (): HTMLButtonElement =>
  screen.getByRole<HTMLButtonElement>('button', { name: 'Submit Inspection' });
const submit = (): Promise<void> =>
  act(async () => {
    fireEvent.click(submitButton());
  });

beforeEach(() => {
  uploads.clear();
  onDirty.mockClear();
  save.mockReset().mockResolvedValue({ ok: true, grnId: 'grn-1', raisedNc: null });
});

describe('the note on a line with no Job Card', () => {
  it('says stock does not change when our own pieces came back', () => {
    open({ ...LINE, jcCode: null, stockUnchanged: true });
    expect(screen.getByRole('note').textContent).toMatch(/^No stock change/);
  });

  it('keeps the stock warning on any other line', () => {
    open({ ...LINE, jcCode: null });
    expect(screen.getByRole('note').textContent).toMatch(/^Stock only/);
  });
});

describe('Incoming QC reports (ADR-372)', () => {
  it('waits for the uploads, sends every report, then empties the list', async () => {
    open();
    type(0, '4');
    pick('a.pdf', 'b.pdf');
    await started(2);
    expect(onDirty).toHaveBeenLastCalledWith(true);
    expect(submitButton().disabled).toBe(true);
    expect(submitButton().title).toBe('Wait: a QC report is still uploading.');
    await act(async () => uploads.get('b.pdf')?.ok('pb'));
    await act(async () => uploads.get('a.pdf')?.ok('pa'));
    expect(submitButton().disabled).toBe(false);
    await submit();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0]).toMatchObject({
      grnLineId: 'line-1',
      input: {
        acceptedQty: 4,
        rejectedQty: 0,
        qcReportPath: 'pa',
        qcReportName: 'a.pdf',
        extraReports: [{ storagePath: 'pb', fileName: 'b.pdf' }],
      },
    });
    expect(screen.queryByText('a.pdf')).toBeNull();
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  it('saves without a report', async () => {
    open();
    type(0, '4');
    await submit();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].input).not.toHaveProperty('qcReportPath');
  });

  it('refuses a report on a save that only holds pieces', async () => {
    open();
    type(2, '1');
    fireEvent.change(screen.getByLabelText(/Hold Reason/), { target: { value: 'Certificate' } });
    pick('a.pdf');
    await started(1);
    await act(async () => uploads.get('a.pdf')?.ok('pa'));
    await submit();
    expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('saved only with Accepted or Deviated');
  });
});
