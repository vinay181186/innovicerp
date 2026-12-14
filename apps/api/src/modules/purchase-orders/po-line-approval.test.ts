// Edit-approval on a LIVE PO — Phase 3 (2026-10): adding and removing lines go
// for approval as `line:add:<n>` / `line:remove:<lineId>` boxes
// (document-edits/line-boxes.ts) instead of being refused. Integration tests:
// they hit the real DB (the house harness, TEST stack), so CI runs them — never
// a local run against production. They prove:
//
//  1. add + remove stage as one box each; approve one, reject the other → only
//     the approved one is written, through the real PO writer
//  2. partial decide over two calls: own approved remove does not supersede
//     the request's own add
//  3. a line added by someone else after the request supersedes an add box
//  4. removing a line once goods moved on the PO is refused AT REQUEST, naming
//     the GRN (the writer's money-lock, rehearsed) — nothing staged
//  5. an existing line's attr change still stages as `line:<id>:<attr>` with
//     the same label, and no add / remove box rides along
//  6. a line id that is not on the PO is refused, never staged

import { and, asc, eq, isNull, like, notLike } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DocumentEditStagedResult } from '@innovic/shared';
import { db } from '../../db/client';
import {
  activityLog,
  approvalConfig,
  documentEditRequests,
  goodsReceiptNotes,
  items,
  purchaseOrderLines,
  purchaseOrders,
  users,
  vendors,
} from '../../db/schema';
import type { AuthContext } from '../../db/with-user-context';
import { ConflictError } from '../../lib/errors';
import { decideDocumentEdit } from '../document-edits/service';
import * as poService from './service';

const TEST_PREFIX = 'TPOLB-';
const ADMIN_EMAIL = 'innovic.technology@gmail.com';

let admin: AuthContext;
let firstItemId: string;
let firstVendorId: string;

let cfgExisted = false;
let origDocEditApproval = false;
let origPoApproval = false;

beforeAll(async () => {
  const rows = await db.select().from(users).where(eq(users.email, ADMIN_EMAIL)).limit(1);
  const u = rows[0];
  if (!u || !u.companyId) throw new Error('Seed admin missing — run pnpm --filter api seed');
  admin = { id: u.id, email: u.email, companyId: u.companyId, role: u.role, isActive: u.isActive };

  const itemRow = await db
    .select({ id: items.id })
    .from(items)
    .where(
      and(eq(items.companyId, u.companyId), isNull(items.deletedAt), notLike(items.code, 'T%-%')),
    )
    .orderBy(asc(items.createdAt))
    .limit(1);
  firstItemId = itemRow[0]!.id;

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
  firstVendorId = vendorRow[0]!.id;

  // Gate ON; PO approval OFF so a commercial change does not also bounce the
  // PO back to Draft (the re-draft path is the writer's, tested in its suite).
  const cfg = await db
    .select()
    .from(approvalConfig)
    .where(and(eq(approvalConfig.companyId, u.companyId), isNull(approvalConfig.deletedAt)))
    .limit(1);
  if (cfg[0]) {
    cfgExisted = true;
    origDocEditApproval = cfg[0].docEditApproval;
    origPoApproval = cfg[0].poApproval;
    await db
      .update(approvalConfig)
      .set({ docEditApproval: true, poApproval: false })
      .where(eq(approvalConfig.id, cfg[0].id));
  } else {
    await db.insert(approvalConfig).values({
      companyId: u.companyId,
      docEditApproval: true,
      poApproval: false,
      prApproval: false,
      invoiceApproval: false,
      createdBy: u.id,
      updatedBy: u.id,
    });
  }
}, 180_000);

afterAll(async () => {
  if (cfgExisted) {
    await db
      .update(approvalConfig)
      .set({ docEditApproval: origDocEditApproval, poApproval: origPoApproval })
      .where(and(eq(approvalConfig.companyId, admin.companyId!), isNull(approvalConfig.deletedAt)));
  } else {
    await db.delete(approvalConfig).where(eq(approvalConfig.companyId, admin.companyId!));
  }
  await db
    .delete(documentEditRequests)
    .where(like(documentEditRequests.docCode, `${TEST_PREFIX}%`));
  await db.delete(goodsReceiptNotes).where(like(goodsReceiptNotes.code, `${TEST_PREFIX}%`));
  const headers = await db
    .select({ id: purchaseOrders.id })
    .from(purchaseOrders)
    .where(like(purchaseOrders.code, `${TEST_PREFIX}%`));
  for (const h of headers) {
    await db.delete(purchaseOrderLines).where(eq(purchaseOrderLines.purchaseOrderId, h.id));
  }
  await db.delete(purchaseOrders).where(like(purchaseOrders.code, `${TEST_PREFIX}%`));
  await db.delete(activityLog).where(like(activityLog.refId, `${TEST_PREFIX}%`));
}, 180_000);

