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
  qcAssignments,
  qcHolds,
  taskNotices,
  tasks,
  users,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { ConflictError, ValidationError } from '../../lib/errors';
import { decideCancelRequest, requestCancel } from '../cancel-requests/service';
import { submitOpLog, submitQcLog } from '../op-entry/service';
import { createNcRegister, disposeNcRegister, softDeleteNcRegister } from './service';

const PREFIX = 'TNX-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let itemId: string;
const jcIds: string[] = [];
const taskIds: string[] = [];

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
  if (taskIds.length > 0) {
    await db.delete(taskNotices).where(inArray(taskNotices.taskId, taskIds));
    await db.delete(tasks).where(inArray(tasks.id, taskIds));
  }
  if (jcIds.length === 0) return;
  await db.delete(cancelRequests).where(inArray(cancelRequests.docId, jcIds));
  const ops = await db.select({ id: jcOps.id }).from(jcOps).where(inArray(jcOps.jobCardId, jcIds));
  const opIds = ops.map((o) => o.id);
  if (opIds.length > 0) await db.delete(qcAssignments).where(inArray(qcAssignments.jcOpId, opIds));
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

  it('a disposed NC is refused — cancel the decision first', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    await disposeNcRegister(nc.id, { action: 'scrap' }, admin);
    await expect(cancelNow(nc.id)).rejects.toThrow(/cancel the decision first/);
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

/** A Job Card with the given route (op_seq 1, 2, 3 …); returns the op ids in order. */
async function cardOf(
  qty: number,
  route: Array<{ opType: 'qc' | 'process'; qcRequired: boolean; name: string }>,
  extra: Partial<typeof jobCards.$inferInsert> = {},
): Promise<{ jcId: string; jcCode: string; ops: string[] }> {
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
        ...extra,
      })
      .returning()
  )[0]!;
  jcIds.push(jc.id);
  const base = {
    ...own,
    jobCardId: jc.id,
    cycleTimeMin: '0.00',
    reworkQty: 0,
    outsourceCost: '0.00',
    outsourceSentQty: 0,
    outsourceReturnedQty: 0,
  };
  const rows = await db
    .insert(jcOps)
    .values(
      route.map((o, i) => ({
        ...base,
        opSeq: i + 1,
        operation: `${PREFIX}${o.name}`,
        opType: o.opType,
        qcRequired: o.qcRequired,
      })),
    )
    .returning();
  rows.sort((a, b) => a.opSeq - b.opSeq);
  return { jcId: jc.id, jcCode: jc.code, ops: rows.map((r) => r.id) };
}

