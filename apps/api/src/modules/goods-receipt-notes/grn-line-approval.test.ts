// GRN line approval (ADR-202 line approval, phase 2): with Document Edit
// Approval ON, a GRN nothing uses yet edits directly; once Incoming QC has
// recorded something on a line (or an NC hangs off one) the edit is staged —
// header fields and each line change one box (`line:<id>:<attr>`,
// `line:add:<n>`, `line:remove:<id>`), the writer rehearsed at request time
// and replayed at approval.
//
// Integration test (real database). Written, not run — run it on the TEST
// stack only (house rules: never against production).

import { and, asc, eq, isNull, like, notLike } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentEditStagedResult, GoodsReceiptNoteLineInput } from '@innovic/shared';
import { db } from '../../db/client';
import {
  activityLog,
  approvalConfig,
  documentEditRequests,
  goodsReceiptNoteLines,
  goodsReceiptNotes,
  items,
  purchaseOrderLines,
  purchaseOrders,
  users,
  vendors,
} from '../../db/schema';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { ConflictError } from '../../lib/errors';
import { decideDocumentEdit } from '../document-edits/service';
import * as poService from '../purchase-orders/service';
import * as service from './service';

const TEST_PREFIX = 'T036L-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let itemId: string;
let itemCode: string;
let vendorId: string;
let cfgExisted = false;
let origDocEditApproval = false;

beforeAll(async () => {
  const rows = await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1);
  const u = rows[0];
  if (!u || !u.companyId) throw new Error('Seed admin missing');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };
  await db.delete(items).where(like(items.code, `${TEST_PREFIX}%`));
  itemCode = `${TEST_PREFIX}ITEM`;
  const itemRows = await db
    .insert(items)
    .values({
      companyId: u.companyId,
      code: itemCode,
      name: 'GRN line approval item',
      revision: 'A',
      uom: 'NOS',
      itemType: 'component',
      createdBy: admin.id,
      updatedBy: admin.id,
    })
    .returning();
  itemId = itemRows[0]!.id;
  const vendorRow = await db
    .select({ id: vendors.id })
    .from(vendors)
    .where(
      and(
        eq(vendors.companyId, u.companyId),
        isNull(vendors.deletedAt),
        notLike(vendors.code, 'T%-%'),
      ),
    )
    .orderBy(asc(vendors.createdAt))
    .limit(1);
  vendorId = vendorRow[0]!.id;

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
  const grns = await db
    .select({ id: goodsReceiptNotes.id })
    .from(goodsReceiptNotes)
    .where(like(goodsReceiptNotes.code, `${TEST_PREFIX}%`));
  for (const g of grns) {
    await db
      .delete(goodsReceiptNoteLines)
      .where(eq(goodsReceiptNoteLines.goodsReceiptNoteId, g.id));
  }
  await db.delete(goodsReceiptNotes).where(like(goodsReceiptNotes.code, `${TEST_PREFIX}%`));
  const pos = await db
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(like(purchaseOrders.code, `${TEST_PREFIX}%`));
  for (const p of pos) {
    await db.delete(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, p.id));
  }
  await db.delete(purchaseOrders).where(like(purchaseOrders.code, `${TEST_PREFIX}%`));
  await db.delete(activityLog).where(like(activityLog.refId, `${TEST_PREFIX}%`));
  await db.delete(items).where(like(items.code, `${TEST_PREFIX}%`));
}, 180_000);

async function freshPo(suffix: string, qty: number): Promise<{ id: string; lineId: string }> {
  const detail = await poService.createPurchaseOrder(
    {
      header: {
        code: `${TEST_PREFIX}PO-${suffix}-${Date.now()}`,
        poDate: '2026-05-03',
        poType: 'standard',
        vendorId,
        status: 'open',
        sgstPct: 0,
        cgstPct: 0,
        igstPct: 0,
      },
      lines: [{ itemId, itemName: 'GRN Source', qty, rate: 0 }],
    },
    admin,
  );
  return { id: detail.id, lineId: detail.lines[0]!.id };
}

