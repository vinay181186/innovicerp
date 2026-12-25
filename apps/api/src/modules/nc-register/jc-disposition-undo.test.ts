// Cancel decision on a JOB CARD NC (owner 24-Dec-2026, jc-disposition-undo.ts):
// Scrap / Use As Is / Rework / Repair go back to NC Raised with their effects
// taken back, or are refused naming what must be cancelled first.
// Against the TEST database, on fixtures of its own (prefix TCD-). Written, not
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
import { requestCancel } from '../cancel-requests/service';
import { submitOpLog, submitQcLog } from '../op-entry/service';
import { createNcRegister, disposeNcRegister } from './service';

const PREFIX = 'TCD-';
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
  // Rework / repair children raised off the fixtures go too.
  const children = await db
    .select({ id: jobCards.id })
    .from(jobCards)
    .where(inArray(jobCards.parentJobCardId, jcIds));
  const allJc = [...jcIds, ...children.map((c) => c.id)];
  await db.delete(cancelRequests).where(inArray(cancelRequests.docId, allJc));
  const ops = await db.select({ id: jcOps.id }).from(jcOps).where(inArray(jcOps.jobCardId, allJc));
  const opIds = ops.map((o) => o.id);
  const ncs = await db
    .select({ id: ncRegister.id })
    .from(ncRegister)
    .where(inArray(ncRegister.jobCardId, allJc));
  const ncIds = ncs.map((n) => n.id);
  if (ncIds.length > 0) {
    await db.delete(cancelRequests).where(inArray(cancelRequests.docId, ncIds));
    await db.delete(activityLog).where(inArray(activityLog.entityId, ncIds));
    await db
      .update(ncRegister)
      .set({ childJobCardId: null, splitFromNcId: null })
      .where(inArray(ncRegister.id, ncIds));
  }
  await db.update(jobCards).set({ parentNcId: null }).where(inArray(jobCards.id, allJc));
  await db.delete(ncRegister).where(inArray(ncRegister.jobCardId, allJc));
  if (opIds.length > 0) {
    await db.update(opLog).set({ reversalOfId: null }).where(inArray(opLog.jcOpId, opIds));
    await db.delete(opLog).where(inArray(opLog.jcOpId, opIds));
  }
  await db.delete(jcOps).where(inArray(jcOps.jobCardId, allJc));
  await db.delete(jobCards).where(
    inArray(
      jobCards.id,
      children.map((c) => c.id),
    ),
  );
  await db.delete(jobCards).where(inArray(jobCards.id, jcIds));
  await db.delete(activityLog).where(like(activityLog.refId, `${PREFIX}%`));
});

