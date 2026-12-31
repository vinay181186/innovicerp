// ADR-369 — planBlockedReason + routeCardApprovalStatus on GET /so-planning/:id.
// Every blocked line is also sent to createPlan: the two must say the same.
//
// NOTE: like every api integration test this writes to the database DATABASE_URL
// points at — TEST only, never production (house rules).

import { createPlanInputSchema, type PlanningLine } from '@innovic/shared';
import { eq, inArray, like } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  itemRevisions,
  items,
  jobWorkOrderLines,
  jobWorkOrders,
  mlBoms,
  mlPlans,
  routeCards,
  salesOrderLines,
  salesOrders,
  users,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { createPlan } from '../plans/service';
import { getPlanningSoDetail } from './service';

const P = 'TLPB-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let soId: string;
let draftSoId: string;
let jwId: string;

async function cleanup(): Promise<void> {
  const soIds = (
    await db
      .select({ id: salesOrders.id })
      .from(salesOrders)
      .where(like(salesOrders.code, `${P}%`))
  ).map((r) => r.id);
  if (soIds.length > 0) {
    await db.delete(mlPlans).where(inArray(mlPlans.salesOrderId, soIds));
    await db.delete(salesOrderLines).where(inArray(salesOrderLines.salesOrderId, soIds));
    await db.delete(salesOrders).where(inArray(salesOrders.id, soIds));
  }
  // JWSO lines cascade on the parent delete.
  await db.delete(jobWorkOrders).where(like(jobWorkOrders.code, `${P}%`));
  await db.delete(mlBoms).where(like(mlBoms.code, `${P}%`));
  await db.delete(routeCards).where(like(routeCards.code, `${P}%`));
  const itemIds = (
    await db
      .select({ id: items.id })
      .from(items)
      .where(like(items.code, `${P}%`))
  ).map((r) => r.id);
  if (itemIds.length > 0) {
    await db.delete(itemRevisions).where(inArray(itemRevisions.itemId, itemIds));
    await db.delete(items).where(inArray(items.id, itemIds));
  }
}

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u?.companyId) throw new Error('Seed admin missing');
  const companyId = u.companyId;
  admin = { id: u.id, email: u.email, companyId, role: u.role, isActive: u.isActive };
  const who = { companyId, createdBy: u.id, updatedBy: u.id };
  await cleanup();

  const item = async (
    suffix: string,
    itemType: 'component' | 'party_supplied_material' = 'component',
  ): Promise<string> =>
    (
      await db
        .insert(items)
        .values({
          ...who,
          code: `${P}${suffix}`,
          name: `Item ${suffix}`,
          revision: 'A',
          uom: 'NOS',
          itemType,
        })
        .returning({ id: items.id })
    )[0]!.id;
  const make = await item('MAKE');
  const rcBuy = await item('RCBUY');
  const customer = await item('CUST-RM', 'party_supplied_material');

  const rev = async (name: string, releaseStatus: string): Promise<string> =>
    (
      await db
        .insert(itemRevisions)
        .values({ ...who, itemId: make, rev: name, sourceType: 'register', releaseStatus })
        .returning({ id: itemRevisions.id })
    )[0]!.id;
  const goodRev = await rev('1', 'unverified');
  const oldRev = await rev('0', 'obsolete');

  // One card for MAKE/1 only: the no-Rev and the Obsolete lines must not show it.
  await db.insert(routeCards).values([
    {
      ...who,
      code: `${P}RC-1`,
      itemId: make,
      itemRevisionId: goodRev,
      approvalStatus: 'pending',
    },
    {
      ...who,
      code: `${P}RC-BUY`,
      itemId: rcBuy,
      planType: 'direct_purchase',
      approvalStatus: 'approved',
    },
  ]);

  const so = async (suffix: string, status: 'open' | 'draft'): Promise<string> =>
    (
      await db
        .insert(salesOrders)
        .values({
          ...who,
          code: `${P}${suffix}`,
          soDate: '2026-11-01',
          type: 'component_manufacturing',
          status,
        })
        .returning({ id: salesOrders.id })
    )[0]!.id;
  soId = await so('SO', 'open');
  draftSoId = await so('SO-DRAFT', 'draft');

  const soLine = (
    salesOrderId: string,
    lineNo: number,
    values: Partial<typeof salesOrderLines.$inferInsert>,
  ) => ({
    ...who,
    salesOrderId,
    lineNo,
    partName: `Part ${lineNo}`,
    orderQty: 10,
    status: 'open' as const,
    ...values,
  });
  const soLines = await db
    .insert(salesOrderLines)
    .values([
      soLine(soId, 1, { itemId: make, itemRevisionId: goodRev }),
      soLine(soId, 2, { itemId: make, itemRevisionId: oldRev }),
      soLine(soId, 3, { itemCodeText: `${P}TEXT` }),
      soLine(soId, 4, { itemId: customer }),
      soLine(soId, 5, { itemId: rcBuy }),
      soLine(soId, 6, { itemId: make, itemRevisionId: goodRev }),
      soLine(soId, 7, {
        itemId: make,
        status: 'closed',
        shortClosedAt: new Date(),
        shortClosedBy: u.id,
        shortCloseReason: 'Test close',
      }),
      soLine(soId, 8, { itemId: make }),
    ])
    .returning({ id: salesOrderLines.id, lineNo: salesOrderLines.lineNo });
  await db.insert(salesOrderLines).values([
    soLine(draftSoId, 1, { itemId: make }),
    // Obsolete AND draft: createPlan meets the Rev first.
    soLine(draftSoId, 2, { itemId: make, itemRevisionId: oldRev }),
  ]);

  // Ln 6 carries a live Multi-Level Plan (rows inserted directly: only the
  // header matters to the guard, so the BOM has no lines).
  const mlBomId = (
    await db
      .insert(mlBoms)
      .values({ ...who, code: `${P}MLB`, itemId: make })
      .returning({ id: mlBoms.id })
  )[0]!.id;
  await db.insert(mlPlans).values({
    ...who,
    code: `${P}MLP`,
    salesOrderId: soId,
    soLineId: soLines.find((l) => l.lineNo === 6)!.id,
    itemId: make,
    mlBomId,
    mlBomRevision: 1,
    planQty: 5,
  });

  jwId = (
    await db
      .insert(jobWorkOrders)
      .values({ ...who, code: `${P}JW`, jwDate: '2026-11-01', customerName: 'C', status: 'open' })
      .returning({ id: jobWorkOrders.id })
  )[0]!.id;
  const jwLine = (lineNo: number, values: Partial<typeof jobWorkOrderLines.$inferInsert>) => ({
    ...who,
    jobWorkOrderId: jwId,
    lineNo,
    itemId: make,
    partName: `Blocked JW ${lineNo}`,
    orderQty: 10,
    status: 'open' as const,
    ...values,
  });
  await db.insert(jobWorkOrderLines).values([
    jwLine(1, { itemRevisionId: goodRev }),
    jwLine(2, { itemRevisionId: oldRev }),
    jwLine(3, {
      status: 'closed',
      shortClosedAt: new Date(),
      shortClosedBy: u.id,
      shortCloseReason: 'Test close',
    }),
    jwLine(4, { status: 'closed' }),
    jwLine(5, { itemId: customer }),
  ]);
}, 120_000);