/** A GRN against one PO line (qty 20) with one line per qty given. */
async function newGrn(suffix: string, qtys: number[]) {
  const po = await freshPo(suffix, 20);
  const grn = await service.createGoodsReceiptNote(
    {
      header: {
        code: `${TEST_PREFIX}${suffix}`,
        grnDate: '2026-05-03',
        purchaseOrderId: po.id,
        vendorId,
      },
      lines: qtys.map((q) => ({
        purchaseOrderLineId: po.lineId,
        itemId,
        itemName: 'Receiving',
        receivedQty: q,
        qcStatus: 'pending' as const,
        qcAcceptedQty: 0,
        qcRejectedQty: 0,
      })),
    },
    admin,
  );
  return { grn, po };
}

/** Incoming QC has inspected the line — the GRN is then IN USE. */
async function inspect(lineId: string, accepted: number): Promise<void> {
  await db
    .update(goodsReceiptNoteLines)
    .set({ qcStatus: 'completed', qcAcceptedQty: accepted })
    .where(eq(goodsReceiptNoteLines.id, lineId));
}

/** A payload line as the GRN edit form sends it (QC figures as stored). */
async function formLine(
  lineId: string,
  patch: Partial<GoodsReceiptNoteLineInput> = {},
): Promise<GoodsReceiptNoteLineInput> {
  const l = (
    await db.select().from(goodsReceiptNoteLines).where(eq(goodsReceiptNoteLines.id, lineId))
  )[0]!;
  return {
    id: l.id,
    ...(l.purchaseOrderLineId ? { purchaseOrderLineId: l.purchaseOrderLineId } : {}),
    itemCodeText: itemCode,
    itemName: l.itemName,
    receivedQty: l.receivedQty,
    qcStatus: l.qcStatus,
    qcAcceptedQty: l.qcAcceptedQty,
    qcRejectedQty: l.qcRejectedQty,
    ...patch,
  };
}

async function readLine(id: string) {
  return (
    await db.select().from(goodsReceiptNoteLines).where(eq(goodsReceiptNoteLines.id, id))
  )[0]!;
}

async function updatedAtOf(id: string): Promise<string> {
  const r = await db
    .select({ u: goodsReceiptNotes.updatedAt })
    .from(goodsReceiptNotes)
    .where(eq(goodsReceiptNotes.id, id));
  return new Date(r[0]!.u).toISOString();
}

async function pendingCount(grnId: string): Promise<number> {
  const rows = await db
    .select({ id: documentEditRequests.id })
    .from(documentEditRequests)
    .where(
      and(eq(documentEditRequests.entityId, grnId), eq(documentEditRequests.status, 'pending')),
    );
  return rows.length;
}

