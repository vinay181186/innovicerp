// ADR-344: tells the people who may close a Production Order that its Job Card
// has finished pieces. THE one writer of pro_close_notices.
//
// A timer, not a hook on each save: finished qty moves in Op Entry, QC, OSP
// receipts, NC recovery and every reversal. Reading ADR-342's own figure every
// few minutes covers them all and can never disagree with the screens.
//
// One transaction per company:
//   1. pg_try_advisory_xact_lock: a second API instance skips;
//   2. running orders with Available to Close > 0, and what was already told;
//   3. dueNotice (pure) decides; one row per person who holds the Close right.
// The pop-up sender (push/sender.ts) sends the rows after commit.
// Started from server.ts only, never under test, off when
// PRO_CLOSE_NOTICES_ENABLED=false.

import type { ProCloseNoticeKind } from '@innovic/shared';
import { and, desc, inArray, isNull, sql } from 'drizzle-orm';
import { type Db, db as rootDb } from '../../db/client';
import { companies, proCloseNotices } from '../../db/schema';
import { env } from '../../lib/env';
import { type Logger, logger as rootLogger } from '../../lib/logger';
import { listUsersWithRight } from '../access-control/users-with-right';
import { kickPushSender } from '../push/kick';
import { finishedQtyByJcSql, proAvailableToCloseSql } from './close-progress';
import { dueNotice, type ReadyOrder, type ToldNotice } from './close-notice-rule';

const INTERVAL_MS = 5 * 60 * 1000;
/** Lets the server settle first. */
const FIRST_RUN_MS = 45 * 1000;
const LOCK_KEY = 'pro_close_notices';
/** Set to 'false' to stop the messages. */
const ENABLED_ENV = 'PRO_CLOSE_NOTICES_ENABLED';
/** Rows per INSERT (a statement carries at most 65,535 parameters). */
const INSERT_CHUNK = 500;

export type NoticeRunResult =
  | { status: 'done'; orders: number; rows: number }
  | { status: 'skipped' };

