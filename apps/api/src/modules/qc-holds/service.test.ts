// QC Hold (ADR-340) — against the TEST database, on fixtures of its own.
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, like, notLike, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  activityLog,
  clients,
  items,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  ncRegister,
  opLog,
  partyGrn,
  partyGrnLines,
  partyMaterials,
  partyStockLedger,
  plans,
  productionOrders,
  qcHolds,
  routeCards,
  users,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { AuthorizationError, ConflictError, ValidationError } from '../../lib/errors';
import { asAccess } from '../../lib/test-access';
import { submitQcLog } from '../op-entry/service';
import { qcPartyGrn } from '../party-grn/qc';
import { createPartyGrn, getPartyGrnDetail, updatePartyGrn } from '../party-grn/service';
import { shortCloseProductionOrder } from '../production-orders/service';
import { placeQcOpHold } from './place-op-hold';
import { releaseQcHolds } from './release';

const PREFIX = 'TQH-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let itemId: string;
let clientId: string;
let jwId: string;
let jwLineId: string;
let pmId: string;
const jcIds: string[] = [];
const planIds: string[] = [];
const routeCardIds: string[] = [];

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u?.companyId) throw new Error('The TEST admin user is missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
  const own = { companyId: u.companyId, createdBy: u.id, updatedBy: u.id };
  const item = (
    await db
      .select({ id: items.id })
      .from(items)
      .where(
        and(eq(items.companyId, u.companyId), isNull(items.deletedAt), notLike(items.code, 'T%-%')),
      )
      .orderBy(asc(items.createdAt))
      .limit(1)
  )[0];
  if (!item) throw new Error('Need an item in the TEST company');
  itemId = item.id;
  clientId = (
    await db
      .insert(clients)
      .values({ ...own, code: `${PREFIX}CLI`, name: 'QC Hold test client' })
      .returning()
  )[0]!.id;
  jwId = (
    await db
      .insert(jobWorkOrders)
      .values({
        ...own,
        code: `${PREFIX}JW`,
        jwDate: '2026-08-04',
        clientId,
        customerName: 'QC Hold test client',
        status: 'open',
      })
      .returning()
  )[0]!.id;
  pmId = (
    await db
      .insert(partyMaterials)
      .values({
        ...own,
        code: `${PREFIX}PM`,
        name: 'QC Hold test material',
        uom: 'NOS',
        clientId,
        itemId,
      })
      .returning()
  )[0]!.id;
  jwLineId = (
    await db
      .insert(jobWorkOrderLines)
      .values({
        ...own,
        jobWorkOrderId: jwId,
        lineNo: 1,
        itemId,
        partyMaterialId: pmId,
        partName: `${PREFIX}PART`,
        uom: 'NOS',
        orderQty: 1000,
        status: 'open',
      })
      .returning()
  )[0]!.id;
});

