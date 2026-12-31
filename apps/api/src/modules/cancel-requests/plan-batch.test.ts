// ADR-373 — Cancel Plans: many Plans of one order in one save, all or none,
// every refused Plan named, and no PRO from a Plan whose cancel is waiting.
//
// NOTE: like every api integration test this writes to the database DATABASE_URL
// points at — TEST only, never production (house rules).

import { randomUUID } from 'node:crypto';
import { ActivityAction, type CancelPlansRefusal } from '@innovic/shared';
import { and, eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  activityLog,
  cancelRequests,
  documentEditRequests,
  items,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  plans,
  productionOrders,
  routeCards,
  salesOrderLines,
  salesOrders,
  users,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { type AppError, AuthorizationError, ConflictError, NotFoundError } from '../../lib/errors';
import { asAccess } from '../../lib/test-access';
import { createProductionOrder } from '../production-orders/service';
import { cancelPlans, getPlanCancelChecks } from './plan-batch';
import { requestCancel } from './service';

const P = 'TPCB-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';
const REASON = 'planned by mistake';

let admin: AuthContext;
let who: { companyId: string; createdBy: string; updatedBy: string };
let itemId: string;
let routeCardId: string;
let jobCardId: string;
let soId: string;
let otherSoId: string;
let jwId: string;
/** SO lines 1-5; line 5 is closed short. */
const soLine = new Map<number, string>();
let otherLineId: string;
let jwLineId: string;

/** Everything a single test makes, by our own prefix. */
async function clearPlans(): Promise<void> {
  await db.delete(cancelRequests).where(like(cancelRequests.docCode, `${P}%`));
  await db.delete(documentEditRequests).where(like(documentEditRequests.docCode, `${P}%`));
  await db.delete(productionOrders).where(like(productionOrders.code, `${P}%`));
  await db.delete(plans).where(like(plans.code, `${P}%`));
  await db.delete(activityLog).where(like(activityLog.refId, `${P}%`));
}

async function cleanup(): Promise<void> {
  await clearPlans();
  await db.delete(jobCards).where(like(jobCards.code, `${P}%`));
  await db.delete(routeCards).where(like(routeCards.code, `${P}%`));
  const soIds = (
    await db
      .select({ id: salesOrders.id })
      .from(salesOrders)
      .where(like(salesOrders.code, `${P}%`))
  ).map((r) => r.id);
  await db.delete(salesOrderLines).where(inArray(salesOrderLines.salesOrderId, soIds));
  await db.delete(salesOrders).where(inArray(salesOrders.id, soIds));
  // JWSO lines cascade on the parent delete.
  await db.delete(jobWorkOrders).where(like(jobWorkOrders.code, `${P}%`));
  await db.delete(items).where(like(items.code, `${P}%`));
}

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u?.companyId) throw new Error('Seed admin missing');
  const companyId = u.companyId;
  admin = { id: u.id, email: u.email, companyId, role: u.role, isActive: u.isActive };
  who = { companyId, createdBy: u.id, updatedBy: u.id };
  await cleanup();

  itemId = (
    await db
      .insert(items)
      .values({
        ...who,
        code: `${P}ITM`,
        name: 'Cancel Plans item',
        revision: 'A',
        uom: 'NOS',
        itemType: 'component',
      })
      .returning({ id: items.id })
  )[0]!.id;

  const so = async (code: string): Promise<string> =>
    (
      await db
        .insert(salesOrders)
        .values({
          ...who,
          code,
          soDate: '2026-11-01',
          type: 'component_manufacturing',
          status: 'open',
        })
        .returning({ id: salesOrders.id })
    )[0]!.id;
  soId = await so(`${P}SO1`);
  otherSoId = await so(`${P}SO2`);
  const lines = await db
    .insert(salesOrderLines)
    .values(
      [1, 2, 3, 4, 5].map((lineNo) => ({
        ...who,
        salesOrderId: soId,
        lineNo,
        itemId,
        partName: `Part ${lineNo}`,
        orderQty: 10,
        status: lineNo === 5 ? ('closed' as const) : ('open' as const),
        shortClosedAt: lineNo === 5 ? new Date() : null,
        shortClosedBy: lineNo === 5 ? u.id : null,
        shortCloseReason: lineNo === 5 ? 'test' : null,
      })),
    )
    .returning({ id: salesOrderLines.id, lineNo: salesOrderLines.lineNo });
  for (const l of lines) soLine.set(l.lineNo, l.id);
  otherLineId = (
    await db
      .insert(salesOrderLines)
      .values({
        ...who,
        salesOrderId: otherSoId,
        lineNo: 1,
        itemId,
        partName: 'Other',
        orderQty: 10,
        status: 'open',
      })
      .returning({ id: salesOrderLines.id })
  )[0]!.id;

  jwId = (
    await db
      .insert(jobWorkOrders)
      .values({ ...who, code: `${P}JW`, jwDate: '2026-11-01', customerName: 'C', status: 'open' })
      .returning({ id: jobWorkOrders.id })
  )[0]!.id;
  jwLineId = (
    await db
      .insert(jobWorkOrderLines)
      .values({
        ...who,
        jobWorkOrderId: jwId,
        lineNo: 1,
        itemId,
        partName: 'JW part',
        orderQty: 10,
        status: 'open',
      })
      .returning({ id: jobWorkOrderLines.id })
  )[0]!.id;

  routeCardId = (
    await db
      .insert(routeCards)
      .values({ ...who, code: `${P}RC`, itemId, approvalStatus: 'approved' })
      .returning({ id: routeCards.id })
  )[0]!.id;
  jobCardId = (
    await db
      .insert(jobCards)
      .values({
        ...who,
        code: `${P}JC`,
        jcDate: '2026-11-02',
        itemId,
        orderQty: 10,
        sourceSoLineId: soLine.get(1)!,
      })
      .returning({ id: jobCards.id })
  )[0]!.id;
}, 120_000);