afterAll(cleanup);

const linesOf = async (orderId: string): Promise<Map<number, PlanningLine>> =>
  new Map((await getPlanningSoDetail(orderId, admin)).lines.map((l) => [l.lineNo, l]));

/** What createPlan refuses this line with (it must refuse: nothing is stored). */
async function createRefusal(line: PlanningLine, source: 'so' | 'jw'): Promise<string> {
  const input = createPlanInputSchema.parse({
    planDate: '2026-11-02',
    planType: 'manufacture',
    opsSource: 'route_card',
    ...(source === 'so' ? { soLineId: line.soLineId } : { jwLineId: line.soLineId }),
    lineNo: line.lineNo,
    itemId: line.itemId,
    itemCodeText: line.itemCode,
    orderQty: line.orderQty,
    planQty: 1,
  });
  return createPlan(input, admin).then(
    () => 'NOT REFUSED',
    (e: Error) => e.message,
  );
}

describe('planning line: planBlockedReason (ADR-369)', () => {
  it('SO: each blocked line gives its own reason, the others null', async () => {
    const lines = await linesOf(soId);
    const reason = (n: number) => lines.get(n)!.planBlockedReason;
    expect(reason(1)).toBeNull();
    expect(reason(8)).toBeNull();
    expect(reason(2)).toContain(`${P}MAKE/0 is Obsolete`);
    expect(reason(3)).toContain('Pick the item from Item Master');
    expect(reason(4)).toContain('the customer supplies this part');
    expect(reason(5)).toBe(`Item ${P}RCBUY is a Buy item — use + PR.`);
    expect(reason(6)).toBe(`This line is planned with Multi-Level Plan ${P}MLP.`);
    expect(reason(7)).toBe(`${P}SO line 7 was closed short — it cannot be planned.`);
  });

  it('draft SO: every line blocked, the Obsolete Rev named first', async () => {
    const lines = await linesOf(draftSoId);
    expect(lines.get(1)!.planBlockedReason).toBe(`${P}SO-DRAFT is a draft — it cannot be planned.`);
    expect(lines.get(2)!.planBlockedReason).toContain('is Obsolete');
  });

  it('JWSO: Obsolete Rev, closed short, closed and customer item are blocked', async () => {
    const lines = await linesOf(jwId);
    const reason = (n: number) => lines.get(n)!.planBlockedReason;
    expect(reason(1)).toBeNull();
    expect(reason(2)).toContain('is Obsolete');
    expect(reason(3)).toBe(`${P}JW Ln 3 is short-closed — you cannot plan it on it.`);
    expect(reason(4)).toBe(`${P}JW Ln 4 is closed — you cannot plan it on it.`);
    expect(reason(5)).toContain('the customer supplies this part');
  });

  it('says exactly what createPlan refuses with', async () => {
    const orders = [
      [soId, 'so'],
      [draftSoId, 'so'],
      [jwId, 'jw'],
    ] as const;
    for (const [orderId, source] of orders) {
      for (const line of (await linesOf(orderId)).values()) {
        if (line.planBlockedReason === null) continue;
        expect(await createRefusal(line, source), `Ln ${line.lineNo}`).toBe(line.planBlockedReason);
      }
    }
  }, 180_000);
});

describe('planning line: routeCardApprovalStatus (ADR-369)', () => {
  it('is the card of exactly the line Item + Rev, else null', async () => {
    const so = await linesOf(soId);
    expect(so.get(1)!.routeCardApprovalStatus).toBe('pending');
    expect(so.get(2)!.routeCardApprovalStatus).toBeNull(); // Rev 0 has no card
    expect(so.get(5)!.routeCardApprovalStatus).toBe('approved');
    expect(so.get(8)!.routeCardApprovalStatus).toBeNull(); // no Rev, no no-Rev card
    const jw = await linesOf(jwId);
    expect(jw.get(1)!.routeCardApprovalStatus).toBe('pending');
    expect(jw.get(4)!.routeCardApprovalStatus).toBeNull();
  });
});
