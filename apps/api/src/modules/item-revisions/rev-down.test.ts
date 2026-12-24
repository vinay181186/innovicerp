// ADR-352 — an SO / JWSO line's Drawing Rev may go up OR down until a PRO /
// Job Card (then an ECR), a PO for the line's own item, or dispatched / booked
// pieces exist. A Plan or PR only asks for a reason, and the Plan moves.
// Positive asserts on TEST:
//   • free: 3 → 2 with no reason; the detail says free / reason / blocked;
//   • Plan → reason, then Plan (and the Multi-Level Plan's own row) on Rev 2;
//   • PRO, PO, dispatched and booked pieces refuse, naming the document;
//     a cancelled PO and a raw-material PO do not;
//   • Buy items (no register row) are judged the same; their reason is in History;
//   • a JWSO line whose plan's PR is on a PO is refused;
//   • races (§20.3): a PO being saved, a PR held, a PRO at the same moment.
// Runs on TEST only, on its own (no global setup): prefix TRD-.

import { and, eq, inArray, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  activityLog,
  itemRevisionChanges,
  itemRevisions,
  items,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  mlBoms,
  mlPlanNodes,
  mlPlans,
  plans,
  productionOrders,
  purchaseOrderLines,
  purchaseOrders,
  purchaseRequests,
  routeCardOps,
  routeCards,
  salesOrderLines,
  salesOrders,
  soStockReservations,
  users,
} from '../../db/schema';
import { createReservation } from '../../lib/stock-reservation';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { AppError, ConflictError, ValidationError } from '../../lib/errors';
import { resolveItemRevision } from '../../lib/item-revision';
import { createProductionOrder } from '../production-orders/service';
import { getSalesOrder, updateSalesOrder } from '../sales-orders/service';
import { readLineRevRules, resolveLineRevision } from './line-rev';
import { listDrawingRegister } from './register';

const ADMIN_EMAIL = 'innovic.technology@gmail.com';
const P = 'TRD-';
const DAY = '2026-12-24';
const REASON = 'Customer went back to the older drawing';

let admin: AuthContext;
let companyId: string;
let makeItem: string;
let buyItem: string;
let rmItem: string;
let rev2: string;
let rev3: string;
let card3: string;
let audit: { companyId: string; createdBy: string; updatedBy: string };
let seq = 0;