describe('ADR-346 review fixes', () => {
  it('F1 — QC Required process op: 10 completed / 10 QC Pending → manual NC 1 → QC Pending 9 (a qc row)', async () => {
    const c = await cardOf(10, [
      { opType: 'process', qcRequired: true, name: 'TURNQC' },
      { opType: 'qc', qcRequired: true, name: 'FIN' },
    ]);
    await submitOpLog(
      { jcOpId: c.ops[0]!, qty: 10, rejectQty: 0, logDate: '2026-05-02', shift: 'day' },
      admin,
    );
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 10, available: 0 });
    const nc = await manualNc(c, c.ops[0]!, 1);
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 9, available: 0 });
    const log = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    expect(log.logType).toBe('qc');
    expect(log.qcUserId).toBe(admin.id);
    // 10 is more than the 9 left in QC Pending.
    await expect(manualNc(c, c.ops[0]!, 10)).rejects.toThrow(/Only 9 left in QC Pending/);
  });

  it('F2 — last QC-pending piece: qc_call task closes, qc_attended_date stamped, cascade runs', async () => {
    const c = await cardOf(2, [{ opType: 'qc', qcRequired: true, name: 'FINAL' }]);
    const t = (
      await db
        .insert(tasks)
        .values({
          companyId: admin.companyId!,
          code: `${PREFIX}T-1`,
          title: `${PREFIX} QC call`,
          assignedBy: admin.id,
          linkedRefType: 'qc_call',
          linkedRefId: c.ops[0]!,
          createdBy: admin.id,
          updatedBy: admin.id,
        })
        .returning()
    )[0]!;
    taskIds.push(t.id);
    await submitQcLog(
      { jcOpId: c.ops[0]!, logDate: '2026-05-02', shift: 'day', qty: 1, rejectQty: 0 },
      admin,
    );
    expect((await db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!.status).not.toBe(
      'completed',
    );
    await manualNc(c, c.ops[0]!, 1);
    expect((await figures(c.ops[0]!)).qcPending).toBe(0);
    expect((await db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!.status).toBe('completed');
    const op = (await db.select().from(jcOps).where(eq(jcOps.id, c.ops[0]!)))[0]!;
    expect(op.qcAttendedDate).toBe('2026-05-02');
    // The open NC still holds the piece, so the card is not complete and the
    // cascade (which ran) closes nothing.
    expect(
      (await db.select().from(jobCards).where(eq(jobCards.id, c.jcId)))[0]!.closedAt,
    ).toBeNull();
  });

  it('F2 — rework child terminal QC: manual NC leaves the parent NC failed_qty unchanged (rejects stay on their own NC)', async () => {
    // onRecoveryJobCardQc books only ACCEPTED pieces upstream; a child's
    // rejected pieces stay in rework on their own NC (recovery.ts docstring).
    const parent = await card(10);
    const parentNc = await manualNc(parent, parent.qcOpId, 2);
    const child = await cardOf(2, [{ opType: 'qc', qcRequired: true, name: 'RWQC' }], {
      parentJobCardId: parent.jcId,
      parentNcId: parentNc.id,
      recoveryKind: 'rework',
    });
    await manualNc({ jcId: child.jcId }, child.ops[0]!, 1);
    const p = (await db.select().from(ncRegister).where(eq(ncRegister.id, parentNc.id)))[0]!;
    expect(Number(p.failedQty)).toBe(0);
    expect(Number(p.clearedQty)).toBe(0);
  });

  it('F4 — op on hold → Cancel NC refused; released → allowed', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    await db
      .update(jcOps)
      .set({ holdKind: 'manual', holdReason: `${PREFIX} hold`, heldAt: new Date() })
      .where(eq(jcOps.id, c.qcOpId));
    await expect(cancelNow(nc.id)).rejects.toThrow(/is on hold/);
    expect((await figures(c.qcOpId)).qcPending).toBe(9);
    await db
      .update(jcOps)
      .set({ holdKind: null, holdReason: null, heldAt: null })
      .where(eq(jcOps.id, c.qcOpId));
    await cancelNow(nc.id);
    expect((await figures(c.qcOpId)).qcPending).toBe(10);
  });

  it('F4 — a pending Cancel JC request → Cancel NC refused', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    const jc = (await db.select().from(jobCards).where(eq(jobCards.id, c.jcId)))[0]!;
    await db.insert(cancelRequests).values({
      companyId: admin.companyId!,
      docType: 'job_card',
      docId: c.jcId,
      docCode: jc.code,
      reason: `${PREFIX} cancel jc`,
      status: 'pending',
      requestedBy: admin.id,
      createdBy: admin.id,
      updatedBy: admin.id,
    });
    await expect(cancelNow(nc.id)).rejects.toThrow(/cancel request pending/);
    expect((await figures(c.qcOpId)).qcPending).toBe(9);
  });

  it('F5 — CLOSED card refuses with the Use As Is way out; not closed → allowed', async () => {
    const c = await card(10);
    const nc = await manualNc(c, c.qcOpId, 1);
    await db.update(jobCards).set({ closedAt: new Date() }).where(eq(jobCards.id, c.jcId));
    await expect(cancelNow(nc.id)).rejects.toThrow(/dispose this NC as Use As Is/);
    await db.update(jobCards).set({ closedAt: null }).where(eq(jobCards.id, c.jcId));
    await cancelNow(nc.id);
    expect((await figures(c.qcOpId)).qcPending).toBe(10);
  });

  it('F6 — the NCX row carries the operator / machine of the row that took the pieces', async () => {
    const c = await card(5);
    await submitQcLog(
      { jcOpId: c.qcOpId, logDate: '2026-05-02', shift: 'day', qty: 5, rejectQty: 0 },
      admin,
    );
    const nc = await createNcRegister(
      {
        ncDate: '2026-05-02',
        jobCardId: c.jcId,
        jcOpId: c.procOpId,
        itemId,
        rejectedQty: 2,
        reasonCategory: 'other',
        reason: `${PREFIX} dent`,
        operatorText: `${PREFIX}OPR`,
        machineCodeText: `${PREFIX}M1`,
      },
      admin,
    );
    expect((await figures(c.procOpId)).available).toBe(3);
    await cancelNow(nc.id);
    expect((await figures(c.procOpId)).available).toBe(5);
    const orig = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    const ncx = (
      await db
        .select()
        .from(opLog)
        .where(and(eq(opLog.jcOpId, c.procOpId), like(opLog.logNo, 'NCX-%')))
    )[0]!;
    expect(ncx.logType).toBe('complete');
    expect(ncx.rejectQty).toBe(-2);
    expect(ncx.operatorName).toBe(orig.operatorName);
    expect(ncx.operatorId).toBe(orig.operatorId);
    expect(ncx.machineId).toBe(orig.machineId);
    expect(ncx.machineCodeText).toBe(`${PREFIX}M1`);
  });
});