/** An OPEN (live) PO with two lines, so every edit must stage. */
async function createOpenPo(code: string) {
  return poService.createPurchaseOrder(
    {
      header: {
        code,
        poDate: '2026-05-03',
        poType: 'standard',
        vendorId: firstVendorId,
        status: 'open',
        sgstPct: 0,
        cgstPct: 0,
        igstPct: 0,
      },
      lines: [
        { itemId: firstItemId, itemName: 'Line one', qty: 5, rate: 100 },
        { itemId: firstItemId, itemName: 'Line two', qty: 3, rate: 40 },
      ],
    },
    admin,
  );
}

async function liveLines(poId: string) {
  return db
    .select({
      id: purchaseOrderLines.id,
      itemName: purchaseOrderLines.itemName,
      qty: purchaseOrderLines.qty,
    })
    .from(purchaseOrderLines)
    .where(and(eq(purchaseOrderLines.purchaseOrderId, poId), isNull(purchaseOrderLines.deletedAt)))
    .orderBy(asc(purchaseOrderLines.lineNo));
}

/** Stage: keep line 1, drop line 2, add a new line. */
async function stageAddAndRemove(po: Awaited<ReturnType<typeof createOpenPo>>) {
  const l1 = po.lines[0]!;
  return (await poService.updatePurchaseOrderOrStage(
    po.id,
    {
      header: {},
      lines: [
        { id: l1.id, itemId: firstItemId, itemName: 'Line one', qty: 5, rate: 100 },
        { itemId: firstItemId, itemName: 'Line three', qty: 7, rate: 0 },
      ],
      expectedUpdatedAt: po.updatedAt,
    },
    admin,
  )) as DocumentEditStagedResult;
}