async function cleanup(): Promise<void> {
  const ids = (
    await db
      .select({ id: items.id })
      .from(items)
      .where(like(items.code, `${P}%`))
  ).map((r) => r.id);
  if (ids.length === 0) return;
  const idsOf = async (q: Promise<Array<{ id: string }>>) => (await q).map((r) => r.id);
  const soIds = await idsOf(
    db
      .select({ id: salesOrders.id })
      .from(salesOrders)
      .where(like(salesOrders.code, `${P}%`)),
  );
  const jwIds = await idsOf(
    db
      .select({ id: jobWorkOrders.id })
      .from(jobWorkOrders)
      .where(like(jobWorkOrders.code, `${P}%`)),
  );
  const planIds = await idsOf(
    db.select({ id: plans.id }).from(plans).where(inArray(plans.itemId, ids)),
  );
  const jcIds = await idsOf(
    db.select({ id: jobCards.id }).from(jobCards).where(inArray(jobCards.itemId, ids)),
  );
  const proIds = await idsOf(
    db
      .select({ id: productionOrders.id })
      .from(productionOrders)
      .where(inArray(productionOrders.itemId, ids)),
  );
  const mlIds = await idsOf(
    db.select({ id: mlPlans.id }).from(mlPlans).where(inArray(mlPlans.itemId, ids)),
  );
  const revIds = await idsOf(
    db
      .select({ id: itemRevisions.id })
      .from(itemRevisions)
      .where(inArray(itemRevisions.itemId, ids)),
  );
  const cardIds = await idsOf(
    db.select({ id: routeCards.id }).from(routeCards).where(inArray(routeCards.itemId, ids)),
  );
  const logged = [...soIds, ...jwIds, ...planIds, ...jcIds, ...proIds, ...mlIds, ...revIds];
  if (logged.length > 0) await db.delete(activityLog).where(inArray(activityLog.entityId, logged));
  if (planIds.length > 0) {
    await db.update(plans).set({ jcId: null }).where(inArray(plans.id, planIds));
  }
  if (jcIds.length > 0) {
    await db.update(jobCards).set({ productionOrderId: null }).where(inArray(jobCards.id, jcIds));
  }
  await db.delete(productionOrders).where(inArray(productionOrders.itemId, ids));
  if (jcIds.length > 0) {
    await db.delete(jcOps).where(inArray(jcOps.jobCardId, jcIds));
    await db.delete(jobCards).where(inArray(jobCards.id, jcIds));
  }
  await db.delete(purchaseOrderLines).where(inArray(purchaseOrderLines.itemId, ids));
  await db.delete(purchaseOrders).where(like(purchaseOrders.code, `${P}%`));
  await db.delete(plans).where(inArray(plans.itemId, ids));
  await db.delete(purchaseRequests).where(inArray(purchaseRequests.itemId, ids));
  await db.delete(mlPlanNodes).where(inArray(mlPlanNodes.itemId, ids));
  await db.delete(mlPlans).where(inArray(mlPlans.itemId, ids));
  await db.delete(mlBoms).where(like(mlBoms.code, `${P}%`));
  await db.delete(soStockReservations).where(inArray(soStockReservations.itemId, ids));
  if (revIds.length > 0) {
    await db
      .delete(itemRevisionChanges)
      .where(inArray(itemRevisionChanges.toItemRevisionId, revIds));
  }
  if (soIds.length > 0) {
    await db.delete(salesOrderLines).where(inArray(salesOrderLines.salesOrderId, soIds));
    await db.delete(salesOrders).where(inArray(salesOrders.id, soIds));
  }
  if (jwIds.length > 0) {
    await db.delete(jobWorkOrderLines).where(inArray(jobWorkOrderLines.jobWorkOrderId, jwIds));
    await db.delete(jobWorkOrders).where(inArray(jobWorkOrders.id, jwIds));
  }
  if (cardIds.length > 0) {
    await db.delete(routeCardOps).where(inArray(routeCardOps.routeCardId, cardIds));
    await db.delete(routeCards).where(inArray(routeCards.id, cardIds));
  }
  if (revIds.length > 0) await db.delete(itemRevisions).where(inArray(itemRevisions.id, revIds));
  await db.delete(items).where(inArray(items.id, ids));
}

interface Order {
  soId: string;
  lineId: string;
  code: string;
}

/** An open SO with one line at Rev 3. */
async function newSo(itemId = makeItem): Promise<Order> {
  const code = `${P}SO-${++seq}`;
  const [so] = await db
    .insert(salesOrders)
    .values({ ...audit, code, soDate: DAY, status: 'open', type: 'component_manufacturing' })
    .returning({ id: salesOrders.id });
  const [line] = await db
    .insert(salesOrderLines)
    .values({
      ...audit,
      salesOrderId: so!.id,
      lineNo: 1,
      itemId,
      partName: 'part',
      revision: '3',
      clientPoLineNo: '10',
      orderQty: 5,
      status: 'open',
      itemRevisionId: itemId === makeItem ? rev3 : null,
    })
    .returning({ id: salesOrderLines.id });
  return { soId: so!.id, lineId: line!.id, code };
}

/** The SO form's save with the line's Rev retyped. */
const setRev = (o: Order, rev: string, reason?: string, itemId = makeItem) =>
  updateSalesOrder(
    o.soId,
    {
      header: {},
      lines: [
        {
          id: o.lineId,
          partName: 'part',
          clientPoLineNo: '10',
          revision: rev,
          itemId,
          uom: 'NOS',
          orderQty: 5,
          rate: 0,
          ...(reason ? { revChangeReason: reason } : {}),
        },
      ],
    } as never,
    admin,
  );