afterAll(async () => {
  // qc_holds go with their line / operation (ON DELETE CASCADE).
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('innovic.ledger_maintenance', 'on', true)`);
    await tx.delete(partyStockLedger).where(eq(partyStockLedger.partyMaterialId, pmId));
  });
  const grns = await db
    .select({ id: partyGrn.id, code: partyGrn.code })
    .from(partyGrn)
    .where(eq(partyGrn.jobWorkOrderId, jwId));
  if (grns.length > 0) {
    const ids = grns.map((g) => g.id);
    const codes = grns.map((g) => g.code);
    const lines = await db
      .select({ id: partyGrnLines.id })
      .from(partyGrnLines)
      .where(inArray(partyGrnLines.partyGrnId, ids));
    const lineIds = lines.map((l) => l.id);
    await db.delete(ncRegister).where(inArray(ncRegister.partyGrnLineId, lineIds));
    await db.delete(partyGrnLines).where(inArray(partyGrnLines.partyGrnId, ids));
    await db.delete(partyGrn).where(inArray(partyGrn.id, ids));
    await db.delete(activityLog).where(inArray(activityLog.refId, codes));
  }
  if (planIds.length > 0) {
    await db.update(jobCards).set({ productionOrderId: null }).where(inArray(jobCards.id, jcIds));
    await db.delete(productionOrders).where(inArray(productionOrders.planId, planIds));
    await db.delete(plans).where(inArray(plans.id, planIds));
    await db.delete(routeCards).where(inArray(routeCards.id, routeCardIds));
  }
  if (jcIds.length > 0) {
    const ops = await db
      .select({ id: jcOps.id })
      .from(jcOps)
      .where(inArray(jcOps.jobCardId, jcIds));
    const opIds = ops.map((o) => o.id);
    await db.delete(ncRegister).where(inArray(ncRegister.jobCardId, jcIds));
    await db.delete(opLog).where(inArray(opLog.jcOpId, opIds));
    await db.delete(jcOps).where(inArray(jcOps.jobCardId, jcIds));
    await db.delete(jobCards).where(inArray(jobCards.id, jcIds));
  }
  await db.delete(activityLog).where(like(activityLog.refId, `${PREFIX}%`));
  await db.delete(jobWorkOrderLines).where(eq(jobWorkOrderLines.jobWorkOrderId, jwId));
  await db.delete(partyMaterials).where(eq(partyMaterials.id, pmId));
  await db.delete(jobWorkOrders).where(eq(jobWorkOrders.id, jwId));
  await db.delete(clients).where(eq(clients.id, clientId));
});

interface Receipt {
  grnId: string;
  lineId: string;
}

async function stock(): Promise<number> {
  const r = await db
    .select({ qty: partyMaterials.stockQty })
    .from(partyMaterials)
    .where(eq(partyMaterials.id, pmId));
  return Number(r[0]!.qty);
}

const lineOf = async (grnId: string) => (await getPartyGrnDetail(grnId, admin)).lines[0]!;

/** A Party GRN of `qty` pieces, nothing inspected. */
async function receive(qty: number): Promise<Receipt> {
  const grn = await createPartyGrn(
    {
      grnDate: '2026-08-04',
      jobWorkOrderId: jwId,
      dcNo: `DC-${randomUUID()}`,
      lines: [{ jwLineId, receivedQty: qty }],
    },
    admin,
  );
  return { grnId: grn.id, lineId: (await lineOf(grn.id)).id };
}

function hold(g: Receipt, holdQty: number, as: AuthContext = admin) {
  const line = { lineId: g.lineId, acceptedQty: 0, rejectedQty: 0, holdQty };
  return qcPartyGrn(g.grnId, { lines: [{ ...line, holdReason: 'Check size' }] }, as);
}
const accept = (g: Receipt, acceptedQty: number) =>
  qcPartyGrn(g.grnId, { lines: [{ lineId: g.lineId, acceptedQty, rejectedQty: 0 }] }, admin);

/** Exactly one of two requests fired together succeeds; returns why the other did not. */
async function oneWins(a: Promise<unknown>, b: Promise<unknown>): Promise<unknown> {
  const results = await Promise.allSettled([a, b]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  return (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason;
}

/** A Job Card with a QC operation first: all `qty` pieces are QC Pending. The
 *  process operation after it keeps an acceptance from crediting store stock. */
async function qcOp(qty: number): Promise<string> {
  const own = { companyId: admin.companyId!, createdBy: admin.id, updatedBy: admin.id };
  const jc = (
    await db
      .insert(jobCards)
      .values({
        ...own,
        code: `${PREFIX}JC-${jcIds.length + 1}`,
        jcDate: '2026-05-01',
        itemId,
        orderQty: qty,
        priority: 'normal',
      })
      .returning()
  )[0]!;
  jcIds.push(jc.id);
  const op = {
    ...own,
    jobCardId: jc.id,
    cycleTimeMin: '0.00',
    reworkQty: 0,
    outsourceCost: '0.00',
    outsourceSentQty: 0,
    outsourceReturnedQty: 0,
  };
  const ops = await db
    .insert(jcOps)
    .values([
      { ...op, opSeq: 1, operation: `${PREFIX}QC`, opType: 'qc', qcRequired: true },
      { ...op, opSeq: 2, operation: 'turn', opType: 'process', qcRequired: false },
    ])
    .returning();
  return ops.find((o) => o.opSeq === 1)!.id;
}

/** An open Production Order on the Job Card of `opId` (with a plan and route card of its own). */
async function orderFor(opId: string): Promise<string> {
  const own = { companyId: admin.companyId!, createdBy: admin.id, updatedBy: admin.id };
  const jcId = (await db.select().from(jcOps).where(eq(jcOps.id, opId)))[0]!.jobCardId;
  const n = planIds.length + 1;
  // Deleted: an item keeps one live route card, and this item already has its own.
  const rc = { ...own, itemId, code: `${PREFIX}RC-${n}`, deletedAt: new Date() };
  const [routeCard] = await db.insert(routeCards).values(rc).returning();
  routeCardIds.push(routeCard!.id);
  const [plan] = await db
    .insert(plans)
    .values({
      ...own,
      code: `${PREFIX}PLN-${n}`,
      planDate: '2026-05-01',
      planType: 'manufacture',
      jwLineId,
      itemId,
      orderQty: 10,
      planQty: 10,
    })
    .returning();
  planIds.push(plan!.id);
  const [order] = await db
    .insert(productionOrders)
    .values({
      ...own,
      code: `${PREFIX}PRO-${n}`,
      planId: plan!.id,
      planCodeText: plan!.code,
      itemId,
      itemCodeText: `${PREFIX}ITEM`,
      routeCardId: routeCard!.id,
      routeCardCodeText: rc.code,
      jobCardId: jcId,
      jcCodeText: `${PREFIX}JC`,
      orderQty: 10,
      targetDate: '2026-06-01',
    })
    .returning();
  await db.update(jobCards).set({ productionOrderId: order!.id }).where(eq(jobCards.id, jcId));
  return order!.id;
}

describe('QC Hold on a Party GRN line (ADR-340)', () => {
  it('10 received: accept 6, deviate 1, hold 2, then release and accept the last 3', async () => {
    const g = await receive(10);
    const before = await stock();
    const first = {
      lineId: g.lineId,
      acceptedQty: 6,
      rejectedQty: 1,
      rejectReason: 'Dent',
      holdQty: 2,
      holdReason: 'Check size',
    };
    await qcPartyGrn(g.grnId, { lines: [first] }, admin);
    const l = await lineOf(g.grnId);
    expect([l.acceptedQty, l.rejectedQty, l.qcPendingQty]).toEqual([6, 1, 3]);
    expect(l.qcHolds.map((h) => [h.holdQty, h.qcHoldReason])).toEqual([[2, 'Check size']]);
    expect(await stock()).toBe(before + 6);

    await expect(accept(g, 2)).rejects.toThrow(/2 on QC Hold: only 1 can be inspected/);
    expect(await stock()).toBe(before + 6);

    await releaseQcHolds({ holdIds: [l.qcHolds[0]!.id], releaseNote: 'Size is fine' }, admin);
    await accept(g, 3);
    const done = await lineOf(g.grnId);
    expect([done.acceptedQty, done.qcPendingQty, done.qcHolds.length]).toEqual([9, 0, 0]);
    expect(await stock()).toBe(before + 9);
  });

  it('a save that only holds is not an inspection: no QC date, no stock, no NC', async () => {
    const g = await receive(5);
    const before = await stock();
    await hold(g, 5);
    const row = (await db.select().from(partyGrnLines).where(eq(partyGrnLines.id, g.lineId)))[0]!;
    expect([row.qcAt, row.qcBy, row.acceptedQty, row.rejectedQty]).toEqual([null, null, 0, 0]);
    expect((await lineOf(g.grnId)).qcPendingQty).toBe(5);
    expect(await stock()).toBe(before);
    const ncs = await db.select().from(ncRegister).where(eq(ncRegister.partyGrnLineId, g.lineId));
    expect(ncs).toHaveLength(0);
  });

  it('two holds at once where only one fits: one wins', async () => {
    const g = await receive(10);
    expect(await oneWins(hold(g, 6), hold(g, 6))).toBeInstanceOf(ValidationError);
    expect((await lineOf(g.grnId)).qcHolds.map((h) => h.holdQty)).toEqual([6]);
  });

  it('two releases at once: the second is told it was already released', async () => {
    const g = await receive(4);
    await hold(g, 4);
    const holdIds = [(await lineOf(g.grnId)).qcHolds[0]!.id];
    const release = (releaseNote: string) => releaseQcHolds({ holdIds, releaseNote }, admin);
    const why = await oneWins(release('first'), release('second'));
    expect(why).toBeInstanceOf(ConflictError);
    expect((why as Error).message).toMatch(/already released by/);
    const logs = await db
      .select()
      .from(activityLog)
      .where(and(eq(activityLog.entityId, g.grnId), eq(activityLog.action, 'RELEASE_QC_HOLD')));
    expect(logs).toHaveLength(1);
  });

  it('releases all the picked holds or none', async () => {
    const g = await receive(4);
    await hold(g, 1);
    await hold(g, 2);
    const [a, b] = (await lineOf(g.grnId)).qcHolds;
    await releaseQcHolds({ holdIds: [a!.id], releaseNote: 'ok' }, admin);
    await expect(
      releaseQcHolds({ holdIds: [a!.id, b!.id], releaseNote: 'ok' }, admin),
    ).rejects.toThrow(ConflictError);
    expect((await lineOf(g.grnId)).qcHolds.map((h) => h.id)).toEqual([b!.id]);
  });

  it('refuses hold and release without QC Entry', async () => {
    const g = await receive(4);
    const viewer = () => asAccess(admin, { departments: { qc: 'L1' } });
    await expect(hold(g, 1, viewer())).rejects.toThrow(AuthorizationError);
    await hold(g, 1);
    const holdIds = [(await lineOf(g.grnId)).qcHolds[0]!.id];
    await expect(releaseQcHolds({ holdIds, releaseNote: 'ok' }, viewer())).rejects.toThrow(
      AuthorizationError,
    );
    expect((await lineOf(g.grnId)).qcHolds).toHaveLength(1);
  });

  it('refuses to change a held line, but not the rest of the Party GRN', async () => {
    const g = await receive(4);
    await hold(g, 1);
    const { updatedAt } = await getPartyGrnDetail(g.grnId, admin);
    const edit = { expectedUpdatedAt: updatedAt, lines: [{ id: g.lineId, receivedQty: 3 }] };
    await expect(updatePartyGrn(g.grnId, edit, admin)).rejects.toThrow(/Release the QC Hold first/);
    const same = {
      expectedUpdatedAt: updatedAt,
      remarks: 'header only',
      lines: [{ id: g.lineId, receivedQty: 4, remarks: '' }],
    };
    await updatePartyGrn(g.grnId, same, admin);
    expect((await getPartyGrnDetail(g.grnId, admin)).remarks).toBe('header only');
  });
});

describe('QC Hold on a Job Card operation (ADR-340)', () => {
  const holdOp = (jcOpId: string, holdQty: number) =>
    placeQcOpHold({ jcOpId, holdQty, holdReason: 'Check size' }, admin);
  const log = (jcOpId: string, qty: number) =>
    submitQcLog(
      { jcOpId, qty, rejectQty: 0, logDate: '2026-05-03', shift: 'day', operatorName: 'QC-Insp' },
      admin,
    );

  it('holds without an Op Log entry, and Submit QC is limited to the rest', async () => {
    const op = await qcOp(10);
    await holdOp(op, 4);
    expect(await db.select().from(opLog).where(eq(opLog.jcOpId, op))).toHaveLength(0);
    await expect(log(op, 7)).rejects.toThrow(/4 on QC Hold: only 6 can be inspected/);
  });

  it('a hold and an acceptance at once never pass QC Pending', async () => {
    const op = await qcOp(10);
    expect(await oneWins(holdOp(op, 6), log(op, 6))).toBeInstanceOf(ValidationError);
    const held = await db.select().from(qcHolds).where(eq(qcHolds.jcOpId, op));
    const logged = await db.select().from(opLog).where(eq(opLog.jcOpId, op));
    expect(held.length + logged.length).toBe(1);
  });

  const shortClose = (id: string) =>
    shortCloseProductionOrder(id, { reason: 'QC Hold test, stop the order' }, admin);

  it('a Production Order cannot be short closed while pieces are held', async () => {
    const op = await qcOp(10);
    const order = await orderFor(op);
    await holdOp(op, 4);
    await expect(shortClose(order)).rejects.toThrow(/Release the QC Hold first/);
    const held = await db.select().from(qcHolds).where(eq(qcHolds.jcOpId, op));
    await releaseQcHolds({ holdIds: [held[0]!.id], releaseNote: 'ok' }, admin);
    await shortClose(order);
    await expect(holdOp(op, 1)).rejects.toThrow(/short closed/);
  });

  it('no pieces can be held on a closed Production Order', async () => {
    const op = await qcOp(10);
    const id = await orderFor(op);
    await db.update(productionOrders).set({ status: 'closed' }).where(eq(productionOrders.id, id));
    await expect(holdOp(op, 1)).rejects.toThrow(/is closed — no pieces can be put on QC Hold/);
  });

  it('a hold and a short close at once: one wins', async () => {
    const op = await qcOp(10);
    const id = await orderFor(op);
    await oneWins(holdOp(op, 4), shortClose(id));
    const held = await db.select().from(qcHolds).where(eq(qcHolds.jcOpId, op));
    const [order] = await db.select().from(productionOrders).where(eq(productionOrders.id, id));
    expect(order!.status === 'short_closed').toBe(held.length === 0);
  });
});
