// ADR-359 — the Drawing Rev on an order line and its Drawing Register link can
// never disagree again (0234 had unlinked JWSO lines on Rev 0):
//   • the reported fault: plan refused by name, one save of the JWSO links the
//     line and its plan, then the Production Order is raised;
//   • work already made without a Rev is left as it is;
//   • a new JWSO line without a Rev is refused, never stored as '0';
//   • 0286: the database refuses to remove or omit the link, whoever writes;
//   • races: two saves of the same line, and a save against a PRO.
// Runs on TEST only, on its own (no global setup): prefix TRL-.

import { and, eq, inArray, isNull, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  activityLog,
  approvalConfig,
  clients,
  itemRevisionChanges,
  itemRevisions,
  items,
  jcOps,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  partyMaterials,
  plans,
  productionOrders,
  routeCardOps,
  routeCards,
  salesOrderLines,
  salesOrders,
  users,
} from '../../db/schema';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { resolveItemRevision } from '../../lib/item-revision';
import { dbGuardConflictMessage } from '../../lib/row-lock';
import { REV_LINK_MISSING_MESSAGE } from '@innovic/shared';
import {
  createJobWorkOrder,
  getJobWorkOrder,
  updateJobWorkOrder,
  updateJobWorkOrderOrStage,
} from '../job-work-orders/service';
import { createProductionOrder } from '../production-orders/service';

const P = 'TRL-';
const DAY = '2026-12-26';
let admin: AuthContext;
let audit: { companyId: string; createdBy: string; updatedBy: string };
let clientId: string;
let makeItem: string;
let buyItem: string;
let rev0: string;
let card0: string;
let seq = 0;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const idsOf = async (q: Promise<Array<{ id: string }>>) => (await q).map((r) => r.id);

async function cleanup(): Promise<void> {
  const it = await idsOf(
    db
      .select({ id: items.id })
      .from(items)
      .where(like(items.code, `${P}%`)),
  );
  if (it.length === 0) return;
  const jw = await idsOf(
    db
      .select({ id: jobWorkOrders.id })
      .from(jobWorkOrders)
      .where(like(jobWorkOrders.code, `${P}%`)),
  );
  const pl = await idsOf(db.select({ id: plans.id }).from(plans).where(inArray(plans.itemId, it)));
  const jc = await idsOf(
    db.select({ id: jobCards.id }).from(jobCards).where(inArray(jobCards.itemId, it)),
  );
  const pro = await idsOf(
    db
      .select({ id: productionOrders.id })
      .from(productionOrders)
      .where(inArray(productionOrders.itemId, it)),
  );
  const rev = await idsOf(
    db
      .select({ id: itemRevisions.id })
      .from(itemRevisions)
      .where(inArray(itemRevisions.itemId, it)),
  );
  const rc = await idsOf(
    db.select({ id: routeCards.id }).from(routeCards).where(inArray(routeCards.itemId, it)),
  );
  const logged = [...jw, ...pl, ...jc, ...pro, ...rev];
  if (logged.length) await db.delete(activityLog).where(inArray(activityLog.entityId, logged));
  if (pl.length)
    await db.update(plans).set({ jcId: null, planStatus: 'planned' }).where(inArray(plans.id, pl));
  if (jc.length) {
    await db.update(jobCards).set({ productionOrderId: null }).where(inArray(jobCards.id, jc));
  }
  if (pro.length) await db.delete(productionOrders).where(inArray(productionOrders.id, pro));
  if (jc.length) {
    await db.delete(jcOps).where(inArray(jcOps.jobCardId, jc));
    await db.delete(jobCards).where(inArray(jobCards.id, jc));
  }
  if (pl.length) await db.delete(plans).where(inArray(plans.id, pl));
  if (rev.length) {
    await db.delete(itemRevisionChanges).where(inArray(itemRevisionChanges.toItemRevisionId, rev));
  }
  if (jw.length) {
    await db.delete(jobWorkOrderLines).where(inArray(jobWorkOrderLines.jobWorkOrderId, jw));
    await db.delete(jobWorkOrders).where(inArray(jobWorkOrders.id, jw));
  }
  if (rc.length) {
    await db.delete(routeCardOps).where(inArray(routeCardOps.routeCardId, rc));
    await db.delete(routeCards).where(inArray(routeCards.id, rc));
  }
  if (rev.length) await db.delete(itemRevisions).where(inArray(itemRevisions.id, rev));
  await db.delete(partyMaterials).where(inArray(partyMaterials.itemId, it));
  await db.delete(items).where(inArray(items.id, it));
}