describe('GRN edit-approval — in-use rule + line boxes', () => {
  it('nothing inspected: a line edit AND a header edit apply directly even with the gate on', async () => {
    const { grn } = await newGrn('L1', [4]);
    const lineId = grn.lines[0]!.id;
    const res = await service.updateGoodsReceiptNoteOrStage(
      grn.id,
      {
        header: { remarks: 'direct' },
        lines: [await formLine(lineId, { receivedQty: 3 })],
        expectedUpdatedAt: await updatedAtOf(grn.id),
      },
      admin,
    );
    expect((res as DocumentEditStagedResult).staged).toBeUndefined();
    expect((await readLine(lineId)).receivedQty).toBe(3);
    expect(await pendingCount(grn.id)).toBe(0);
  }, 180_000);

  it('in use: a qty change on an uninspected line is staged; approve → applied, PO line received recomputed', async () => {
    const { grn, po } = await newGrn('L2', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    const staged = (await service.updateGoodsReceiptNoteOrStage(
      grn.id,
      {
        header: {},
        lines: [await formLine(l1!.id), await formLine(l2!.id, { receivedQty: 5 })],
        expectedUpdatedAt: await updatedAtOf(grn.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    expect(staged.staged).toBe(true);
    const box = staged.request.changes.find((c) => c.id === `line:${l2!.id}:receivedQty`);
    expect(box?.label).toBe('Line 2 · Received Qty');
    expect(box?.before).toBe(3);
    expect(box?.after).toBe(5);
    expect(staged.request.changes).toHaveLength(1); // the resent line 1 is no box
    expect((await readLine(l2!.id)).receivedQty).toBe(3); // untouched while pending

    await decideDocumentEdit(
      { id: staged.request.id, decisions: [{ changeId: box!.id, decision: 'approve' }] },
      admin,
    );
    expect((await readLine(l2!.id)).receivedQty).toBe(5);
    const pol = await db
      .select({ rq: purchaseOrderLines.receivedQty })
      .from(purchaseOrderLines)
      .where(eq(purchaseOrderLines.id, po.lineId));
    expect(pol[0]!.rq).toBe(9);
  }, 180_000);

  it('in use: reject → the line is unchanged', async () => {
    const { grn } = await newGrn('L3', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    const staged = (await service.updateGoodsReceiptNoteOrStage(
      grn.id,
      {
        header: {},
        lines: [await formLine(l1!.id), await formLine(l2!.id, { receivedQty: 6 })],
        expectedUpdatedAt: await updatedAtOf(grn.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    const decided = await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [{ changeId: `line:${l2!.id}:receivedQty`, decision: 'reject', reason: 'no' }],
      },
      admin,
    );
    expect(decided.status).toBe('rejected');
    expect((await readLine(l2!.id)).receivedQty).toBe(3);
  }, 180_000);

  it('partial approval: approve Remarks, reject qty → only Remarks is written', async () => {
    const { grn } = await newGrn('L4', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    const staged = (await service.updateGoodsReceiptNoteOrStage(
      grn.id,
      {
        header: {},
        lines: [
          await formLine(l1!.id),
          await formLine(l2!.id, { receivedQty: 2, remarks: 'short box' }),
        ],
        expectedUpdatedAt: await updatedAtOf(grn.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [
          { changeId: `line:${l2!.id}:remarks`, decision: 'approve' },
          { changeId: `line:${l2!.id}:receivedQty`, decision: 'reject', reason: 'keep qty' },
        ],
      },
      admin,
    );
    const line = await readLine(l2!.id);
    expect(line.remarks).toBe('short box');
    expect(line.receivedQty).toBe(3);
  }, 180_000);

  it('in use: add a line and remove an uninspected line — one box each, approve applies both', async () => {
    const { grn, po } = await newGrn('L5', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    const staged = (await service.updateGoodsReceiptNoteOrStage(
      grn.id,
      {
        header: {},
        lines: [
          await formLine(l1!.id),
          {
            purchaseOrderLineId: po.lineId,
            itemCodeText: itemCode,
            itemName: 'Receiving',
            receivedQty: 2,
            qcStatus: 'pending',
            qcAcceptedQty: 0,
            qcRejectedQty: 0,
          },
        ],
        expectedUpdatedAt: await updatedAtOf(grn.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    const add = staged.request.changes.find((c) => c.id === 'line:add:1');
    const remove = staged.request.changes.find((c) => c.id === `line:remove:${l2!.id}`);
    expect(add?.label).toBe(`Add line · ${itemCode} × 2`);
    expect(String(add?.before)).toMatch(/^2 lines on the order \(ref [0-9a-f]{6}\)$/);
    expect(remove?.label).toBe(`Remove line 2 · ${itemCode}`);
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
    const live = await db
      .select()
      .from(goodsReceiptNoteLines)
      .where(
        and(
          eq(goodsReceiptNoteLines.goodsReceiptNoteId, grn.id),
          isNull(goodsReceiptNoteLines.deletedAt),
        ),
      );
    expect(live.map((l) => l.receivedQty).sort()).toEqual([2, 4]);
  }, 180_000);

  it('removing an INSPECTED line is refused at request with the writer’s reason — nothing staged', async () => {
    const { grn } = await newGrn('L6', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    const err = await service
      .updateGoodsReceiptNoteOrStage(
        grn.id,
        {
          header: {},
          lines: [await formLine(l2!.id)],
          expectedUpdatedAt: await updatedAtOf(grn.id),
        },
        admin,
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as Error).message).toContain('cannot be removed');
    expect(await pendingCount(grn.id)).toBe(0);
    expect((await readLine(l1!.id)).deletedAt).toBeNull();
  }, 180_000);

  it('receiving more than the PO line’s Qty is refused at request — nothing staged', async () => {
    const { grn } = await newGrn('L7', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    await expect(
      service.updateGoodsReceiptNoteOrStage(
        grn.id,
        {
          header: {},
          lines: [
            await formLine(l1!.id),
            await formLine(l2!.id),
            {
              purchaseOrderLineId: (await readLine(l1!.id)).purchaseOrderLineId!,
              itemCodeText: itemCode,
              itemName: 'Too many',
              receivedQty: 50,
              qcStatus: 'pending',
              qcAcceptedQty: 0,
              qcRejectedQty: 0,
            },
          ],
          expectedUpdatedAt: await updatedAtOf(grn.id),
        },
        admin,
      ),
    ).rejects.toThrow();
    expect(await pendingCount(grn.id)).toBe(0);
  }, 180_000);

  it('drift: the line changed by someone else before approval → the box is superseded, nothing written', async () => {
    const { grn } = await newGrn('L8', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    const staged = (await service.updateGoodsReceiptNoteOrStage(
      grn.id,
      {
        header: {},
        lines: [await formLine(l1!.id), await formLine(l2!.id, { receivedQty: 5 })],
        expectedUpdatedAt: await updatedAtOf(grn.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    await db
      .update(goodsReceiptNoteLines)
      .set({ receivedQty: 1 })
      .where(eq(goodsReceiptNoteLines.id, l2!.id));
    const decided = await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [{ changeId: `line:${l2!.id}:receivedQty`, decision: 'approve' }],
      },
      admin,
    );
    expect(decided.decisions[0]?.outcome).toBe('superseded');
    expect((await readLine(l2!.id)).receivedQty).toBe(1);
  }, 180_000);

  it('§20: the direct write re-checks in use under its own locks — a GRN inspected meanwhile is refused 409', async () => {
    const { grn } = await newGrn('L9', [4, 3]);
    const [l1, l2] = grn.lines;
    // The engine looked first and found nothing inspected; Incoming QC lands
    // before the direct write takes its locks.
    await inspect(l1!.id, 4);
    const err = await withUserContext(admin, async (tx) =>
      service.updateGoodsReceiptNoteTx(
        tx,
        grn.id,
        { header: {}, lines: [await formLine(l1!.id), await formLine(l2!.id, { receivedQty: 2 })] },
        admin,
        { requireNotLive: true },
      ),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as Error).message).toBe(
      'This GRN is now in use — save again and the change will go for approval.',
    );
    expect((await readLine(l2!.id)).receivedQty).toBe(3);
  }, 180_000);

  it('a pending request keeps the GRN live: a second edit is refused, not written beside it', async () => {
    const { grn } = await newGrn('L10', [4, 3]);
    const [l1, l2] = grn.lines;
    await inspect(l1!.id, 4);
    const staged = (await service.updateGoodsReceiptNoteOrStage(
      grn.id,
      {
        header: {},
        lines: [await formLine(l1!.id), await formLine(l2!.id, { receivedQty: 5 })],
        expectedUpdatedAt: await updatedAtOf(grn.id),
      },
      admin,
    )) as DocumentEditStagedResult;
    expect(staged.staged).toBe(true);
    // The inspection is undone (QC reversal) — nothing uses the GRN any more.
    await db
      .update(goodsReceiptNoteLines)
      .set({ qcStatus: 'pending', qcAcceptedQty: 0 })
      .where(eq(goodsReceiptNoteLines.id, l1!.id));
    const err = await service
      .updateGoodsReceiptNoteOrStage(
        grn.id,
        {
          header: {},
          lines: [await formLine(l1!.id), await formLine(l2!.id, { receivedQty: 2 })],
          expectedUpdatedAt: await updatedAtOf(grn.id),
        },
        admin,
      )
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ConflictError);
    expect((err as Error).message).toContain('already has an edit waiting');
    expect((await readLine(l2!.id)).receivedQty).toBe(3);
  }, 180_000);
});
