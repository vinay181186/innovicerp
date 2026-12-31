// ADR-369 — createPlansBatch: every refused line named, all or nothing, and two
// batches at once never plan a line past its order qty.
//
// NOTE: like every api integration test this writes to the database DATABASE_URL
// points at — TEST only, never production (house rules).

import { createPlanInputSchema, type CreatePlanInput } from '@innovic/shared';
import { eq, inArray, like, or } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  activityLog,
  bomMasterLines,
  bomMasters,
  itemRevisions,
  items,
  jobWorkOrderLines,
  jobWorkOrders,
  mlBoms,
  mlPlans,
  plans,
  salesOrderLines,
  salesOrders,
  users,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { type AppError, ConflictError, ValidationError } from '../../lib/errors';
import { createPlansBatch } from './service';

const P = 'TPLB-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';
const ITEM = `${P}ITM`;
const PART = `${P}PART`;

let admin: AuthContext;
let itemId: string;
let partId: string;
let bomId: string;
let equipmentLineId: string;
/** SO lines 1-6 (qty 10): 5 = Obsolete Rev, 6 = live Multi-Level Plan. */
const soLine = new Map<number, string>();
/** JWSO lines 1-2 (qty 10): 2 is closed. */
const jwLine = new Map<number, string>();

const ourSoLineIds = () => [...soLine.values(), equipmentLineId];
const ourJwLineIds = () => [...jwLine.values()];

async function deletePlansOnLines(soLineIds: string[], jwLineIds: string[]): Promise<void> {
  const ids = (
    await db
      .select({ id: plans.id })
      .from(plans)
      .where(or(inArray(plans.soLineId, soLineIds), inArray(plans.jwLineId, jwLineIds)))
  ).map((r) => r.id);
  if (ids.length === 0) return;
  await db.delete(plans).where(inArray(plans.id, ids));
  await db.delete(activityLog).where(inArray(activityLog.entityId, ids));
}

