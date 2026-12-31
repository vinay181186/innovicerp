// ADR-370 — Undo Obsolete, and no Obsolete Drawing Rev on an order or BOM line.
//   • undo: reason and Approve right needed, only from Obsolete, back to
//     Unverified with every stamp cleared, one of two clicks wins (§20.2);
//   • a new or changed SO / JWSO / BOM line on an Obsolete Rev is refused and
//     names the latest Verified Rev; an unchanged line still saves;
//   • Mark Obsolete names the lines that must move first, asks for a tick when
//     work has started, and never succeeds together with an order save or
//     behind the back of a new Plan (both wait for the Rev's row lock);
//   • the Multi-Level BOM import names an Obsolete Rev on its Excel row, and
//     Open Order Rev Mismatch expects the highest Verified Rev.
// Runs on TEST only, on its own (no global setup): prefix TUO-. Uploads one
// small file to the drawings bucket and removes it afterwards.

import { randomUUID } from 'node:crypto';
import { createPlanInputSchema, type RevStatusAction, type RevUsageDoc } from '@innovic/shared';
import { and, eq, inArray, isNull, like, or } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import {
  activityLog,
  bomMasterLines,
  bomMasterRevisions,
  bomMasters,
  clients,
  itemRevisionChanges,
  itemRevisionDrawings,
  itemRevisions,
  items,
  jobCards,
  jobWorkOrderLines,
  jobWorkOrders,
  mlBomLines,
  mlBoms,
  mlPlanNodes,
  mlPlans,
  plans,
  purchaseRequests,
  salesOrderLines,
  salesOrders,
  users,
} from '../../db/schema';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { dbGuardConflictMessage } from '../../lib/row-lock';
import { supabaseAdmin } from '../../lib/supabase-admin';
import { createBomMaster, updateBomMaster } from '../bom-master/service';
import { createJobWorkOrder, updateJobWorkOrder } from '../job-work-orders/service';
import { importMlBoms } from '../ml-bom/import';
import { createMlBom } from '../ml-bom/service';
import { createPlan, createPlanInTx } from '../plans/service';
import { openOrderRevMismatchReport } from '../reports/definitions/open-order-rev-mismatch';
import { updateSalesOrder } from '../sales-orders/service';
import { revStatusAction } from './release';
import { getRevUsage } from './usage';

const ADMIN_EMAIL = 'innovic.technology@gmail.com';
const P = 'TUO-';
const PART = `${P}PART`;
const DAY = '2026-12-31';
const BUCKET = 'qc-docs';
const WHY = 'marked by mistake';

let admin: AuthContext;
let companyId: string;
let audit: { companyId: string; createdBy: string; updatedBy: string };
let clientId: string;
let itemId: string;
let parentId: string;
/** Two more parents: a Multi-Level BOM that is revised, and one that is new. */
let topId: string;
let pdf: string;
/** ABC/2 — Verified for the whole run: the latest one every refusal names. */
let verified: string;
let seq = 10;

const idsOf = async (q: Promise<Array<{ id: string }>>) => (await q).map((r) => r.id);

