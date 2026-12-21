// Day Log — ONE SHEET (owner 2026-10-27): several new rows saved together,
// all or nothing. Each row carries its own Start and Stop (any Start the
// user sets — no chaining). Under ONE day lock (openDayLocked, lock.ts) in
// ONE transaction (§20.3) every row passes the same check as a single add,
// judged against the day's saved rows PLUS the batch rows before it (so two
// rows of one batch cannot overlap either). The first failing row refuses
// the lot with "Row N: …". A resent batch is the Idempotency-Key plugin's
// (ADR-172). One snapshot, one multi-row INSERT — six round trips whatever
// the row count. Rows with files (ADR-341) add two: read the uploads, insert
// their rows (files.ts).

import {
  type AddDayLogEntriesInput,
  type DayLogDetail,
  type DayLogFileInput,
} from '@innovic/shared';
import type { AuthContext } from '../../db/with-user-context';
import { AppError, ValidationError } from '../../lib/errors';
import { closeDayLogDateTask } from '../tasks/day-log-task';
import { assertCanWrite, resolveAccess, viewerOf } from './access';
import { type DayLine, halfLeaveOf } from './day';
import {
  type Row,
  insertSql,
  label,
  lineOf,
  log,
  nextLineNo,
  ordersOf,
  prepare,
  revisionAfter,
  writeLines,
} from './entry-write';
import { type FileOwner, checkNewFiles, insertFiles, readUploads } from './files';
import { dayTx, openDayLocked } from './lock';
import { type DayLogClock, dmy, istClock } from './rules';
import { readSnapshot } from './snapshot';
import { guardNotLeave, guardOwnerWrite, ownerDetailAfter, requireCompany } from './writes';

/** A validated batch row as a line, so the rows after it are judged against it. */
const asLine = (r: Row, i: number, reportId: string): DayLine => ({
  id: `batch-row-${i}`,
  reportId,
  kind: 'work',
  fromTime: r.fromTime,
  toTime: r.toTime,
  description: r.description,
  remarks: null,
  order: null,
  late: false,
  updatedAt: '',
  loggedAt: '',
  pending: null,
  rejectReason: null,
});

/** "Row N: <reason>" — always a 400, whatever the single-add check threw. */
function rowError(n: number, e: unknown): never {
  if (e instanceof AppError) throw new ValidationError(`Row ${n}: ${e.message}`);
  throw e;
}

export async function addEntries(
  input: AddDayLogEntriesInput,
  user: AuthContext,
  clock: DayLogClock = istClock(), // tests only — routes never pass it
): Promise<DayLogDetail> {
  const companyId = requireCompany(user);
  return dayTx(async (tx) => {
    // The day lock (§20.3): every write on this day queues here.
    const locked = await openDayLocked(tx, user, companyId, input.date);
    const eff = await resolveAccess(user, locked.access);
    assertCanWrite(eff);
    if (input.date > clock.today) throw new ValidationError(`${dmy(input.date)} has not come yet`);
    const h = locked.header;
    const snap = await readSnapshot(
      {
        companyId,
        viewerId: null,
        targetId: user.id,
        date: h.date,
        replies: true,
        orders: ordersOf(input.rows),
      },
      tx,
    );
    guardOwnerWrite(h.date, clock.today);
    guardNotLeave(h);
    const lines = snap.lines;
    const leave = halfLeaveOf(h);
    const who: FileOwner = { companyId, userId: user.id };
    const uploads = await readUploads(
      tx,
      input.rows.flatMap((r) => r.files ?? []),
    );
    const seen = new Set<string>();
    const rowFiles: DayLogFileInput[][] = [];
    const rows: Row[] = [];
    for (const [i, row] of input.rows.entries()) {
      const before = [...lines, ...rows.map((r, j) => asLine(r, j, h.id))];
      try {
        rows.push(prepare(h.date, before, row, null, clock, snap, leave));
        rowFiles.push(checkNewFiles(row.files ?? [], uploads, who, seen));
      } catch (e) {
        rowError(i + 1, e);
      }
    }
    const written = await writeLines(
      tx,
      h,
      user,
      insertSql(companyId, h, user, rows, nextLineNo(lines)),
      revisionAfter(user.id), // ADR-255/256 — every row's Entry Rev 0, same statement
    );
    // RETURNING is ordered by line_no, the order the rows were given.
    const files = await insertFiles(
      tx,
      who,
      written.map((w, i) => ({ lineId: w.id, files: rowFiles[i]! })),
    );
    const names = rows.map((r) => `${label(r)}${r.orderCode ? ` (${r.orderCode})` : ''}`);
    await log(tx, companyId, user, h, 'CREATE', `added ${rows.length} rows: ${names.join('; ')}`);
    // Pending Entries: same transaction, still under the day lock.
    await closeDayLogDateTask(tx, { companyId, dailyReportId: h.id, date: h.date }, user);
    const added = rows.map((r, i) => lineOf(r, written[i]!, h.id, files.get(written[i]!.id)));
    return ownerDetailAfter(snap, h, [...lines, ...added], viewerOf(user, eff), clock);
  });
}
