// ADR-230 v3 — the change poll, through the real route + service with a fake
// database (nothing connects). Run with `pnpm --filter @innovic/api test:unit`.
//
// The fake renders every statement the service sends to SQL text + params, so
// the tests can say what was ASKED of the database (which company, which lower
// bound), not only what came back.

import { LIVE_TABLES, liveChangesResponseSchema } from '@innovic/shared';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import Fastify, { type FastifyInstance } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../db/with-user-context';

const dialect = new PgDialect();
const NOW = '2026-10-14T10:00:00.123456+00:00';
const NOW_MS = Date.parse(NOW);

const fake = {
  now: NOW,
  rows: [] as Array<{ table_name: string; id: string | null; changed_iso: string }>,
  /** Every change query sent: rendered SQL + params. */
  changeQueries: [] as Array<{ sql: string; params: unknown[] }>,
};

vi.mock('../../db/client', () => {
  const tx = {
    execute: async (query: SQL) => {
      const { sql: text, params } = dialect.sqlToQuery(query);
      if (text.includes('set_config')) return [];
      if (text.includes('to_json(now())')) return [{ now: fake.now }];
      fake.changeQueries.push({ sql: text, params });
      return fake.rows;
    },
  };
  return { db: { transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } };
});
// The error handler reports unexpected errors to Sentry, whose module reads env.
vi.mock('../../lib/sentry', () => ({ captureUnhandledError: vi.fn() }));

const { liveUpdatesRoutes } = await import('./routes');
const { errorHandlerPlugin } = await import('../../plugins/error-handler');
const { LIVE_LOOKBACK_MS, LIVE_MAX_GAP_MS, LIVE_MAX_ROWS } = await import('./constants');

const COMPANY = '00000000-0000-0000-0000-0000000000c1';
const OTHER_COMPANY = '00000000-0000-0000-0000-0000000000c2';
const USER: AuthContext = {
  id: 'u1',
  email: 'u1@innovic.test',
  companyId: COMPANY,
  role: 'viewer',
  isActive: true,
};

async function buildApp(user: AuthContext | null): Promise<FastifyInstance> {
  const app = Fastify();
  app.addHook('onRequest', async (req) => {
    if (user) req.user = { ...user };
  });
  await app.register(errorHandlerPlugin);
  await app.register(liveUpdatesRoutes);
  return app;
}

const isoAgo = (ms: number): string => new Date(NOW_MS - ms).toISOString();

async function poll(url: string, user: AuthContext | null = USER) {
  const app = await buildApp(user);
  const res = await app.inject({ method: 'GET', url });
  await app.close();
  return res;
}

beforeEach(() => {
  fake.now = NOW;
  fake.rows = [];
  fake.changeQueries = [];
});

describe('GET /live/changes — validation', () => {
  it('401 without a logged-in user', async () => {
    const res = await poll('/live/changes', null);
    expect(res.statusCode).toBe(401);
  });

  it('400 when since is given twice (an array, not a cursor)', async () => {
    const res = await poll(`/live/changes?since=${isoAgo(1000)}&since=${isoAgo(2000)}`);
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe('validation_error');
  });

  it('400 when since is far longer than any timestamp', async () => {
    const res = await poll(`/live/changes?since=${'9'.repeat(200)}`);
    expect(res.statusCode).toBe(400);
  });

  it('an unparseable cursor is answered with a resync, not an error', async () => {
    const res = await poll('/live/changes?since=October%2014');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ changes: [], cursor: NOW, resync: true });
    expect(fake.changeQueries).toHaveLength(0);
  });
});

