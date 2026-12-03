// ADR-253 / ADR-277 — submit, approve, reject a NEW Route Card (POST
// /route-cards/:id/submit, /approve, /reject). Same shape as approvePurchaseRequest /
// rejectPurchaseRequest: the Approve tick on Route Card Master decides (the
// creator may approve their own card, like PR / PO), the row is locked, the
// status moves with a conditional UPDATE … WHERE approval_status = 'pending'
// (CLAUDE.md §20.2), and a loser is told who decided first.
//
// Approval is also where the card's raw material first reaches the waiting
// plans (T2 plan-rm-backfill): a draft or pending card is not usable, so createRouteCard
// no longer runs the backfill — it runs here, inside the approval transaction.
//
// LOCK ORDER (§20.3) — plans BEFORE route_cards, as createRouteCard /
// updateRouteCardTx / executePlan take them: lockBackfillCandidates first,
// then the card row FOR UPDATE. Submit takes the card row only: nothing becomes
// usable, so it touches no plan.

import {
  ActivityAction,
  type ApproveRouteCardInput,
  canSubmitRouteCardStatus,
  opSrNo,
  type RejectRouteCardInput,
  type RouteCardApprovalStatus,
  type SubmitRouteCardInput,
} from '@innovic/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { routeCards } from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { requireFormAccess } from '../../lib/access';
import { AuthorizationError, ConflictError, NotFoundError } from '../../lib/errors';
import { fmtDateTime } from '../../lib/format-date';
import { assertUnchangedSinceOpened } from '../../lib/edit-conflict';
import { editConflicts, rowChangedByName } from '../../lib/row-changed-by';
import { assertRowUpdated, changedByOtherError } from '../../lib/row-lock';
import { emitActivityLog } from '../activity-log/service';
import {
  backfillPlansFromRouteCard,
  lockBackfillCandidates,
  readRouteCardRawMaterial,
} from '../plans/rm-backfill';
import type { RouteCardDetail } from './schema';
import {
  approverEditChange,
  assertRouteCardEditable,
  loadRouteCardDetail,
  loadUserNames,
  rcStatusChange,
  routeCardEditRights,
} from './service';

type RcRow = typeof routeCards.$inferSelect;

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

/** Why an approve / reject / submit cannot run on this card — its state in
 *  words, naming who decided it. Follows "it". */
async function cardStateText(tx: DbTransaction, card: RcRow): Promise<string> {
  if (card.approvalStatus === 'draft') return 'has not been submitted for approval yet';
  if (card.approvalStatus === 'pending') return 'is already waiting for approval';
  const names = await loadUserNames(tx, [card.approvedBy, card.rejectedBy]);
  return card.approvalStatus === 'approved'
    ? `was already approved${card.approvedBy && names.get(card.approvedBy) ? ` by ${names.get(card.approvedBy)}` : ''}${card.approvedAt ? ` at ${fmtDateTime(card.approvedAt)}` : ''}`
    : `was returned to creator${card.rejectedBy && names.get(card.rejectedBy) ? ` by ${names.get(card.rejectedBy)}` : ''}${card.rejectedAt ? ` at ${fmtDateTime(card.rejectedAt)}` : ''}`;
}

/** Lock the item's backfill-candidate plans, then the card row (§20.3), and
 *  refuse unless the card is still Pending Approval — naming who decided it —
 *  and unchanged since the approver opened it (§20.4, `expectedUpdatedAt`;
 *  absent from an older client = no check). */
async function lockPendingCard(
  tx: DbTransaction,
  companyId: string,
  id: string,
  verb: 'approve' | 'reject',
  expectedUpdatedAt: string | null | undefined,
): Promise<RcRow> {
  const live = and(
    eq(routeCards.id, id),
    eq(routeCards.companyId, companyId),
    isNull(routeCards.deletedAt),
  );
  // The item is read unlocked only to name the plans to lock; the candidate
  // set keys on the PLANS' own columns (see lockBackfillCandidates).
  const pre = await tx.select({ itemId: routeCards.itemId }).from(routeCards).where(live).limit(1);
  if (!pre[0]) throw new NotFoundError('Route Card not found. It may have been moved to Trash.');
  const preItemId = pre[0].itemId;
  await lockBackfillCandidates(tx, companyId, preItemId);

  const rows = await tx.select().from(routeCards).where(live).limit(1).for('update');
  const card = rows[0];
  if (!card) throw new NotFoundError('Route Card not found. It may have been moved to Trash.');
  // The plans locked above were picked by the UNLOCKED item read. If the card's
  // item moved in between, those are the wrong plans — refuse rather than
  // backfill plans this transaction never locked.
  if (card.itemId !== preItemId) throw changedByOtherError(`Route Card ${card.code}`);
  if (card.approvalStatus !== 'pending') {
    throw new ConflictError(
      `Cannot ${verb === 'reject' ? 'return' : verb} Route Card ${card.code}: it ${await cardStateText(tx, card)}. Reload the page.`,
    );
  }
  // §20.4 — a card edited after the approver opened it is refused with the
  // standard "changed by <name> at <time>" 409; the name lookup runs only on
  // the refusal path.
  if (editConflicts(card.updatedAt, expectedUpdatedAt)) {
    assertUnchangedSinceOpened(
      card.updatedAt,
      expectedUpdatedAt,
      await rowChangedByName(tx, card.updatedBy),
    );
  }
  return card;
}