async function cleanup(): Promise<void> {
  const soIds = (
    await db
      .select({ id: salesOrders.id })
      .from(salesOrders)
      .where(like(salesOrders.code, `${P}%`))
  ).map((r) => r.id);
  const jwIds = (
    await db
      .select({ id: jobWorkOrders.id })
      .from(jobWorkOrders)
      .where(like(jobWorkOrders.code, `${P}%`))
  ).map((r) => r.id);
  const soLineIds = (
    await db
      .select({ id: salesOrderLines.id })
      .from(salesOrderLines)
      .where(inArray(salesOrderLines.salesOrderId, soIds))
  ).map((r) => r.id);
  const jwLineIds = (
    await db
      .select({ id: jobWorkOrderLines.id })
      .from(jobWorkOrderLines)
      .where(inArray(jobWorkOrderLines.jobWorkOrderId, jwIds))
  ).map((r) => r.id);
  await deletePlansOnLines(soLineIds, jwLineIds);
  await db.delete(mlPlans).where(inArray(mlPlans.salesOrderId, soIds));
  await db.delete(salesOrderLines).where(inArray(salesOrderLines.salesOrderId, soIds));
  await db.delete(salesOrders).where(inArray(salesOrders.id, soIds));
  // JWSO and BOM lines cascade on the parent delete.
  await db.delete(jobWorkOrders).where(inArray(jobWorkOrders.id, jwIds));
  await db.delete(mlBoms).where(like(mlBoms.code, `${P}%`));
  await db.delete(bomMasters).where(like(bomMasters.bomNo, `${P}%`));
  const itemIds = (
    await db
      .select({ id: items.id })
      .from(items)
      .where(like(items.code, `${P}%`))
  ).map((r) => r.id);
  await db.delete(itemRevisions).where(inArray(itemRevisions.itemId, itemIds));
  await db.delete(items).where(inArray(items.id, itemIds));
}

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u?.companyId) throw new Error('Seed admin missing');
  const companyId = u.companyId;
  admin = { id: u.id, email: u.email, companyId, role: u.role, isActive: u.isActive };
  const who = { companyId, createdBy: u.id, updatedBy: u.id };
  await cleanup();

  const item = async (code: string): Promise<string> =>
    (
      await db
        .insert(items)
        .values({ ...who, code, name: code, revision: 'A', uom: 'NOS', itemType: 'component' })
        .returning({ id: items.id })
    )[0]!.id;
  itemId = await item(ITEM);
  partId = await item(PART);
  const machineId = await item(`${P}MACHINE`);
  const obsoleteRev = (
    await db
      .insert(itemRevisions)
      .values({ ...who, itemId, rev: '0', sourceType: 'register', releaseStatus: 'obsolete' })
      .returning({ id: itemRevisions.id })
  )[0]!.id;

  bomId = (
    await db
      .insert(bomMasters)
      .values({ ...who, bomNo: `${P}BOM`, bomName: 'Machine', parentItemId: machineId })
      .returning({ id: bomMasters.id })
  )[0]!.id;
  await db.insert(bomMasterLines).values({
    ...who,
    bomMasterId: bomId,
    lineNo: 1,
    childItemId: partId,
    qtyPerSet: '1',
    bomType: 'manufacture',
  });

  const so = async (
    code: string,
    values: Partial<typeof salesOrders.$inferInsert>,
  ): Promise<string> =>
    (
      await db
        .insert(salesOrders)
        .values({
          ...who,
          code,
          soDate: '2026-11-01',
          type: 'component_manufacturing',
          status: 'open',
          ...values,
        })
        .returning({ id: salesOrders.id })
    )[0]!.id;
  const soId = await so(`${P}SO`, {});
  const eqId = await so(`${P}EQ`, { type: 'equipment', bomMasterId: bomId });
  const lines = await db
    .insert(salesOrderLines)
    .values(
      [1, 2, 3, 4, 5, 6].map((lineNo) => ({
        ...who,
        salesOrderId: soId,
        lineNo,
        itemId,
        itemRevisionId: lineNo === 5 ? obsoleteRev : null,
        partName: `Part ${lineNo}`,
        orderQty: 10,
        status: 'open' as const,
      })),
    )
    .returning({ id: salesOrderLines.id, lineNo: salesOrderLines.lineNo });
  for (const l of lines) soLine.set(l.lineNo, l.id);
  equipmentLineId = (
    await db
      .insert(salesOrderLines)
      .values({
        ...who,
        salesOrderId: eqId,
        lineNo: 1,
        itemId: machineId,
        partName: 'Machine',
        orderQty: 10,
        status: 'open',
      })
      .returning({ id: salesOrderLines.id })
  )[0]!.id;

  // The guard reads the Multi-Level Plan header only, so its BOM has no lines.
  const mlBomId = (
    await db
      .insert(mlBoms)
      .values({ ...who, code: `${P}MLB`, itemId })
      .returning({ id: mlBoms.id })
  )[0]!.id;
  await db.insert(mlPlans).values({
    ...who,
    code: `${P}MLP`,
    salesOrderId: soId,
    soLineId: soLine.get(6)!,
    itemId,
    mlBomId,
    mlBomRevision: 1,
    planQty: 5,
  });

  const jwId = (
    await db
      .insert(jobWorkOrders)
      .values({ ...who, code: `${P}JW`, jwDate: '2026-11-01', customerName: 'C', status: 'open' })
      .returning({ id: jobWorkOrders.id })
  )[0]!.id;
  const jwLines = await db
    .insert(jobWorkOrderLines)
    .values(
      [1, 2].map((lineNo) => ({
        ...who,
        jobWorkOrderId: jwId,
        lineNo,
        itemId,
        partName: `Batch JW ${lineNo}`,
        orderQty: 10,
        status: lineNo === 2 ? ('closed' as const) : ('open' as const),
      })),
    )
    .returning({ id: jobWorkOrderLines.id, lineNo: jobWorkOrderLines.lineNo });
  for (const l of jwLines) jwLine.set(l.lineNo, l.id);
}, 120_000);

afterAll(cleanup);

beforeEach(() => deletePlansOnLines(ourSoLineIds(), ourJwLineIds()));

const plan = (
  lineNo: number,
  planQty: number,
  extra: Record<string, unknown> = {},
): CreatePlanInput =>
  createPlanInputSchema.parse({
    planDate: '2026-11-02',
    planType: 'manufacture',
    opsSource: 'route_card',
    soLineId: soLine.get(lineNo),
    lineNo,
    itemId,
    itemCodeText: ITEM,
    orderQty: 10,
    planQty,
    ...extra,
  });
const jwPlan = (lineNo: number, planQty: number): CreatePlanInput =>
  plan(lineNo, planQty, { soLineId: null, jwLineId: jwLine.get(lineNo) });

const stored = () =>
  db
    .select({ soLineId: plans.soLineId, planQty: plans.planQty })
    .from(plans)
    .where(or(inArray(plans.soLineId, ourSoLineIds()), inArray(plans.jwLineId, ourJwLineIds())));

