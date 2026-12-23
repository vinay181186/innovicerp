import { and, asc, eq, inArray, isNull, like, notLike } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import { activityLog, items, jcOps, jobCards, ncRegister, opLog, users } from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { AUDITOR, asAccess } from '../../lib/test-access';
import * as service from './service';

const TEST_PREFIX = 'T040A-NC-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let firstItemId: string;
let firstJobCardId: string;
/** ADR-346 — a manual NC books its pieces off an op: this card's first op is
 *  QC with every piece QC Pending, so each test NC has room. */
let firstOpId: string;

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
  // Pick the OLDEST seed item (defensive against parallel test cleanup).
  const itemRow = await db
    .select({ id: items.id })
    .from(items)
    .where(
      and(eq(items.companyId, u.companyId), isNull(items.deletedAt), notLike(items.code, 'T%-%')),
    )
    .orderBy(asc(items.createdAt))
    .limit(1);
  const it = itemRow[0];
  if (!it) throw new Error('No items in seed company — run migration load first');
  firstItemId = it.id;

  const own = { companyId: u.companyId, createdBy: u.id, updatedBy: u.id };
  const jc = (
    await db
      .insert(jobCards)
      .values({
        ...own,
        code: `${TEST_PREFIX}JC`,
        jcDate: '2026-05-01',
        itemId: firstItemId,
        orderQty: 1000,
        priority: 'normal',
      })
      .returning({ id: jobCards.id })
  )[0]!;
  firstJobCardId = jc.id;
  const op = (
    await db
      .insert(jcOps)
      .values({
        ...own,
        jobCardId: jc.id,
        opSeq: 1,
        operation: `${TEST_PREFIX}DIR`,
        opType: 'qc',
        qcRequired: true,
        cycleTimeMin: '0.00',
        reworkQty: 0,
        outsourceCost: '0.00',
        outsourceSentQty: 0,
        outsourceReturnedQty: 0,
      })
      .returning({ id: jcOps.id })
  )[0]!;
  firstOpId = op.id;
});

afterAll(async () => {
  await db.delete(ncRegister).where(like(ncRegister.code, `${TEST_PREFIX}%`));
  await db.delete(activityLog).where(like(activityLog.refId, `${TEST_PREFIX}%`));
  if (firstOpId) await db.delete(opLog).where(inArray(opLog.jcOpId, [firstOpId]));
  if (firstJobCardId) {
    await db.delete(ncRegister).where(eq(ncRegister.jobCardId, firstJobCardId));
    await db.delete(jcOps).where(eq(jcOps.jobCardId, firstJobCardId));
    await db.delete(jobCards).where(eq(jobCards.id, firstJobCardId));
  }
});

