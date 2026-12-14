// ADR-230 v2 — GET /live/stream over a real socket (app.listen on port 0 +
// fetch): CORS headers survive the hijack, `ready` first, a published change
// as `data:`, pings, cleanup on disconnect, per-user cap, auth required; a
// client gone before the handler runs leaks nothing; `ready` waits for the
// bus SUBSCRIBE and a failed one ends the stream; shutdown says `bye`.

import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../lib/errors';
import { liveWritesPlugin } from '../../plugins/live-writes';
import { type LiveBus, LiveHub } from './hub';
import { liveUpdatesRoutes } from './routes';

const A = '00000000-0000-0000-0000-00000000000a';
const ORIGIN = 'https://erp.example.test';
const PING_MS = 40;
const WAIT_STEP_MS = 10;
const WAIT_LIMIT_MS = 2_000;
const ABORT_AFTER_MS = 30;
const SETTLE_MS = 100;

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, WAIT_STEP_MS));
  }
}

/** A bus whose SUBSCRIBE the test acknowledges or fails by hand. */
function heldBus() {
  const pending: { ack: () => void; fail: (err: Error) => void }[] = [];
  const bus: LiveBus = {
    publish: async () => undefined,
    subscribe: () =>
      new Promise<void>((resolve, reject) => {
        pending.push({ ack: resolve, fail: reject });
      }),
    unsubscribe: async () => undefined,
    onMessage: () => undefined,
    close: async () => undefined,
  };
  return { bus, pending };
}

/** A Pino-shaped logger whose error() the test can see. */
function spyLogger() {
  const logger = {
    level: 'info',
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
    trace: vi.fn(),
    silent: vi.fn(),
    child: () => logger,
  };
  return logger;
}

interface StartOptions {
  maxPerUser?: number;
  // Node's fetch (undici) opens a spare pooled socket right after an aborted
  // stream; a default close() then waits on it for undici's keep-alive (~4 s).
  // That socket is the test client's, not the stream's — the shutdown test
  // below runs with the default to prove close() is not held by a stream.
  forceCloseConnections?: boolean;
  bus?: LiveBus;
  logger?: ReturnType<typeof spyLogger>;
}

async function start({
  maxPerUser = 3,
  forceCloseConnections = true,
  bus,
  logger,
}: StartOptions = {}): Promise<{ base: string; hub: LiveHub; app: FastifyInstance }> {
  const instance = Fastify({
    forceCloseConnections,
    ...(logger ? { loggerInstance: logger as unknown as FastifyBaseLogger } : {}),
  });
  await instance.register(helmet);
  await instance.register(cors, { origin: [ORIGIN], credentials: true });
  instance.addHook('onRequest', async (req) => {
    // Stand-in for a slow token check: hold the request until the client gave up.
    if (req.headers['x-slow-auth'] === '1') await waitFor(() => req.raw.destroyed);
    if (req.headers.authorization !== 'Bearer good') return;
    req.user = { id: 'u1', email: 'u1@t', companyId: A, role: 'admin', isActive: true };
  });
  instance.setErrorHandler((err, _req, reply) => {
    const status = err instanceof AppError ? err.statusCode : 500;
    void reply.code(status).send({ error: err instanceof AppError ? err.code : 'internal' });
  });
  const hub = new LiveHub(bus ?? null, { info: vi.fn(), warn: vi.fn() });
  await instance.register(liveWritesPlugin, {
    hub,
    streams: { maxPerUser, pingIntervalMs: PING_MS },
  });
  await instance.register(liveUpdatesRoutes);
  const address = await instance.listen({ port: 0, host: '127.0.0.1' });
  app = instance;
  return { base: address, hub, app: instance };
}

/** Reads a stream into a growing string. */
function collect(body: ReadableStream<Uint8Array>): { text: () => string; done: Promise<void> } {
  let text = '';
  const decoder = new TextDecoder();
  const reader = body.getReader();
  const done = (async () => {
    try {
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) return;
        text += decoder.decode(value, { stream: true });
      }
    } catch {
      // aborted by the test
    }
  })();
  return { text: () => text, done };
}

const open = (
  base: string,
  signal: AbortSignal,
  token = 'good',
  extra: Record<string, string> = {},
) =>
  fetch(`${base}/live/stream`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN, ...extra },
    signal,
  });

