// ADR-230 v2 — the write collector: a write is announced to its company only
// after it ends 2xx, never on 4xx / 5xx, never for a read. Real Fastify
// lifecycle (async preHandler + async handler, like idempotency + a service),
// in-process hub, no database.

import type { LiveChange } from '@innovic/shared';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../lib/errors';
import { IDEMPOTENT_REPLAYED_HEADER } from '../lib/idempotency-headers';
import { recordLiveWrite } from '../modules/live-updates/collector';
import { LiveHub } from '../modules/live-updates/hub';
import { liveWritesPlugin } from './live-writes';

const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';

const log = { info: vi.fn(), warn: vi.fn() };
const tick = () => new Promise<void>((r) => setTimeout(r, 5));

let app: FastifyInstance | null = null;
afterEach(async () => {
  await app?.close();
  app = null;
});

async function buildApp(): Promise<{
  app: FastifyInstance;
  heard: (company: string) => LiveChange[][];
}> {
  const instance = Fastify();
  // Stand-in for plugins/auth.ts: the company comes from a test header.
  instance.addHook('onRequest', async (req) => {
    const company = req.headers['x-company'];
    if (typeof company !== 'string') return;
    req.user = { id: 'u1', email: 'u1@t', companyId: company, role: 'admin', isActive: true };
  });
  instance.setErrorHandler((err, _req, reply) => {
    const status = err instanceof AppError ? err.statusCode : 500;
    void reply.code(status).send({ error: err instanceof Error ? err.message : 'internal' });
  });
  const hub = new LiveHub(null, log);
  await instance.register(liveWritesPlugin, { hub });
  // Like idempotency's preHandler: async work before the handler — and, for a
  // repeated Idempotency-Key, answer with the stored result without running it.
  instance.addHook('preHandler', async (req, reply) => {
    await tick();
    if (req.headers['x-replay'] !== '1') return;
    reply.header(IDEMPOTENT_REPLAYED_HEADER, 'true');
    return reply.code(200).send({ ok: true });
  });

  // A service that logs its document after some async DB work, like
  // emitActivityLog inside withUserContext.
  instance.post<{ Params: { id: string } }>('/purchase-orders/:id/approve', async (req) => {
    await tick();
    recordLiveWrite('PurchaseOrder', req.params.id);
    return { ok: true };
  });
  instance.post('/purchase-orders/:id/reject', async () => {
    recordLiveWrite('PurchaseOrder', 'po-2');
    throw new AppError(409, 'conflict', 'already rejected');
  });
  instance.post('/op-entry/log', async () => {
    recordLiveWrite('JobCard', 'jc-1');
    throw new Error('db exploded');
  });
  instance.get('/purchase-orders/:id', async () => {
    recordLiveWrite('PurchaseOrder', 'po-3');
    return { ok: true };
  });

  const heardBy = new Map<string, LiveChange[][]>();
  for (const company of [A, B]) {
    const list: LiveChange[][] = [];
    heardBy.set(company, list);
    hub.subscribe(company, (changes) => list.push([...changes]));
  }
  await instance.ready();
  app = instance;
  return { app: instance, heard: (c) => heardBy.get(c) ?? [] };
}

describe('live-writes plugin (ADR-230 v2)', () => {
  it('announces a 2xx write to its own company, with the document id', async () => {
    const { app: a, heard } = await buildApp();
    const res = await a.inject({
      method: 'POST',
      url: '/purchase-orders/po-1/approve',
      headers: { 'x-company': A },
    });
    expect(res.statusCode).toBe(200);
    await tick();

    expect(heard(A)).toHaveLength(1);
    expect(heard(A)[0]).toContainEqual({ table: 'purchase_orders', id: 'po-1' });
    // The route's cascade tables arrive without an id — and never as a null
    // header (that would ring every open PO edit screen).
    expect(heard(A)[0]).toContainEqual({ table: 'purchase_order_lines', id: null });
    expect(heard(A)[0]).not.toContainEqual({ table: 'purchase_orders', id: null });
    expect(heard(B)).toHaveLength(0);
  });

  it('announces nothing for an Idempotency-Key replay (the first run already did)', async () => {
    const { app: a, heard } = await buildApp();
    const res = await a.inject({
      method: 'POST',
      url: '/purchase-orders/po-1/approve',
      headers: { 'x-company': A, 'x-replay': '1' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers[IDEMPOTENT_REPLAYED_HEADER]).toBe('true');
    await tick();
    expect(heard(A)).toHaveLength(0);
  });

  it('announces nothing for a 4xx', async () => {
    const { app: a, heard } = await buildApp();
    const res = await a.inject({
      method: 'POST',
      url: '/purchase-orders/po-2/reject',
      headers: { 'x-company': A },
    });
    expect(res.statusCode).toBe(409);
    await tick();
    expect(heard(A)).toHaveLength(0);
  });

  it('announces nothing for a 5xx', async () => {
    const { app: a, heard } = await buildApp();
    const res = await a.inject({
      method: 'POST',
      url: '/op-entry/log',
      headers: { 'x-company': A },
    });
    expect(res.statusCode).toBe(500);
    await tick();
    expect(heard(A)).toHaveLength(0);
  });

  it('a read records nothing (no collector outside writes)', async () => {
    const { app: a, heard } = await buildApp();
    const res = await a.inject({
      method: 'GET',
      url: '/purchase-orders/po-3',
      headers: { 'x-company': A },
    });
    expect(res.statusCode).toBe(200);
    await tick();
    expect(heard(A)).toHaveLength(0);
  });

  it('two concurrent writes keep their own collectors', async () => {
    const { app: a, heard } = await buildApp();
    await Promise.all([
      a.inject({
        method: 'POST',
        url: '/purchase-orders/po-A/approve',
        headers: { 'x-company': A },
      }),
      a.inject({
        method: 'POST',
        url: '/purchase-orders/po-B/approve',
        headers: { 'x-company': B },
      }),
    ]);
    await tick();
    const ids = (company: string) =>
      heard(company)
        .flat()
        .filter((c) => c.table === 'purchase_orders')
        .map((c) => c.id);
    expect(ids(A)).toEqual(['po-A']);
    expect(ids(B)).toEqual(['po-B']);
  });

  it('no company on the user → nothing is published', async () => {
    const { app: a, heard } = await buildApp();
    const res = await a.inject({ method: 'POST', url: '/purchase-orders/po-1/approve' });
    expect(res.statusCode).toBe(200);
    await tick();
    expect(heard(A)).toHaveLength(0);
    expect(heard(B)).toHaveLength(0);
  });
});
