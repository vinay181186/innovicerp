// Per-document history read (ADR-197) — GET /activity-log/history.
//
// Kept OUT of service.ts on purpose: service.ts holds emitActivityLog, which
// nearly every module imports (access-control included). This file needs the
// Access Control check, so housing it there would close an import cycle.

import {
  ACTIVITY_ENTITY_META,
  activityActionLabel,
  ROUTE_CARD_APPROVAL_LABEL,
  activityEntitySpellings,
  activityLogUserIds,
  canonicalActivityEntity,
  type ActivityChange,
  type ActivityHistoryQuery,
  type ActivityHistoryResponse,
} from '@innovic/shared';
import { and, desc, eq, inArray, or, type SQL } from 'drizzle-orm';
import { activityLog, users } from '../../db/schema';
import { type AuthContext, withUserContext } from '../../db/with-user-context';
import { canSeeFormPrice, requireFormAccess } from '../../lib/access';
import { AuthorizationError } from '../../lib/errors';
import { getMyAccess } from '../access-control/service';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

/** Who may read one document's history: the same `view` right as the
 *  document's own page when the entity maps to an Access Control form, else
 *  the Activity Log's own right and its choice of users (ADR-345). Answers the
 *  users whose rows may be read, or null for everyone's. */
async function requireHistoryAccess(entity: string, user: AuthContext): Promise<string[] | null> {
  if (user.role === 'admin') return null;
  const std = canonicalActivityEntity(entity);
  const viewForm = std ? ACTIVITY_ENTITY_META[std].viewForm : null;
  if (viewForm) {
    await requireFormAccess(user, viewForm, 'view');
    return null;
  }
  await requireFormAccess(user, 'activitylog_view', 'view');
  return activityLogUserIds(await getMyAccess(user), user);
}

/** Money fields in a before → after list. A reader who may not see prices on
 *  the document's form (ADR "Can See Price") must not learn them from History
 *  either, so these change rows are dropped for them. */
const MONEY_FIELD = /(rate|price|amount|value|cost|subtotal|total|tax|gst|discount|payment)/i;

async function mayReadMoney(entity: string, user: AuthContext): Promise<boolean> {
  if (user.role === 'admin') return true;
  const std = canonicalActivityEntity(entity);
  const viewForm = std ? ACTIVITY_ENTITY_META[std].viewForm : null;
  return viewForm ? canSeeFormPrice(user, viewForm) : true;
}

/** jsonb `changes` → the contract's array (defensive: an old or hand-written
 *  row that is not an array reads as no changes). */
function readChanges(v: unknown): ActivityChange[] {
  return Array.isArray(v) ? (v as ActivityChange[]) : [];
}

/**
 * GET /activity-log/history — one document's trail, newest first.
 *
 * Matches every stored spelling of the entity (legacy `Job Card` and
 * `JcOp` rows belong to the JobCard trail), and a row belongs to the document
 * when its `entity_id` is the id, OR its `ref_id` is the code (legacy rows
 * carry only the code), OR its `ref_id` is the id (a few old writers logged
 * the uuid there). Pages pass both id and code.
 */
export async function getActivityHistory(
  input: ActivityHistoryQuery,
  user: AuthContext,
): Promise<ActivityHistoryResponse> {
  const companyId = requireCompany(user);
  const userIds = await requireHistoryAccess(input.entity, user);
  const showMoney = await mayReadMoney(input.entity, user);
  const visible = (cs: ActivityChange[]): ActivityChange[] =>
    showMoney ? cs : cs.filter((c) => !MONEY_FIELD.test(`${c.field} ${c.label}`));
  return withUserContext(user, async (tx) => {
    const match: SQL[] = [];
    if (input.entityId) {
      match.push(eq(activityLog.entityId, input.entityId));
      match.push(eq(activityLog.refId, input.entityId));
    }
    if (input.refId) match.push(eq(activityLog.refId, input.refId));

    const rows = await tx
      .select({
        id: activityLog.id,
        ts: activityLog.ts,
        userId: activityLog.userId,
        userName: activityLog.userName,
        userFullName: activityLog.userFullName,
        liveFullName: users.fullName,
        operatorName: activityLog.operatorName,
        action: activityLog.action,
        entity: activityLog.entity,
        entityId: activityLog.entityId,
        refId: activityLog.refId,
        lineRef: activityLog.lineRef,
        opRef: activityLog.opRef,
        qty: activityLog.qty,
        changes: activityLog.changes,
        reason: activityLog.reason,
        detail: activityLog.detail,
      })
      .from(activityLog)
      .leftJoin(users, eq(users.id, activityLog.userId))
      .where(
        and(
          eq(activityLog.companyId, companyId),
          userIds ? inArray(activityLog.userId, userIds) : undefined,
          inArray(activityLog.entity, activityEntitySpellings(input.entity)),
          or(...match),
        ),
      )
      .orderBy(desc(activityLog.ts), desc(activityLog.id))
      .limit(input.limit);

    return {
      rows: rows.map((r) => ({
        id: r.id,
        ts: r.ts.toISOString(),
        userId: r.userId,
        userFullName: r.userFullName ?? r.liveFullName ?? r.userName,
        operatorName: r.operatorName,
        action: r.action,
        // A Route Card sent back reads as its status does. Older entries (stored
        // 'Rejected') and a refused staged edit keep the standard word.
        actionLabel: readChanges(r.changes).some(
          (c) => c.field === 'approvalStatus' && c.after === ROUTE_CARD_APPROVAL_LABEL.rejected,
        )
          ? ROUTE_CARD_APPROVAL_LABEL.rejected
          : activityActionLabel(r.action),
        entity: r.entity,
        entityId: r.entityId,
        refId: r.refId,
        lineRef: r.lineRef,
        opRef: r.opRef,
        qty: r.qty === null ? null : Number(r.qty),
        changes: visible(readChanges(r.changes)),
        reason: r.reason,
        detail: r.detail,
      })),
    };
  });
}