afterAll(cleanup);
beforeEach(clearPlans);

interface TestPlan {
  id: string;
  code: string;
  planQty: number;
}

/** A Planned Plan of qty 10, coded TPCB-P<n>. */
async function makePlan(
  n: number,
  on: Partial<Pick<typeof plans.$inferInsert, 'soLineId' | 'jwLineId'>>,
): Promise<TestPlan> {
  const [row] = await db
    .insert(plans)
    .values({
      ...who,
      code: `${P}P${n}`,
      planDate: '2026-11-02',
      planStatus: 'planned',
      planType: 'manufacture',
      opsSource: 'route_card',
      itemId,
      lineNo: n,
      orderQty: 10,
      planQty: 10,
      ...on,
    })
    .returning({ id: plans.id, code: plans.code, planQty: plans.planQty });
  return row!;
}

/** One Plan on each of SO lines 1..count. */
async function soPlans(count: number): Promise<TestPlan[]> {
  const out: TestPlan[] = [];
  for (let n = 1; n <= count; n++) out.push(await makePlan(n, { soLineId: soLine.get(n)! }));
  return out;
}

/** A Short Closed PRO on the plan: it still blocks the cancel (Plan rule 26). */
async function addPro(plan: TestPlan): Promise<string> {
  const code = `${P}PRO-${plan.code.slice(P.length)}`;
  await db.insert(productionOrders).values({
    ...who,
    code,
    status: 'short_closed',
    shortClosedAt: new Date(),
    shortClosedBy: admin.id,
    shortCloseReason: 'stopped by the test',
    planId: plan.id,
    planCodeText: plan.code,
    itemId,
    itemCodeText: `${P}ITM`,
    routeCardId,
    routeCardCodeText: `${P}RC`,
    jobCardId,
    jcCodeText: `${P}JC`,
    orderQty: 10,
    targetDate: '2026-11-30',
  });
  return code;
}

async function addStagedEdit(plan: TestPlan): Promise<void> {
  await db.insert(documentEditRequests).values({
    ...who,
    entity: 'Plan',
    entityId: plan.id,
    docCode: plan.code,
    expectedUpdatedAt: new Date(),
    proposedPayload: {},
    changes: [],
    requestedBy: admin.id,
  });
}

const askCancel = (plan: TestPlan) =>
  requestCancel('plan', plan.id, { reason: 'please cancel', approveNow: false }, admin);

const save = (orderId: string, ticked: TestPlan[], user: AuthContext = admin) =>
  cancelPlans(
    orderId,
    { reason: REASON, plans: ticked.map((p) => ({ id: p.id, planQty: p.planQty })) },
    user,
  );

const refusal = (orderId: string, ticked: TestPlan[]): Promise<AppError> =>
  save(orderId, ticked).then(
    () => {
      throw new Error('The save was not refused');
    },
    (e: AppError) => e,
  );

const idsOf = (list: TestPlan[]): string[] => list.map((p) => p.id);

const statusOf = async (list: TestPlan[]): Promise<string[]> => {
  const rows = await db
    .select({ id: plans.id, status: plans.planStatus })
    .from(plans)
    .where(inArray(plans.id, idsOf(list)));
  return list.map((p) => rows.find((r) => r.id === p.id)!.status);
};