/** One check for one company. */
export async function recordProCloseNotices(db: Db, companyId: string): Promise<NoticeRunResult> {
  return db.transaction(async (tx) => {
    const got = (await tx.execute(
      sql`SELECT pg_try_advisory_xact_lock(hashtext(${`${LOCK_KEY}:${companyId}`})) AS got`,
    )) as unknown as Array<{ got: boolean }>;
    if (!got[0]?.got) return { status: 'skipped' } as const;

    const finished = sql`COALESCE(jf.finished_qty, 0)`;
    const available = proAvailableToCloseSql({
      status: sql`pro.status`,
      cancelledAt: sql`pro.cancelled_at`,
      creditedQty: sql`pro.credited_qty`,
      jcFinishedQty: finished,
    });
    // The orders of the Home check prod_pro_close (dashboard/checks/production.ts).
    const ready = (await tx.execute(sql`
      SELECT pro.id::text AS id, pro.order_qty AS "orderQty", ${finished}::int AS "finishedQty",
        COALESCE(pro.credited_qty, 0)::int AS "stockReceivedQty"
      FROM public.production_orders pro
      LEFT JOIN (${finishedQtyByJcSql(companyId)}) jf ON jf.job_card_id = pro.job_card_id
      WHERE pro.company_id = ${companyId}::uuid AND pro.deleted_at IS NULL
        AND pro.status IN ('open', 'partially_closed') AND ${available} > 0
      ORDER BY pro.id`)) as unknown as ReadyOrder[];
    // Nothing left to close on a running order: its notices are cleared, so
    // pieces finished from now on are news (dueNotice).
    await tx.execute(sql`
      UPDATE public.pro_close_notices n SET cleared_at = now()
      FROM public.production_orders pro
      WHERE pro.id = n.production_order_id AND n.company_id = ${companyId}::uuid
        AND n.cleared_at IS NULL AND n.deleted_at IS NULL AND pro.deleted_at IS NULL
        AND pro.status IN ('open', 'partially_closed')
        AND pro.id <> ALL(${sql.param(ready.map((r) => r.id))}::uuid[])`);
    if (ready.length === 0) return { status: 'done', orders: 0, rows: 0 } as const;

    const told = await tx
      .select({
        orderId: proCloseNotices.productionOrderId,
        kind: proCloseNotices.kind,
        orderQty: proCloseNotices.orderQty,
        finishedQty: proCloseNotices.finishedQty,
        stockReceivedQty: proCloseNotices.stockReceivedQty,
        clearedAt: proCloseNotices.clearedAt,
      })
      .from(proCloseNotices)
      .where(
        and(
          inArray(
            proCloseNotices.productionOrderId,
            ready.map((r) => r.id),
          ),
          isNull(proCloseNotices.deletedAt),
        ),
      )
      .orderBy(desc(proCloseNotices.eventAt));
    const toldByOrder = new Map<string, ToldNotice[]>();
    for (const t of told) {
      const list = toldByOrder.get(t.orderId) ?? [];
      list.push({ ...t, kind: t.kind as ProCloseNoticeKind, cleared: t.clearedAt !== null });
      toldByOrder.set(t.orderId, list);
    }
    const due = ready.flatMap((order) => {
      const kind = dueNotice(order, toldByOrder.get(order.id) ?? []);
      return kind ? [{ order, kind }] : [];
    });
    if (due.length === 0) return { status: 'done', orders: 0, rows: 0 } as const;

    // Closing is the Advance right (closeProductionOrder, ADR-231).
    const people = await listUsersWithRight(tx, companyId, 'prodorder_create', 'advance', {
      includeAdmins: true,
    });
    // Nobody to tell → a marker, so the order is not announced later.
    const recipients: Array<string | null> = people.length ? people.map((p) => p.id) : [null];
    const eventAt = new Date();
    const rows = due.flatMap(({ order, kind }) =>
      recipients.map((recipientId) => ({
        companyId,
        recipientId,
        productionOrderId: order.id,
        kind,
        orderQty: order.orderQty,
        finishedQty: order.finishedQty,
        stockReceivedQty: order.stockReceivedQty,
        eventAt,
        pushStatus: recipientId ? 'pending' : 'off',
      })),
    );
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      await tx
        .insert(proCloseNotices)
        .values(rows.slice(i, i + INSERT_CHUNK))
        .onConflictDoNothing();
    }
    return { status: 'done', orders: due.length, rows: rows.length } as const;
  });
}

let running = false;

/** One tick: every company in turn. Never throws. */
async function runAll(log: Logger): Promise<void> {
  if (running) return;
  running = true;
  try {
    const list = await rootDb
      .select({ id: companies.id })
      .from(companies)
      .where(isNull(companies.deletedAt));
    for (const c of list) {
      try {
        const res = await recordProCloseNotices(rootDb, c.id);
        if (res.status === 'done' && res.rows > 0) {
          log.info({ companyId: c.id, ...res }, 'ready-to-close notices written');
          kickPushSender();
        }
      } catch (err) {
        log.error({ err, companyId: c.id }, 'ready-to-close notices failed');
      }
    }
  } catch (err) {
    log.error({ err }, 'ready-to-close notices: company list failed');
  } finally {
    running = false;
  }
}

let first: NodeJS.Timeout | null = null;
let tick: NodeJS.Timeout | null = null;

/** Start the 5-minute timer. server.ts only. */
export function startProCloseNoticeJob(log: Logger = rootLogger): void {
  if (tick || first) return;
  if (env.NODE_ENV === 'test') return;
  if (process.env[ENABLED_ENV] === 'false') {
    log.info(`ready-to-close notices off (${ENABLED_ENV}=false)`);
    return;
  }
  first = setTimeout(() => {
    first = null;
    void runAll(log);
    tick = setInterval(() => void runAll(log), INTERVAL_MS);
    tick.unref();
  }, FIRST_RUN_MS);
  first.unref();
  log.info({ everyMs: INTERVAL_MS }, 'ready-to-close notice timer started');
}

export function stopProCloseNoticeJob(): void {
  if (first) clearTimeout(first);
  if (tick) clearInterval(tick);
  first = null;
  tick = null;
}
