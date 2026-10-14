import { LIVE_TABLES, type LiveChange, type LiveChangesResponse } from '@innovic/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveSink } from '../transport';

// apiFetch is replaced; ApiError is a stand-in with the same shape, since the
// real module validates env at load.
const { apiFetch, FakeApiError } = vi.hoisted(() => {
  class FakeApiError extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  }
  return { apiFetch: vi.fn(), FakeApiError };
});
vi.mock('@/lib/api', () => ({ apiFetch, ApiError: FakeApiError }));

const { pollTransport, POLL_BACKOFF_MAX_MS, POLL_INTERVAL_MS, POLL_REQUEST_TIMEOUT_MS } =
  await import('./poll-transport');

type Answer = LiveChangesResponse | Error;

let visibility: DocumentVisibilityState = 'visible';
let answers: Answer[];
let pending: Array<(v: Answer) => void>;
/** When true, requests hang until `release()` answers the oldest one. */
let manual: boolean;
let sink: LiveSink & {
  changes: ReturnType<typeof vi.fn>;
  connected: ReturnType<typeof vi.fn>;
  disconnected: ReturnType<typeof vi.fn>;
};
let stop: (() => void) | null;

const ok = (
  changes: LiveChange[] = [],
  cursor = 'c-next',
  resync = false,
): LiveChangesResponse => ({
  changes,
  cursor,
  resync,
});

function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Let awaited promises settle without moving the clock. */
const flush = () => vi.advanceTimersByTimeAsync(0);
const urls = (): string[] => apiFetch.mock.calls.map((c) => String(c[0]));

function release(answer: Answer): void {
  const resolve = pending.shift();
  if (!resolve) throw new Error('no request pending');
  resolve(answer);
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  answers = [];
  pending = [];
  manual = false;
  apiFetch.mockReset();
  apiFetch.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        const settle = (a: Answer) => (a instanceof Error ? reject(a) : resolve(a));
        if (manual) pending.push(settle);
        else settle(answers.shift() ?? ok());
      }),
  );
  sink = { changes: vi.fn(), connected: vi.fn(), disconnected: vi.fn() };
  stop = null;
});

afterEach(() => {
  stop?.();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const start = () => {
  stop = pollTransport.start({ companyId: 'co-1', sink });
};

describe('pollTransport', () => {
  it('asks at once, reports connected, and does not fake a change for the first resync', async () => {
    answers.push(ok([], 'c1', true));
    start();
    await flush();
    expect(urls()).toEqual(['/live/changes']);
    expect(apiFetch.mock.calls[0]?.[1]).toMatchObject({ timeoutMs: POLL_REQUEST_TIMEOUT_MS });
    expect(sink.connected).toHaveBeenCalledTimes(1);
    expect(sink.changes).not.toHaveBeenCalled();
  });

  it('polls every interval while visible and carries the server cursor forward', async () => {
    answers.push(ok([], '2026-10-14T10:00:00.1+00:00', true), ok([], 'c2'), ok([], 'c3'));
    start();
    await flush();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS - 1);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(urls()).toEqual([
      '/live/changes',
      `/live/changes?since=${encodeURIComponent('2026-10-14T10:00:00.1+00:00')}`,
      '/live/changes?since=c2',
    ]);
    expect(sink.connected).toHaveBeenCalledTimes(1);
  });

  it('passes valid changes on and drops tables this build does not know', async () => {
    answers.push(ok([], 'c1', true), {
      changes: [
        { table: 'job_cards', id: 'jc-1' },
        { table: 'nope' as LiveChange['table'], id: 'x' },
      ],
      cursor: 'c2',
      resync: false,
    });
    start();
    await flush();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(sink.changes).toHaveBeenCalledWith([{ table: 'job_cards', id: 'jc-1' }]);
  });

  it('a later resync emits every live table with no id', async () => {
    answers.push(ok([], 'c1', true), ok([], 'c2', true));
    start();
    await flush();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(sink.changes).toHaveBeenCalledWith(LIVE_TABLES.map((table) => ({ table, id: null })));
  });

  it('stops while hidden and asks at once on return, with the held cursor', async () => {
    answers.push(ok([], 'c1', true), ok([{ table: 'op_log', id: 'l1' }], 'c2'));
    start();
    await flush();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 10);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    await flush();
    expect(urls()[1]).toBe('/live/changes?since=c1');
    expect(sink.changes).toHaveBeenCalledWith([{ table: 'op_log', id: 'l1' }]);
  });

  it('failure → disconnected with the HTTP status, then backoff 5, 10, 20, 30, 30 s', async () => {
    answers.push(ok([], 'c1', true));
    for (let i = 0; i < 5; i++) answers.push(new FakeApiError(503, 'http_error', 'down'));
    start();
    await flush();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS); // first failure
    expect(sink.disconnected).toHaveBeenCalledWith('http_503', expect.any(FakeApiError));
    const gaps = [5_000, 10_000, 20_000, POLL_BACKOFF_MAX_MS];
    for (const gap of gaps) {
      const before = apiFetch.mock.calls.length;
      await vi.advanceTimersByTimeAsync(gap - 1);
      expect(apiFetch.mock.calls.length).toBe(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(apiFetch.mock.calls.length).toBe(before + 1);
    }
  });

  it('a network failure is reported as `network`; the next success reconnects', async () => {
    answers.push(ok([], 'c1', true), new FakeApiError(0, 'network_error', 'offline'), ok([], 'c2'));
    start();
    await flush();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(sink.disconnected).toHaveBeenCalledWith('network', expect.anything());
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS); // first backoff = 5 s
    expect(sink.connected).toHaveBeenCalledTimes(2);
    // The cursor survives the failure: the gap is asked for, not skipped.
    expect(urls()[2]).toBe('/live/changes?since=c1');
  });

  it('never has two requests in flight', async () => {
    manual = true;
    start();
    await flush();
    expect(apiFetch).toHaveBeenCalledTimes(1);
    // Visibility bounce while the first is pending must not start a second.
    setVisibility('hidden');
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    release(ok([], 'c1', true));
    await flush();
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it('stop aborts the pending request, clears the timer and the listener', async () => {
    manual = true;
    start();
    await flush();
    const signal = (apiFetch.mock.calls[0]?.[1] as { signal: AbortSignal }).signal;
    stop?.();
    stop = null;
    expect(signal.aborted).toBe(true);
    release(new FakeApiError(0, 'network_error', 'aborted'));
    await flush();
    setVisibility('hidden');
    setVisibility('visible');
    await vi.advanceTimersByTimeAsync(POLL_BACKOFF_MAX_MS * 2);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    expect(sink.disconnected).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