async function newPlan(o: Partial<Order> & { jwLineId?: string }, extra: object = {}) {
  const code = `${P}PLN-${++seq}`;
  const [p] = await db
    .insert(plans)
    .values({
      ...audit,
      code,
      planDate: DAY,
      planStatus: 'planned',
      planType: 'manufacture',
      opsSource: 'route_card',
      soLineId: o.lineId ?? null,
      jwLineId: o.jwLineId ?? null,
      itemId: makeItem,
      itemCodeText: `${P}MAKE`,
      itemRevisionId: rev3,
      orderQty: 5,
      planQty: 5,
      rawMaterialGradeText: 'EN8',
      rawMaterialSizeText: 'DIA 40',
      ...extra,
    })
    .returning({ id: plans.id });
  return { id: p!.id, code };
}

async function newPr(itemId: string, soLineId: string | null) {
  const code = `${P}PR-${++seq}`;
  const [r] = await db
    .insert(purchaseRequests)
    .values({
      ...audit,
      code,
      prDate: DAY,
      vendorCodeText: 'TBD',
      itemId,
      qty: 5,
      sourceSoLineId: soLineId,
    })
    .returning({ id: purchaseRequests.id });
  return { id: r!.id, code };
}

async function newPo(
  itemId: string,
  link: { soLineId?: string; prId?: string },
  tx: Pick<typeof db, 'insert'> = db,
) {
  const code = `${P}PO-${++seq}`;
  const [h] = await tx
    .insert(purchaseOrders)
    .values({ ...audit, code, poDate: DAY, vendorCodeText: 'TBD', status: 'open' })
    .returning({ id: purchaseOrders.id });
  await tx.insert(purchaseOrderLines).values({
    ...audit,
    purchaseOrderId: h!.id,
    lineNo: 1,
    itemId,
    itemName: 'part',
    qty: 5,
    sourceSoLineId: link.soLineId ?? null,
    sourcePrId: link.prId ?? null,
  });
  return { id: h!.id, code };
}

const lineRow = async (id: string) =>
  (await db.select().from(salesOrderLines).where(eq(salesOrderLines.id, id)))[0]!;
const planRev = async (id: string) =>
  (await db.select({ r: plans.itemRevisionId }).from(plans).where(eq(plans.id, id)))[0]!.r;
const ruleOf = async (o: Order) => (await getSalesOrder(o.soId, admin)).lines[0]!.revChange;
const fail = (p: Promise<unknown>) =>
  p.then(
    () => {
      throw new Error('expected a refusal');
    },
    (e: unknown) => e as AppError,
  );
const poSentence = (code: string) =>
  `Ln 1: ${code} is already made for this item — cancel it first, then change the Drawing Rev.`;

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u || !u.companyId) throw new Error('Seed admin missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
  companyId = u.companyId;
  audit = { companyId, createdBy: admin.id, updatedBy: admin.id };
  await cleanup();
  const mk = async (code: string, procurementType: 'make' | 'buy') =>
    (
      await db
        .insert(items)
        .values({
          ...audit,
          code: `${P}${code}`,
          name: 'Rev down test part',
          uom: 'NOS',
          itemType: 'component',
          procurementType,
        })
        .returning({ id: items.id })
    )[0]!.id;
  makeItem = await mk('MAKE', 'make');
  buyItem = await mk('BUY', 'buy');
  rmItem = await mk('RM', 'buy');
  const mkRev = async (rev: string) =>
    (await withUserContext(admin, (tx) =>
      resolveItemRevision(tx, admin, companyId, {
        itemId: makeItem,
        rev,
        sourceType: 'so_line',
        sourceRef: `${P}test`,
      }),
    ))!.id;
  rev2 = await mkRev('2');
  rev3 = await mkRev('3');
  const [rc] = await db
    .insert(routeCards)
    .values({
      ...audit,
      code: `${P}RC-3`,
      itemId: makeItem,
      itemRevisionId: rev3,
      approvalStatus: 'approved',
      rawMaterialGradeText: 'EN8',
      rawMaterialSizeText: 'DIA 40',
    })
    .returning({ id: routeCards.id });
  card3 = rc!.id;
  await db.insert(routeCardOps).values({
    ...audit,
    routeCardId: card3,
    opSeq: 10,
    operation: 'Turning',
    opType: 'process',
  });
}, 180_000);