/** ADR-277 — Submit for Approval: a Draft or Rejected card → Pending Approval,
 *  any rejection stamp cleared. Same rights as saving the card. The `changes`
 *  entry is what fires the approvers' bell (NoteRule.toPending). */
export async function submitRouteCard(
  id: string,
  input: SubmitRouteCardInput,
  user: AuthContext,
): Promise<RouteCardDetail> {
  const rights = await routeCardEditRights(user);
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const rows = await tx
      .select()
      .from(routeCards)
      .where(
        and(
          eq(routeCards.id, id),
          eq(routeCards.companyId, companyId),
          isNull(routeCards.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    const card = rows[0];
    if (!card) throw new NotFoundError('Route Card not found. It may have been moved to Trash.');
    if (!canSubmitRouteCardStatus(card.approvalStatus)) {
      throw new ConflictError(
        `Cannot submit Route Card ${card.code}: it ${await cardStateText(tx, card)}. Reload the page.`,
      );
    }
    await assertRouteCardEditable(card, user, rights);
    if (editConflicts(card.updatedAt, input.expectedUpdatedAt)) {
      assertUnchangedSinceOpened(
        card.updatedAt,
        input.expectedUpdatedAt,
        await rowChangedByName(tx, card.updatedBy),
      );
    }

    await assertCardMastersLive(tx, card);

    const oldStatus = card.approvalStatus as RouteCardApprovalStatus;
    const updated = await tx
      .update(routeCards)
      .set({
        approvalStatus: 'pending',
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .where(and(eq(routeCards.id, id), eq(routeCards.approvalStatus, oldStatus)))
      .returning({ id: routeCards.id });
    assertRowUpdated(updated, `Route Card ${card.code}`);

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'RouteCard',
        entityId: card.id,
        refId: card.code,
        changes: [rcStatusChange(oldStatus, 'pending')],
        detail: `${card.code} sent for approval${oldStatus === 'rejected' ? ' again' : ''}`,
      },
      companyId,
      user,
    );
    return loadRouteCardDetail(tx, id, companyId);
  });
}

/** ADR-277 — a card can wait a long time before Submit for Approval. Its item,
 *  raw-material item, machines and vendors must still be in their masters, as a
 *  save would require. */
async function assertCardMastersLive(tx: DbTransaction, card: RcRow): Promise<void> {
  const items = (await tx.execute(sql`
    SELECT i.code FROM public.items i
    WHERE i.id IN (${card.itemId}::uuid, ${card.rawMaterialItemId}::uuid)
      AND i.deleted_at IS NOT NULL
    LIMIT 1`)) as unknown as Array<{ code: string }>;
  if (items[0]) {
    throw new ConflictError(
      `Route Card ${card.code}: item ${items[0].code} is no longer in Item Master. Edit the card first.`,
    );
  }
  const ops = (await tx.execute(sql`
    SELECT o.op_seq FROM public.route_card_ops o
    LEFT JOIN public.machines m ON m.id = o.machine_id
    LEFT JOIN public.vendors v ON v.id = o.osp_vendor_id
    WHERE o.route_card_id = ${card.id}::uuid AND o.deleted_at IS NULL
      AND (m.deleted_at IS NOT NULL OR v.deleted_at IS NOT NULL)
    ORDER BY o.op_seq
    LIMIT 1`)) as unknown as Array<{ op_seq: number }>;
  if (ops[0]) {
    throw new ConflictError(
      `Route Card ${card.code}: Op ${opSrNo(ops[0].op_seq)} uses a machine or vendor no longer in its master. Edit the card first.`,
    );
  }
}

export async function approveRouteCard(
  id: string,
  input: ApproveRouteCardInput,
  user: AuthContext,
): Promise<RouteCardDetail> {
  // Self-approval allowed (owner, 2026-10-24) — the tick alone decides.
  await requireFormAccess(user, 'routecard_create', 'approve');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const card = await lockPendingCard(tx, companyId, id, 'approve', input.expectedUpdatedAt);
    await approveRouteCardTx(tx, card, user, { remarks: input.remarks ?? null, changeCount: 0 });
    return loadRouteCardDetail(tx, id, companyId);
  });
}