async function cleanup(): Promise<void> {
  const it = await idsOf(
    db
      .select({ id: items.id })
      .from(items)
      .where(like(items.code, `${P}%`)),
  );
  if (it.length === 0) return;
  const so = await idsOf(
    db
      .select({ id: salesOrders.id })
      .from(salesOrders)
      .where(like(salesOrders.code, `${P}%`)),
  );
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
  const rev = await idsOf(
    db
      .select({ id: itemRevisions.id })
      .from(itemRevisions)
      .where(inArray(itemRevisions.itemId, it)),
  );
  const bom = await idsOf(
    db.select({ id: bomMasters.id }).from(bomMasters).where(inArray(bomMasters.parentItemId, it)),
  );
  const ml = await idsOf(
    db.select({ id: mlBoms.id }).from(mlBoms).where(inArray(mlBoms.itemId, it)),
  );
  const mlp = await idsOf(
    db.select({ id: mlPlans.id }).from(mlPlans).where(inArray(mlPlans.itemId, it)),
  );
  const logged = [...so, ...jw, ...pl, ...jc, ...rev, ...bom, ...ml, ...mlp];
  if (logged.length) await db.delete(activityLog).where(inArray(activityLog.entityId, logged));
  if (pl.length) await db.delete(plans).where(inArray(plans.id, pl));
  await db.delete(purchaseRequests).where(inArray(purchaseRequests.itemId, it));
  if (jc.length) await db.delete(jobCards).where(inArray(jobCards.id, jc));
  if (mlp.length) {
    await db.delete(mlPlanNodes).where(inArray(mlPlanNodes.mlPlanId, mlp));
    await db.delete(mlPlans).where(inArray(mlPlans.id, mlp));
  }
  if (bom.length) {
    await db.delete(bomMasterLines).where(inArray(bomMasterLines.bomMasterId, bom));
    await db.delete(bomMasterRevisions).where(inArray(bomMasterRevisions.bomMasterId, bom));
    await db.delete(bomMasters).where(inArray(bomMasters.id, bom));
  }
  if (ml.length) {
    await db.delete(mlBomLines).where(inArray(mlBomLines.mlBomId, ml));
    await db.delete(mlBoms).where(inArray(mlBoms.id, ml));
  }
  if (rev.length) {
    await db
      .delete(itemRevisionChanges)
      .where(
        or(
          inArray(itemRevisionChanges.toItemRevisionId, rev),
          inArray(itemRevisionChanges.fromItemRevisionId, rev),
        ),
      );
  }
  if (so.length) {
    await db.delete(salesOrderLines).where(inArray(salesOrderLines.salesOrderId, so));
    await db.delete(salesOrders).where(inArray(salesOrders.id, so));
  }
  if (jw.length) {
    await db.delete(jobWorkOrderLines).where(inArray(jobWorkOrderLines.jobWorkOrderId, jw));
    await db.delete(jobWorkOrders).where(inArray(jobWorkOrders.id, jw));
  }
  if (rev.length) {
    // No user claims on this session → the append-only trigger lets a purge through.
    await db.delete(itemRevisionDrawings).where(inArray(itemRevisionDrawings.itemRevisionId, rev));
    await db.delete(itemRevisions).where(inArray(itemRevisions.id, rev));
  }
  await db.delete(items).where(inArray(items.id, it));
}

/** A register row written directly, in any status. Each test uses its own Rev. */
async function mkRev(
  values: Partial<typeof itemRevisions.$inferInsert> = {},
): Promise<{ id: string; rev: string; label: string }> {
  const rev = values.rev ?? String(++seq);
  const [r] = await db
    .insert(itemRevisions)
    .values({ ...audit, itemId, sourceType: 'register', sourceRef: P, ...values, rev })
    .returning({ id: itemRevisions.id });
  return { id: r!.id, rev, label: `${PART}/${rev}` };
}
const obsoleteRev = () =>
  mkRev({ releaseStatus: 'obsolete', obsoletedAt: new Date(), obsoletedBy: admin.id });

const revRow = async (id: string) =>
  (await db.select().from(itemRevisions).where(eq(itemRevisions.id, id)))[0]!;

async function act(
  id: string,
  action: RevStatusAction,
  extra: { note?: string; confirmOpenWork?: boolean } = {},
  user = admin,
): Promise<void> {
  const r = await revRow(id);
  await revStatusAction(
    id,
    action,
    { expectedUpdatedAt: r.updatedAt.toISOString(), ...extra },
    user,
  );
}

const refusal = (p: Promise<unknown>): Promise<Error> =>
  p.then(
    () => {
      throw new Error('expected a refusal');
    },
    (e: unknown) => e as Error,
  );

const obsoleteText = (label: string) => `${label} is Obsolete. Latest Verified is ${PART}/2.`;

interface Order {
  id: string;
  lineId: string;
  code: string;
  rev: string;
}