const requestsOf = (list: TestPlan[]) =>
  db
    .select()
    .from(cancelRequests)
    .where(inArray(cancelRequests.docId, idsOf(list)));

const logsOf = (list: TestPlan[]) =>
  db
    .select()
    .from(activityLog)
    .where(and(eq(activityLog.entity, 'Plan'), inArray(activityLog.entityId, idsOf(list))));

describe('cancelPlans (ADR-373)', () => {
  it('cancels 3 of 4: one request and two log entries each, one shared time', async () => {
    const all = await soPlans(4);
    const ticked = [all[2]!, all[0]!, all[1]!];
    const res = await save(soId, ticked);
    expect(res.cancelled).toEqual(ticked.map((p) => ({ id: p.id, code: p.code })));
    expect(await statusOf(all)).toEqual(['cancelled', 'cancelled', 'cancelled', 'planned']);

    const stored = await db
      .select({ reason: plans.cancelReason, by: plans.cancelledBy, at: plans.cancelledAt })
      .from(plans)
      .where(inArray(plans.id, idsOf(ticked)));
    expect(stored).toHaveLength(3);
    for (const s of stored) {
      expect(s.reason).toBe(REASON);
      expect(s.by).toBe(admin.id);
      expect(s.at).not.toBeNull();
    }

    const reqs = await requestsOf(all);
    expect(reqs).toHaveLength(3);
    for (const r of reqs) {
      expect(r.status).toBe('approved');
      expect(r.reason).toBe(REASON);
      expect(r.requestedBy).toBe(admin.id);
      expect(r.decidedBy).toBe(admin.id);
    }
    expect(new Set(reqs.map((r) => r.decidedAt!.getTime())).size).toBe(1);

    const logs = await logsOf(all);
    expect(logs).toHaveLength(6);
    for (const p of ticked) {
      const own = logs.filter((l) => l.entityId === p.id);
      expect(own.map((l) => l.action).sort()).toEqual(
        [ActivityAction.Cancel, ActivityAction.Request].sort(),
      );
      expect(own.every((l) => l.reason === REASON)).toBe(true);
    }
  });

  it('one Plan has a PRO: it is named and nothing is cancelled', async () => {
    const all = await soPlans(3);
    const pro = await addPro(all[1]!);
    const e = await refusal(soId, all);
    expect(e).toBeInstanceOf(ConflictError);
    expect(e.message).toContain(all[1]!.code);
    expect(e.message).toContain(pro);
    expect(e.message).not.toContain(`${all[1]!.code}: ${all[1]!.code}`);
    expect(e.message.startsWith('Nothing was cancelled.\n')).toBe(true);
    const details = e.details as CancelPlansRefusal[];
    expect(details.map((d) => [d.planId, d.planCode])).toEqual([[all[1]!.id, all[1]!.code]]);
    expect(await statusOf(all)).toEqual(['planned', 'planned', 'planned']);
    expect(await requestsOf(all)).toEqual([]);
    expect(await logsOf(all)).toEqual([]);
  });

  it('two refused (a PRO, a waiting edit): both are named', async () => {
    const all = await soPlans(4);
    await addPro(all[0]!);
    await addStagedEdit(all[3]!);
    const e = await refusal(soId, all);
    expect(e.message).toContain(all[0]!.code);
    expect(e.message).toContain(`${all[3]!.code} has an edit waiting for approval`);
    expect((e.details as CancelPlansRefusal[]).map((d) => d.planId)).toEqual([
      all[0]!.id,
      all[3]!.id,
    ]);
    expect(await statusOf(all)).toEqual(['planned', 'planned', 'planned', 'planned']);
  });

  it('Plan Qty changed while the box was open: refused with the new qty', async () => {
    const all = await soPlans(2);
    await db.update(plans).set({ planQty: 7 }).where(eq(plans.id, all[1]!.id));
    const e = await refusal(soId, all);
    expect(e.message).toBe(
      `Nothing was cancelled.\n${all[1]!.code}: Plan Qty is now 7, it was 10. Check it and save again.`,
    );
    expect(await statusOf(all)).toEqual(['planned', 'planned']);
  });

  it('a Plan of another order, and a Plan that is gone, are refused', async () => {
    const [mine] = await soPlans(1);
    const other = await makePlan(9, { soLineId: otherLineId });
    const gone: TestPlan = { id: randomUUID(), code: '', planQty: 1 };
    const e = await refusal(soId, [mine!, other, gone]);
    expect(e.message).toBe(
      `Nothing was cancelled.\n${other.code} is not on this order.\nA ticked Plan was not found. Refresh the page.`,
    );
    expect((e.details as CancelPlansRefusal[]).map((d) => d.planCode)).toEqual([other.code, null]);
    expect(await statusOf([mine!, other])).toEqual(['planned', 'planned']);
  });

  it('an already cancelled Plan is refused', async () => {
    const all = await soPlans(2);
    await save(soId, [all[0]!]);
    const e = await refusal(soId, all);
    expect(e.message).toContain(`${all[0]!.code} is already Cancelled.`);
    expect(await statusOf(all)).toEqual(['cancelled', 'planned']);
    expect(await requestsOf(all)).toHaveLength(1);
  });

  it('a Plan with a cancel request waiting is refused, and that request stays', async () => {
    const all = await soPlans(2);
    await askCancel(all[0]!);
    const e = await refusal(soId, all);
    expect(e.message).toContain(`A cancel request for ${all[0]!.code} is already pending`);
    expect(await statusOf(all)).toEqual(['planned', 'planned']);
    expect((await requestsOf(all)).map((r) => r.status)).toEqual(['pending']);
  });

  it('JWSO: its Plans are cancelled by the JWSO id', async () => {
    const a = await makePlan(1, { jwLineId });
    const b = await makePlan(2, { jwLineId });
    expect((await save(jwId, [a, b])).cancelled).toHaveLength(2);
    expect(await statusOf([a, b])).toEqual(['cancelled', 'cancelled']);
  });

  it('a Plan on a line closed short can be cancelled', async () => {
    const plan = await makePlan(5, { soLineId: soLine.get(5)! });
    const { plans: checks } = await getPlanCancelChecks(soId, admin);
    expect(checks).toEqual([
      { planId: plan.id, planCode: plan.code, planQty: 10, blockedReason: null },
    ]);
    await save(soId, [plan]);
    expect(await statusOf([plan])).toEqual(['cancelled']);
  });

  it('two saves of the same Plans at once: one wins, no deadlock, no second request', async () => {
    const all = await soPlans(4);
    const results = await Promise.allSettled([save(soId, all), save(soId, [...all].reverse())]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(ConflictError);
    expect((lost.reason as Error).message).toContain('is already Cancelled');
    expect(await statusOf(all)).toEqual(Array(4).fill('cancelled'));
    expect((await requestsOf(all)).map((r) => r.status)).toEqual(Array(4).fill('approved'));
    expect(await logsOf(all)).toHaveLength(8);
  });

  it('needs both Edit and Approve; a viewer may only look', async () => {
    const all = await soPlans(1);
    const editor = asAccess(admin, { departments: { planning: 'L3' } });
    const viewer = asAccess(admin, { departments: { planning: 'L1' } });
    const stranger = asAccess(admin, {});
    await expect(save(soId, all, editor)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(save(soId, all, viewer)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(getPlanCancelChecks(soId, stranger)).rejects.toBeInstanceOf(AuthorizationError);
    expect((await getPlanCancelChecks(soId, viewer)).plans).toHaveLength(1);
    expect(await statusOf(all)).toEqual(['planned']);
  });
});

describe('getPlanCancelChecks (ADR-373)', () => {
  it('lists the live Plans in line order, each with its own reason', async () => {
    const all = await soPlans(5);
    await makePlan(9, { soLineId: otherLineId });
    const pro = await addPro(all[0]!);
    await addStagedEdit(all[1]!);
    await askCancel(all[2]!);
    await save(soId, [all[3]!]);

    const { plans: checks } = await getPlanCancelChecks(soId, admin);
    expect(checks.map((c) => c.planId)).toEqual(idsOf([all[0]!, all[1]!, all[2]!, all[4]!]));
    expect(checks.every((c) => c.planQty === 10)).toBe(true);
    expect(checks[0]!.blockedReason).toContain(`Production Order ${pro}`);
    expect(checks[1]!.blockedReason).toContain('has an edit waiting for approval');
    expect(checks[2]!.blockedReason).toContain('is already pending');
    expect(checks[3]!.blockedReason).toBeNull();
  });

  it('an unknown order is not found', async () => {
    await expect(getPlanCancelChecks(randomUUID(), admin)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('Production Order while the cancel waits (ADR-373)', () => {
  it('is refused, and no order is made', async () => {
    const [plan] = await soPlans(1);
    await askCancel(plan!);
    await expect(
      createProductionOrder(
        {
          planId: plan!.id,
          routeCardId,
          targetDate: '2026-11-30',
          orderQty: 1,
          rawMaterialAvailable: true,
        },
        admin,
      ),
    ).rejects.toThrow(/has a cancel request pending/);
    expect(
      await db.select().from(productionOrders).where(eq(productionOrders.planId, plan!.id)),
    ).toEqual([]);
  });
});
