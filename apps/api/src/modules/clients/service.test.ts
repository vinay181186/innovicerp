import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import { clients, users } from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { AuthorizationError, ConflictError, NotFoundError } from '../../lib/errors';
import { AUDITOR, asAccess } from '../../lib/test-access';
import * as service from './service';

const TEST_PREFIX = 'T017-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;

beforeAll(async () => {
  const rows = await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1);
  const u = rows[0];
  if (!u || !u.companyId) {
    throw new Error('Seed admin missing — run pnpm --filter api seed');
  }
  admin = {
    id: u.id,
    email: u.email,
    companyId: u.companyId,
    role: u.role,
    isActive: u.isActive,
  };
});

afterAll(async () => {
  await db.delete(clients).where(like(clients.code, `${TEST_PREFIX}%`));
});

describe('clients service', () => {
  it('createClient inserts a row with audit columns + soft-delete null', async () => {
    const code = `${TEST_PREFIX}A1`;
    const c = await service.createClient({ code, name: 'Alpha Industries', isActive: true }, admin);
    expect(c.code).toBe(code);
    expect(c.companyId).toBe(admin.companyId);
    expect(c.createdBy).toBe(admin.id);
    expect(c.updatedBy).toBe(admin.id);
    expect(c.deletedAt).toBeNull();
    expect(c.isActive).toBe(true);
  });

  it('createClient auto-generates the next CLI- code when omitted (bug 5.1)', async () => {
    const c = await service.createClient({ name: 'Auto Code Client', isActive: true }, admin);
    expect(c.code).toMatch(/^CLI-\d{3,}$/);
    // Generated codes don't carry TEST_PREFIX, so clean up explicitly.
    await db.delete(clients).where(eq(clients.id, c.id));
  });

  it('createClient rejects duplicate code in same company', async () => {
    const code = `${TEST_PREFIX}DUP`;
    await service.createClient({ code, name: 'First', isActive: true }, admin);
    await expect(
      service.createClient({ code, name: 'Second', isActive: true }, admin),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('getClient returns the row by id', async () => {
    const code = `${TEST_PREFIX}G1`;
    const created = await service.createClient({ code, name: 'Get Me', isActive: true }, admin);
    const fetched = await service.getClient(created.id, admin);
    expect(fetched.id).toBe(created.id);
    expect(fetched.code).toBe(code);
  });

  it('getClient throws NotFoundError for unknown id', async () => {
    await expect(
      service.getClient('00000000-0000-0000-0000-000000000000', admin),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('listClients filters by search and stays company-scoped', async () => {
    await service.createClient(
      { code: `${TEST_PREFIX}SEARCH-A`, name: 'Searchable A', isActive: true },
      admin,
    );
    await service.createClient(
      { code: `${TEST_PREFIX}SEARCH-B`, name: 'Other B', isActive: true },
      admin,
    );
    const result = await service.listClients({ search: 'Searchable', limit: 50, offset: 0 }, admin);
    expect(result.clients.some((c) => c.code === `${TEST_PREFIX}SEARCH-A`)).toBe(true);
    expect(result.clients.every((c) => c.companyId === admin.companyId)).toBe(true);
  });

  // The SO / JWSO GSTIN and Address boxes search one field each (searchIn).
  // GSTIN / address are set straight on the rows so the test does not depend on
  // the GSTIN checksum or the Master Rules mode.
  it("listClients searchIn='gstin' matches GSTIN only", async () => {
    const hit = await service.createClient(
      { code: `${TEST_PREFIX}GST-HIT`, name: 'Gstin Hit', isActive: true },
      admin,
    );
    const nameOnly = await service.createClient(
      { code: `${TEST_PREFIX}GST-MISS`, name: 'ZQ9T017GSTX Name', isActive: true },
      admin,
    );
    await db.update(clients).set({ gstNumber: '24ZQ9T017GSTX1Z5' }).where(eq(clients.id, hit.id));
    const result = await service.listClients(
      { search: 'zq9t017gstx', searchIn: 'gstin', limit: 50, offset: 0 },
      admin,
    );
    expect(result.clients.some((c) => c.id === hit.id)).toBe(true);
    expect(result.clients.some((c) => c.id === nameOnly.id)).toBe(false);
    expect(result.clients.every((c) => c.companyId === admin.companyId)).toBe(true);
  });

  it("listClients searchIn='address' matches address, city, state and pincode", async () => {
    const byCity = await service.createClient(
      { code: `${TEST_PREFIX}ADR-CITY`, name: 'Address City', isActive: true },
      admin,
    );
    const byPin = await service.createClient(
      { code: `${TEST_PREFIX}ADR-PIN`, name: 'Address Pin', isActive: true },
      admin,
    );
    const nameOnly = await service.createClient(
      { code: `${TEST_PREFIX}ADR-MISS`, name: 'T017ADRTOWN Name', isActive: true },
      admin,
    );
    await db.update(clients).set({ city: 'T017ADRTOWN' }).where(eq(clients.id, byCity.id));
    await db
      .update(clients)
      .set({ addressLine1: 'Plot 1', pincode: '917017' })
      .where(eq(clients.id, byPin.id));

    const byCityResult = await service.listClients(
      { search: 't017adrtown', searchIn: 'address', limit: 50, offset: 0 },
      admin,
    );
    expect(byCityResult.clients.some((c) => c.id === byCity.id)).toBe(true);
    expect(byCityResult.clients.some((c) => c.id === nameOnly.id)).toBe(false);

    const byPinResult = await service.listClients(
      { search: '917017', searchIn: 'address', limit: 50, offset: 0 },
      admin,
    );
    expect(byPinResult.clients.some((c) => c.id === byPin.id)).toBe(true);
  });

  it('updateClient changes fields and bumps updatedBy', async () => {
    const created = await service.createClient(
      { code: `${TEST_PREFIX}U1`, name: 'Original', isActive: true },
      admin,
    );
    const updated = await service.updateClient(created.id, { name: 'Renamed' }, admin);
    expect(updated.name).toBe('Renamed');
    expect(updated.code).toBe(`${TEST_PREFIX}U1`);
    expect(updated.updatedBy).toBe(admin.id);
  });

  it('softDeleteClient sets deletedAt; row no longer visible to list/get', async () => {
    const created = await service.createClient(
      { code: `${TEST_PREFIX}D1`, name: 'Doomed', isActive: true },
      admin,
    );
    await service.softDeleteClient(created.id, 'test cleanup', admin);
    await expect(service.getClient(created.id, admin)).rejects.toBeInstanceOf(NotFoundError);
    const list = await service.listClients({ limit: 200, offset: 0 }, admin);
    expect(list.clients.find((c) => c.id === created.id)).toBeUndefined();
  });
});

// ADR-232 (owner, 2026-10-15): the Access Control ticks alone decide; the
// derived role never refuses. Unknown id → a gate pass shows as a non-auth error.
describe('updateClient — ticks decide (ADR-232)', () => {
  const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';

  it('sales L3 with role operator passes the gate', async () => {
    const user = asAccess(admin, { departments: { sales: 'L3' } }, 'operator');
    await expect(service.updateClient(UNKNOWN_ID, {} as never, user)).rejects.not.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it('sales L2 (no tick) is refused', async () => {
    const user = asAccess(admin, { departments: { sales: 'L2' } }, 'manager');
    await expect(service.updateClient(UNKNOWN_ID, {} as never, user)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it('L7 Auditor is refused', async () => {
    const user = asAccess(admin, AUDITOR, 'viewer');
    await expect(service.updateClient(UNKNOWN_ID, {} as never, user)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it('delete: sales L5 Department Admin is refused (Super Admin only)', async () => {
    const user = asAccess(admin, { departments: { sales: 'L5' } }, 'manager');
    await expect(service.softDeleteClient(UNKNOWN_ID, 'test', user)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it('delete: Super Admin passes the gate', async () => {
    await expect(service.softDeleteClient(UNKNOWN_ID, 'test', admin)).rejects.not.toBeInstanceOf(
      AuthorizationError,
    );
  });
});