async function newSo(
  rev: { id: string; rev: string },
  o: {
    status?: 'draft' | 'open' | 'closed' | 'dispatched' | 'cancelled';
    line?: Partial<typeof salesOrderLines.$inferInsert>;
  } = {},
): Promise<Order> {
  const code = `${P}SO-${++seq}`;
  const [so] = await db
    .insert(salesOrders)
    .values({
      ...audit,
      code,
      soDate: DAY,
      status: o.status ?? 'open',
      type: 'component_manufacturing',
    })
    .returning({ id: salesOrders.id });
  const [line] = await db
    .insert(salesOrderLines)
    .values({
      ...audit,
      salesOrderId: so!.id,
      lineNo: 1,
      itemId,
      partName: 'part',
      revision: rev.rev,
      clientPoLineNo: '10',
      orderQty: 5,
      status: 'open',
      itemRevisionId: rev.id,
      ...o.line,
    })
    .returning({ id: salesOrderLines.id });
  return { id: so!.id, lineId: line!.id, code, rev: rev.rev };
}

const soLine = (rev: string, orderQty = 5, id?: string) => ({
  ...(id ? { id } : {}),
  partName: 'part',
  clientPoLineNo: '10',
  revision: rev,
  itemId,
  uom: 'NOS',
  orderQty,
  rate: 0,
});
const saveSo = (o: Order, lines: Array<ReturnType<typeof soLine>>) =>
  updateSalesOrder(o.id, { header: {}, lines } as never, admin);
const lineRow = async (id: string) =>
  (await db.select().from(salesOrderLines).where(eq(salesOrderLines.id, id)))[0]!;

async function newJw(rev: { id: string; rev: string }): Promise<Order> {
  const code = `${P}JW-${++seq}`;
  const [jw] = await db
    .insert(jobWorkOrders)
    .values({ ...audit, code, jwDate: DAY, clientId, status: 'open' })
    .returning({ id: jobWorkOrders.id });
  const [line] = await db
    .insert(jobWorkOrderLines)
    .values({
      ...audit,
      jobWorkOrderId: jw!.id,
      lineNo: 1,
      itemId,
      partName: 'part',
      revision: rev.rev,
      clientPoLineNo: '10',
      orderQty: 5,
      status: 'open',
      itemRevisionId: rev.id,
    })
    .returning({ id: jobWorkOrderLines.id });
  return { id: jw!.id, lineId: line!.id, code, rev: rev.rev };
}

async function newJobCard(
  revId: string,
  values: Partial<typeof jobCards.$inferInsert> = {},
): Promise<{ id: string; code: string }> {
  const code = `${P}JC-${++seq}`;
  const [jc] = await db
    .insert(jobCards)
    .values({ ...audit, code, jcDate: DAY, itemId, orderQty: 5, itemRevisionId: revId, ...values })
    .returning({ id: jobCards.id });
  return { id: jc!.id, code };
}

async function newPlan(
  revId: string,
  values: Partial<typeof plans.$inferInsert> = {},
): Promise<{ id: string; code: string }> {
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
      itemId,
      itemCodeText: PART,
      itemRevisionId: revId,
      orderQty: 5,
      planQty: 5,
      ...values,
    })
    .returning({ id: plans.id });
  return { id: p!.id, code };
}

/** A Plan as the Planning screen saves it, for one piece of an order line. */
const planInput = (o: Order, kind: 'so' | 'jw' = 'so') =>
  createPlanInputSchema.parse({
    planDate: DAY,
    planType: 'manufacture',
    opsSource: 'route_card',
    ...(kind === 'so' ? { soLineId: o.lineId } : { jwLineId: o.lineId }),
    lineNo: 1,
    itemId,
    itemCodeText: PART,
    orderQty: 5,
    planQty: 1,
  });

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Runs `hold` in its own transaction and keeps that open until release(). */
async function openTx(
  hold: (tx: Parameters<Parameters<typeof withUserContext>[1]>[0]) => Promise<unknown>,
): Promise<{ release: () => Promise<void> }> {
  let letGo!: () => void;
  const gate = new Promise<void>((done) => (letGo = done));
  let ready!: () => void;
  const held = new Promise<void>((done) => (ready = done));
  const run = withUserContext(admin, async (tx) => {
    await hold(tx);
    ready();
    await gate;
  });
  await Promise.race([held, run]);
  return {
    release: async () => {
      letGo();
      await run;
    },
  };
}

