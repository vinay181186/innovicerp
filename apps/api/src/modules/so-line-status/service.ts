// SO Line / Qty Status (ADR-358) — the read routes, the SO twin of
// jwso-line-status/service.ts.
//
//   getDays(from, to)  → Line-wise + Qty-wise figures per day, newest first.
//   getDay(date)       → one row per SO line on that day.
//
// Today (IST) is worked out live by figures.ts; a past day is read from
// so_line_status_snapshots. A day with no rows is left out. Every figure comes
// from the shared summariseSoLines (§26.3).
//
// Access: Super Admin, or View on 'solinestatus_view' (Reports), checked before
// any SQL.

import {
  SO_LINE_STATUS_FORM,
  effectiveFormPerms,
  sfTodayIst,
  summariseSoLines,
  type SoLineRow,
  type SoLineStatusDayDetail,
  type SoLineStatusDaysQuery,
  type SoLineStatusDaysResponse,
} from '@innovic/shared';
import { and, asc, between, eq, isNull, sql } from 'drizzle-orm';
import { soLineStatusSnapshots as t } from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { AuthorizationError, ValidationError } from '../../lib/errors';
import { getMyAccess } from '../access-control/service';
import { dayProblem, daysNewestFirst, rangeProblem } from '../jwso-line-status/day-rules';
import { loadSoLineRows } from './figures';

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

async function requireView(user: AuthContext): Promise<void> {
  if (user.role === 'admin') return;
  const eff = await getMyAccess(user);
  if (!effectiveFormPerms(eff, SO_LINE_STATUS_FORM).view) {
    throw new AuthorizationError('You do not have access to SO Line / Qty Status');
  }
}

const ROW_COLS = {
  snapDate: t.snapDate,
  soId: t.soId,
  soCode: t.soCode,
  // ISO text, same shape as the live reader (figures.ts).
  soCreatedAt: sql<string>`to_char(${t.soCreatedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  soCreatedByName: t.soCreatedByName,
  customerName: t.customerName,
  soLineId: t.soLineId,
  lineNo: t.lineNo,
  clientPoLineNo: t.clientPoLineNo,
  itemCode: t.itemCode,
  drawingRev: t.drawingRev,
  partName: t.partName,
  orderQty: t.orderQty,
  planNos: t.planNos,
  planCount: t.planCount,
  planQty: t.planQty,
  rcState: t.rcState,
  proNos: t.proNos,
  jcNos: t.jcNos,
  jcCount: t.jcCount,
  jcQty: t.jcQty,
  jcStarted: t.jcStarted,
  completedQty: t.completedQty,
  dispatchedQty: t.dispatchedQty,
};

/** Saved rows of the company between two days, grouped by day. Within a day:
 *  newest SO first (its own Created On, ADR-318), then line no. */
async function loadSavedByDay(
  tx: DbTransaction,
  companyId: string,
  from: string,
  to: string,
): Promise<Map<string, SoLineRow[]>> {
  const rows = await tx
    .select(ROW_COLS)
    .from(t)
    .where(and(eq(t.companyId, companyId), between(t.snapDate, from, to), isNull(t.deletedAt)))
    .orderBy(asc(t.snapDate), sql`${t.soCreatedAt} DESC`, sql`${t.soId} DESC`, asc(t.lineNo));
  const out = new Map<string, SoLineRow[]>();
  for (const { snapDate, ...row } of rows) {
    const arr = out.get(snapDate);
    if (arr) arr.push(row);
    else out.set(snapDate, [row]);
  }
  return out;
}

/** Rows of every day in range: past days saved, today live. */
async function rowsByDay(
  tx: DbTransaction,
  companyId: string,
  from: string,
  to: string,
  today: string,
): Promise<Map<string, SoLineRow[]>> {
  const byDay = await loadSavedByDay(tx, companyId, from, to);
  if (to === today) byDay.set(today, await loadSoLineRows(tx, companyId));
  return byDay;
}

export async function getDays(
  user: AuthContext,
  query: SoLineStatusDaysQuery,
): Promise<SoLineStatusDaysResponse> {
  const companyId = requireCompany(user);
  const today = sfTodayIst();
  const problem = rangeProblem(query.from, query.to, today);
  if (problem) throw new ValidationError(problem);
  await requireView(user);

  return withUserContext(user, async (tx) => {
    const byDay = await rowsByDay(tx, companyId, query.from, query.to, today);
    const days = daysNewestFirst(query.from, query.to).flatMap((date) => {
      const rows = byDay.get(date);
      return rows?.length ? [{ date, ...summariseSoLines(rows) }] : [];
    });
    return { today, days };
  });
}

export async function getDay(user: AuthContext, date: string): Promise<SoLineStatusDayDetail> {
  const companyId = requireCompany(user);
  const today = sfTodayIst();
  const problem = dayProblem(date, today);
  if (problem) throw new ValidationError(problem);
  await requireView(user);

  return withUserContext(user, async (tx) => {
    const rows =
      date === today
        ? await loadSoLineRows(tx, companyId)
        : ((await loadSavedByDay(tx, companyId, date, date)).get(date) ?? []);
    return { date, today, hasCopy: rows.length > 0, rows };
  });
}
