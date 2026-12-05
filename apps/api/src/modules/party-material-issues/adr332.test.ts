// ADR-332 — a Job-Work Job Card's customer -RM issued from the Store Issue
// screen. Database tests (TEST only, global-setup guard): Purpose / Issued To
// stored on the Customer Material Issue, the issuable read's RM fields, the
// JC Material panel figures through issue → return → issue, the own-stock
// Store Issue refusal, the Issue Register union (kind, total, paging) and the
// §20.3 race — two simultaneous issues for the last pieces, exactly one wins.
//
// Fixtures are prefixed T332- (wiped by global-setup's T%-% sweep as well as
// afterAll): one JWSO line of 8 pieces whose customer RM has 8 accepted at
// Incoming QC, and one Job Card of 8 on that line.

import { and, asc, eq, isNull, notLike, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  clients,
  items,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  partyGrn,
  partyGrnLines,
  partyMaterialIssues,
  partyMaterials,
  users,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { ValidationError } from '../../lib/errors';
import { getJcMaterial } from '../material/service';
import { createStoreIssue, listStoreIssueLines, listStoreIssues } from '../store-issues/service';
import * as service from './service';

const ADMIN_EMAIL = 'innovic.technology@gmail.com';
const TAG = `T332-${String(Date.now()).slice(-6)}`;
const QTY = 8;
const DAY = '2026-12-05';

let admin: AuthContext;
let companyId: string;
let itemId: string;
let rmItemId: string;
let jwId: string;
let jwLineId: string;
let jcId: string;
let grnId: string;
let pmId: string;

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u?.companyId) throw new Error('Seed admin missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
  companyId = u.companyId;

  const client = (
    await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.companyId, companyId), isNull(clients.deletedAt)))
      .orderBy(asc(clients.createdAt))
      .limit(1)
  )[0]!;
  const its = await db
    .select({ id: items.id })
    .from(items)
    .where(
      and(eq(items.companyId, companyId), isNull(items.deletedAt), notLike(items.code, 'T%-%')),
    )
    .orderBy(asc(items.createdAt))
    .limit(2);
  if (its.length < 2) throw new Error('Need 2 items in the seed company');
  itemId = its[0]!.id;
  rmItemId = its[1]!.id; // stands in for the "-RM" item behind the register row

  pmId = (
    await db
      .insert(partyMaterials)
      .values({
        companyId,
        code: `${TAG}-PM`,
        name: `${TAG} material`,
        uom: 'NOS',
        clientId: client.id,
        itemId: rmItemId,
        stockQty: QTY,
        receivedQty: QTY,
        issuedQty: 0,
        createdBy: admin.id,
        updatedBy: admin.id,
      })
      .returning({ id: partyMaterials.id })
  )[0]!.id;

  jwId = (
    await db
      .insert(jobWorkOrders)
      .values({
        companyId,
        code: `${TAG}-JW`,
        jwDate: DAY,
        clientId: client.id,
        customerName: 'ADR-332 test client',
        status: 'open',
        createdBy: admin.id,
        updatedBy: admin.id,
      })
      .returning({ id: jobWorkOrders.id })
  )[0]!.id;

  jwLineId = (
    await db
      .insert(jobWorkOrderLines)
      .values({
        companyId,
        jobWorkOrderId: jwId,
        lineNo: 1,
        itemId,
        partName: `${TAG}-PART`,
        uom: 'NOS',
        orderQty: QTY,
        status: 'open',
        partyMaterialId: pmId,
        createdBy: admin.id,
        updatedBy: admin.id,
      })
      .returning({ id: jobWorkOrderLines.id })
  )[0]!.id;

  jcId = (
    await db
      .insert(jobCards)
      .values({
        companyId,
        code: `${TAG}-JC`,
        jcDate: DAY,
        itemId,
        orderQty: QTY,
        priority: 'normal',
        sourceJwLineId: jwLineId,
        clientMaterialGate: true,
        createdBy: admin.id,
        updatedBy: admin.id,
      })
      .returning({ id: jobCards.id })
  )[0]!.id;

  await db.insert(jcOps).values({
    companyId,
    jobCardId: jcId,
    opSeq: 1,
    operation: `${TAG}-TURNING`,
    opType: 'process',
    cycleTimeMin: '0.00',
    qcRequired: false,
    reworkQty: 0,
    outsourceCost: '0.00',
    outsourceSentQty: 0,
    outsourceReturnedQty: 0,
    createdBy: admin.id,
    updatedBy: admin.id,
  });

  grnId = (
    await db
      .insert(partyGrn)
      .values({
        companyId,
        code: `${TAG}-PGRN`,
        grnDate: DAY,
        jobWorkOrderId: jwId,
        jwCodeText: `${TAG}-JW`,
        clientId: client.id,
        createdBy: admin.id,
        updatedBy: admin.id,
      })
      .returning({ id: partyGrn.id })
  )[0]!.id;
  await db.insert(partyGrnLines).values({
    companyId,
    partyGrnId: grnId,
    lineNo: 1,
    partyMaterialId: pmId,
    partyMaterialCodeText: `${TAG}-PM`,
    receivedQty: QTY,
    acceptedQty: QTY,
    qcAt: new Date(),
    qcBy: admin.id,
    jwLineId,
    createdBy: admin.id,
    updatedBy: admin.id,
  });
});

