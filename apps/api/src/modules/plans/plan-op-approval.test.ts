// Plan operation approval (ADR-202 line approval, phase 2): with Document Edit
// Approval ON, a plan nothing was made from edits directly; once a Production
// Order / Job Card / Purchase Request hangs off it the edit is staged — the
// plan's own fields and each operation change one box (`op:<opSeq>:<attr>`,
// `op:add:<n>`, `op:remove:<opSeq>`, labelled as the Job Card labels its ops),
// the writer rehearsed at request time and replayed at approval.
//
// Integration test (real database). Written, not run — run it on the TEST
// stack only (house rules: never against production).

import { and, eq, inArray, isNull, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentEditStagedResult, PlanOpInput } from '@innovic/shared';
import { db } from '../../db/client';
import {
  activityLog,
  approvalConfig,
  documentEditRequests,
  items,
  planOps,
  plans,
  purchaseRequests,
  users,
} from '../../db/schema';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { ConflictError } from '../../lib/errors';
import { decideDocumentEdit } from '../document-edits/service';
import * as service from './service';

const TEST_PREFIX = 'TPLOA-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let itemId: string;
let cfgExisted = false;
let origDocEditApproval = false;
const prIds: string[] = [];

beforeAll(async () => {
  const rows = await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1);
  const u = rows[0];
  if (!u || !u.companyId) throw new Error('Seed admin missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
  await db.delete(items).where(like(items.code, `${TEST_PREFIX}%`));
  const ins = await db
    .insert(items)
    .values({
      companyId: u.companyId,
      code: `${TEST_PREFIX}ITEM`,
      name: 'Plan op approval item',
      revision: 'A',
      uom: 'NOS',
      itemType: 'component',
      createdBy: admin.id,
      updatedBy: admin.id,
    })
    .returning();
  itemId = ins[0]!.id;

  const cfg = await db
    .select()
    .from(approvalConfig)
    .where(eq(approvalConfig.companyId, u.companyId))
    .limit(1);
  if (cfg[0]) {
    cfgExisted = true;
    origDocEditApproval = cfg[0].docEditApproval;
    await db
      .update(approvalConfig)
      .set({ docEditApproval: true })
      .where(eq(approvalConfig.id, cfg[0].id));
  } else {
    await db.insert(approvalConfig).values({
      companyId: u.companyId,
      docEditApproval: true,
      poApproval: false,
      prApproval: false,
      invoiceApproval: false,
      createdBy: admin.id,
      updatedBy: admin.id,
    });
  }
}, 180_000);

afterAll(async () => {
  if (cfgExisted) {
    await db
      .update(approvalConfig)
      .set({ docEditApproval: origDocEditApproval })
      .where(eq(approvalConfig.companyId, admin.companyId!));
  } else {
    await db.delete(approvalConfig).where(eq(approvalConfig.companyId, admin.companyId!));
  }
  await db
    .delete(documentEditRequests)
    .where(like(documentEditRequests.docCode, `${TEST_PREFIX}%`));
  // Plans before the PRs they point at (ON DELETE SET NULL is harmless here,
  // but keep the PL-4 order).
  await db.delete(plans).where(like(plans.code, `${TEST_PREFIX}%`));
  if (prIds.length > 0)
    await db.delete(purchaseRequests).where(inArray(purchaseRequests.id, prIds));
  await db.delete(activityLog).where(like(activityLog.refId, `${TEST_PREFIX}%`));
  await db.delete(items).where(like(items.code, `${TEST_PREFIX}%`));
}, 180_000);

const TWO_OPS: PlanOpInput[] = [
  { opSeq: 1, operation: 'turn', cycleTimeMin: 5 },
  { opSeq: 2, operation: 'mill', cycleTimeMin: 8 },
];

function newPlan(suffix: string, ops: PlanOpInput[] = TWO_OPS) {
  return service.createPlan(
    {
      code: `${TEST_PREFIX}${suffix}`,
      planDate: '2026-05-21',
      planType: 'manufacture',
      itemId,
      orderQty: 10,
      planQty: 10,
      ops,
    },
    admin,
  );
}

/** A Purchase Request raised from the plan (not cancelled) — the plan is then
 *  IN USE (cancel.ts planCancelBlockers). */
async function putPr(planId: string): Promise<void> {
  const pr = await db
    .insert(purchaseRequests)
    .values({
      companyId: admin.companyId!,
      code: `${TEST_PREFIX}PR-${Date.now()}-${prIds.length}`,
      prDate: '2026-05-21',
      status: 'open',
      itemId,
      itemName: 'RM',
      qty: 1,
      createdBy: admin.id,
      updatedBy: admin.id,
    })
    .returning({ id: purchaseRequests.id });
  prIds.push(pr[0]!.id);
  await db.update(plans).set({ materialPrId: pr[0]!.id }).where(eq(plans.id, planId));
}