describe('GET /live/stream', () => {
  it('keeps CORS headers, sends ready, data and pings, and cleans up on disconnect', async () => {
    const { base, hub, app: a } = await start();
    const ac = new AbortController();
    const res = await open(base, ac.signal);

    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    expect(res.headers.get('access-control-allow-credentials')).toBe('true');
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');

    const stream = collect(res.body!);
    await waitFor(() => stream.text().includes('event: ready\n'));
    expect(stream.text().startsWith('event: ready\ndata: {}\n\n')).toBe(true);
    expect(hub.listenerCount(A)).toBe(1);

    hub.publish(A, [{ table: 'jc_ops', id: 'op-1' }]);
    await waitFor(() => stream.text().includes('data: {"changes"'));
    expect(stream.text()).toContain('data: {"changes":[{"table":"jc_ops","id":"op-1"}]}\n\n');

    await waitFor(() => stream.text().includes(': ping\n\n'));

    ac.abort();
    await stream.done;
    await waitFor(() => hub.listenerCount(A) === 0 && a.liveStreams.countFor('u1') === 0);
  });

  it('refuses without a valid token', async () => {
    const { base } = await start();
    const res = await open(base, new AbortController().signal, 'bad');
    expect(res.status).toBe(401);
  });

  it('caps open streams per user with a 429 and frees the slot on close', async () => {
    const { base, app: a } = await start({ maxPerUser: 1 });
    const first = new AbortController();
    const res1 = await open(base, first.signal);
    const s1 = collect(res1.body!);
    await waitFor(() => s1.text().includes('event: ready'));

    const res2 = await open(base, new AbortController().signal);
    expect(res2.status).toBe(429);
    expect(await res2.json()).toEqual({ error: 'too_many_live_streams' });

    first.abort();
    await s1.done;
    await waitFor(() => a.liveStreams.countFor('u1') === 0);

    const again = new AbortController();
    const res3 = await open(base, again.signal);
    expect(res3.status).toBe(200);
    again.abort();
  });

  it('server shutdown ends open streams with a bye instead of hanging close()', async () => {
    const { base, hub, app: a } = await start({ forceCloseConnections: false });
    const res = await open(base, new AbortController().signal);
    const stream = collect(res.body!);
    await waitFor(() => stream.text().includes('event: ready'));

    await a.close();
    app = null;
    await stream.done;
    expect(hub.listenerCount()).toBe(0);
    // The last frame says the end is on purpose, so the browser redials quietly.
    expect(stream.text().endsWith('event: bye\ndata: {}\n\n')).toBe(true);
  });

  it('a client gone before the handler runs leaks no slot, listener or ping timer', async () => {
    const maxPerUser = 2;
    const { base, hub, app: a } = await start({ maxPerUser });
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    try {
      // More aborted connects than the cap: a leak would end in a 429.
      for (let i = 0; i <= maxPerUser; i++) {
        const ac = new AbortController();
        const pending = open(base, ac.signal, 'good', { 'x-slow-auth': '1' }).catch(() => null);
        setTimeout(() => ac.abort(), ABORT_AFTER_MS);
        await pending;
      }
      // Let the held handlers run to their end.
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      expect(a.liveStreams.countFor('u1')).toBe(0);
      expect(hub.listenerCount()).toBe(0);
      expect(setIntervalSpy.mock.calls.filter((c) => c[1] === PING_MS)).toHaveLength(0);
    } finally {
      setIntervalSpy.mockRestore();
    }

    const ac = new AbortController();
    const res = await open(base, ac.signal);
    expect(res.status).toBe(200);
    ac.abort();
  });

  it('sends ready only after the bus acknowledged the SUBSCRIBE', async () => {
    const held = heldBus();
    const { base } = await start({ bus: held.bus });
    const ac = new AbortController();
    const res = await open(base, ac.signal);
    expect(res.status).toBe(200);
    const stream = collect(res.body!);
    await waitFor(() => held.pending.length === 1);
    await new Promise((r) => setTimeout(r, 3 * PING_MS));
    expect(stream.text()).toBe(''); // no ready, and no pings either

    held.pending[0]!.ack();
    await waitFor(() => stream.text().includes('event: ready'));
    expect(stream.text().startsWith('event: ready\ndata: {}\n\n')).toBe(true);
    ac.abort();
  });

  it('a failed SUBSCRIBE ends the stream, frees the slot and logs an error', async () => {
    const held = heldBus();
    const logger = spyLogger();
    const { base, hub, app: a } = await start({ bus: held.bus, logger });
    const res = await open(base, new AbortController().signal);
    const stream = collect(res.body!);
    await waitFor(() => held.pending.length === 1);

    held.pending[0]!.fail(new Error('redis down'));
    await stream.done;
    expect(stream.text()).not.toContain('event: ready');
    await waitFor(() => a.liveStreams.countFor('u1') === 0);
    expect(hub.listenerCount()).toBe(0);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ companyId: A }),
      'live-updates: could not listen to the company',
    );
  });
});