/** The reported fault: a JWSO line on Rev 0 and its plan, both unlinked. */
async function brokenOrder() {
  const jw = await createJobWorkOrder(
    {
      header: { code: `${P}JW-${++seq}`, jwDate: DAY, clientId },
      lines: [
        {
          partName: 'Pl Wheel',
          clientPoLineNo: '1',
          revision: '0',
          itemId: makeItem,
          uom: 'NOS',
          orderQty: 3,
        },
      ],
    },
    admin,
  );
  const lineId = jw.lines[0]!.id;
  expect((await line(lineId)).itemRevisionId).toBe(rev0);
  await db
    .update(jobWorkOrderLines)
    .set({ itemRevisionId: null })
    .where(eq(jobWorkOrderLines.id, lineId));
  const [p] = await db
    .insert(plans)
    .values({
      ...audit,
      code: `${P}PLN-${seq}`,
      planDate: DAY,
      planStatus: 'planned',
      planType: 'manufacture',
      opsSource: 'route_card',
      jwLineId: lineId,
      itemId: makeItem,
      itemCodeText: `${P}MAKE`,
      orderQty: 3,
      planQty: 3,
    })
    .returning({ id: plans.id });
  return { jwId: jw.id, lineId, planId: p!.id };
}

const line = async (id: string) =>
  (await db.select().from(jobWorkOrderLines).where(eq(jobWorkOrderLines.id, id)))[0]!;
const plan = async (id: string) => (await db.select().from(plans).where(eq(plans.id, id)))[0]!;

/** The JWSO form's save, nothing changed. */
async function saveOrder(o: { jwId: string; lineId: string }, save = updateJobWorkOrder) {
  const d = await getJobWorkOrder(o.jwId, admin);
  return save(
    o.jwId,
    {
      header: {},
      lines: [
        {
          id: o.lineId,
          partName: 'Pl Wheel',
          clientPoLineNo: '1',
          revision: '0',
          itemId: makeItem,
          uom: 'NOS',
          orderQty: 3,
        },
      ],
      expectedUpdatedAt: new Date(d.updatedAt).toISOString(),
    },
    admin,
  );
}
const makePro = (planId: string, orderQty = 3) =>
  createProductionOrder(
    {
      planId,
      routeCardId: card0,
      targetDate: '2026-12-31',
      orderQty,
      rawMaterialAvailable: true,
    },
    admin,
  );
const errorOf = (p: Promise<unknown>): Promise<Error> =>
  p.then(
    () => {
      throw new Error('expected a refusal');
    },
    (e: unknown) => e as Error,
  );