describe('GET /live/changes — resync rules', () => {
  it('no cursor (first poll) → resync with the DATABASE clock as cursor', async () => {
    const res = await poll('/live/changes');
    expect(res.json()).toEqual({ changes: [], cursor: NOW, resync: true });
    expect(fake.changeQueries).toHaveLength(0);
  });

  it('a cursor older than the max gap → resync, no row query', async () => {
    const res = await poll(`/live/changes?since=${isoAgo(LIVE_MAX_GAP_MS + 1)}`);
    expect(res.json().resync).toBe(true);
    expect(fake.changeQueries).toHaveLength(0);
  });

  it('a cursor exactly at the max gap is still answered row by row', async () => {
    const res = await poll(`/live/changes?since=${isoAgo(LIVE_MAX_GAP_MS)}`);
    expect(res.json().resync).toBe(false);
  });

  it('a cursor ahead of the database clock → resync', async () => {
    const res = await poll(`/live/changes?since=${new Date(NOW_MS + 5000).toISOString()}`);
    expect(res.json().resync).toBe(true);
  });

  it('more rows than the limit → resync with no rows; asks for limit + 1', async () => {
    fake.rows = Array.from({ length: LIVE_MAX_ROWS + 1 }, (_, i) => ({
      table_name: 'jc_ops',
      id: `op-${i}`,
      changed_iso: NOW,
    }));
    const res = await poll(`/live/changes?since=${isoAgo(5000)}`);
    expect(res.json()).toEqual({ changes: [], cursor: NOW, resync: true });
    expect(fake.changeQueries[0]?.params.at(-1)).toBe(LIVE_MAX_ROWS + 1);
  });

  it('exactly the limit → rows listed, no resync', async () => {
    fake.rows = Array.from({ length: LIVE_MAX_ROWS }, (_, i) => ({
      table_name: 'jc_ops',
      id: `op-${i}`,
      changed_iso: NOW,
    }));
    const res = await poll(`/live/changes?since=${isoAgo(5000)}`);
    expect(res.json().resync).toBe(false);
    expect(res.json().changes).toHaveLength(LIVE_MAX_ROWS);
  });
});

describe('GET /live/changes — the query', () => {
  it('returns the changed rows with their DB stamps and the clock as the next cursor', async () => {
    fake.rows = [
      { table_name: 'job_cards', id: 'jc-1', changed_iso: '2026-10-14T09:59:58.000001+00:00' },
      { table_name: 'op_log', id: 'log-1', changed_iso: '2026-10-14T09:59:59.5+00:00' },
      { table_name: 'not_a_live_table', id: 'x', changed_iso: NOW },
    ];
    const res = await poll(`/live/changes?since=${isoAgo(5000)}`);
    expect(res.json()).toEqual({
      changes: [
        { table: 'job_cards', id: 'jc-1', changedAt: '2026-10-14T09:59:58.000001+00:00' },
        { table: 'op_log', id: 'log-1', changedAt: '2026-10-14T09:59:59.5+00:00' },
      ],
      cursor: NOW,
      resync: false,
    });
    // What the browser validates against (ADR-230 v3).
    expect(liveChangesResponseSchema.safeParse(res.json()).success).toBe(true);
  });

  it('applies the look-back: the lower bound is since − LIVE_LOOKBACK_MS', async () => {
    const since = isoAgo(5000);
    await poll(`/live/changes?since=${since}`);
    const expected = new Date(Date.parse(since) - LIVE_LOOKBACK_MS).toISOString();
    const params = fake.changeQueries[0]?.params ?? [];
    expect(params).toContain(expected);
    expect(params).not.toContain(since);
  });

  it('covers every live table in one statement; op_log by created_at', async () => {
    await poll(`/live/changes?since=${isoAgo(5000)}`);
    const text = fake.changeQueries[0]?.sql ?? '';
    for (const table of LIVE_TABLES) expect(text).toContain(`FROM "${table}"`);
    expect(text.match(/UNION ALL/g)).toHaveLength(LIVE_TABLES.length - 1);
    expect(text).toMatch(/"created_at" AS changed_at\s+FROM "op_log"/);
    expect(text).toContain('ORDER BY changed_at LIMIT');
    // The stamp goes out as the DB's own ISO text (microseconds kept).
    expect(text).toMatch(/to_json\("created_at"\) #>> '\{\}' AS changed_iso/);
  });

  it('filters by the logged-in user`s company — a company in the query is ignored', async () => {
    await poll(`/live/changes?since=${isoAgo(5000)}&companyId=${OTHER_COMPANY}`);
    const params = fake.changeQueries[0]?.params ?? [];
    expect(params.filter((p) => p === COMPANY)).toHaveLength(LIVE_TABLES.length);
    expect(params).not.toContain(OTHER_COMPANY);
  });

  it('403 for a user with no company — nothing is read', async () => {
    const res = await poll(`/live/changes?since=${isoAgo(5000)}`, { ...USER, companyId: null });
    expect(res.statusCode).toBe(403);
    expect(fake.changeQueries).toHaveLength(0);
  });
});