async function updatedAtOf(id: string): Promise<string> {
  const r = await db.select({ u: plans.updatedAt }).from(plans).where(eq(plans.id, id));
  return new Date(r[0]!.u).toISOString();
}

async function liveOps(planId: string) {
  return db
    .select()
    .from(planOps)
    .where(and(eq(planOps.planId, planId), isNull(planOps.deletedAt)))
    .orderBy(planOps.opSeq);
}

async function pendingCount(planId: string): Promise<number> {
  const rows = await db
    .select({ id: documentEditRequests.id })
    .from(documentEditRequests)
    .where(
      and(eq(documentEditRequests.entityId, planId), eq(documentEditRequests.status, 'pending')),
    );
  return rows.length;
}

describe('Plan edit-approval — in-use rule + operation boxes', () => {
  it('nothing made from it: an ops edit applies directly even with the gate on', async () => {
    const plan = await newPlan('O1');
    const res = await service.updatePlanOrStage(
      plan.id,
      {
        ops: [TWO_OPS[0]!, { ...TWO_OPS[1]!, cycleTimeMin: 12 }],
        expectedUpdatedAt: await updatedAtOf(plan.id),
      },
      admin,
    );
    expect((res as DocumentEditStagedResult).staged).toBeUndefined();
    expect(Number((await liveOps(plan.id))[1]!.cycleTimeMin)).toBe(12);
    expect(await pendingCount(plan.id)).toBe(0);
  }, 180_000);

  it('in use: a cycle-time change is ONE box labelled as on the Job Card; approve → applied', async () => {
    const plan = await newPlan('O2');
    await putPr(plan.id);
    const staged = (await service.updatePlanOrStage(
      plan.id,
      {
        ops: [TWO_OPS[0]!, { ...TWO_OPS[1]!, cycleTimeMin: 12 }],
        expectedUpdatedAt: await updatedAtOf(plan.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    expect(staged.staged).toBe(true);
    expect(staged.request.changes.map((c) => c.id)).toEqual(['op:2:cycleTimeMin']);
    const box = staged.request.changes[0]!;
    expect(box.label).toBe('Op 20 mill · Cycle Time (min)');
    expect(box.before).toBe(8);
    expect(box.after).toBe(12);
    expect(Number((await liveOps(plan.id))[1]!.cycleTimeMin)).toBe(8); // untouched while pending

    await decideDocumentEdit(
      { id: staged.request.id, decisions: [{ changeId: box.id, decision: 'approve' }] },
      admin,
    );
    const ops = await liveOps(plan.id);
    expect(ops.map((o) => [o.opSeq, o.operation, Number(o.cycleTimeMin)])).toEqual([
      [1, 'turn', 5],
      [2, 'mill', 12],
    ]);
  }, 180_000);

  it('in use: reject → the ops are unchanged', async () => {
    const plan = await newPlan('O3');
    await putPr(plan.id);
    const staged = (await service.updatePlanOrStage(
      plan.id,
      {
        ops: [TWO_OPS[0]!, { ...TWO_OPS[1]!, cycleTimeMin: 12 }],
        expectedUpdatedAt: await updatedAtOf(plan.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    const decided = await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [{ changeId: 'op:2:cycleTimeMin', decision: 'reject', reason: 'no' }],
      },
      admin,
    );
    expect(decided.status).toBe('rejected');
    expect(Number((await liveOps(plan.id))[1]!.cycleTimeMin)).toBe(8);
  }, 180_000);

  it('partial, across two clicks: approve op 1 now, reject op 2, approve QC later — Op-number keys survive the rewrite', async () => {
    const plan = await newPlan('O4');
    await putPr(plan.id);
    const staged = (await service.updatePlanOrStage(
      plan.id,
      {
        ops: [
          { ...TWO_OPS[0]!, operation: 'turn OD' },
          { ...TWO_OPS[1]!, cycleTimeMin: 12, qcRequired: true },
        ],
        expectedUpdatedAt: await updatedAtOf(plan.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    expect(staged.request.changes.map((c) => c.id).sort()).toEqual([
      'op:1:operation',
      'op:2:cycleTimeMin',
      'op:2:qcRequired',
    ]);
    const qcBox = staged.request.changes.find((c) => c.id === 'op:2:qcRequired')!;
    expect(qcBox.label).toBe('Op 20 mill · QC Required');
    expect([qcBox.before, qcBox.after]).toEqual(['No', 'Yes']);

    await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [
          { changeId: 'op:1:operation', decision: 'approve' },
          { changeId: 'op:2:cycleTimeMin', decision: 'reject', reason: 'keep' },
        ],
      },
      admin,
    );
    // The first approval rewrote every plan_ops row (new ids); the remaining
    // box is keyed on the Op number, so it is still fresh.
    const decided = await decideDocumentEdit(
      { id: staged.request.id, decisions: [{ changeId: 'op:2:qcRequired', decision: 'approve' }] },
      admin,
    );
    expect(decided.decisions.find((d) => d.changeId === 'op:2:qcRequired')?.outcome).toBe(
      'approved',
    );
    const ops = await liveOps(plan.id);
    expect(ops.map((o) => [o.operation, Number(o.cycleTimeMin), o.qcRequired])).toEqual([
      ['turn OD', 5, false],
      ['mill', 8, true],
    ]);
  }, 180_000);

  it('in use: add op 30 and remove op 20 — one box each, approve applies both', async () => {
    const plan = await newPlan('O5');
    await putPr(plan.id);
    const staged = (await service.updatePlanOrStage(
      plan.id,
      {
        ops: [TWO_OPS[0]!, { opSeq: 3, operation: 'drill', cycleTimeMin: 4 }],
        expectedUpdatedAt: await updatedAtOf(plan.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    const add = staged.request.changes.find((c) => c.id === 'op:add:1');
    const remove = staged.request.changes.find((c) => c.id === 'op:remove:2');
    expect(add?.label).toBe('Op 30 drill (added)');
    expect(String(add?.before)).toMatch(/^2 ops on the order \(ref [0-9a-f]{6}\)$/);
    expect(remove?.label).toBe('Op 20 mill (removed)');
    expect(staged.request.changes).toHaveLength(2);

    await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [
          { changeId: add!.id, decision: 'approve' },
          { changeId: remove!.id, decision: 'approve' },
        ],
      },
      admin,
    );
    expect((await liveOps(plan.id)).map((o) => [o.opSeq, o.operation])).toEqual([
      [1, 'turn'],
      [3, 'drill'],
    ]);
  }, 180_000);

  it('a routing the writer refuses (QC right after OSP) is refused at request — nothing staged', async () => {
    const plan = await newPlan('O6');
    await putPr(plan.id);
    await expect(
      service.updatePlanOrStage(
        plan.id,
        {
          ops: [
            TWO_OPS[0]!,
            { opSeq: 2, operation: 'plating', opType: 'outsource', outsourceVendorText: 'V-1' },
            { opSeq: 3, operation: 'inspect', opType: 'qc' },
          ],
          expectedUpdatedAt: await updatedAtOf(plan.id),
        },
        admin,
      ),
    ).rejects.toThrow();
    expect(await pendingCount(plan.id)).toBe(0);
    expect(await liveOps(plan.id)).toHaveLength(2);
  }, 180_000);

  it('drift: the op changed by someone else before approval → the box is superseded, nothing written', async () => {
    const plan = await newPlan('O7');
    await putPr(plan.id);
    const staged = (await service.updatePlanOrStage(
      plan.id,
      {
        ops: [TWO_OPS[0]!, { ...TWO_OPS[1]!, cycleTimeMin: 12 }],
        expectedUpdatedAt: await updatedAtOf(plan.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    await db
      .update(planOps)
      .set({ cycleTimeMin: '9.00' })
      .where(and(eq(planOps.planId, plan.id), eq(planOps.opSeq, 2), isNull(planOps.deletedAt)));
    const decided = await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [{ changeId: 'op:2:cycleTimeMin', decision: 'approve' }],
      },
      admin,
    );
    expect(decided.decisions[0]?.outcome).toBe('superseded');
    expect(Number((await liveOps(plan.id))[1]!.cycleTimeMin)).toBe(9);
  }, 180_000);

  it('add box: an op added by someone else before approval marks the add superseded', async () => {
    const plan = await newPlan('O8');
    await putPr(plan.id);
    const staged = (await service.updatePlanOrStage(
      plan.id,
      {
        ops: [...TWO_OPS, { opSeq: 3, operation: 'drill' }],
        expectedUpdatedAt: await updatedAtOf(plan.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    await db.insert(planOps).values({
      companyId: admin.companyId!,
      planId: plan.id,
      opSeq: 4,
      operation: 'deburr',
      createdBy: admin.id,
      updatedBy: admin.id,
    });
    const decided = await decideDocumentEdit(
      { id: staged.request.id, decisions: [{ changeId: 'op:add:1', decision: 'approve' }] },
      admin,
    );
    expect(decided.decisions[0]?.outcome).toBe('superseded');
    expect((await liveOps(plan.id)).map((o) => o.opSeq)).toEqual([1, 2, 4]);
  }, 180_000);

  it('§20: the direct write re-checks in use under the plan lock — a plan used meanwhile is refused 409', async () => {
    const plan = await newPlan('O9');
    // The engine looked first and found nothing made from it; a PR lands
    // before the direct write takes the plan lock.
    await putPr(plan.id);
    const err = await withUserContext(admin, (tx) =>
      service.updatePlanTx(
        tx,
        plan.id,
        { ops: [TWO_OPS[0]!, { ...TWO_OPS[1]!, cycleTimeMin: 12 }] },
        admin,
        { requireNotLive: true },
      ),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as Error).message).toBe(
      'This plan is now in use — save again and the change will go for approval.',
    );
    expect(Number((await liveOps(plan.id))[1]!.cycleTimeMin)).toBe(8);
  }, 180_000);
});
