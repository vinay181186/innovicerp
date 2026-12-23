// ADR-346 — manual NC takes its pieces off the op; Cancel NC puts them back.
// Against the TEST database, on fixtures of its own (prefix TNX-). Written, not
// run by the backend agent (house rules: the api suite is run on purpose only).
import { and, asc, eq, inArray, isNull, like, notLike, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  activityLog,
  cancelRequests,
  items,
  jcOps,
  jobCards,
  ncRegister,
  opLog,
  users,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { ConflictError, ValidationError } from '../../lib/errors';
import { decideCancelRequest, requestCancel } from '../cancel-requests/service';
import { submitQcLog } from '../op-entry/service';
import { createNcRegister, disposeNcRegister, softDeleteNcRegister } from './service';

const PREFIX = 'TNX-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let itemId: string;
const jcIds: string[] = [];

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u?.companyId) throw new Error('The TEST admin user is missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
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
});

afterAll(async () => {
  if (jcIds.length === 0) return;
  const ops = await db.select({ id: jcOps.id }).from(jcOps).where(inArray(jcOps.jobCardId, jcIds));
  const opIds = ops.map((o) => o.id);
  const ncs = await db
    .select({ id: ncRegister.id })
    .from(ncRegister)
    .where(inArray(ncRegister.jobCardId, jcIds));
  const ncIds = ncs.map((n) => n.id);
  if (ncIds.length > 0) {
    await db.delete(cancelRequests).where(inArray(cancelRequests.docId, ncIds));
    await db.delete(activityLog).where(inArray(activityLog.entityId, ncIds));
  }
  await db.delete(ncRegister).where(inArray(ncRegister.jobCardId, jcIds));
  if (opIds.length > 0) await db.delete(opLog).where(inArray(opLog.jcOpId, opIds));
  await db.delete(jcOps).where(inArray(jcOps.jobCardId, jcIds));
  await db.delete(jobCards).where(inArray(jobCards.id, jcIds));
  await db.delete(activityLog).where(like(activityLog.refId, `${PREFIX}%`));
});

/** A Job Card whose first op is QC (all `qty` pieces QC Pending) and whose
 *  second op is a process op (nothing Available until QC accepts). */
async function card(qty: number): Promise<{ jcId: string; qcOpId: string; procOpId: string }> {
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
      { ...op, opSeq: 1, operation: `${PREFIX}DIR`, opType: 'qc', qcRequired: true },
      { ...op, opSeq: 2, operation: 'turn', opType: 'process', qcRequired: false },
      { ...op, opSeq: 3, operation: `${PREFIX}FIN`, opType: 'qc', qcRequired: true },
    ])
    .returning();
  return {
    jcId: jc.id,
    qcOpId: ops.find((o) => o.opSeq === 1)!.id,
    procOpId: ops.find((o) => o.opSeq === 2)!.id,
  };
}

async function figures(jcOpId: string): Promise<{ qcPending: number; available: number }> {
  const r = (await db.execute(sql`
    SELECT qc_pending AS "qcPending", available
    FROM public.v_jc_op_status WHERE jc_op_id = ${jcOpId}::uuid
  `)) as unknown as Array<{ qcPending: string | number; available: string | number }>;
  return { qcPending: Number(r[0]!.qcPending), available: Number(r[0]!.available) };
}

const manualNc = (c: { jcId: string }, jcOpId: string, rejectedQty: number) =>
  createNcRegister(
    {
      ncDate: '2026-05-02',
      jobCardId: c.jcId,
      jcOpId,
      itemId,
      rejectedQty,
      reasonCategory: 'other',
      reason: `${PREFIX} dent`,
    },
    admin,
  );

const cancelNow = (ncId: string) =>
  requestCancel('nc', ncId, { reason: `${PREFIX} wrong entry`, approveNow: true }, admin);

