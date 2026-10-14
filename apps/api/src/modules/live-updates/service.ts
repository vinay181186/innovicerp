// ADR-230 v3 — "has anything changed since my cursor?"
//
// Each open tab asks this every few seconds. The answer names rows, never
// their data: the screens re-read through their own routes and access checks.
//
// One statement, UNION ALL over the LIVE_TABLES list, each branch filtered to
// the caller's company and to rows stamped after (cursor − look-back). The
// company always comes from the logged-in user, never from the query.
//
// What this cannot see (by design of reading timestamps):
//   - a write that does not move the timestamp. op_log has no updated_at; its
//     only UPDATE is the Log Date / Log Time correction (ADR-127/197, trigger
//     op_log_timing_only_update), which is invisible here. document_edit_requests
//     has no set_updated_at trigger and its decide/withdraw UPDATEs do not stamp
//     updated_at, so a decision is invisible until the 60 s safety refresh.
//   - a hard DELETE (none in app code for these tables; soft deletes stamp
//     updated_at through the set_updated_at triggers, so they ARE seen).

import {
  LIVE_TABLES,
  isLiveTable,
  type LiveChange,
  type LiveChangesQuery,
  type LiveChangesResponse,
  type LiveTable,
} from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { AuthorizationError } from '../../lib/errors';
import { LIVE_LOOKBACK_MS, LIVE_MAX_GAP_MS, LIVE_MAX_ROWS } from './constants';

/** The column that moves when a row of each table is written. Typed against
 *  LiveTable, so a table added to the shared list without a decision here
 *  fails the build. op_log is append-only and has no updated_at. */
const CHANGED_AT_COLUMN: Record<LiveTable, 'updated_at' | 'created_at'> = {
  job_cards: 'updated_at',
  jc_ops: 'updated_at',
  op_log: 'created_at',
  sales_orders: 'updated_at',
  sales_order_lines: 'updated_at',
  purchase_orders: 'updated_at',
  purchase_order_lines: 'updated_at',
  purchase_requests: 'updated_at',
  goods_receipt_notes: 'updated_at',
  document_edit_requests: 'updated_at',
};

// Strict ISO-8601 with an offset — exactly the shape the server hands out.
// Date.parse alone would accept "October 14" and Postgres would then refuse it.
const isoCursor = z.string().datetime({ offset: true });

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

/** The caller's cursor as epoch ms, or null when it is missing or not one of ours. */
export function parseCursor(since: string | undefined): number | null {
  if (since === undefined || !isoCursor.safeParse(since).success) return null;
  const ms = Date.parse(since);
  return Number.isNaN(ms) ? null : ms;
}

/** Why the answer must be "refresh everything", or null when rows can be listed. */
export function resyncReason(sinceMs: number | null, nowMs: number): string | null {
  if (sinceMs === null) return 'no_cursor';
  // A cursor from the future means the DB clock moved back (restore, failover):
  // nothing can be trusted to have been seen.
  if (sinceMs > nowMs) return 'cursor_ahead';
  if (nowMs - sinceMs > LIVE_MAX_GAP_MS) return 'cursor_too_old';
  return null;
}

/** The lower bound actually queried: the cursor minus the look-back. */
export function lookbackFrom(sinceMs: number): Date {
  return new Date(sinceMs - LIVE_LOOKBACK_MS);
}

/** UNION ALL over every live table — one round trip, whatever the list holds. */
export function changesQuery(companyId: string, from: Date, limit: number): SQL {
  const fromIso = from.toISOString();
  const branches = LIVE_TABLES.map((table) => {
    const col = sql.identifier(CHANGED_AT_COLUMN[table]);
    return sql`SELECT ${table}::text AS table_name, id::text AS id, ${col} AS changed_at
      FROM ${sql.identifier(table)}
      WHERE company_id = ${companyId} AND ${col} > ${fromIso}::timestamptz`;
  });
  return sql`${sql.join(branches, sql` UNION ALL `)} ORDER BY changed_at LIMIT ${limit}`;
}

interface ChangeRow extends Record<string, unknown> {
  table_name: string;
  id: string | null;
}

interface NowRow extends Record<string, unknown> {
  now: string;
}

async function databaseNow(tx: DbTransaction): Promise<string> {
  // to_json keeps the DB's full ISO form (microseconds + offset). The cursor is
  // the DATABASE clock, so a PC or API host with a drifting clock cannot skew it.
  const rows = await tx.execute<NowRow>(sql`SELECT to_json(now()) #>> '{}' AS now`);
  const now = rows[0]?.now;
  if (!now) throw new Error('live-updates: database returned no clock');
  return now;
}

export async function listChangesSince(
  input: LiveChangesQuery,
  user: AuthContext,
): Promise<LiveChangesResponse> {
  const companyId = requireCompany(user);
  const sinceMs = parseCursor(input.since);

  return withUserContext(user, async (tx) => {
    const cursor = await databaseNow(tx);
    const resync = (): LiveChangesResponse => ({ changes: [], cursor, resync: true });

    // (`sinceMs === null` is already a reason; repeated so TypeScript narrows it.)
    if (sinceMs === null || resyncReason(sinceMs, Date.parse(cursor)) !== null) return resync();

    // One row more than allowed tells "exactly the limit" from "over it".
    const rows = await tx.execute<ChangeRow>(
      changesQuery(companyId, lookbackFrom(sinceMs), LIVE_MAX_ROWS + 1),
    );
    if (rows.length > LIVE_MAX_ROWS) return resync();

    const changes: LiveChange[] = [];
    for (const row of rows) {
      if (isLiveTable(row.table_name)) changes.push({ table: row.table_name, id: row.id });
    }
    return { changes, cursor, resync: false };
  });
}