describe('nc-register service', () => {
  it('createNcRegister inserts row with audit columns + status defaults to pending', async () => {
    const code = `${TEST_PREFIX}A1`;
    const nc = await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 5,
        reasonCategory: 'dimensional',
        reason: 'Defect on first pass',
      },
      admin,
    );
    expect(nc.code).toBe(code);
    expect(nc.companyId).toBe(admin.companyId);
    expect(nc.createdBy).toBe(admin.id);
    expect(nc.status).toBe('pending');
    expect(nc.disposition).toBeNull();
    expect(nc.rejectedQty).toBe('5.00');
    expect(nc.reasonCategory).toBe('dimensional');
    expect(nc.timeLogged).not.toBeNull();
    // itemCodeText is snapshot from items master at create time
    expect(nc.itemCodeText.length).toBeGreaterThan(0);
  });

  it('createNcRegister rejects duplicate code with ConflictError', async () => {
    const code = `${TEST_PREFIX}DUP`;
    await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 1,
        reasonCategory: 'other',
        reason: 'dup test defect',
      },
      admin,
    );
    await expect(
      service.createNcRegister(
        {
          code,
          ncDate: '2026-05-04',
          jobCardId: firstJobCardId,
          jcOpId: firstOpId,
          itemId: firstItemId,
          rejectedQty: 1,
          reasonCategory: 'other',
          reason: 'dup test defect',
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('createNcRegister rejects unknown jobCardId / itemId with ValidationError', async () => {
    await expect(
      service.createNcRegister(
        {
          code: `${TEST_PREFIX}BADJ`,
          ncDate: '2026-05-04',
          jobCardId: '00000000-0000-0000-0000-000000000000',
          jcOpId: firstOpId,
          itemId: firstItemId,
          rejectedQty: 1,
          reasonCategory: 'other',
          reason: 'bad-jc test defect',
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      service.createNcRegister(
        {
          code: `${TEST_PREFIX}BADI`,
          ncDate: '2026-05-04',
          jobCardId: firstJobCardId,
          jcOpId: firstOpId,
          itemId: '00000000-0000-0000-0000-000000000000',
          rejectedQty: 1,
          reasonCategory: 'other',
          reason: 'bad-item test defect',
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('createNcRegister rejects an L1 QC viewer with AuthorizationError', async () => {
    const viewer = asAccess(admin, { departments: { qc: 'L1' } }, 'viewer');
    await expect(
      service.createNcRegister(
        {
          code: `${TEST_PREFIX}VIEW`,
          ncDate: '2026-05-04',
          jobCardId: firstJobCardId,
          jcOpId: firstOpId,
          itemId: firstItemId,
          rejectedQty: 1,
          reasonCategory: 'other',
          reason: 'viewer test defect',
        },
        viewer,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  // ADR-232 — the NC Register tick decides: a Quality-only L2 (derived role
  // 'qc') may raise an NC; the old operator-role check used to refuse them.
  it('createNcRegister allows a QC L2 whose role is qc', async () => {
    const operator = asAccess(admin, { departments: { qc: 'L2' } }, 'qc');
    const code = `${TEST_PREFIX}OP1`;
    const nc = await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 2,
        reasonCategory: 'surface',
        reason: 'operator test defect',
      },
      operator,
    );
    expect(nc.code).toBe(code);
    expect(nc.createdBy).toBe(admin.id); // operator's `id` reused on this AuthContext
  });

  it('createNcRegister: no NC Register tick / auditor → AuthorizationError', async () => {
    const input = {
      code: `${TEST_PREFIX}GATE-NO`,
      ncDate: '2026-05-04',
      jobCardId: firstJobCardId,
      jcOpId: firstOpId,
      itemId: firstItemId,
      rejectedQty: 1,
      reasonCategory: 'other' as const,
      reason: 'gate test defect',
    };
    const prodOnly = asAccess(admin, { departments: { production: 'L5' } }, 'operator');
    const auditor = asAccess(admin, { ...AUDITOR, departments: { qc: 'L5' } });
    await expect(service.createNcRegister(input, prodOnly)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(service.createNcRegister(input, auditor)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it('updateNcRegister / updateNcRegisterOrStage: QC L3 with role qc passes the gate; L2 / auditor refused', async () => {
    const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';
    const l3 = asAccess(admin, { departments: { qc: 'L3' } }, 'qc');
    const l2 = asAccess(admin, { departments: { qc: 'L2' } }, 'qc');
    const auditor = asAccess(admin, { ...AUDITOR, departments: { qc: 'L5' } });
    await expect(
      service.updateNcRegister(UNKNOWN_ID, { reason: 'gate' }, l3),
    ).rejects.not.toBeInstanceOf(AuthorizationError);
    await expect(
      service.updateNcRegisterOrStage(UNKNOWN_ID, { reason: 'gate' }, l3),
    ).rejects.not.toBeInstanceOf(AuthorizationError);
    await expect(
      service.updateNcRegister(UNKNOWN_ID, { reason: 'gate' }, l2),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      service.updateNcRegisterOrStage(UNKNOWN_ID, { reason: 'gate' }, auditor),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it('softDeleteNcRegister: L5 QC Department Admin / auditor refused; Super Admin passes the gate (ADR-232)', async () => {
    const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';
    const l5 = asAccess(admin, { departments: { qc: 'L5' } }, 'manager');
    const auditor = asAccess(admin, { ...AUDITOR, departments: { qc: 'L5' } });
    await expect(service.softDeleteNcRegister(UNKNOWN_ID, l5)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(service.softDeleteNcRegister(UNKNOWN_ID, auditor)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(service.softDeleteNcRegister(UNKNOWN_ID, admin)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('getNcRegister returns the row by id; throws NotFoundError when missing', async () => {
    const code = `${TEST_PREFIX}G1`;
    const created = await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 3,
        reasonCategory: 'process',
        reason: 'get test defect',
      },
      admin,
    );
    const fetched = await service.getNcRegister(created.id, admin);
    expect(fetched.id).toBe(created.id);
    expect(fetched.rejectedQty).toBe('3.00');
    await expect(
      service.getNcRegister('00000000-0000-0000-0000-000000000000', admin),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('listNcRegister filters by status + search + jobCardId; returns jcCode + itemCode joins', async () => {
    const code = `${TEST_PREFIX}LST`;
    await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 4,
        reasonCategory: 'dimensional',
        reason: 'list-filter-marker',
      },
      admin,
    );
    const result = await service.listNcRegister(
      { search: 'T040A-NC-LST', status: 'pending', limit: 50, offset: 0 },
      admin,
    );
    expect(result.items.length).toBeGreaterThanOrEqual(1);
    const found = result.items.find((n) => n.code === code);
    expect(found?.jcCode).not.toBeNull();
    expect(found?.itemCode).not.toBeNull();
    expect(found?.reason).toBe('list-filter-marker');

    // jobCardId filter narrows to that JC only
    const byJc = await service.listNcRegister(
      { jobCardId: firstJobCardId, limit: 200, offset: 0 },
      admin,
    );
    expect(byJc.items.every((n) => n.jobCardId === firstJobCardId)).toBe(true);
  });

  it('updateNcRegister only writes fields present in input + bumps updatedBy', async () => {
    const code = `${TEST_PREFIX}U1`;
    const created = await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 1,
        reasonCategory: 'other',
        reason: 'update test defect',
      },
      admin,
    );
    const updated = await service.updateNcRegister(
      created.id,
      { reason: 'updated reason', reasonCategory: 'machine_fault' },
      admin,
    );
    expect(updated.reason).toBe('updated reason');
    expect(updated.reasonCategory).toBe('machine_fault');
    // Untouched preserved
    expect(updated.jobCardId).toBe(firstJobCardId);
    expect(updated.rejectedQty).toBe('1.00');
  });

  it('updateNcRegister blocks once status leaves pending (ConflictError)', async () => {
    const code = `${TEST_PREFIX}LOCK`;
    const created = await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 1,
        reasonCategory: 'other',
        reason: 'lock test defect',
      },
      admin,
    );
    // Force a non-pending status via raw update to simulate T-040b having flipped it.
    await db.update(ncRegister).set({ status: 'closed' }).where(eq(ncRegister.id, created.id));
    await expect(
      service.updateNcRegister(created.id, { reason: 'too late' }, admin),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('softDeleteNcRegister soft-deletes pending NCs; blocks closed NCs (ConflictError)', async () => {
    const code = `${TEST_PREFIX}DEL`;
    const created = await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 1,
        reasonCategory: 'other',
        reason: 'delete test defect',
      },
      admin,
    );
    await service.softDeleteNcRegister(created.id, admin);
    await expect(service.getNcRegister(created.id, admin)).rejects.toBeInstanceOf(NotFoundError);

    const code2 = `${TEST_PREFIX}DEL2`;
    const created2 = await service.createNcRegister(
      {
        code: code2,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 1,
        reasonCategory: 'other',
        reason: 'delete2 test defect',
      },
      admin,
    );
    await db.update(ncRegister).set({ status: 'closed' }).where(eq(ncRegister.id, created2.id));
    await expect(service.softDeleteNcRegister(created2.id, admin)).rejects.toBeInstanceOf(
      ConflictError,
    );
  });

  it('emits CREATE / EDIT / DELETE activity_log rows atomic with the mutation', async () => {
    const code = `${TEST_PREFIX}AUD`;
    const created = await service.createNcRegister(
      {
        code,
        ncDate: '2026-05-04',
        jobCardId: firstJobCardId,
        jcOpId: firstOpId,
        itemId: firstItemId,
        rejectedQty: 3,
        reasonCategory: 'dimensional',
        reason: 'Audit test',
      },
      admin,
    );
    await service.updateNcRegister(created.id, { reason: 'Audit test (renamed)' }, admin);
    await service.softDeleteNcRegister(created.id, admin);

    const auditRows = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.companyId, admin.companyId!), eq(activityLog.refId, code)));
    const actions = auditRows.map((r) => r.action).sort();
    expect(actions).toEqual(['CREATE', 'DELETE', 'EDIT']);
    for (const r of auditRows) {
      expect(r.entity).toBe('NonConformance');
      expect(r.userId).toBe(admin.id);
      expect(r.userName).toBe(admin.email);
      expect(r.detail).toContain(code);
    }
  });
});
