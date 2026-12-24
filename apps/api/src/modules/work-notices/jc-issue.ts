// ADR-350: tells Store that a released Job Card has customer material to issue.
// THE one writer of work_notices kind jc_issue_ready.
//
// A timer, not a hook: a card becomes ready through its release, Incoming QC,
// NC Use As Is, returns and every reversal. Reading the Home list's own query
// (dashboard/checks/jc-issue.ts) covers them all and always agrees with it.
//
// One transaction per company:
//   1. pg_try_advisory_xact_lock: a second API instance skips;
//   2. cards with nothing left to issue get their notices cleared;
//   3. jcIssueNoticeDue (pure) decides; one row per person who may issue.
// The pop-up sender (push/sender.ts) sends the rows after commit.
// Started from server.ts only, never under test.

import { and, desc, inArray, isNull, sql } from 'drizzle-orm';
import { type Db, db as rootDb } from '../../db/client';
import { companies, workNotices } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { env } from '../../lib/env';
import { type Logger, logger as rootLogger } from '../../lib/logger';
import { listUsersWithRight } from '../access-control/users-with-right';
import { jcToIssueSql } from '../dashboard/checks/jc-issue';
import { istToday } from '../dashboard/personal/util';
import { kickPushSender } from '../push/kick';
import { jcIssueNoticeDue, type ReadyCard, type ToldCard } from './jc-issue-rule';
import { WORK_NOTICES_ENV, workNoticesOn } from './switch';

const INTERVAL_MS = 5 * 60 * 1000;
/** Lets the server settle first. */
const FIRST_RUN_MS = 60 * 1000;
const LOCK_KEY = 'jc_issue_notices';
/** Rows per INSERT (a statement carries at most 65,535 parameters). */
const INSERT_CHUNK = 500;

export type NoticeRunResult =
  | { status: 'done'; cards: number; rows: number }
  | { status: 'skipped' };

/** Who may issue customer material: createPartyMaterialIssue asks party_create
 *  Entry, its page issue_create Entry. Admins included. */
async function storePeople(tx: DbTransaction, companyId: string): Promise<string[]> {
  const opts = { includeAdmins: true };
  const party = await listUsersWithRight(tx, companyId, 'party_create', 'entry', opts);
  const issue = await listUsersWithRight(tx, companyId, 'issue_create', 'entry', opts);
  const mayIssue = new Set(issue.map((p) => p.id));
  return party.filter((p) => mayIssue.has(p.id)).map((p) => p.id);
}

/** One check for one company. `firstRun` = this server's first check: when
 *  Store was never told anything, what is waiting then is the backlog of the
 *  release and gets a bell note without a pop-up (owner 2026-12-24). */
export async function recordJcIssueNotices(
  db: Db,
  companyId: string,
  opts: { firstRun: boolean },
): Promise<NoticeRunResult> {
  return db.transaction(async (tx) => {
    const got = (await tx.execute(
      sql`SELECT pg_try_advisory_xact_lock(hashtext(${`${LOCK_KEY}:${companyId}`})) AS got`,
    )) as unknown as Array<{ got: boolean }>;
    if (!got[0]?.got) return { status: 'skipped' } as const;

    const ready = (
      (await tx.execute(sql`
        SELECT q.id::text AS id, q.qty, (q.extra->>'issuedQty')::numeric AS issued
        FROM (${jcToIssueSql({ cid: companyId, today: istToday() })}) q
        ORDER BY q.id`)) as unknown as Array<Record<string, unknown>>
    ).map(
      (r): ReadyCard => ({
        id: String(r['id']),
        qty: Number(r['qty']),
        issued: Number(r['issued']),
      }),
    );
    const ids = ready.map((r) => r.id);
    await tx.execute(sql`
      UPDATE public.work_notices SET cleared_at = now()
      WHERE company_id = ${companyId}::uuid AND kind = 'jc_issue_ready'
        AND cleared_at IS NULL AND deleted_at IS NULL
        AND job_card_id <> ALL(${sql.param(ids)}::uuid[])`);
    if (ready.length === 0) return { status: 'done', cards: 0, rows: 0 } as const;

    const told = await tx
      .select({
        jobCardId: workNotices.jobCardId,
        totalQty: workNotices.totalQty,
        clearedAt: workNotices.clearedAt,
      })
      .from(workNotices)
      .where(and(inArray(workNotices.jobCardId, ids), isNull(workNotices.deletedAt)))
      .orderBy(desc(workNotices.eventAt));
    const newest = new Map<string, ToldCard>();
    for (const t of told) {
      if (t.jobCardId && !newest.has(t.jobCardId)) {
        newest.set(t.jobCardId, { totalQty: t.totalQty, cleared: t.clearedAt !== null });
      }
    }
    const due = ready.filter((r) => jcIssueNoticeDue(r, newest.get(r.id)));
    if (due.length === 0) return { status: 'done', cards: 0, rows: 0 } as const;

    let backlog = false;
    if (opts.firstRun && told.length === 0) {
      const any = (await tx.execute(sql`SELECT EXISTS (SELECT 1 FROM public.work_notices
        WHERE company_id = ${companyId}::uuid AND kind = 'jc_issue_ready') AS y`)) as unknown as Array<{
        y: boolean;
      }>;
      backlog = !any[0]?.y;
    }
    const people = await storePeople(tx, companyId);
    if (people.length === 0) return { status: 'done', cards: due.length, rows: 0 } as const;
    const eventAt = new Date();
    const rows = due.flatMap((card) =>
      people.map((recipientId) => ({
        companyId,
        recipientId,
        kind: 'jc_issue_ready',
        jobCardId: card.id,
        qty: card.qty,
        totalQty: card.qty + card.issued,
        eventAt,
        pushStatus: backlog ? 'off' : 'pending',
      })),
    );
    for (let i = 0; i < rows.length; i += INSERT_CHUNK) {
      await tx
        .insert(workNotices)
        .values(rows.slice(i, i + INSERT_CHUNK))
        .onConflictDoNothing();
    }
    return { status: 'done', cards: due.length, rows: rows.length } as const;
  });
}

let running = false;
/** Companies this server has already checked once. */
const checked = new Set<string>();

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
        const res = await recordJcIssueNotices(rootDb, c.id, { firstRun: !checked.has(c.id) });
        if (res.status === 'skipped') continue;
        checked.add(c.id);
        if (res.rows > 0) {
          log.info({ companyId: c.id, ...res }, 'item-to-issue notices written');
          kickPushSender();
        }
      } catch (err) {
        log.error({ err, companyId: c.id }, 'item-to-issue notices failed');
      }
    }
  } catch (err) {
    log.error({ err }, 'item-to-issue notices: company list failed');
  } finally {
    running = false;
  }
}

let first: NodeJS.Timeout | null = null;
let tick: NodeJS.Timeout | null = null;

/** Start the 5-minute timer. server.ts only. */
export function startJcIssueNoticeJob(log: Logger = rootLogger): void {
  if (tick || first) return;
  if (env.NODE_ENV === 'test') return;
  if (!workNoticesOn()) {
    log.info(`item-to-issue notices off (${WORK_NOTICES_ENV}=false)`);
    return;
  }
  first = setTimeout(() => {
    first = null;
    void runAll(log);
    tick = setInterval(() => void runAll(log), INTERVAL_MS);
    tick.unref();
  }, FIRST_RUN_MS);
  first.unref();
  log.info({ everyMs: INTERVAL_MS }, 'item-to-issue notice timer started');
}

export function stopJcIssueNoticeJob(): void {
  if (first) clearTimeout(first);
  if (tick) clearInterval(tick);
  first = null;
  tick = null;
}
