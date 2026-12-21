// ADR-345 — whose entries the Activity Log list returns, and which amounts are
// masked. The db client is a recorder: these tests read the SQL that would run,
// so no database is needed (`pnpm --filter @innovic/api test:unit`).

import type { AccessFormsMap, EffectiveAccess } from '@innovic/shared';
import type { SQL } from 'drizzle-orm';
import { drizzle, type PgRemoteDatabase } from 'drizzle-orm/pg-proxy';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthContext } from '../../db/with-user-context';

const h = vi.hoisted(() => ({
  ran: [] as { sql: string; params: unknown[] }[],
  access: {} as Record<string, unknown>,
}));

vi.mock('../../db/client', () => {
  const db: PgRemoteDatabase = drizzle(async (sql, params) => {
    h.ran.push({ sql, params });
    return { rows: [] };
  });
  return { db: { transaction: async (fn: (tx: unknown) => unknown) => fn(db) } };
});
vi.mock('../access-control/my-access', () => ({ getMyAccess: async () => h.access }));

const { activityDetailSql, listActivityLog } = await import('./service');

const ME = '00000000-0000-0000-0000-000000000001';
const A = '00000000-0000-0000-0000-00000000000a';
const B = '00000000-0000-0000-0000-00000000000b';
const access = (over: Partial<EffectiveAccess> = {}): EffectiveAccess => ({
  fullAccess: false,
  auditor: false,
  drawingDownload: false,
  drawingPrint: false,
  drawingRelease: false,
  undoChain: false,
  departments: {},
  forms: {},
  ...over,
});
const person = (role: AuthContext['role']): AuthContext => ({
  id: ME,
  email: 'me@innovic.test',
  companyId: '00000000-0000-0000-0000-0000000000c1',
  role,
  isActive: true,
});
/** The four reads of the list: rows, count, actions, users. */
const reads = () => h.ran.filter((q) => q.sql.includes('from "activity_log"'));
const SCOPE = '"activity_log"."user_id" in (';

beforeEach(() => {
  h.ran = [];
});

describe('listActivityLog — whose entries (ADR-345)', () => {
  it('limits rows, count, actions and users to the chosen users + own', async () => {
    h.access = access({ activityLogUsers: [A] });
    await listActivityLog({ userId: B, search: 'B name', limit: 50, offset: 0 }, person('manager'));
    expect(reads()).toHaveLength(4);
    for (const q of reads()) {
      expect(q.sql).toContain(SCOPE);
      expect(q.params).toEqual(expect.arrayContaining([ME, A]));
    }
  });

  it.each([
    ['admin', person('admin'), access()],
    ['Super Admin', person('manager'), access({ fullAccess: true })],
    ['Auditor', person('viewer'), access({ auditor: true })],
    ['All users', person('manager'), access({ activityLogAll: true })],
  ])('%s is not limited', async (_name, user, eff) => {
    h.access = eff;
    await listActivityLog({ limit: 50, offset: 0 }, user);
    expect(reads()).toHaveLength(4);
    for (const q of reads()) expect(q.sql).not.toContain(SCOPE);
  });

  it('search, filter and sort on Detail read the masked text, never the stored one', async () => {
    h.access = access({ activityLogAll: true });
    const sf = JSON.stringify({
      sort: { field: 'detail', dir: 'asc' },
      filters: [{ field: 'detail', kind: 'text', op: 'contains', q: '500' }],
    });
    await listActivityLog({ search: '500', sf, limit: 50, offset: 0 }, person('manager'));
    const rows = reads().find((q) => q.sql.includes(' limit '));
    // Returned, searched, filtered, sorted.
    expect(rows?.sql.match(/regexp_replace\("activity_log"\."detail"/g)).toHaveLength(4);
    expect(rows?.sql).not.toMatch(/"detail"(::text)? ilike/i);
  });
});

describe('activityDetailSql — amounts (ADR-345)', () => {
  const render = (q: SQL) => new PgDialect().sqlToQuery(q);

  it('admin reads the stored text', () => {
    expect(render(activityDetailSql(access(), 'admin')).sql).toBe('"activity_log"."detail"');
  });

  it('no price right masks every row', () => {
    const q = render(activityDetailSql(access(), 'manager'));
    expect(q.sql).toMatch(/^regexp_replace\(/);
    // The words before a bare amount are put back: Postgres must receive \1.
    expect(q.sql).toContain("'\\1₹ hidden'");
    expect(q.sql).toContain('Scrap Cost |billed [0-9.]+ x |GST = ');
  });

  it('a price right unmasks that document only, under every spelling', () => {
    const forms = { po_create: { view: true, price: true } } as unknown as AccessFormsMap;
    const q = render(activityDetailSql(access({ forms }), 'manager'));
    expect(q.sql).toMatch(/^CASE WHEN .* ELSE regexp_replace\(/);
    expect(q.params).toEqual(['PurchaseOrder', 'Purchase Order', 'PurchaseOrderLine']);
  });
});