afterAll(cleanup, 180_000);

describe('ADR-352 Drawing Rev up or down on an SO / JWSO line', () => {
  it('free: 3 → 2 saves with no reason, and back up again', async () => {
    const o = await newSo();
    expect(await ruleOf(o)).toEqual({ rule: 'free', docs: [] });
    await setRev(o, '2');
    expect(await lineRow(o.lineId)).toMatchObject({ revision: '2', itemRevisionId: rev2 });
    await setRev(o, '3');
    expect(await lineRow(o.lineId)).toMatchObject({ revision: '3', itemRevisionId: rev3 });
  });

  it('a Plan: no reason → refused; with a reason the Plan moves to Rev 2', async () => {
    const o = await newSo();
    const p = await newPlan(o);
    expect(await ruleOf(o)).toEqual({ rule: 'reason', docs: [p.code] });
    const err = await fail(setRev(o, '2'));
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe('Ln 1: give a reason for changing the Drawing Rev');
    expect((await lineRow(o.lineId)).revision).toBe('3');
    await setRev(o, '2', REASON);
    expect(await planRev(p.id)).toBe(rev2);
    const ch = await db
      .select({ reason: itemRevisionChanges.reason, moved: itemRevisionChanges.movedDocs })
      .from(itemRevisionChanges)
      .where(eq(itemRevisionChanges.soLineId, o.lineId));
    expect(ch).toEqual([{ reason: REASON, moved: [p.code] }]);
  });

  it('a PR alone also asks for a reason; a cancelled Plan does not and stays put', async () => {
    const o = await newSo();
    const pr = await newPr(makeItem, o.lineId);
    expect(await ruleOf(o)).toEqual({ rule: 'reason', docs: [pr.code] });
    expect((await fail(setRev(o, '2'))).message).toMatch(/give a reason for changing/);
    await setRev(o, '2', REASON);
    const o2 = await newSo();
    const dead = await newPlan(o2, { planStatus: 'cancelled' });
    await setRev(o2, '2');
    expect(await planRev(dead.id)).toBe(rev3);
  });

  it('a PRO: refused → ECR while open; "add a new line" once closed', async () => {
    const o = await newSo();
    const p = await newPlan(o);
    const pro = await createProductionOrder(
      {
        planId: p.id,
        routeCardId: card3,
        targetDate: '2026-12-31',
        orderQty: 2,
        rawMaterialAvailable: true,
      },
      admin,
    );
    const rule = await ruleOf(o);
    expect(rule?.rule).toBe('blocked');
    expect(rule?.docs).toContain(pro.code);
    expect((await fail(setRev(o, '2', REASON))).message).toBe(
      `Ln 1: ${P}MAKE/3 has work in progress — raise an Engineering Change (ECR) to move it to ${P}MAKE/2.`,
    );
    await db
      .update(productionOrders)
      .set({
        status: 'short_closed',
        shortClosedAt: new Date(),
        shortClosedBy: admin.id,
        shortCloseReason: 'ADR-352 test',
      })
      .where(eq(productionOrders.id, pro.id));
    expect((await fail(setRev(o, '2', REASON))).message).toBe(
      'Ln 1: All Job Cards are closed — Rev and drawing locked. For a new Rev add a new line',
    );
    expect(await planRev(p.id)).toBe(rev3);
  });

  it('a PO for the item: refused naming it; cancelled → allowed; a raw-material PO never blocks', async () => {
    const o = await newSo();
    const po = await newPo(makeItem, { soLineId: o.lineId });
    expect(await ruleOf(o)).toEqual({ rule: 'blocked', docs: [po.code] });
    const err = await fail(setRev(o, '2', REASON));
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe(poSentence(po.code));
    // Goods received: the PO can no longer be cancelled, so say what works.
    await db.update(purchaseOrders).set({ status: 'partial' }).where(eq(purchaseOrders.id, po.id));
    expect((await fail(setRev(o, '2', REASON))).message).toBe(
      `Ln 1: goods are already received on ${po.code} — the Drawing Rev is locked. For a new Rev add a new line.`,
    );
    await db
      .update(purchaseOrders)
      .set({ status: 'cancelled' })
      .where(eq(purchaseOrders.id, po.id));
    await newPo(rmItem, { soLineId: o.lineId });
    expect(await ruleOf(o)).toEqual({ rule: 'free', docs: [] });
    await setRev(o, '2');
    expect((await lineRow(o.lineId)).revision).toBe('2');
  });

  it('a Buy item: PO refuses; without one the reason is asked and kept in History', async () => {
    const o = await newSo(buyItem);
    const pr = await newPr(buyItem, o.lineId);
    expect((await fail(setRev(o, '2', undefined, buyItem))).message).toMatch(/give a reason/);
    await setRev(o, '2', REASON, buyItem);
    expect(await lineRow(o.lineId)).toMatchObject({ revision: '2', itemRevisionId: null });
    const log = await db
      .select({ id: activityLog.id })
      .from(activityLog)
      .where(and(eq(activityLog.entityId, o.soId), eq(activityLog.reason, REASON)));
    expect(log).toHaveLength(1);
    const po = await newPo(buyItem, { prId: pr.id });
    expect((await fail(setRev(o, '1', REASON, buyItem))).message).toBe(poSentence(po.code));
  });

  it('dispatched or booked pieces refuse, even with no document behind them', async () => {
    const o = await newSo();
    await db
      .update(salesOrderLines)
      .set({ dispatchedQty: 1 })
      .where(eq(salesOrderLines.id, o.lineId));
    expect(await ruleOf(o)).toEqual({ rule: 'blocked', docs: ['1 dispatched'] });
    expect((await fail(setRev(o, '2'))).message).toMatch(/^Ln 1: pieces are already dispatched/);
    const b = await newSo();
    await db.insert(soStockReservations).values({
      ...audit,
      soLineId: b.lineId,
      soCodeText: b.code,
      lineNo: 1,
      itemId: makeItem,
      qty: 3,
      releasedQty: 1,
    });
    expect((await fail(setRev(b, '2'))).message).toBe(
      `Ln 1: 2 booked from stock for ${b.code} — release the booking first, then change the Drawing Rev.`,
    );
  });

  it("the Multi-Level Plan's row for the line item moves; a child row does not", async () => {
    const o = await newSo();
    const [bom] = await db
      .insert(mlBoms)
      .values({ ...audit, code: `${P}MLB-${++seq}`, itemId: makeItem } as never)
      .returning({ id: mlBoms.id });
    const code = `${P}MLP-${++seq}`;
    const [mp] = await db
      .insert(mlPlans)
      .values({
        ...audit,
        code,
        salesOrderId: o.soId,
        soLineId: o.lineId,
        itemId: makeItem,
        mlBomId: bom!.id,
        mlBomRevision: 1,
        planQty: 5,
      })
      .returning({ id: mlPlans.id });
    const node = async (itemId: string, depth: number, parentNodeId: string | null) =>
      (
        await db
          .insert(mlPlanNodes)
          .values({
            ...audit,
            mlPlanId: mp!.id,
            parentNodeId,
            depth,
            seq: depth,
            itemId,
            itemRevisionId: rev3,
            grossNeedQty: '5',
            fromStockQty: '0',
            onPoPrQty: '0',
            netNeedQty: '5',
          })
          .returning({ id: mlPlanNodes.id })
      )[0]!.id;
    const top = await node(makeItem, 0, null);
    const child = await node(rmItem, 1, top);
    expect(await ruleOf(o)).toEqual({ rule: 'reason', docs: [code] });
    await setRev(o, '2', REASON);
    const revs = await db
      .select({ id: mlPlanNodes.id, r: mlPlanNodes.itemRevisionId })
      .from(mlPlanNodes)
      .where(eq(mlPlanNodes.mlPlanId, mp!.id));
    expect(revs.find((n) => n.id === top)!.r).toBe(rev2);
    expect(revs.find((n) => n.id === child)!.r).toBe(rev3);
    const [ch] = await db
      .select({ moved: itemRevisionChanges.movedDocs })
      .from(itemRevisionChanges)
      .where(eq(itemRevisionChanges.soLineId, o.lineId));
    expect(ch!.moved).toEqual([code]);
  });

  it("JWSO: a PO on the plan's PR refuses; without it the reason moves the Plan", async () => {
    const code = `${P}JW-${++seq}`;
    const [jw] = await db
      .insert(jobWorkOrders)
      .values({ ...audit, code, jwDate: DAY })
      .returning({ id: jobWorkOrders.id });
    const [line] = await db
      .insert(jobWorkOrderLines)
      .values({
        ...audit,
        jobWorkOrderId: jw!.id,
        lineNo: 1,
        itemId: makeItem,
        partName: 'part',
        revision: '3',
        orderQty: 5,
        itemRevisionId: rev3,
      })
      .returning();
    const pr = await newPr(makeItem, null);
    const plan = await newPlan({ jwLineId: line!.id }, { foPrId: pr.id });
    const po = await newPo(makeItem, { prId: pr.id });
    const down = () =>
      withUserContext(admin, async (tx) => {
        await tx.execute(
          sql`SELECT 1 FROM job_work_order_lines WHERE id = ${line!.id}::uuid FOR UPDATE`,
        );
        return resolveLineRevision(tx, admin, companyId, {
          kind: 'jw',
          orderId: jw!.id,
          docCode: code,
          lineNo: 1,
          itemId: makeItem,
          rev: '2',
          sentFile: undefined,
          sentDrawingNo: undefined,
          stored: line!,
          revChangeReason: REASON,
        });
      });
    const rule = await withUserContext(admin, (tx) =>
      readLineRevRules(tx, companyId, 'jw', [line!.id]),
    );
    expect(rule.get(line!.id)).toMatchObject({ rule: 'blocked', docs: [po.code] });
    expect((await fail(down())).message).toBe(poSentence(po.code));
    await db
      .update(purchaseOrders)
      .set({ status: 'cancelled' })
      .where(eq(purchaseOrders.id, po.id));
    expect((await down()).itemRevisionId).toBe(rev2);
    expect(await planRev(plan.id)).toBe(rev2);

    // A stock booking waits for a Rev change on the same JWSO line (§20.3).
    let settled = false;
    let booking!: Promise<unknown>;
    await db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT 1 FROM job_work_order_lines WHERE id = ${line!.id}::uuid FOR UPDATE`,
      );
      booking = withUserContext(admin, (btx) =>
        createReservation(
          btx,
          {
            companyId,
            soLineId: line!.id,
            soCodeText: code,
            lineNo: 1,
            itemId: makeItem,
            itemCodeText: `${P}MAKE`,
            qty: 1,
            source: 'manual',
          },
          admin,
        ),
      ).then(
        () => (settled = true),
        () => (settled = true), // no stock of this test item: refused, after the wait
      );
      await new Promise((r) => setTimeout(r, 1500));
      expect(settled).toBe(false);
    });
    await booking;
    expect(settled).toBe(true);
  });

  it('race: a PO being saved in the same second is seen, not missed', async () => {
    const o = await newSo();
    const pr = await newPr(makeItem, o.lineId);
    let saving!: Promise<AppError>;
    let poCode = '';
    await db.transaction(async (tx) => {
      poCode = (await newPo(makeItem, { prId: pr.id, soLineId: o.lineId }, tx)).code;
      saving = fail(setRev(o, '2', REASON));
      await new Promise((r) => setTimeout(r, 1500));
    });
    expect((await saving).message).toBe(poSentence(poCode));
    expect((await lineRow(o.lineId)).revision).toBe('3');
  });

  it('race: a PR held by a PO save answers "try again" instead of deadlocking', async () => {
    const o = await newSo();
    const pr = await newPr(makeItem, o.lineId);
    await db.transaction(async (tx) => {
      await tx.select().from(purchaseRequests).where(eq(purchaseRequests.id, pr.id)).for('update');
      const err = await fail(setRev(o, '2', REASON));
      expect(err).toBeInstanceOf(ConflictError);
      expect(err.message).toContain(`${pr.code} is being used by someone else right now`);
    });
    await setRev(o, '2', REASON);
    expect((await lineRow(o.lineId)).revision).toBe('2');
  });

  it('race: Rev change vs Create Production Order → exactly one wins, all on one Rev', async () => {
    for (let round = 0; round < 4; round += 1) {
      const o = await newSo();
      const p = await newPlan(o);
      const res = await Promise.allSettled([
        setRev(o, '2', REASON),
        createProductionOrder(
          {
            planId: p.id,
            routeCardId: card3,
            targetDate: '2026-12-31',
            orderQty: 2,
            rawMaterialAvailable: true,
          },
          admin,
        ),
      ]);
      const lost = res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
      expect(lost).toHaveLength(1);
      // A refusal in words — never a raw deadlock error.
      expect(lost[0]!.reason).toBeInstanceOf(AppError);
      const line = await lineRow(o.lineId);
      const pros = await db
        .select({ r: productionOrders.itemRevisionId })
        .from(productionOrders)
        .where(eq(productionOrders.planId, p.id));
      const revWon = res[0]!.status === 'fulfilled';
      expect(line.itemRevisionId).toBe(revWon ? rev2 : rev3);
      expect(await planRev(p.id)).toBe(line.itemRevisionId);
      expect(pros.map((x) => x.r)).toEqual(revWon ? [] : [rev3]);
    }
  });

  it('Drawing Register: the Route Card shows, sorts, filters and is searchable; no row twice', async () => {
    const q = { search: `${P}MAKE`, limit: 25, offset: 0 };
    const all = await listDrawingRegister(q, admin);
    expect(all.items.filter((r) => r.id === rev3)).toHaveLength(1);
    expect(all.items.find((r) => r.id === rev3)).toMatchObject({
      routeCardId: card3,
      routeCardCode: `${P}RC-3`,
    });
    expect(all.items.find((r) => r.id === rev2)).toMatchObject({
      routeCardId: null,
      routeCardCode: null,
    });
    const one = await listDrawingRegister({ ...q, search: `${P}RC-3` }, admin);
    expect([one.total, one.items.map((r) => r.id)]).toEqual([1, [rev3]]);
    const sf = JSON.stringify({
      sort: { field: 'routeCardCode', dir: 'asc' },
      filters: [{ field: 'routeCardCode', kind: 'text', op: 'equals', q: `${P}RC-3` }],
    });
    const filtered = await listDrawingRegister({ ...q, sf }, admin);
    expect([filtered.total, filtered.items.length]).toEqual([1, 1]);
  });
});
