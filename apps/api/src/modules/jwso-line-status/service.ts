// JWSO Line / Qty Status (ADR-333) — the read routes.
//
//   getDays(from, to)  → Line-wise + Qty-wise figures per day, newest first.
//   getDay(date)       → one row per JWSO line on that day.
//   getExport(from,to) → the rows of every day in range, for the Excel file.
//
// Today (IST) is worked out live by figures.ts (the one reader). A past day is
// read from jwso_line_status_snapshots (one writer: snapshot.ts, called by the
// ADR-325 timer; or the 0275 backfill). A day with no rows is left out.
// Every figure comes from the shared summariseJwsoLines (§26.3).
//
// Access: Super Admin, or View on 'jwsolinestatus_view' (Reports). Checked
// before any SQL; the caller's access is read once per request (ADR-229).

import {
  JWSO_LINE_STATUS_FORM,
  effectiveFormPerms,
  sfTodayIst,
  type JwsoLineRow,
  type JwsoLineStatusDayDetail,
  type JwsoLineStatusDaysQuery,
  type JwsoLineStatusDaysResponse,
} from '@innovic/shared';
import { and, asc, between, eq, isNull, sql } from 'drizzle-orm';
import { jwsoLineStatusSnapshots as t } from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { AuthorizationError, ValidationError } from '../../lib/errors';
import { getMyAccess } from '../access-control/service';
import { dayProblem, daysFromRows, rangeProblem } from './day-rules';
import { loadJwsoLineRows } from './figures';

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

async function requireView(user: AuthContext): Promise<void> {
  if (user.role === 'admin') return;
  const eff = await getMyAccess(user);
  if (!effectiveFormPerms(eff, JWSO_LINE_STATUS_FORM).view) {
    throw new AuthorizationError('You do not have access to JWSO Line / Qty Status');
  }
}

const ROW_COLS = {
  snapDate: t.snapDate,
  jwId: t.jwId,
  jwCode: t.jwCode,
  // ISO text, same shape as the live reader (figures.ts).
  jwCreatedAt: sql<string>`to_char(${t.jwCreatedAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
  jwCreatedByName: t.jwCreatedByName,
  customerName: t.customerName,
  jwLineId: t.jwLineId,
  lineNo: t.lineNo,
  clientPoLineNo: t.clientPoLineNo,
  itemCode: t.itemCode,
  drawingRev: t.drawingRev,
  partName: t.partName,
  orderQty: t.orderQty,
  planNos: t.planNos,
  planCount: t.planCount,
  planQty: t.planQty,
  rmReceivedQty: t.rmReceivedQty,
  rmStatus: t.rmStatus,
  rcState: t.rcState,
  proNos: t.proNos,
  jcNos: t.jcNos,
  jcCount: t.jcCount,
  jcQty: t.jcQty,
  jcStarted: t.jcStarted,
  completedQty: t.completedQty,
  returnedQty: t.returnedQty,
};

/** Saved rows of the company between two days, grouped by day. Within a day:
 *  newest JWSO first (its own Created On, ADR-318), then line no. */
async function loadSavedByDay(
  tx: DbTransaction,
  companyId: string,
  from: string,
  to: string,
): Promise<Map<string, JwsoLineRow[]>> {
  const rows = await tx
    .select(ROW_COLS)
    .from(t)
    .where(and(eq(t.companyId, companyId), between(t.snapDate, from, to), isNull(t.deletedAt)))
    .orderBy(asc(t.snapDate), sql`${t.jwCreatedAt} DESC`, sql`${t.jwId} DESC`, asc(t.lineNo));
  const out = new Map<string, JwsoLineRow[]>();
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
): Promise<Map<string, JwsoLineRow[]>> {
  const byDay = await loadSavedByDay(tx, companyId, from, to);
  if (to === today) byDay.set(today, await loadJwsoLineRows(tx, companyId));
  return byDay;
}

export async function getDays(
  user: AuthContext,
  query: JwsoLineStatusDaysQuery,
): Promise<JwsoLineStatusDaysResponse> {
  const companyId = requireCompany(user);
  const today = sfTodayIst();
  const problem = rangeProblem(query.from, query.to, today);
  if (problem) throw new ValidationError(problem);
  await requireView(user);

  return withUserContext(user, async (tx) => {
    const byDay = await rowsByDay(tx, companyId, query.from, query.to, today);
    return { today, days: daysFromRows(query.from, query.to, byDay) };
  });
}

export async function getDay(user: AuthContext, date: string): Promise<JwsoLineStatusDayDetail> {
  const companyId = requireCompany(user);
  const today = sfTodayIst();
  const problem = dayProblem(date, today);
  if (problem) throw new ValidationError(problem);
  await requireView(user);

  return withUserContext(user, async (tx) => {
    const rows =
      date === today
        ? await loadJwsoLineRows(tx, companyId)
        : ((await loadSavedByDay(tx, companyId, date, date)).get(date) ?? []);
    return { date, today, hasCopy: rows.length > 0, rows };
  });
}

/** Everything the Excel file needs: rows per day for the range. */
export async function getExport(
  user: AuthContext,
  query: JwsoLineStatusDaysQuery,
): Promise<{ today: string; byDay: Map<string, JwsoLineRow[]> }> {
  const companyId = requireCompany(user);
  const today = sfTodayIst();
  const problem = rangeProblem(query.from, query.to, today);
  if (problem) throw new ValidationError(problem);
  await requireView(user);

  return withUserContext(user, async (tx) => ({
    today,
    byDay: await rowsByDay(tx, companyId, query.from, query.to, today),
  }));
}
