// ADR-230 v2 — GET /live/stream over a real socket (app.listen on port 0 +
// fetch): CORS headers survive the hijack, `ready` first, a published change
// as `data:`, pings, cleanup on disconnect, per-user cap, auth required.

import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../lib/errors';
import { liveWritesPlugin } from '../../plugins/live-writes';
import { LiveHub } from './hub';
import { liveUpdatesRoutes } from './routes';

const A = '00000000-0000-0000-0000-00000000000a';
const ORIGIN = 'https://erp.example.test';
const PING_MS = 40;
const WAIT_STEP_MS = 10;
const WAIT_LIMIT_MS = 2_000;

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

async function start(
  maxPerUser = 3,
  // Node's fetch (undici) opens a spare pooled socket right after an aborted
  // stream; a default close() then waits on it for undici's keep-alive (~4 s).
  // That socket is the test client's, not the stream's — the shutdown test
  // below runs with the default to prove close() is not held by a stream.
  forceCloseConnections = true,
): Promise<{ base: string; hub: LiveHub; app: FastifyInstance }> {
  const instance = Fastify({ forceCloseConnections });
  await instance.register(helmet);
  await instance.register(cors, { origin: [ORIGIN], credentials: true });
  instance.addHook('onRequest', async (req) => {
    if (req.headers.authorization !== 'Bearer good') return;
    req.user = { id: 'u1', email: 'u1@t', companyId: A, role: 'admin', isActive: true };
  });
  instance.setErrorHandler((err, _req, reply) => {
    const status = err instanceof AppError ? err.statusCode : 500;
    void reply.code(status).send({ error: err instanceof AppError ? err.code : 'internal' });
  });
  const hub = new LiveHub(null, { info: vi.fn(), warn: vi.fn() });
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

async function waitFor(check: () => boolean): Promise<void> {
  const deadline = Date.now() + WAIT_LIMIT_MS;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, WAIT_STEP_MS));
  }
}

const open = (base: string, signal: AbortSignal, token = 'good') =>
  fetch(`${base}/live/stream`, {
    headers: { authorization: `Bearer ${token}`, origin: ORIGIN },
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
    const { base, app: a } = await start(1);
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

  it('server shutdown ends open streams instead of hanging close()', async () => {
    const { base, hub, app: a } = await start(3, false);
    const res = await open(base, new AbortController().signal);
    const stream = collect(res.body!);
    await waitFor(() => stream.text().includes('event: ready'));

    await a.close();
    app = null;
    await stream.done;
    expect(hub.listenerCount()).toBe(0);
  });
});