/** ADR-253 / ADR-329 — the approval itself, inside the caller's transaction:
 *  approveRouteCard (after lockPendingCard) and the approver's Save & Approve
 *  (updateRouteCardTx, after its own edit). The caller holds the item's
 *  backfill-candidate plans and then the card row (§20.3); the Approve tick is
 *  the caller's to check. `changeCount` > 0 = the approver changed that many
 *  boxes in the same save: the History row and the creator's bell say so. */
export async function approveRouteCardTx(
  tx: DbTransaction,
  card: { id: string; code: string; itemId: string; itemRevisionId: string | null },
  user: AuthContext,
  opts: { remarks?: string | null; changeCount: number },
): Promise<void> {
  const companyId = requireCompany(user);
  const now = new Date();
  const updated = await tx
    .update(routeCards)
    .set({
      approvalStatus: 'approved',
      approvedBy: user.id,
      approvedAt: now,
      // §20.4 — a form opened on the pending card must reload before it saves.
      updatedBy: user.id,
      updatedAt: now,
    })
    .where(
      and(
        eq(routeCards.id, card.id),
        eq(routeCards.companyId, companyId),
        eq(routeCards.approvalStatus, 'pending'),
      ),
    )
    .returning({ id: routeCards.id });
  assertRowUpdated(updated, `Route Card ${card.code}`);

  // T2 (plan-rm-backfill) — the card is usable from this moment, so its raw
  // material now goes to the item's blank, waiting plans (fill-blanks-only,
  // never a plan whose Job Card exists — the guards live in
  // backfillPlansFromRouteCard). Same calls createRouteCard used to make,
  // inside THIS transaction: a failed backfill rolls the approval back.
  // The card's own Item + Drawing Rev — read exactly this card, not the
  // item's newest card of any Rev (one card per Item + Rev, 0232).
  const rcRm = await readRouteCardRawMaterial(tx, companyId, card.itemId, card.itemRevisionId);
  if (rcRm) await backfillPlansFromRouteCard(tx, companyId, card.itemId, rcRm, user);

  const remarks = opts.remarks?.trim() || null;
  const n = opts.changeCount;
  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Approve,
      entity: 'RouteCard',
      entityId: card.id,
      refId: card.code,
      changes: [rcStatusChange('pending', 'approved'), ...(n > 0 ? [approverEditChange(n)] : [])],
      reason: remarks,
      detail: `${card.code} approved by ${user.fullName || user.email}${
        n > 0 ? ` with ${n} change${n === 1 ? '' : 's'}` : ''
      }${remarks ? ` — ${remarks}` : ''}`,
    },
    companyId,
    user,
  );
}

export async function rejectRouteCard(
  id: string,
  input: RejectRouteCardInput,
  user: AuthContext,
): Promise<RouteCardDetail> {
  // Rejecting is the other half of approving — same right.
  await requireFormAccess(user, 'routecard_create', 'approve');
  const companyId = requireCompany(user);
  // The route schema already refuses a blank reason (activityReasonSchema);
  // trimmed again here for a direct service caller.
  const reason = input.reason.trim();

  return withUserContext(user, async (tx) => {
    const card = await lockPendingCard(tx, companyId, id, 'reject', input.expectedUpdatedAt);
    const now = new Date();
    const updated = await tx
      .update(routeCards)
      .set({
        approvalStatus: 'rejected',
        rejectedBy: user.id,
        rejectedAt: now,
        rejectionReason: reason,
        updatedBy: user.id,
        updatedAt: now,
      })
      .where(and(eq(routeCards.id, id), eq(routeCards.approvalStatus, 'pending')))
      .returning({ id: routeCards.id });
    assertRowUpdated(updated, `Route Card ${card.code}`);

    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Reject,
        entity: 'RouteCard',
        entityId: card.id,
        refId: card.code,
        changes: [rcStatusChange('pending', 'rejected')],
        reason,
        detail: `${card.code} returned to creator by ${user.fullName || user.email} — ${reason}`,
      },
      companyId,
      user,
    );
    return loadRouteCardDetail(tx, id, companyId);
  });
}