const bomLine = (rev: string, qtyPerSet = 1) => ({
  childItemId: itemId,
  childDrawingRev: rev,
  qtyPerSet,
  bomType: 'manufacture' as const,
});
const newBom = (rev: string) =>
  createBomMaster(
    { bomName: `${P}BOM-${++seq}`, parentItemId: parentId, lines: [bomLine(rev)] },
    admin,
  );

const names = (docs: RevUsageDoc[]) =>
  docs.map((d) => `${d.kind} ${d.code}${d.lineNo === null ? '' : ` Ln ${d.lineNo}`}`).sort();

beforeAll(async () => {
  const u = (await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1))[0];
  if (!u?.companyId) throw new Error('Seed admin missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
  companyId = u.companyId;
  audit = { companyId, createdBy: u.id, updatedBy: u.id };
  await cleanup();
  clientId = (
    await db
      .select({ id: clients.id })
      .from(clients)
      .where(and(eq(clients.companyId, companyId), isNull(clients.deletedAt)))
      .limit(1)
  )[0]!.id;
  const mkItem = async (code: string): Promise<string> =>
    (
      await db
        .insert(items)
        .values({
          ...audit,
          code,
          name: 'Undo Obsolete test part',
          uom: 'NOS',
          itemType: 'component',
          procurementType: 'make',
        })
        .returning({ id: items.id })
    )[0]!.id;
  itemId = await mkItem(PART);
  parentId = await mkItem(`${P}PARENT`);
  topId = await mkItem(`${P}TOP`);
  await mkItem(`${P}NEWTOP`);
  pdf = `${companyId}/drawings/${P}one-${Date.now()}.pdf`;
  const { error } = await supabaseAdmin.storage
    .from(BUCKET)
    .upload(pdf, Buffer.from(`undo obsolete ${'x'.repeat(40)}`), {
      contentType: 'application/pdf',
    });
  if (error) throw error;
  verified = (await mkRev({ rev: '2', releaseStatus: 'verified', releasedAt: new Date() })).id;
}, 180_000);

afterAll(async () => {
  await cleanup();
  await supabaseAdmin.storage.from(BUCKET).remove([pdf]);
}, 180_000);