describe('ADR-346 review round 2', () => {
  it('R1 — source SO line closed → Cancel NC refused with the Use As Is way out, nothing moves', async () => {
    // Read-only use of an existing closed line: the card only points at it.
    const line = (await db.execute(sql`
      SELECT id FROM public.sales_order_lines
       WHERE company_id = ${admin.companyId}::uuid AND deleted_at IS NULL AND status = 'closed'
       LIMIT 1
    `)) as unknown as Array<{ id: string }>;
    if (!line[0]) throw new Error('Need a closed SO line in the TEST company');
    const c = await cardOf(10, [{ opType: 'qc', qcRequired: true, name: 'R1QC' }], {
      sourceSoLineId: line[0].id,
    });
    const nc = await manualNc(c, c.ops[0]!, 1);
    expect((await figures(c.ops[0]!)).qcPending).toBe(9);
    await expect(cancelNow(nc.id)).rejects.toThrow(/order line for .* is closed/);
    await expect(cancelNow(nc.id)).rejects.toThrow(/dispose this NC as Use As Is/);
    expect((await figures(c.ops[0]!)).qcPending).toBe(9);
    const row = (await db.select().from(ncRegister).where(eq(ncRegister.id, nc.id)))[0]!;
    expect(row.status).toBe('pending');
  });

  it('R3 — QC Required process op, Available 10 / QC Pending 0 → manual NC 1 → complete row, Available 9', async () => {
    const c = await cardOf(10, [
      { opType: 'process', qcRequired: true, name: 'R3A' },
      { opType: 'qc', qcRequired: true, name: 'FIN' },
    ]);
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 0, available: 10 });
    await expect(manualNc(c, c.ops[0]!, 11)).rejects.toThrow(
      /Only 0 free in QC Pending and 10 Available/,
    );
    const nc = await manualNc(c, c.ops[0]!, 1);
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 0, available: 9 });
    const log = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    expect(log.logType).toBe('complete');
    expect(log.qcUserId).toBeNull();
    // Cancel puts it back in Available.
    await cancelNow(nc.id);
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 0, available: 10 });
  });

  it('R3 — QC Required process op with QC Pending 10 → manual NC 1 → qc row, QC Pending 9', async () => {
    const c = await cardOf(10, [
      { opType: 'process', qcRequired: true, name: 'R3B' },
      { opType: 'qc', qcRequired: true, name: 'FIN' },
    ]);
    await submitOpLog(
      { jcOpId: c.ops[0]!, qty: 10, rejectQty: 0, logDate: '2026-05-02', shift: 'day' },
      admin,
    );
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 10, available: 0 });
    const nc = await manualNc(c, c.ops[0]!, 1);
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 9, available: 0 });
    const log = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    expect(log.logType).toBe('qc');
  });

  it('R3 — QC Required process op, QC Pending 1 / Available 8 → manual NC 4 → complete row, Available 4', async () => {
    const c = await cardOf(9, [
      { opType: 'process', qcRequired: true, name: 'R3C' },
      { opType: 'qc', qcRequired: true, name: 'FIN' },
    ]);
    await submitOpLog(
      { jcOpId: c.ops[0]!, qty: 1, rejectQty: 0, logDate: '2026-05-02', shift: 'day' },
      admin,
    );
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 1, available: 8 });
    await expect(manualNc(c, c.ops[0]!, 9)).rejects.toThrow(
      /Only 1 free in QC Pending and 8 Available/,
    );
    const nc = await manualNc(c, c.ops[0]!, 4);
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 1, available: 4 });
    const log = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    expect(log.logType).toBe('complete');
  });

  it('R3 — QC Required process op, QC Pending 3 all on QC Hold / Available 10 → manual NC 2 → complete row', async () => {
    const c = await cardOf(13, [
      { opType: 'process', qcRequired: true, name: 'R3D' },
      { opType: 'qc', qcRequired: true, name: 'FIN' },
    ]);
    await submitOpLog(
      { jcOpId: c.ops[0]!, qty: 3, rejectQty: 0, logDate: '2026-05-02', shift: 'day' },
      admin,
    );
    await db.insert(qcHolds).values({
      companyId: admin.companyId!,
      jcOpId: c.ops[0]!,
      holdQty: 3,
      holdReason: `${PREFIX} hold`,
      createdBy: admin.id,
      updatedBy: admin.id,
    });
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 3, available: 10 });
    const nc = await manualNc(c, c.ops[0]!, 2);
    expect(await figures(c.ops[0]!)).toEqual({ qcPending: 3, available: 8 });
    const log = (await db.select().from(opLog).where(eq(opLog.id, nc.qcLogId!)))[0]!;
    expect(log.logType).toBe('complete');
  });

  it('R4 — manual NC on a QC op leaves qc_attended_date unchanged, stamps qc_call_date', async () => {
    const c = await cardOf(5, [{ opType: 'qc', qcRequired: true, name: 'R4D' }]);
    const before = (await db.select().from(jcOps).where(eq(jcOps.id, c.ops[0]!)))[0]!;
    expect(before.qcAttendedDate).toBeNull();
    await manualNc(c, c.ops[0]!, 1);
    const after = (await db.select().from(jcOps).where(eq(jcOps.id, c.ops[0]!)))[0]!;
    expect(after.qcAttendedDate).toBeNull();
    expect(after.qcCallDate).toBe('2026-05-02');
  });

  it("R4 — cancel re-opens QC Pending on an assigned call → the inspector's QC call task is open again", async () => {
    const c = await cardOf(2, [{ opType: 'qc', qcRequired: true, name: 'R4T' }]);
    const t = (
      await db
        .insert(tasks)
        .values({
          companyId: admin.companyId!,
          code: `${PREFIX}T-R4`,
          title: `${PREFIX} QC call`,
          assignedBy: admin.id,
          assignedTo: admin.id,
          linkedRefType: 'qc_call',
          linkedRefId: c.ops[0]!,
          createdBy: admin.id,
          updatedBy: admin.id,
        })
        .returning()
    )[0]!;
    taskIds.push(t.id);
    await db.insert(qcAssignments).values({
      companyId: admin.companyId!,
      jcOpId: c.ops[0]!,
      inspectorUserId: admin.id,
      inspectorName: `${PREFIX}INSP`,
      taskId: t.id,
      createdBy: admin.id,
      updatedBy: admin.id,
    });
    // The NC takes both pieces → QC Pending 0 → the call's task closes.
    const nc = await manualNc(c, c.ops[0]!, 2);
    expect((await figures(c.ops[0]!)).qcPending).toBe(0);
    expect((await db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!.status).toBe('completed');
    await cancelNow(nc.id);
    expect((await figures(c.ops[0]!)).qcPending).toBe(2);
    const a = (
      await db.select().from(qcAssignments).where(eq(qcAssignments.jcOpId, c.ops[0]!))
    )[0]!;
    expect(a.taskId).not.toBe(t.id);
    const reopened = (await db.select().from(tasks).where(eq(tasks.id, a.taskId!)))[0]!;
    taskIds.push(reopened.id);
    expect(reopened.assignedTo).toBe(admin.id);
    expect(reopened.linkedRefType).toBe('qc_call');
    expect(reopened.linkedRefId).toBe(c.ops[0]!);
    expect(['todo', 'in_progress']).toContain(reopened.status);
  });
  it('R4 — cancel with an OPEN QC call task held by someone else → that task is untouched, cancel succeeds', async () => {
    const c = await cardOf(2, [{ opType: 'qc', qcRequired: true, name: 'R4O' }]);
    const other = (
      await db
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            eq(users.companyId, admin.companyId!),
            isNull(users.deletedAt),
            sql`${users.id} <> ${admin.id}::uuid`,
          ),
        )
        .limit(1)
    )[0];
    if (!other) throw new Error('Need a second user in the TEST company');
    const nc = await manualNc(c, c.ops[0]!, 1);
    const t = (
      await db
        .insert(tasks)
        .values({
          companyId: admin.companyId!,
          code: `${PREFIX}T-R4O`,
          title: `${PREFIX} QC call`,
          assignedBy: admin.id,
          assignedTo: other.id,
          linkedRefType: 'qc_call',
          linkedRefId: c.ops[0]!,
          createdBy: admin.id,
          updatedBy: admin.id,
        })
        .returning()
    )[0]!;
    taskIds.push(t.id);
    await db.insert(qcAssignments).values({
      companyId: admin.companyId!,
      jcOpId: c.ops[0]!,
      inspectorUserId: admin.id,
      inspectorName: `${PREFIX}INSP`,
      createdBy: admin.id,
      updatedBy: admin.id,
    });
    await cancelNow(nc.id);
    expect((await figures(c.ops[0]!)).qcPending).toBe(2);
    const after = (await db.select().from(tasks).where(eq(tasks.id, t.id)))[0]!;
    expect(after.assignedTo).toBe(other.id);
    expect(after.status).toBe(t.status);
    const calls = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.linkedRefType, 'qc_call'), eq(tasks.linkedRefId, c.ops[0]!)));
    expect(calls.map((x) => x.id)).toEqual([t.id]);
  });

  it('R4 — cancel when the inspector cannot be given a task → cancel succeeds, no task raised', async () => {
    const c = await cardOf(2, [{ opType: 'qc', qcRequired: true, name: 'R4N' }]);
    const gone = (
      await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.companyId, admin.companyId!), eq(users.isActive, false)))
        .limit(1)
    )[0];
    if (!gone) throw new Error('Need an inactive user in the TEST company');
    const nc = await manualNc(c, c.ops[0]!, 2);
    await db.insert(qcAssignments).values({
      companyId: admin.companyId!,
      jcOpId: c.ops[0]!,
      inspectorUserId: gone.id,
      inspectorName: `${PREFIX}INSP`,
      createdBy: admin.id,
      updatedBy: admin.id,
    });
    await cancelNow(nc.id);
    expect((await figures(c.ops[0]!)).qcPending).toBe(2);
    expect((await db.select().from(ncRegister).where(eq(ncRegister.id, nc.id)))[0]!.status).toBe(
      'cancelled',
    );
    const calls = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.linkedRefType, 'qc_call'), eq(tasks.linkedRefId, c.ops[0]!)));
    expect(calls).toEqual([]);
  });
});
