// ADR-230 v2 — the SSE transport against a fake fetch / ReadableStream and fake
// timers: ready → connected, data → changes, drops → disconnected + backoff,
// a stable or `bye` normal end → one quiet redial,
// the silence watchdog, garbage ignored, stop() releases everything.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveSink } from '../transport';
import {
  SSE_RETRY_DELAYS_MS,
  SSE_SILENCE_TIMEOUT_MS,
  SSE_STABLE_AFTER_MS,
  createSseTransport,
  retryDelayMs,
} from './sse-transport';

vi.mock('@/lib/env', () => ({ env: { VITE_API_URL: 'https://api.test' } }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));

const URL_ = 'https://api.test/live/stream';
const READY = 'event: ready\ndata: {}\n\n';
const enc = new TextEncoder();

/** One server response the test drives by hand. */
interface FakeStream {
  push(text: string): void;
  end(): void;
  /** The socket dies mid-stream. */
  fail(): void;
  aborted: boolean;
}

function fakeServer() {
  const streams: FakeStream[] = [];
  const statuses: number[] = []; // queued non-200 answers, consumed first
  const failures: Error[] = []; // queued network errors
  const fetchFn = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const failure = failures.shift();
    if (failure) throw failure;
    const status = statuses.shift();
    if (status !== undefined) return new Response('no', { status });
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        ctrl = c;
      },
    });
    const s: FakeStream = {
      aborted: false,
      push: (text) => ctrl.enqueue(enc.encode(text)),
      end: () => ctrl.close(),
      fail: () => ctrl.error(new TypeError('network error')),
    };
    init?.signal?.addEventListener('abort', () => {
      s.aborted = true;
      try {
        ctrl.error(new DOMException('aborted', 'AbortError'));
      } catch {
        // already closed
      }
    });
    streams.push(s);
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  });
  return { fetchFn, streams, statuses, failures, last: () => streams[streams.length - 1]! };
}

function fakeSink() {
  return {
    changes: vi.fn<LiveSink['changes']>(),
    connected: vi.fn<LiveSink['connected']>(),
    resync: vi.fn<LiveSink['resync']>(),
    disconnected: vi.fn<LiveSink['disconnected']>(),
  };
}

let tokenN = 0;
function setup() {
  const server = fakeServer();
  const sink = fakeSink();
  const getAccessToken = vi.fn(async () => `tok-${++tokenN}`);
  const transport = createSseTransport({
    url: () => URL_,
    getAccessToken,
    fetch: server.fetchFn as unknown as typeof fetch,
    random: () => 0, // no jitter: delays are exact
  });
  const stop = transport.start({ companyId: 'c1', sink });
  return { server, sink, stop, getAccessToken };
}

const BYE = 'event: bye\ndata: {}\n\n';
const PING = ': ping\n\n';
const PING_EVERY_MS = 20_000;

const flush = () => vi.advanceTimersByTimeAsync(0);

/** Keep the current stream up (pinged, so the watchdog stays quiet) until it
 *  counts as stable. */
async function stayUp(server: ReturnType<typeof fakeServer>): Promise<void> {
  for (let t = 0; t < SSE_STABLE_AFTER_MS; t += PING_EVERY_MS) {
    server.last().push(PING);
    await vi.advanceTimersByTimeAsync(PING_EVERY_MS);
  }
}
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  tokenN = 0;
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  warn.mockRestore();
});

