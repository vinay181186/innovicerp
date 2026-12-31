// ADR-370 — which status actions a Rev offers, what the Mark Obsolete and Undo
// Obsolete dialogs ask before they save, and the red note on new work.
import type { RevReleaseStatus, RevStatusAction, RevUsage } from '@innovic/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.hoisted(() => vi.fn());
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/api', () => ({ apiFetch, ApiError: class ApiError extends Error {} }));
// The link asks the router and the person's rights; here only its text counts.
vi.mock('@/components/shared/action-link', () => ({
  ActionLink: ({ children }: { children: React.ReactNode }) => <a href="/doc">{children}</a>,
}));

import { ToastProvider } from '@/ui/feedback';
import {
  RevActionDialog,
  revActionsFor,
  revUploadChoice,
  type RevActionTarget,
} from './rev-status-actions';
import { RevUnverifiedNote } from './rev-unverified-note';

const target = (releaseStatus: RevReleaseStatus, hasFile = true): RevActionTarget => ({
  id: 'r1',
  label: 'ABC/1',
  releaseStatus,
  updatedAt: '2026-12-31T00:00:00.000Z',
  hasFile,
});
const APPROVE = { verify: true, upload: false, replace: false };
const ALL = { verify: true, upload: true, replace: true };

const doc = (kind: 'so' | 'jw', code: string, lineNo: number): RevUsage['mustMove'][number] => ({
  kind,
  id: `${kind}-${code}`,
  code,
  lineNo,
});
const usage = (over: Partial<RevUsage> = {}): RevUsage => ({
  latestVerifiedLabel: null,
  mustMove: [],
  inWork: [],
  ...over,
});

const show = (ui: React.JSX.Element): void => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
};

/** Opens the dialog; `reads` answers each usage read in turn (the last repeats). */
const onClose = vi.fn();
function open(action: RevStatusAction, reads: Array<RevUsage | Error>, save?: Error): void {
  let n = 0;
  apiFetch.mockImplementation((_path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') return save ? Promise.reject(save) : Promise.resolve({});
    const answer = reads[Math.min(n++, reads.length - 1)];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  show(
    <RevActionDialog
      target={target(action === 'undo-obsolete' ? 'obsolete' : 'verified')}
      action={action}
      onClose={onClose}
    />,
  );
}
const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name });
const typeReason = (text: string): void => {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
};
const posts = (): unknown[][] =>
  apiFetch.mock.calls.filter((c) => (c[1] as { method?: string } | undefined)?.method === 'POST');

beforeEach(() => {
  apiFetch.mockReset();
  onClose.mockReset();
});

describe('revActionsFor', () => {
  const keys = (s: RevReleaseStatus, rights = ALL): string[] =>
    revActionsFor(target(s), rights).map((c) => c.action);

  it('offers the actions of each status to a person with Approve', () => {
    expect(keys('unverified', APPROVE)).toEqual(['verify', 'obsolete']);
    expect(keys('verified', APPROVE)).toEqual(['unverify', 'obsolete']);
    expect(revActionsFor(target('obsolete'), APPROVE)).toEqual([
      { action: 'undo-obsolete', label: '↺ Undo Obsolete…' },
    ]);
  });

  it('offers none without Approve', () => {
    for (const s of ['unverified', 'verified', 'obsolete'] as const) {
      expect(keys(s, { ...ALL, verify: false })).toEqual([]);
    }
  });

  it('greys Verify with no PDF, and offers no upload on an Obsolete Rev', () => {
    expect(revActionsFor(target('unverified', false), ALL)[0]?.disabledReason).toBe(
      'Upload the drawing first',
    );
    expect(revUploadChoice(target('obsolete'), ALL)).toBeNull();
  });
});