/** Op 1 QC (all `qty` pieces QC Pending), Op 2 process, Op 3 final QC. */
async function card(qty: number): Promise<{ jcId: string; ops: [string, string, string] }> {
  const own = { companyId: admin.companyId!, createdBy: admin.id, updatedBy: admin.id };
  const jc = (
    await db
      .insert(jobCards)
      .values({
        ...own,
        code: `${PREFIX}JC-${Date.now()}-${jcIds.length + 1}`,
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
  const rows = await db
    .insert(jcOps)
    .values([
      { ...op, opSeq: 1, operation: `${PREFIX}DIR`, opType: 'qc', qcRequired: true },
      { ...op, opSeq: 2, operation: 'turn', opType: 'process', qcRequired: false },
      { ...op, opSeq: 3, operation: `${PREFIX}FIN`, opType: 'qc', qcRequired: true },
    ])
    .returning();
  const bySeq = (s: number) => rows.find((o) => o.opSeq === s)!.id;
  return { jcId: jc.id, ops: [bySeq(1), bySeq(2), bySeq(3)] };
}

async function available(jcOpId: string): Promise<number> {
  const r = (await db.execute(sql`
    SELECT available FROM public.v_jc_op_status WHERE jc_op_id = ${jcOpId}::uuid
  `)) as unknown as Array<{ available: string | number }>;
  return Number(r[0]!.available);
}

const manualNc = (jcId: string, jcOpId: string, rejectedQty: number) =>
  createNcRegister(
    {
      ncDate: '2026-05-02',
      jobCardId: jcId,
      jcOpId,
      itemId,
      rejectedQty,
      reasonCategory: 'other',
      reason: `${PREFIX} dent`,
    },
    admin,
  );

const cancelDecision = (ncId: string) =>
  requestCancel(
    'nc_disposition',
    ncId,
    { reason: `${PREFIX} wrong decision`, approveNow: true },
    admin,
  );

const ncNow = async (id: string) =>
  (await db.select().from(ncRegister).where(eq(ncRegister.id, id)))[0]!;

describe('Cancel decision on a Job Card NC', () => {
  it('Scrap → back to NC Raised, nothing written off', async () => {
    const c = await card(10);
    const nc = await manualNc(c.jcId, c.ops[0], 1);
    await disposeNcRegister(nc.id, { action: 'scrap', scrapCost: 50 }, admin);
    await cancelDecision(nc.id);
    const after = await ncNow(nc.id);
    expect(after.status).toBe('pending');
    expect(after.disposition).toBeNull();
    expect(Number(after.failedQty)).toBe(0);
    expect(Number(after.scrapCost)).toBe(0);
  });

  it('Use As Is → one LOG-NC-…-REV reversal row, Available drops, back to NC Raised', async () => {
    const c = await card(10);
    const nc = await manualNc(c.jcId, c.ops[0], 2);
    await disposeNcRegister(nc.id, { action: 'use_as_is' }, admin);
    const before = await available(c.ops[1]);
    await cancelDecision(nc.id);
    const rev = await db
      .select()
      .from(opLog)
      .where(and(eq(opLog.jcOpId, c.ops[0]), eq(opLog.logNo, `LOG-NC-${nc.code}-REV`)));
    expect(rev).toHaveLength(1);
    expect(rev[0]!.qty).toBe(-2);
    expect(rev[0]!.reversalOfId).not.toBeNull();
    expect(before - (await available(c.ops[1]))).toBe(2);
    const after = await ncNow(nc.id);
    expect(after.status).toBe('pending');
    expect(Number(after.clearedQty)).toBe(0);
  });

  it('Use As Is on the last operation is refused (the pieces went to stock)', async () => {
    const c = await card(5);
    await submitQcLog(
      { jcOpId: c.ops[0], logDate: '2026-05-02', shift: 'day', qty: 5, rejectQty: 0 },
      admin,
    );
    await submitOpLog(
      { jcOpId: c.ops[1], qty: 5, rejectQty: 0, logDate: '2026-05-02', shift: 'day' },
      admin,
    );
    const nc = await manualNc(c.jcId, c.ops[2], 1);
    await disposeNcRegister(nc.id, { action: 'use_as_is' }, admin);
    await expect(cancelDecision(nc.id)).rejects.toThrow(/last operation/);
    expect((await ncNow(nc.id)).status).toBe('closed');
  });

  it('Use As Is is refused when the next operation already used the pieces', async () => {
    const c = await card(10);
    const nc = await manualNc(c.jcId, c.ops[0], 2);
    await submitQcLog(
      { jcOpId: c.ops[0], logDate: '2026-05-02', shift: 'day', qty: 8, rejectQty: 0 },
      admin,
    );
    await disposeNcRegister(nc.id, { action: 'use_as_is' }, admin);
    await submitOpLog(
      { jcOpId: c.ops[1], qty: 10, rejectQty: 0, logDate: '2026-05-02', shift: 'day' },
      admin,
    );
    await expect(cancelDecision(nc.id)).rejects.toThrow(/next operation/);
    const revs = await db
      .select()
      .from(opLog)
      .where(and(eq(opLog.jcOpId, c.ops[0]), like(opLog.logNo, 'LOG-NC-%-REV')));
    expect(revs).toHaveLength(0);
  });

  it('Rework with an untouched child → child card cancelled, NC back to NC Raised', async () => {
    const c = await card(10);
    const nc = await manualNc(c.jcId, c.ops[0], 2);
    await disposeNcRegister(nc.id, { action: 'rework' }, admin);
    const childId = (await ncNow(nc.id)).childJobCardId!;
    expect(childId).not.toBeNull();
    await cancelDecision(nc.id);
    const child = (await db.select().from(jobCards).where(eq(jobCards.id, childId)))[0]!;
    expect(child.cancelledAt).not.toBeNull();
    const after = await ncNow(nc.id);
    expect(after.status).toBe('pending');
    expect(after.childJobCardId).toBeNull();
    expect(after.reworkJcCodeText).toBeNull();
  });

  it('Rework is refused when work was recorded on the child card', async () => {
    const c = await card(10);
    const nc = await manualNc(c.jcId, c.ops[0], 2);
    await disposeNcRegister(nc.id, { action: 'rework' }, admin);
    const childId = (await ncNow(nc.id)).childJobCardId!;
    const childOp = (
      await db
        .select({ id: jcOps.id, opType: jcOps.opType })
        .from(jcOps)
        .where(and(eq(jcOps.jobCardId, childId), isNull(jcOps.deletedAt)))
        .orderBy(asc(jcOps.opSeq))
        .limit(1)
    )[0]!;
    // A Start entry is enough — any entry on the child refuses.
    await db.insert(opLog).values({
      companyId: admin.companyId!,
      jcOpId: childOp.id,
      logNo: `${PREFIX}START`,
      logType: 'start',
      logDate: '2026-05-02',
      shift: 'day',
      qty: 0,
      rejectQty: 0,
      createdBy: admin.id,
    });
    await expect(cancelDecision(nc.id)).rejects.toThrow(/work was recorded on it/);
    expect((await ncNow(nc.id)).childJobCardId).toBe(childId);
  });

  it('an NC raised on a rework card is refused (not available yet)', async () => {
    const c = await card(10);
    const parentNc = await manualNc(c.jcId, c.ops[0], 2);
    await disposeNcRegister(parentNc.id, { action: 'rework' }, admin);
    const childId = (await ncNow(parentNc.id)).childJobCardId!;
    const childOp = (
      await db
        .select({ id: jcOps.id })
        .from(jcOps)
        .where(and(eq(jcOps.jobCardId, childId), isNull(jcOps.deletedAt)))
        .orderBy(asc(jcOps.opSeq))
        .limit(1)
    )[0]!;
    const nc = await manualNc(childId, childOp.id, 1);
    await disposeNcRegister(nc.id, { action: 'scrap' }, admin);
    await expect(cancelDecision(nc.id)).rejects.toThrow(/rework \/ repair card/);
  });

  it('Return to Vendor is refused (not available yet)', async () => {
    const c = await card(10);
    const nc = await manualNc(c.jcId, c.ops[0], 1);
    // Fixture shortcut: an in-house op cannot be returned to a vendor through
    // the screen, so the decided state is written directly.
    await db
      .update(ncRegister)
      .set({ status: 'disposed', disposition: 'return_to_vendor' })
      .where(eq(ncRegister.id, nc.id));
    await expect(cancelDecision(nc.id)).rejects.toThrow(/not available for .* yet/);
  });
});