describe('sse transport (ADR-230 v2)', () => {
  it('sends the token, reports connected on ready and passes changes on', async () => {
    const { server, sink, stop } = setup();
    await flush();
    expect(server.fetchFn).toHaveBeenCalledOnce();
    const [url, init] = server.fetchFn.mock.calls[0]!;
    expect(url).toBe(URL_);
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');

    server.last().push(READY);
    await flush();
    expect(sink.connected).toHaveBeenCalledOnce();

    server
      .last()
      .push('data: {"changes":[{"table":"jc_ops","id":"op-1"},{"table":"op_log","id":null}]}\n\n');
    await flush();
    expect(sink.changes).toHaveBeenCalledWith([
      { table: 'jc_ops', id: 'op-1' },
      { table: 'op_log', id: null },
    ]);
    stop();
  });

  it('ignores malformed messages and warns once', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    server.last().push('data: not json\n\n');
    server.last().push('data: {"nope":1}\n\n');
    server
      .last()
      .push(
        'data: {"changes":[{"table":"users","id":"x"},{"table":"jc_ops","id":7},{"table":"jc_ops","id":"ok"}]}\n\n',
      );
    server.last().push(': ping\n\n');
    await flush();
    expect(sink.changes).toHaveBeenCalledOnce();
    expect(sink.changes).toHaveBeenCalledWith([{ table: 'jc_ops', id: 'ok' }]);
    expect(warn).toHaveBeenCalledOnce();
    expect(sink.disconnected).not.toHaveBeenCalled();
    stop();
  });

  it('a dropped stream reports stream_closed and redials after 1 s with a fresh token', async () => {
    const { server, sink, stop, getAccessToken } = setup();
    await flush();
    server.last().push(READY);
    await flush();
    server.last().end();
    await flush();
    expect(sink.disconnected).toHaveBeenCalledWith('stream_closed', undefined);

    await vi.advanceTimersByTimeAsync(SSE_RETRY_DELAYS_MS[0] - 1);
    expect(server.fetchFn).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(server.fetchFn).toHaveBeenCalledTimes(2);
    expect(getAccessToken).toHaveBeenCalledTimes(2);
    const init = server.fetchFn.mock.calls[1]![1];
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-2');

    server.last().push(READY);
    await flush();
    expect(sink.connected).toHaveBeenCalledTimes(2);
    stop();
  });

  it('backs off 1 s, 2 s, 5 s, 10 s, 30 s, 30 s on repeated failures', async () => {
    const { server, sink, stop } = setup();
    server.statuses.push(503, 401, 503, 503, 503, 503, 503);
    await flush();
    expect(sink.disconnected).toHaveBeenLastCalledWith('http_503', undefined);
    const expected = [1_000, 2_000, 5_000, 10_000, 30_000, 30_000];
    for (const [i, delay] of expected.entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(server.fetchFn).toHaveBeenCalledTimes(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(server.fetchFn).toHaveBeenCalledTimes(i + 2);
    }
    // the 401 was just another reconnect
    expect(sink.disconnected.mock.calls.map((c) => c[0])).toContain('http_401');
    stop();
  });

  it('a network error reports network with the error', async () => {
    const { server, sink, stop } = setup();
    const boom = new TypeError('Failed to fetch');
    server.failures.push(boom);
    await flush();
    expect(sink.disconnected).toHaveBeenCalledWith('network', boom);
    stop();
  });

  it('resets the backoff only after a connection that stayed up', async () => {
    const { server, sink, stop } = setup();
    server.statuses.push(503, 503);
    await flush(); // fail → wait 1 s
    await vi.advanceTimersByTimeAsync(1_000); // fail → wait 2 s
    await vi.advanceTimersByTimeAsync(2_000); // connects
    server.last().push(READY);
    await flush();
    // Up for a short while only: the next wait keeps climbing (5 s).
    server.last().end();
    await flush();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(server.fetchFn).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.fetchFn).toHaveBeenCalledTimes(4);
    // Up long enough, then cut by a network error (reported): back to 1 s.
    server.last().push(READY);
    await stayUp(server);
    server.last().fail();
    await flush();
    expect(sink.disconnected).toHaveBeenLastCalledWith('network', expect.any(TypeError));
    await vi.advanceTimersByTimeAsync(SSE_RETRY_DELAYS_MS[0] - 1);
    expect(server.fetchFn).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.fetchFn).toHaveBeenCalledTimes(5);
    stop();
  });

  it('a stable stream that ends normally redials at once and reports nothing', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    await stayUp(server);
    server.last().end(); // Railway's duration cap
    await flush();
    expect(server.fetchFn).toHaveBeenCalledTimes(2); // no backoff wait
    expect(sink.disconnected).not.toHaveBeenCalled();

    server.last().push(READY);
    await flush();
    expect(sink.connected).toHaveBeenCalledOnce(); // the quiet ready is not a reconnect
    expect(sink.resync).not.toHaveBeenCalled();

    // The quiet stream in turn stays up and is cut: quiet again.
    await stayUp(server);
    server.last().end();
    await flush();
    expect(server.fetchFn).toHaveBeenCalledTimes(3);
    expect(sink.disconnected).not.toHaveBeenCalled();
    stop();
  });

  it('a failed quiet redial reports the drop and backs off from 1 s', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    await stayUp(server);
    server.statuses.push(503);
    server.last().end();
    await flush();
    expect(server.fetchFn).toHaveBeenCalledTimes(2);
    expect(sink.disconnected).toHaveBeenCalledOnce();
    expect(sink.disconnected).toHaveBeenCalledWith('http_503', undefined);
    await vi.advanceTimersByTimeAsync(SSE_RETRY_DELAYS_MS[0] - 1);
    expect(server.fetchFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.fetchFn).toHaveBeenCalledTimes(3);
    stop();
  });

  it('a quiet redial that never reaches ready is reported when the watchdog fires', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    await stayUp(server);
    server.last().end();
    await flush();
    expect(server.fetchFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(SSE_SILENCE_TIMEOUT_MS - 1);
    expect(sink.disconnected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(sink.disconnected).toHaveBeenCalledWith('heartbeat_timeout', undefined);
    stop();
  });

  it('a young stream that ends without bye is still reported', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    await vi.advanceTimersByTimeAsync(SSE_STABLE_AFTER_MS - 1);
    server.last().end();
    await flush();
    expect(sink.disconnected).toHaveBeenCalledWith('stream_closed', undefined);
    expect(server.fetchFn).toHaveBeenCalledOnce(); // waits out the backoff
    stop();
  });

  it('bye (a deploy) redials a young stream quietly — once in a row', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    await flush();
    server.last().push(BYE);
    server.last().end();
    await flush();
    expect(server.fetchFn).toHaveBeenCalledTimes(2);
    expect(sink.disconnected).not.toHaveBeenCalled();

    // The quiet stream says bye again at once: no third quiet redial.
    server.last().push(READY);
    server.last().push(BYE);
    server.last().end();
    await flush();
    expect(sink.disconnected).toHaveBeenCalledWith('stream_closed', undefined);
    expect(server.fetchFn).toHaveBeenCalledTimes(2);
    expect(sink.connected).toHaveBeenCalledOnce();
    stop();
  });

  it('the watchdog cuts a silent connection; pings keep it alive', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    await flush();
    await vi.advanceTimersByTimeAsync(SSE_SILENCE_TIMEOUT_MS - 10_000);
    server.last().push(': ping\n\n');
    await flush();
    await vi.advanceTimersByTimeAsync(SSE_SILENCE_TIMEOUT_MS - 1);
    expect(sink.disconnected).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(server.streams[0]!.aborted).toBe(true);
    expect(sink.disconnected).toHaveBeenCalledWith('heartbeat_timeout', undefined);
    stop();
  });

  it('stop() aborts the stream, clears every timer and goes quiet', async () => {
    const { server, sink, stop } = setup();
    await flush();
    server.last().push(READY);
    await flush();
    stop();
    await flush();
    expect(server.streams[0]!.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(5 * SSE_SILENCE_TIMEOUT_MS);
    expect(server.fetchFn).toHaveBeenCalledOnce();
    expect(sink.disconnected).not.toHaveBeenCalled();
  });

  it('stop() during a backoff wait cancels the redial', async () => {
    const { server, stop } = setup();
    server.statuses.push(503);
    await flush();
    stop();
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.fetchFn).toHaveBeenCalledOnce();
  });
});

describe('retryDelayMs', () => {
  it('adds up to 20 % jitter and caps at the last step', () => {
    expect(retryDelayMs(0, () => 0)).toBe(1_000);
    expect(retryDelayMs(0, () => 0.999)).toBe(1_200);
    expect(retryDelayMs(99, () => 0)).toBe(30_000);
  });
});