describe('ADR-370 Undo Obsolete', () => {
  it('back to Unverified, every stamp cleared; Verify works again', async () => {
    const r = await mkRev({ rev: '1', drawingFilePath: pdf });
    await act(r.id, 'verify');
    await act(r.id, 'obsolete', { note: WHY });
    expect((await revRow(r.id)).obsoletedAt).not.toBeNull();
    await act(r.id, 'undo-obsolete', { note: WHY });
    expect(await revRow(r.id)).toMatchObject({
      releaseStatus: 'unverified',
      obsoletedAt: null,
      obsoletedBy: null,
      releasedAt: null,
      releasedBy: null,
      fileHash: null,
      drawingFilePath: pdf,
    });
    const logs = await db.select().from(activityLog).where(eq(activityLog.entityId, r.id));
    const undo = logs.find((l) =>
      (l.changes ?? []).some((c) => c.before === 'Obsolete' && c.after === 'Unverified'),
    );
    expect(undo?.reason).toBe(WHY);
    expect(undo?.detail).toContain('brought back from Obsolete as Unverified');
    await act(r.id, 'verify');
    expect((await revRow(r.id)).releaseStatus).toBe('verified');
  });

  it('needs a reason of 5 characters', async () => {
    const r = await obsoleteRev();
    for (const note of [undefined, 'no']) {
      const e = await refusal(act(r.id, 'undo-obsolete', note ? { note } : {}));
      expect(e).toBeInstanceOf(ValidationError);
    }
    expect((await revRow(r.id)).releaseStatus).toBe('obsolete');
  });

  it('two at once: one wins, the other is 409', async () => {
    const r = await obsoleteRev();
    const res = await Promise.allSettled([
      act(r.id, 'undo-obsolete', { note: WHY }),
      act(r.id, 'undo-obsolete', { note: WHY }),
    ]);
    expect(res.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const lost = res.find((x) => x.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(ConflictError);
    expect((await revRow(r.id)).releaseStatus).toBe('unverified');
  });

  it('a Rev that is not Obsolete is refused, in plain words', async () => {
    const r = await mkRev();
    const e = await refusal(act(r.id, 'undo-obsolete', { note: WHY }));
    expect(e).toBeInstanceOf(ConflictError);
    expect(e.message).toContain(`Cannot undo Obsolete of ${r.label}: it is Unverified`);
  });

  it('a user without the Approve right is refused', async () => {
    const r = await obsoleteRev();
    // No Access Control row → no right at all (fail closed). Nothing is stored.
    const nobody: AuthContext = { ...admin, id: randomUUID(), role: 'viewer' };
    const e = await refusal(act(r.id, 'undo-obsolete', { note: WHY }, nobody));
    expect(e).toBeInstanceOf(AuthorizationError);
    expect(await refusal(getRevUsage(r.id, nobody))).toBeInstanceOf(AuthorizationError);
    expect((await revRow(r.id)).releaseStatus).toBe('obsolete');
  });

  it('a Plan is refused on the Obsolete Rev and allowed again after undo', async () => {
    const r = await obsoleteRev();
    const o = await newSo(r);
    const plan = () => createPlan(planInput(o), admin);
    expect((await refusal(plan())).message).toBe(obsoleteText(r.label));
    await act(r.id, 'undo-obsolete', { note: WHY });
    expect((await plan()).id).toBeTruthy();
  });
});

describe('ADR-370 no Obsolete Rev on an order or BOM line', () => {
  it('SO: a new line and a changed line are refused and name the latest Verified', async () => {
    const good = await mkRev();
    const bad = await obsoleteRev();
    const o = await newSo(good);
    const added = await refusal(saveSo(o, [soLine(good.rev, 5, o.lineId), soLine(bad.rev)]));
    expect(added).toBeInstanceOf(ValidationError);
    expect(added.message).toBe(`Ln 2: ${obsoleteText(bad.label)}`);
    const changed = await refusal(saveSo(o, [soLine(bad.rev, 5, o.lineId)]));
    expect(changed.message).toBe(`Ln 1: ${obsoleteText(bad.label)}`);
    expect((await lineRow(o.lineId)).itemRevisionId).toBe(good.id);
  });

  it('SO: an unchanged line on an Obsolete Rev still saves a new qty', async () => {
    const bad = await obsoleteRev();
    const o = await newSo(bad);
    await saveSo(o, [soLine(bad.rev, 7, o.lineId)]);
    expect(await lineRow(o.lineId)).toMatchObject({ orderQty: 7, itemRevisionId: bad.id });
  });

  it('JWSO: a new line is refused', async () => {
    const bad = await obsoleteRev();
    const e = await refusal(
      createJobWorkOrder(
        {
          header: { code: `${P}JW-${++seq}`, jwDate: DAY, clientId },
          lines: [
            {
              partName: 'part',
              clientPoLineNo: '1',
              revision: bad.rev,
              itemId,
              uom: 'NOS',
              orderQty: 1,
            },
          ],
        },
        admin,
      ),
    );
    expect(e.message).toBe(`Ln 1: ${obsoleteText(bad.label)}`);
  });

  it('BOM: a new part is refused; the stored Rev may be saved again; a change is refused', async () => {
    const bad = await obsoleteRev();
    expect((await refusal(newBom(bad.rev))).message).toBe(`Ln 1: ${obsoleteText(bad.label)}`);
    const ml = createMlBom({ itemId: parentId, lines: [bomLine(bad.rev)] }, admin);
    expect((await refusal(ml)).message).toBe(`Ln 1: ${obsoleteText(bad.label)}`);

    const old = await mkRev();
    const bom = await newBom(old.rev);
    await db
      .update(itemRevisions)
      .set({ releaseStatus: 'obsolete' })
      .where(eq(itemRevisions.id, old.id));
    const save = (rev: string, qty: number) =>
      updateBomMaster(
        bom.id,
        {
          bomNo: bom.bomNo,
          bomName: bom.bomName,
          parentItemId: parentId,
          status: 'active',
          lines: [bomLine(rev, qty)],
        },
        admin,
      );
    const saved = await save(old.rev, 3);
    expect(saved.lines[0]).toMatchObject({ childItemRevisionId: old.id });
    expect((await refusal(save(bad.rev, 3))).message).toBe(`Ln 1: ${obsoleteText(bad.label)}`);
  });
});

describe('ADR-370 Mark Obsolete asks what still uses the Rev', () => {
  it('open lines that can still change are named and must move first; drafts count', async () => {
    const r = await mkRev();
    const so = await newSo(r);
    const draft = await newSo(r, { status: 'draft' });
    const jw = await newJw(r);
    const bom = await newBom(r.rev);
    const usage = await getRevUsage(r.id, admin);
    expect(usage.latestVerifiedLabel).toBe(`${PART}/2`);
    expect(names(usage.mustMove)).toEqual(
      [
        `so ${so.code} Ln 1`,
        `so ${draft.code} Ln 1`,
        `jw ${jw.code} Ln 1`,
        `bom ${bom.bomNo} Ln 1`,
      ].sort(),
    );
    expect(usage.inWork).toEqual([]);
    // The tick does not help: these lines can still move.
    const e = await refusal(act(r.id, 'obsolete', { note: WHY, confirmOpenWork: true }));
    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toMatch(/^Move these lines to another Drawing Rev first: /);
    for (const code of [so.code, draft.code, jw.code, bom.bomNo]) {
      expect(e.message).toContain(`${code} Ln 1`);
    }
    expect((await revRow(r.id)).releaseStatus).toBe('unverified');
  });

  it('closed, dispatched, cancelled and closed-short orders do not stop it', async () => {
    const r = await mkRev();
    await newSo(r, { status: 'closed', line: { status: 'closed' } });
    await newSo(r, { status: 'dispatched', line: { status: 'dispatched' } });
    await newSo(r, { status: 'cancelled', line: { status: 'cancelled' } });
    await newSo(r, {
      line: {
        status: 'closed',
        shortClosedAt: new Date(),
        shortClosedBy: admin.id,
        shortCloseReason: 'Test close',
      },
    });
    expect(await getRevUsage(r.id, admin)).toMatchObject({ mustMove: [], inWork: [] });
    await act(r.id, 'obsolete', { note: WHY });
    expect((await revRow(r.id)).releaseStatus).toBe('obsolete');
  });

  it('work already started is listed and needs the tick', async () => {
    const r = await mkRev();
    const o = await newSo(r);
    await newJobCard(r.id, { sourceSoLineId: o.lineId }); // on a listed line: not repeated
    const loose = await newJobCard(r.id);
    await newJobCard(r.id, { closedAt: new Date() });
    const plan = await newPlan(r.id);
    await newPlan(r.id, { planStatus: 'cancelled' });
    const usage = await getRevUsage(r.id, admin);
    expect(usage.mustMove).toEqual([]);
    expect(names(usage.inWork)).toEqual(
      [`so ${o.code} Ln 1`, `jc ${loose.code}`, `plan ${plan.code}`].sort(),
    );
    const e = await refusal(act(r.id, 'obsolete', { note: WHY }));
    expect(e.message).toMatch(/^Work has already started on .*\. Tick the box to go on\.$/);
    expect(e.message).toContain(`${o.code} Ln 1`);
    await act(r.id, 'obsolete', { note: WHY, confirmOpenWork: true });
    expect((await revRow(r.id)).releaseStatus).toBe('obsolete');
    const logs = await db.select().from(activityLog).where(eq(activityLog.entityId, r.id));
    expect(
      logs.some((l) => l.detail?.includes(`work goes on: `) && l.detail.includes(loose.code)),
    ).toBe(true);
  });

  it('an order save and Mark Obsolete at the same moment never both succeed', async () => {
    for (let i = 0; i < 3; i++) {
      const from = await mkRev();
      const to = await mkRev();
      const o = await newSo(from);
      const res = await Promise.allSettled([
        saveSo(o, [soLine(to.rev, 5, o.lineId)]),
        act(to.id, 'obsolete', { note: WHY }),
      ]);
      expect(res.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
      const lineMoved = (await lineRow(o.lineId)).itemRevisionId === to.id;
      const isObsolete = (await revRow(to.id)).releaseStatus === 'obsolete';
      expect(lineMoved).toBe(!isObsolete);
    }
  }, 120_000);

  it('a new Plan waits for a Mark Obsolete that is being saved, and is then refused', async () => {
    const r = await mkRev();
    const o = await newSo(r);
    const marking = await openTx((tx) =>
      tx.update(itemRevisions).set({ releaseStatus: 'obsolete' }).where(eq(itemRevisions.id, r.id)),
    );
    const plan = refusal(createPlan(planInput(o), admin));
    await sleep(500);
    await marking.release();
    expect((await plan).message).toBe(obsoleteText(r.label));
  });

  it('Mark Obsolete waits for a Plan that is being saved', async () => {
    const r = await mkRev();
    const o = await newSo(r);
    const planning = await openTx((tx) => createPlanInTx(tx, companyId, planInput(o), admin));
    let answered = false;
    const mark = refusal(act(r.id, 'obsolete', { note: WHY })).finally(() => (answered = true));
    await sleep(1500);
    expect(answered).toBe(false);
    await planning.release();
    expect((await mark).message).toContain(`${o.code} Ln 1`);
    expect((await revRow(r.id)).releaseStatus).toBe('unverified');
  });

  it('a new Plan and Mark Obsolete at the same moment never both succeed', async () => {
    for (let i = 0; i < 3; i++) {
      const r = await mkRev();
      const o = await newSo(r);
      const [plan, mark] = await Promise.allSettled([
        createPlan(planInput(o), admin),
        act(r.id, 'obsolete', { note: WHY }),
      ]);
      expect([plan.status, mark.status].filter((x) => x === 'fulfilled').length).toBeLessThan(2);
    }
  }, 120_000);

  it('a JWSO Plan and a JWSO save at the same moment do not deadlock', async () => {
    for (let i = 0; i < 4; i++) {
      const r = await mkRev();
      const o = await newJw(r);
      // The Drawing No. fills the blank one in the register, so the save writes the Rev row too.
      const save = updateJobWorkOrder(
        o.id,
        {
          header: {},
          lines: [{ ...soLine(r.rev, 6, o.lineId), drawingNo: `D-${r.rev}` }],
        } as never,
        admin,
      );
      const res = await Promise.allSettled([createPlan(planInput(o, 'jw'), admin), save]);
      for (const x of res) {
        const deadlock = x.status === 'rejected' ? dbGuardConflictMessage(x.reason) : null;
        expect(deadlock).toBeNull();
        expect(x.status === 'rejected' ? (x.reason as Error).message : 'saved').toBe('saved');
      }
    }
  }, 120_000);

  it('a Plan with nothing more to raise is not listed', async () => {
    const r = await mkRev();
    const sent = await newSo(r, { status: 'dispatched', line: { status: 'dispatched' } });
    await newPlan(r.id, { soLineId: sent.lineId });
    const pr = async (status: 'open' | 'cancelled') =>
      (
        await db
          .insert(purchaseRequests)
          .values({
            ...audit,
            code: `${P}PR-${++seq}`,
            prDate: DAY,
            status,
            itemId,
            qty: 5,
            vendorCodeText: `${P}V`,
          })
          .returning({ id: purchaseRequests.id })
      )[0]!.id;
    const buy = { planType: 'direct_purchase', opsSource: 'plan' } as const;
    await newPlan(r.id, { ...buy, planStatus: 'pr_created', dpPrId: await pr('open') });
    const again = await newPlan(r.id, { ...buy, dpPrId: await pr('cancelled') });
    const usage = await getRevUsage(r.id, admin);
    expect(usage.mustMove).toEqual([]);
    expect(names(usage.inWork)).toEqual([`plan ${again.code}`]);
  });

  it('a Multi-Level Plan part still to raise is listed once; a raised part is not', async () => {
    const r = await mkRev();
    const other = await mkRev();
    const bom = await createMlBom({ itemId: parentId, lines: [bomLine(other.rev)] }, admin);
    const o = await newSo(other, {
      line: { itemId: parentId, revision: '', itemRevisionId: null },
    });
    const code = `${P}MLP-${++seq}`;
    const [mp] = await db
      .insert(mlPlans)
      .values({
        ...audit,
        code,
        salesOrderId: o.id,
        soLineId: o.lineId,
        itemId: parentId,
        mlBomId: bom.id,
        mlBomRevision: 1,
        planQty: 5,
        status: 'released',
      })
      .returning({ id: mlPlans.id });
    const node = async (nodeSeq: number) =>
      (
        await db
          .insert(mlPlanNodes)
          .values({
            ...audit,
            mlPlanId: mp!.id,
            depth: 1,
            seq: nodeSeq,
            itemId,
            itemRevisionId: r.id,
            bomType: 'manufacture',
            grossNeedQty: '5',
            fromStockQty: '0',
            onPoPrQty: '0',
            netNeedQty: '5',
          })
          .returning({ id: mlPlanNodes.id })
      )[0]!.id;
    const nodes = [await node(1), await node(2)];
    const listed = async () => names((await getRevUsage(r.id, admin)).inWork);
    expect(await listed()).toEqual([`ml_plan ${code}`]);

    const first = await newPlan(r.id, { mlPlanNodeId: nodes[0]!, planQty: 5 });
    const part = await newPlan(r.id, { mlPlanNodeId: nodes[1]!, planQty: 3 });
    const both = [`plan ${first.code}`, `plan ${part.code}`];
    expect(await listed()).toEqual([`ml_plan ${code}`, ...both].sort());
    await db.update(plans).set({ planQty: 5 }).where(eq(plans.id, part.id));
    expect(await listed()).toEqual(both.sort());
  });

  it('usage: the latest Verified Rev never names itself; an unknown Rev is 404', async () => {
    const top = (await getRevUsage(verified, admin)).latestVerifiedLabel;
    expect(top).toBeNull();
    expect(await refusal(getRevUsage(randomUUID(), admin))).toBeInstanceOf(NotFoundError);
  });
});

describe('ADR-370 the same answer in the import and the report', () => {
  it('Multi-Level BOM import: the dry run names the Excel row of an Obsolete Rev', async () => {
    const old = await mkRev();
    await createMlBom({ itemId: topId, lines: [bomLine(old.rev)] }, admin);
    await db
      .update(itemRevisions)
      .set({ releaseStatus: 'obsolete' })
      .where(eq(itemRevisions.id, old.id));
    const bad = await obsoleteRev();
    const dryRun = (bom: string, rev: string) =>
      importMlBoms(
        {
          dryRun: true,
          fileName: 'test.xlsx',
          rows: [
            {
              rowNum: 7,
              bomItemCode: `${P}${bom}`,
              childItemCode: PART,
              qtyPerSet: '1',
              lineType: 'Manufacture',
              childDrawingRev: rev,
            },
          ],
        },
        admin,
      );
    const refused = await dryRun('NEWTOP', bad.rev);
    expect(refused.ok).toBe(false);
    expect(refused.rows).toEqual([
      { rowNum: 7, status: 'error', messages: [obsoleteText(bad.label)] },
    ]);
    // The Rev the BOM already holds may stay; on another BOM it is a new use.
    expect((await dryRun('TOP', old.rev)).ok).toBe(true);
    expect((await dryRun('TOP', bad.rev)).ok).toBe(false);
    expect((await dryRun('NEWTOP', old.rev)).ok).toBe(false);
    // A Rev the register does not have yet is a new one.
    expect((await dryRun('NEWTOP', 'NEW9')).ok).toBe(true);
  });

  it('Open Order Rev Mismatch expects the highest Verified Rev, not the last verified', async () => {
    const low = await mkRev({ rev: '0', drawingFilePath: pdf });
    await act(low.id, 'verify');
    await act(low.id, 'obsolete', { note: WHY });
    await act(low.id, 'undo-obsolete', { note: WHY });
    await act(low.id, 'verify');
    const onLow = await newSo(low);
    const onTop = await newSo({ id: verified, rev: '2' });
    const { rows } = await withUserContext(admin, (tx) =>
      openOrderRevMismatchReport.run({ tx, companyId, filters: { item: PART } }),
    );
    expect(rows.find((x) => x['doc_code'] === `${onLow.code} Ln 1`)).toMatchObject({
      doc_rev: '0',
      expected_rev: '2',
      problem: 'Not the latest Verified Rev',
    });
    expect(rows.find((x) => x['doc_code'] === `${onTop.code} Ln 1`)).toBeUndefined();
  });
});