describe('PO edit-approval — line add / remove boxes (Phase 3)', () => {
  it('stages add + remove as one box each; approve the add, reject the remove', async () => {
    const po = await createOpenPo(`${TEST_PREFIX}AR1`);
    const l2 = po.lines[1]!;
    const staged = await stageAddAndRemove(po);
    expect(staged.staged).toBe(true);

    const add = staged.request.changes.find((c) => c.id === 'line:add:1');
    const remove = staged.request.changes.find((c) => c.id === `line:remove:${l2.id}`);
    expect(add?.label).toMatch(/^Add line · .+ × 7$/);
    expect(add?.before).toMatch(/^2 lines on the order \(ref [0-9a-f]{6}\)$/);
    expect(remove?.label).toMatch(/^Remove line 2 · /);
    expect(remove?.after).toBeNull();
    // Nothing written yet.
    expect(await liveLines(po.id)).toHaveLength(2);

    const decided = await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [
          { changeId: add!.id, decision: 'approve' },
          { changeId: remove!.id, decision: 'reject', reason: 'keep line 2' },
        ],
      },
      admin,
    );
    expect(decided.status).toBe('approved');
    const lines = await liveLines(po.id);
    expect(lines.map((l) => l.itemName)).toEqual(['Line one', 'Line two', 'Line three']);
  }, 180_000);

  it('decided over two calls: the own approved remove does not supersede the add', async () => {
    const po = await createOpenPo(`${TEST_PREFIX}AR2`);
    const l2 = po.lines[1]!;
    const staged = await stageAddAndRemove(po);

    const first = await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [{ changeId: `line:remove:${l2.id}`, decision: 'approve' }],
      },
      admin,
    );
    expect(first.status).toBe('pending');
    expect((await liveLines(po.id)).map((l) => l.itemName)).toEqual(['Line one']);

    const second = await decideDocumentEdit(
      { id: staged.request.id, decisions: [{ changeId: 'line:add:1', decision: 'approve' }] },
      admin,
    );
    expect(second.decisions.find((d) => d.changeId === 'line:add:1')?.outcome).toBe('approved');
    expect(second.status).toBe('approved');
    expect((await liveLines(po.id)).map((l) => l.itemName)).toEqual(['Line one', 'Line three']);
  }, 180_000);

  it('a line added by someone else after the request supersedes the add box', async () => {
    const po = await createOpenPo(`${TEST_PREFIX}DRF`);
    const staged = await stageAddAndRemove(po);

    // Someone else's line lands on the PO before approval.
    await db.insert(purchaseOrderLines).values({
      companyId: admin.companyId!,
      purchaseOrderId: po.id,
      lineNo: 9,
      itemId: firstItemId,
      itemName: 'Other buyer line',
      qty: 1,
      rate: '1.00',
      createdBy: admin.id,
      updatedBy: admin.id,
    });

    const decided = await decideDocumentEdit(
      { id: staged.request.id, decisions: [{ changeId: 'line:add:1', decision: 'approve' }] },
      admin,
    );
    expect(decided.decisions.find((d) => d.changeId === 'line:add:1')?.outcome).toBe('superseded');
    const names = (await liveLines(po.id)).map((l) => l.itemName);
    expect(names).not.toContain('Line three');
  }, 180_000);

  it('removing a line once goods moved on the PO is refused at request, naming the GRN', async () => {
    const po = await createOpenPo(`${TEST_PREFIX}GRN`);
    const grnCode = `${TEST_PREFIX}GRN-1`;
    await db.insert(goodsReceiptNotes).values({
      companyId: admin.companyId!,
      code: grnCode,
      grnDate: '2026-05-04',
      purchaseOrderId: po.id,
      createdBy: admin.id,
      updatedBy: admin.id,
    });
    const before = await db
      .select({ id: documentEditRequests.id })
      .from(documentEditRequests)
      .where(eq(documentEditRequests.entityId, po.id));

    const l1 = po.lines[0]!;
    await expect(
      poService.updatePurchaseOrderOrStage(
        po.id,
        {
          header: {},
          lines: [{ id: l1.id, itemId: firstItemId, itemName: 'Line one', qty: 5, rate: 100 }],
          expectedUpdatedAt: po.updatedAt,
        },
        admin,
      ),
    ).rejects.toThrow(grnCode);

    const after = await db
      .select({ id: documentEditRequests.id })
      .from(documentEditRequests)
      .where(eq(documentEditRequests.entityId, po.id));
    expect(after).toHaveLength(before.length); // nothing staged
    expect(await liveLines(po.id)).toHaveLength(2); // rehearsal rolled back
  }, 180_000);

  it('an existing line attr change still stages as line:<id>:<attr>, with no add / remove box', async () => {
    const po = await createOpenPo(`${TEST_PREFIX}ATR`);
    const [l1, l2] = [po.lines[0]!, po.lines[1]!];
    const staged = (await poService.updatePurchaseOrderOrStage(
      po.id,
      {
        header: {},
        lines: [
          { id: l1.id, itemId: firstItemId, itemName: 'Line one', qty: 6, rate: 100 },
          { id: l2.id, itemId: firstItemId, itemName: 'Line two', qty: 3, rate: 40 },
        ],
        expectedUpdatedAt: po.updatedAt,
      },
      admin,
    )) as DocumentEditStagedResult;
    expect(staged.request.changes.map((c) => [c.id, c.label])).toEqual([
      [`line:${l1.id}:qty`, 'Line 1 · Order Qty'],
    ]);

    await decideDocumentEdit(
      {
        id: staged.request.id,
        decisions: [{ changeId: `line:${l1.id}:qty`, decision: 'approve' }],
      },
      admin,
    );
    const lines = await liveLines(po.id);
    expect(lines.map((l) => Number(l.qty))).toEqual([6, 3]);
  }, 180_000);

  it('a line id that is not on the PO is refused, never staged', async () => {
    const po = await createOpenPo(`${TEST_PREFIX}FOR`);
    const other = await createOpenPo(`${TEST_PREFIX}FOR2`);
    await expect(
      poService.updatePurchaseOrderOrStage(
        po.id,
        {
          header: {},
          lines: [
            ...po.lines.map((l) => ({
              id: l.id,
              itemId: firstItemId,
              itemName: l.itemName,
              qty: Number(l.qty),
              rate: Number(l.rate),
            })),
            {
              id: other.lines[0]!.id,
              itemId: firstItemId,
              itemName: 'Foreign',
              qty: 1,
              rate: 0,
            },
          ],
          expectedUpdatedAt: po.updatedAt,
        },
        admin,
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  }, 180_000);
});
