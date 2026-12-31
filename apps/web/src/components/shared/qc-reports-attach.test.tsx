import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QcReportsAttach, QcReportsCell } from './qc-reports-attach';
import { useQcReports } from './use-qc-reports';

const uploads = vi.hoisted(
  () => new Map<string, { ok: (path: string) => void; fail: (e: Error) => void }>(),
);
vi.mock('@/lib/storage', () => ({
  uploadFile: (file: File) =>
    new Promise<string>((ok, fail) => uploads.set(file.name, { ok, fail })),
}));
vi.mock('./file-preview-modal', () => ({
  FilePreviewModal: ({ fileName }: { fileName: string }) => <div>preview {fileName}</div>,
  fileNameFromPath: (p: string) => p,
}));

let sent: unknown;
function Form(): React.JSX.Element {
  const reports = useQcReports('co');
  sent = reports.fields;
  return (
    <>
      <QcReportsAttach reports={reports} />
      <p>{reports.notReady ?? 'ready'}</p>
    </>
  );
}
const pick = (...names: string[]): void => {
  fireEvent.change(screen.getByLabelText('Attach QC Report'), {
    target: { files: names.map((n) => new File(['x'], n)) },
  });
};
const started = (n: number): Promise<void> => vi.waitFor(() => expect(uploads.size).toBe(n));

beforeEach(() => uploads.clear());

describe('QcReportsAttach', () => {
  it('uploads several files and sends them in the picked order', async () => {
    render(<Form />);
    pick('a.pdf', 'b.pdf');
    await started(2);
    expect(screen.getByText('Wait: a QC report is still uploading.')).toBeTruthy();
    await act(async () => uploads.get('b.pdf')?.ok('pb'));
    await act(async () => uploads.get('a.pdf')?.ok('pa'));
    expect(screen.getByText('ready')).toBeTruthy();
    expect(sent).toEqual({
      qcReportPath: 'pa',
      qcReportName: 'a.pdf',
      extraReports: [{ storagePath: 'pb', fileName: 'b.pdf' }],
    });
  });

  it('a file removed during its upload stays out, and the next one starts', async () => {
    render(<Form />);
    pick('a.pdf', 'b.pdf', 'c.pdf', 'd.pdf');
    await started(3);
    expect(uploads.has('d.pdf')).toBe(false);
    fireEvent.click(screen.getByLabelText('Remove a.pdf'));
    await started(4);
    await act(async () => uploads.get('a.pdf')?.ok('pa'));
    expect(screen.queryByText('a.pdf')).toBeNull();
    expect(sent).toEqual({});
  });

  it('a failed file holds Submit until Retry works', async () => {
    render(<Form />);
    pick('a.pdf');
    await started(1);
    await act(async () => uploads.get('a.pdf')?.fail(new Error('Line dropped')));
    expect(screen.getByText('Line dropped')).toBeTruthy();
    expect(screen.getByText('a.pdf is not attached. Retry or remove it.')).toBeTruthy();
    uploads.clear();
    fireEvent.click(screen.getByLabelText('Retry a.pdf'));
    await started(1);
    await act(async () => uploads.get('a.pdf')?.ok('pa'));
    expect(sent).toEqual({ qcReportPath: 'pa', qcReportName: 'a.pdf' });
  });
});

describe('QcReportsCell', () => {
  it('names every report in a pop-up and never opens the row', () => {
    const openRow = vi.fn();
    const reports = [
      { storagePath: 'p1', fileName: 'one.pdf' },
      { storagePath: 'p2', fileName: 'two.pdf' },
    ];
    render(
      <div onClick={openRow}>
        <QcReportsCell row={{ reports, qcReportPath: 'p1', qcReportName: 'one.pdf' }} />
      </div>,
    );
    fireEvent.click(screen.getByText(/Reports \(2\)/));
    fireEvent.click(screen.getByText('two.pdf'));
    expect(screen.getByText('preview two.pdf')).toBeTruthy();
    expect(openRow).not.toHaveBeenCalled();
  });
});