/** Exactly one of two requests fired together succeeds; returns why the other did not. */
async function oneWins(a: Promise<unknown>, b: Promise<unknown>): Promise<unknown> {
  const results = await Promise.allSettled([a, b]);
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  return (results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason;
}

describe('manual NC takes its pieces off the operation (ADR-346 A)', () => {
  it('QC op: 1 of 10 leaves QC Pending, the NC points at the entry; 11 is refused', async () => {
    const c = await card(10);
    await expect(manualNc(c, c.qcOpId, 11)).rejects.toThrow(/Only 10 left in QC Pending/);
    const nc = await manualNc(c, c.qcOpId, 1);
    expect(nc.qcLogId).not.toBeNull();
    expect((await figures(c.qcOpId)).qcPending).toBe(9);
    const log = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    expect(log.logType).toBe('qc');
    expect(log.qty).toBe(0);
    expect(log.rejectQty).toBe(1);
    // QC can no longer accept the deviated piece.
    await expect(
      submitQcLog(
        { jcOpId: c.qcOpId, logDate: '2026-05-02', shift: 'day', qty: 10, rejectQty: 0 },
        admin,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('process op: capped at Available; nothing there → "Nothing left"', async () => {
    const c = await card(5);
    await expect(manualNc(c, c.procOpId, 1)).rejects.toThrow(/Nothing left on Op/);
    await submitQcLog(
      { jcOpId: c.qcOpId, logDate: '2026-05-02', shift: 'day', qty: 5, rejectQty: 0 },
      admin,
    );
    await expect(manualNc(c, c.procOpId, 6)).rejects.toThrow(/Only 5 Available/);
    const nc = await manualNc(c, c.procOpId, 2);
    expect((await figures(c.procOpId)).available).toBe(3);
    const log = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    expect(log.logType).toBe('complete');
  });

  it('§20.3 — manual NC and QC accept race for the last piece: exactly one wins', async () => {
    const c = await card(1);
    const why = await oneWins(
      manualNc(c, c.qcOpId, 1),
      submitQcLog(
        { jcOpId: c.qcOpId, logDate: '2026-05-02', shift: 'day', qty: 1, rejectQty: 0 },
        admin,
      ),
    );
    expect(why).toBeInstanceOf(ValidationError);
    expect((await figures(c.qcOpId)).qcPending).toBe(0);
  });
});

describe('Cancel NC (ADR-346 B)', () => {
  it('approved cancel → Cancelled, pieces back in QC Pending, one NCX row', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    const res = await cancelNow(nc.id);
    expect(res.cancelled).toBe(true);
    const row = (await db.select().from(ncRegister).where(eq(ncRegister.id, nc.id)))[0]!;
    expect(row.status).toBe('cancelled');
    expect(row.cancelledBy).toBe(admin.id);
    expect((await figures(c.qcOpId)).qcPending).toBe(10);
    const putBacks = await db
      .select()
      .from(opLog)
      .where(and(eq(opLog.jcOpId, c.qcOpId), like(opLog.logNo, 'NCX-%')));
    expect(putBacks).toHaveLength(1);
    expect(putBacks[0]!.rejectQty).toBe(-1);
    expect(putBacks[0]!.reversalOfId).toBeNull();
  });

  it('approving the same cancel twice: the second is a conflict, one put-back only', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 2);
    const req = await requestCancel(
      'nc',
      nc.id,
      { reason: `${PREFIX} twice`, approveNow: false },
      admin,
    );
    const id = req.request.id;
    const why = await oneWins(
      decideCancelRequest(id, { decision: 'approve' }, admin),
      decideCancelRequest(id, { decision: 'approve' }, admin),
    );
    expect(why).toBeInstanceOf(ConflictError);
    const putBacks = await db
      .select()
      .from(opLog)
      .where(and(eq(opLog.jcOpId, c.qcOpId), like(opLog.logNo, 'NCX-%')));
    expect(putBacks).toHaveLength(1);
    expect((await figures(c.qcOpId)).qcPending).toBe(10);
  });

  it('a disposed NC is refused — undo the decision first', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    await disposeNcRegister(nc.id, { action: 'scrap' }, admin);
    await expect(cancelNow(nc.id)).rejects.toThrow(/undo the decision first/);
  });

  it('a pending cancel request blocks a decision on the NC', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    await requestCancel('nc', nc.id, { reason: `${PREFIX} wait`, approveNow: false }, admin);
    await expect(disposeNcRegister(nc.id, { action: 'scrap' }, admin)).rejects.toThrow(
      /cancel request pending/,
    );
  });

  it('Delete is refused once the NC took pieces off its operation', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    await expect(softDeleteNcRegister(nc.id, admin)).rejects.toThrow(/use Cancel NC, not Delete/);
  });
});