/** Runs `fn` with the 0286 guard ON (the harness is let through otherwise). */
const guarded = (fn: (tx: Tx) => Promise<unknown>) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('innovic.rev_link_guard', 'on', true)`);
    await fn(tx);
  });

beforeAll(async () => {
  const u = (
    await db.select().from(users).where(eq(users.email, 'innovic.technology@gmail.com')).limit(1)
  )[0];
  if (!u?.companyId) throw new Error('Seed admin missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
  audit = { companyId: u.companyId, createdBy: u.id, updatedBy: u.id };
  await cleanup();
  clientId = (
    await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.companyId, u.companyId), isNull(clients.deletedAt)))
      .limit(1)
  )[0]!.id;
  const mk = async (code: string, procurementType: 'make' | 'buy') =>
    (
      await db
        .insert(items)
        .values({
          ...audit,
          code: `${P}${code}`,
          name: 'Rev link test part',
          uom: 'NOS',
          itemType: 'component',
          procurementType,
        })
        .returning({ id: items.id })
    )[0]!.id;
  makeItem = await mk('MAKE', 'make');
  buyItem = await mk('BUY', 'buy');
  rev0 = (await withUserContext(admin, (tx) =>
    resolveItemRevision(tx, admin, u.companyId!, {
      itemId: makeItem,
      rev: '0',
      sourceType: 'route_card',
      sourceRef: `${P}RC`,
    }),
  ))!.id;
  const [rc] = await db
    .insert(routeCards)
    .values({
      ...audit,
      code: `${P}RC-0`,
      itemId: makeItem,
      itemRevisionId: rev0,
      approvalStatus: 'approved',
      rawMaterialGradeText: '42CRM04',
      rawMaterialSizeText: 'FORGING',
    })
    .returning({ id: routeCards.id });
  card0 = rc!.id;
  await db.insert(routeCardOps).values({
    ...audit,
    routeCardId: card0,
    opSeq: 10,
    operation: 'Turning',
    opType: 'process',
  });
}, 180_000);

afterAll(cleanup, 180_000);

describe('ADR-359 Drawing Rev link on order lines and plans', () => {
  it('the reported fault: refused by name, one JWSO save links both, then the PRO is made', async () => {
    const o = await brokenOrder();
    expect((await errorOf(makePro(o.planId))).message).toBe(REV_LINK_MISSING_MESSAGE);
    await saveOrder(o);
    expect((await line(o.lineId)).itemRevisionId).toBe(rev0);
    // The plan also gets the raw material it could not read while unlinked.
    expect(await plan(o.planId)).toMatchObject({
      itemRevisionId: rev0,
      rawMaterialGradeText: '42CRM04',
      rawMaterialSizeText: 'FORGING',
    });
    expect((await makePro(o.planId, 2)).code).toBeTruthy();
    expect((await errorOf(makePro(o.planId, 2))).message).toMatch(/pending|Pending|1/);
    expect((await makePro(o.planId, 1)).code).toBeTruthy();
  }, 180_000);

  it('a closed line is saved without being linked', async () => {
    const o = await brokenOrder();
    await db
      .update(jobWorkOrderLines)
      .set({ status: 'closed' })
      .where(eq(jobWorkOrderLines.id, o.lineId));
    await saveOrder(o).catch(() => undefined);
    expect((await line(o.lineId)).itemRevisionId).toBeNull();
    expect((await plan(o.planId)).itemRevisionId).toBeNull();
  }, 180_000);

  it('a new JWSO line without a Rev is refused', async () => {
    const e = await errorOf(
      createJobWorkOrder(
        {
          header: { code: `${P}JW-NOREV`, jwDate: DAY, clientId },
          lines: [
            { partName: 'x', clientPoLineNo: '1', itemId: makeItem, uom: 'NOS', orderQty: 1 },
          ],
        },
        admin,
      ),
    );
    expect(e.message).toBe(
      "Ln 1: enter the Drawing Rev — the revision printed on the customer's drawing.",
    );
  }, 60_000);

  it('two saves at once: one link, one register row', async () => {
    const o = await brokenOrder();
    const res = await Promise.allSettled([saveOrder(o), saveOrder(o)]);
    expect(res.some((r) => r.status === 'fulfilled')).toBe(true);
    expect((await line(o.lineId)).itemRevisionId).toBe(rev0);
    expect((await plan(o.planId)).itemRevisionId).toBe(rev0);
    const revs = await db
      .select({ id: itemRevisions.id })
      .from(itemRevisions)
      .where(and(eq(itemRevisions.itemId, makeItem), isNull(itemRevisions.deletedAt)));
    expect(revs).toHaveLength(1);
    const changes = await db
      .select({ id: itemRevisionChanges.id })
      .from(itemRevisionChanges)
      .where(eq(itemRevisionChanges.jwLineId, o.lineId));
    expect(changes).toHaveLength(1);
  }, 180_000);

  it('a save against a PRO: the PRO is on Rev 0 or refused, never on a blank Rev', async () => {
    const o = await brokenOrder();
    const [save, pro] = await Promise.allSettled([saveOrder(o), makePro(o.planId)]);
    // The save never waits for the plan, so it is never the one killed.
    expect(save.status).toBe('fulfilled');
    await saveOrder(o);
    expect((await plan(o.planId)).itemRevisionId).toBe(rev0);
    if (pro.status === 'rejected') {
      expect((pro.reason as Error).message).toBe(REV_LINK_MISSING_MESSAGE);
    } else {
      const [row] = await db
        .select({ r: productionOrders.itemRevisionId })
        .from(productionOrders)
        .where(eq(productionOrders.id, pro.value.id));
      expect(row!.r).toBe(rev0);
    }
  }, 180_000);

  it('edit approval ON: an unchanged save still puts the link back', async () => {
    const o = await brokenOrder();
    const staged = updateJobWorkOrderOrStage as typeof updateJobWorkOrder;
    const where = eq(approvalConfig.companyId, admin.companyId!);
    const [cfg] = await db.select().from(approvalConfig).where(where).limit(1);
    if (!cfg) throw new Error('approval_config row missing on TEST');
    await db.update(approvalConfig).set({ docEditApproval: true }).where(where);
    try {
      await saveOrder(o, staged);
      expect((await line(o.lineId)).itemRevisionId).toBe(rev0);
      expect((await plan(o.planId)).itemRevisionId).toBe(rev0);
      // Nothing left to repair: the usual answer again.
      expect((await errorOf(saveOrder(o, staged))).message).toBe('Nothing changed to approve.');
    } finally {
      await db.update(approvalConfig).set({ docEditApproval: cfg.docEditApproval }).where(where);
    }
  }, 180_000);

  it('only the plan lost its link: saving the order repairs the plan', async () => {
    const o = await brokenOrder();
    await db
      .update(jobWorkOrderLines)
      .set({ itemRevisionId: rev0 })
      .where(eq(jobWorkOrderLines.id, o.lineId));
    await saveOrder(o);
    expect((await plan(o.planId)).itemRevisionId).toBe(rev0);
  }, 180_000);

  it('pieces already returned without a Rev: the line stays unlinked, its plan is repaired', async () => {
    const o = await brokenOrder();
    await db
      .update(jobWorkOrderLines)
      .set({ returnedQty: 1 })
      .where(eq(jobWorkOrderLines.id, o.lineId));
    await saveOrder(o);
    expect((await line(o.lineId)).itemRevisionId).toBeNull();
    expect((await plan(o.planId)).itemRevisionId).toBe(rev0);
    expect((await makePro(o.planId, 2)).code).toBeTruthy();
  }, 180_000);

  it('an Obsolete Rev never blocks the save', async () => {
    const o = await brokenOrder();
    const setStatus = (releaseStatus: 'obsolete' | 'unverified') =>
      db.update(itemRevisions).set({ releaseStatus }).where(eq(itemRevisions.id, rev0));
    await setStatus('obsolete');
    try {
      await saveOrder(o);
      expect((await line(o.lineId)).itemRevisionId).toBeNull();
    } finally {
      await setStatus('unverified');
    }
  }, 180_000);

  it('0286: the link cannot be removed from a line or a plan', async () => {
    const o = await brokenOrder();
    await saveOrder(o);
    const e1 = await errorOf(
      guarded((tx) =>
        tx.execute(
          sql`UPDATE public.job_work_order_lines SET item_revision_id = NULL WHERE id = ${o.lineId}::uuid`,
        ),
      ),
    );
    expect(dbGuardConflictMessage(e1)).toMatch(/not linked to the Drawing Register/);
    const e2 = await errorOf(
      guarded((tx) =>
        tx.execute(
          sql`UPDATE public.plans SET item_revision_id = NULL WHERE id = ${o.planId}::uuid`,
        ),
      ),
    );
    expect(dbGuardConflictMessage(e2)).toMatch(/does not carry the Drawing Rev/);
    expect((await line(o.lineId)).itemRevisionId).toBe(rev0);
    expect((await plan(o.planId)).itemRevisionId).toBe(rev0);
  }, 180_000);

  it('0286: a new unlinked line is refused; a buy item and an old unlinked line are not', async () => {
    const o = await brokenOrder();
    const add = (tx: Tx, itemId: string, lineNo: number) =>
      tx.insert(jobWorkOrderLines).values({
        ...audit,
        jobWorkOrderId: o.jwId,
        lineNo,
        itemId,
        partName: 'raw insert',
        revision: '0',
        orderQty: 1,
      });
    const e = await errorOf(guarded((tx) => add(tx, makeItem, 8)));
    expect(dbGuardConflictMessage(e)).toMatch(/not linked to the Drawing Register/);
    await guarded((tx) => add(tx, buyItem, 9));
    // An unrelated edit of a line that never had its link still saves.
    await guarded((tx) =>
      tx
        .update(jobWorkOrderLines)
        .set({ remarks: 'note', revision: '0' })
        .where(eq(jobWorkOrderLines.id, o.lineId)),
    );
    expect((await line(o.lineId)).remarks).toBe('note');
  }, 180_000);

  it('0286: SO lines are guarded the same way', async () => {
    const e = await errorOf(
      guarded(async (tx) => {
        const [so] = await tx
          .insert(salesOrders)
          .values({
            ...audit,
            code: `${P}SO-1`,
            soDate: DAY,
            status: 'open',
            type: 'component_manufacturing',
          })
          .returning({ id: salesOrders.id });
        await tx.insert(salesOrderLines).values({
          ...audit,
          salesOrderId: so!.id,
          lineNo: 1,
          itemId: makeItem,
          partName: 'part',
          revision: 'A',
          orderQty: 1,
        });
      }),
    );
    expect(dbGuardConflictMessage(e)).toMatch(/not linked to the Drawing Register/);
  }, 60_000);
});