afterAll(async () => {
  if (!pmId) return; // beforeAll failed before the fixture existed
  // Append-only ledger: transaction-local maintenance switch (as party-grn/service.test.ts).
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('innovic.ledger_maintenance', 'on', true)`);
    await tx.execute(
      sql`DELETE FROM public.party_stock_ledger WHERE party_material_id = ${pmId}::uuid`,
    );
  });
  await db.delete(partyMaterialIssues).where(eq(partyMaterialIssues.jobCardId, jcId));
  await db.delete(partyGrnLines).where(eq(partyGrnLines.partyGrnId, grnId));
  await db.delete(partyGrn).where(eq(partyGrn.id, grnId));
  await db.delete(jcOps).where(eq(jcOps.jobCardId, jcId));
  await db.delete(jobCards).where(eq(jobCards.id, jcId));
  await db.delete(jobWorkOrderLines).where(eq(jobWorkOrderLines.id, jwLineId));
  await db.delete(jobWorkOrders).where(eq(jobWorkOrders.id, jwId));
  await db.delete(partyMaterials).where(eq(partyMaterials.id, pmId));
});

const create = (qty: number, extra: Record<string, string> = {}) =>
  service.createPartyMaterialIssue(
    { issueDate: DAY, jobWorkOrderId: jwId, jobCardId: jcId, qty, ...extra },
    admin,
  );

let firstIssueId: string;

describe('ADR-332 — issuable carries the RM fields', () => {
  it('returns JWSO, line, RM, stock, order and net issued', async () => {
    const r = await service.getIssuableForJobCard(jcId, admin);
    expect(r).toMatchObject({
      jwLineId,
      jobWorkOrderId: jwId,
      jwCode: `${TAG}-JW`,
      jwLineNo: 1,
      partyMaterialId: pmId,
      partyStockQty: QTY,
      orderQty: QTY,
      netIssuedQty: 0,
      lineBalance: QTY,
      jcRemaining: QTY,
      issuable: QTY,
      blockedReason: null,
    });
    expect(r.rmItemCode).toBeTruthy();
  });
});

describe('ADR-332 — own-stock Store Issue refuses a Job-Work JC', () => {
  it('names the card and its JWSO line', async () => {
    const p = createStoreIssue(
      {
        issueDate: DAY,
        issueAgainst: 'job_card',
        jobCardId: jcId,
        issuedToText: 'Ravi',
        purpose: 'Turning',
        lines: [{ itemId, qty: 1 }],
      },
      admin,
    );
    await expect(p).rejects.toBeInstanceOf(ValidationError);
    await expect(p).rejects.toThrow(`${TAG}-JC is a Job Work card (${TAG}-JW Ln 1)`);
  });
});

describe('ADR-332 — Purpose / Issued To on a Customer Material Issue', () => {
  it('refuses a person who is not an active login of the company', async () => {
    await expect(
      create(1, { issuedToUserId: '00000000-0000-0000-0000-000000000000' }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('stores and returns them; the JC panel reads 8 / 0 / To Issue 0', async () => {
    const iss = await create(QTY, { purpose: 'Turning batch', issuedToUserId: admin.id });
    firstIssueId = iss.id;
    expect(iss.purpose).toBe('Turning batch');
    expect(iss.issuedToUserId).toBe(admin.id);
    expect(iss.issuedToText).toBeNull();
    expect(iss.issuedToName).toBeTruthy();

    const row = (
      await db.select().from(partyMaterialIssues).where(eq(partyMaterialIssues.id, iss.id))
    )[0]!;
    expect(row.purpose).toBe('Turning batch');
    expect(row.issuedToUserId).toBe(admin.id);

    const m = await getJcMaterial(jcId, admin);
    expect(m.lines).toEqual([]);
    expect(m.customerMaterial).toMatchObject({
      requiredQty: QTY,
      issuedQty: 8,
      returnedToStoreQty: 0,
      toIssueQty: 0,
      partyStockQty: 0,
    });
    expect(m.customerMaterial?.issues[0]).toMatchObject({ purpose: 'Turning batch' });
  });

  it('return 4 → To Issue 4; issue 4 (typed name) → To Issue 0', async () => {
    await service.returnPartyMaterialIssueToStore(
      firstIssueId,
      { qty: 4, reason: 'extra pieces' },
      admin,
    );
    let m = await getJcMaterial(jcId, admin);
    expect(m.customerMaterial).toMatchObject({
      issuedQty: 8,
      returnedToStoreQty: 4,
      toIssueQty: 4,
    });

    const second = await create(4, { issuedToText: 'Ravi K', purpose: 'Second batch' });
    expect(second.issuedToName).toBe('Ravi K');
    m = await getJcMaterial(jcId, admin);
    expect(m.customerMaterial).toMatchObject({
      issuedQty: 12,
      returnedToStoreQty: 4,
      toIssueQty: 0,
    });
    // Newest first.
    expect(m.customerMaterial?.issues[0]?.id).toBe(second.id);
  });
});

describe('ADR-332 — Issue Register lists the customer-RM issues', () => {
  it('kind customer_rm, correct total, paging without repeats', async () => {
    const all = await listStoreIssues({ jobCardId: jcId, limit: 50, offset: 0 }, admin);
    expect(all.total).toBe(2);
    expect(all.items.every((r) => r.kind === 'customer_rm')).toBe(true);
    expect(all.items[0]!.itemsSummary).toMatch(/ × 4$/);
    const p1 = await listStoreIssues({ jobCardId: jcId, limit: 1, offset: 0 }, admin);
    const p2 = await listStoreIssues({ jobCardId: jcId, limit: 1, offset: 1 }, admin);
    expect(p1.total).toBe(2);
    expect(p2.total).toBe(2);
    expect(p1.items[0]!.id).not.toBe(p2.items[0]!.id);

    const filtered = await listStoreIssues(
      {
        limit: 50,
        offset: 0,
        sf: JSON.stringify({
          filters: [{ field: 'kind', kind: 'values', values: ['customer_rm'] }],
        }),
        search: TAG,
      },
      admin,
    );
    expect(filtered.total).toBe(2);

    const lines = await listStoreIssueLines({ jobCardId: jcId, limit: 50, offset: 0 }, admin);
    expect(lines.total).toBe(2);
    expect(lines.items[0]!.lineId).toBe(lines.items[0]!.docId);
  });
});

describe('ADR-332 — §20.3: two issues for the last pieces at once', () => {
  it('exactly one wins and the JC never goes over its order qty', async () => {
    // Free 3 pieces: To Issue becomes 3.
    await service.returnPartyMaterialIssueToStore(
      firstIssueId,
      { qty: 3, reason: 'more extra' },
      admin,
    );
    const results = await Promise.allSettled([create(3), create(3)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    const m = await getJcMaterial(jcId, admin);
    const net = m.customerMaterial!.issuedQty - m.customerMaterial!.returnedToStoreQty;
    expect(net).toBe(QTY);
    expect(m.customerMaterial!.toIssueQty).toBe(0);
  });
});