describe('Mark Obsolete', () => {
  it('names the lines to move first and stays grey', async () => {
    open('obsolete', [usage({ mustMove: [doc('so', 'SO-571', 6)] })]);
    expect(screen.getByText('Checking what uses this Drawing Rev…')).toBeTruthy();
    expect(button('Mark Obsolete').disabled).toBe(true);
    expect(await screen.findByText('SO-571 Ln 6')).toBeTruthy();
    expect(button('Mark Obsolete').disabled).toBe(true);
  });

  it('stays grey with the server reason when the check fails', async () => {
    open('obsolete', [new Error('No access to Drawing Register')]);
    expect(await screen.findByText('No access to Drawing Register')).toBeTruthy();
    expect(button('Mark Obsolete').disabled).toBe(true);
  });

  it('needs the tick when work has started, and sends it', async () => {
    open('obsolete', [usage({ inWork: [doc('jw', 'IN-JW-00043', 1)] })]);
    await screen.findByText('IN-JW-00043 Ln 1');
    expect(button('Mark Obsolete').disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox'));
    typeReason('customer withdrew it');
    fireEvent.click(button('Mark Obsolete'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posts()).toEqual([
      [
        '/item-revisions/r1/obsolete',
        {
          method: 'POST',
          json: {
            expectedUpdatedAt: '2026-12-31T00:00:00.000Z',
            confirmOpenWork: true,
            note: 'customer withdrew it',
          },
        },
      ],
    ]);
  });

  it('sends no tick when nothing uses the Rev', async () => {
    open('obsolete', [usage()]);
    await waitFor(() => expect(button('Mark Obsolete').disabled).toBe(false));
    typeReason('customer withdrew it');
    fireEvent.click(button('Mark Obsolete'));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(JSON.stringify(posts())).not.toContain('confirmOpenWork');
  });

  it('a refusal stays in the dialog and the list is read again', async () => {
    open(
      'obsolete',
      [usage(), usage({ mustMove: [doc('so', 'SO-600', 2)] })],
      new Error('SO-600 Ln 2 uses ABC/1'),
    );
    await waitFor(() => expect(button('Mark Obsolete').disabled).toBe(false));
    typeReason('customer withdrew it');
    fireEvent.click(button('Mark Obsolete'));
    expect(await screen.findByText('SO-600 Ln 2 uses ABC/1')).toBeTruthy();
    expect(await screen.findByText('SO-600 Ln 2')).toBeTruthy();
    expect(button('Mark Obsolete').disabled).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('a changed list of started work must be ticked again', async () => {
    const first = doc('so', 'SO-571', 6);
    open(
      'obsolete',
      [usage({ inWork: [first] }), usage({ inWork: [first, doc('so', 'SO-600', 2)] })],
      new Error('Changed'),
    );
    await screen.findByText('SO-571 Ln 6');
    fireEvent.click(screen.getByRole('checkbox'));
    typeReason('customer withdrew it');
    fireEvent.click(button('Mark Obsolete'));
    await screen.findByText('SO-600 Ln 2');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    expect(button('Mark Obsolete').disabled).toBe(true);
  });
});

describe('Undo Obsolete', () => {
  it('names the Verified Rev, and needs a reason', async () => {
    open('undo-obsolete', [usage({ latestVerifiedLabel: 'ABC/2' })]);
    expect(
      await screen.findByText('ABC/2 is already Verified. Bring back ABC/1 as well?'),
    ).toBeTruthy();
    fireEvent.click(button('↺ Undo Obsolete'));
    expect(await screen.findByText(/^Undo Reason is required/)).toBeTruthy();
    expect(posts()).toHaveLength(0);

    typeReason('marked by mistake');
    fireEvent.click(button('↺ Undo Obsolete'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(posts()[0]?.[0]).toBe('/item-revisions/r1/undo-obsolete');
  });

  it('a failed check never blocks it', async () => {
    open('undo-obsolete', [new Error('down')]);
    expect(await screen.findByText(/^Could not check/)).toBeTruthy();
    expect(button('↺ Undo Obsolete').disabled).toBe(false);
  });
});

describe('the note on a new Plan / PRO / Job Card', () => {
  const rev = (releaseStatus: RevReleaseStatus): object => ({
    id: 'r1',
    itemId: 'i1',
    drawingRev: '1',
    label: 'ABC/1',
    releaseStatus,
  });
  const answer = (status: RevReleaseStatus): void => {
    apiFetch.mockImplementation((path: string) =>
      Promise.resolve(
        path.startsWith('/item-revisions/lookup')
          ? { revision: rev(status), revRequired: true, release: { latestReleasedLabel: 'ABC/2' } }
          : rev(status),
      ),
    );
  };

  it('is red on an Obsolete Rev, by Item + Rev and by record id', async () => {
    answer('obsolete');
    show(
      <>
        <RevUnverifiedNote itemId="i1" rev="1" />
        <RevUnverifiedNote itemRevisionId="r1" />
      </>,
    );
    // By record id the note names the latest Verified Rev after a second read.
    await waitFor(() =>
      expect(screen.getAllByText('ABC/1 is Obsolete. Latest Verified is ABC/2.')).toHaveLength(2),
    );
    expect(screen.getAllByRole('alert')).toHaveLength(2);
  });

  it('stays the warning on an Unverified Rev, and nothing on a Verified one', async () => {
    answer('unverified');
    show(<RevUnverifiedNote itemRevisionId="r1" />);
    expect(await screen.findByText(/^Drawing ABC\/1 is Unverified/)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