const refusal = (input: CreatePlanInput[]): Promise<AppError> =>
  createPlansBatch({ plans: input }, admin).then(
    () => {
      throw new Error('The batch was not refused');
    },
    (e: AppError) => e,
  );

describe('createPlansBatch (ADR-369)', () => {
  it('saves every line, numbered in input order', async () => {
    const { plans: made } = await createPlansBatch(
      { plans: [plan(3, 10), plan(1, 10), plan(2, 4)] },
      admin,
    );
    expect(made.map((p) => p.soLineId)).toEqual([soLine.get(3), soLine.get(1), soLine.get(2)]);
    const nos = made.map((p) => Number(p.code.replace('PLN-', '')));
    expect(nos).toEqual([nos[0], nos[0]! + 1, nos[0]! + 2]);
  });

  it('two bad of four: both named with their reasons, nothing stored', async () => {
    const e = await refusal([plan(1, 10), plan(2, 11), plan(3, 10), plan(4, 12)]);
    const why = (qty: number) => `Plan Qty (${qty}) cannot be more than Pending to Plan (10).`;
    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toBe(
      `Ln 2 · ${ITEM}: ${why(11)} Ln 4 · ${ITEM}: ${why(12)} Nothing was saved.`,
    );
    expect(e.details).toEqual([
      { lineNo: 2, itemCode: ITEM, reason: why(11) },
      { lineNo: 4, itemCode: ITEM, reason: why(12) },
    ]);
    expect(await stored()).toEqual([]);
  });

  it('Obsolete Rev and a live Multi-Level Plan are both named', async () => {
    const e = await refusal([plan(1, 10), plan(5, 10), plan(6, 5)]);
    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toContain(`Ln 5 · ${ITEM}: ${ITEM}/0 is Obsolete`);
    expect(e.message).toContain(
      `Ln 6 · ${ITEM}: This line is planned with Multi-Level Plan ${P}MLP.`,
    );
    expect(e.message).not.toContain('Ln 1');
    expect(await stored()).toEqual([]);
  });

  it('only conflicts give a ConflictError', async () => {
    expect(await refusal([plan(1, 10), plan(6, 5)])).toBeInstanceOf(ConflictError);
  });

  it('a plan refused after its row was written does not block a later good plan', async () => {
    const op = { opSeq: 10, operation: 'Turning' };
    const e = await refusal([plan(1, 10, { opsSource: 'plan', ops: [op, op] }), plan(1, 10)]);
    expect(e.message).toContain('is used twice');
    expect(e.message).not.toContain('Pending to Plan');
    expect(e.details).toHaveLength(1);
    expect(await stored()).toEqual([]);
  });

  it('two batches at once for the same lines: one wins, never over the order qty', async () => {
    const results = await Promise.allSettled([
      createPlansBatch({ plans: [plan(1, 10), plan(2, 10)] }, admin),
      createPlansBatch({ plans: [plan(2, 10), plan(1, 10)] }, admin),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(ValidationError);
    expect((lost.reason as Error).message).toContain('Pending to Plan (0)');
    const rows = await stored();
    for (const n of [1, 2]) {
      const total = rows
        .filter((r) => r.soLineId === soLine.get(n))
        .reduce((s, r) => s + r.planQty, 0);
      expect(total).toBe(10);
    }
  });

  it('JWSO: a closed line refuses the batch; an open line saves', async () => {
    const e = await refusal([jwPlan(1, 10), jwPlan(2, 10)]);
    expect(e).toBeInstanceOf(ConflictError);
    expect(e.message).toContain(`Ln 2 · ${ITEM}: ${P}JW Ln 2 is closed`);
    expect(await stored()).toEqual([]);
    const { plans: made } = await createPlansBatch({ plans: [jwPlan(1, 10)] }, admin);
    expect(made).toHaveLength(1);
  });

  it('a BOM part plan is still named by its part code only', async () => {
    const e = await refusal([
      plan(1, 11, {
        soLineId: equipmentLineId,
        itemId: partId,
        itemCodeText: PART,
        bomMasterId: bomId,
        bomChildCode: PART,
      }),
    ]);
    expect(e.message.startsWith(`${PART}: `)).toBe(true);
    expect(e.message.endsWith(' Nothing was saved.')).toBe(true);
    expect(await stored()).toEqual([]);
  });
});
