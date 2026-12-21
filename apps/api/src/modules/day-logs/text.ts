// Day Log — Working On edited DIRECTLY by the entry's owner (ADR-255, owner
// 2026-10-29). No approval: the text changes at once, and every changed save
// adds an Entry Rev (daily_report_line_revisions — the whole line after the
// save; ADR-256: one history for every field, entry-write.ts revisionAfter).
// The owner is never told revisions exist, and
// NOTHING about this edit is written to activity_log (readable by every user).
// ADR-341: the same save may add / take off files (files.ts). A save that
// changes files only adds NO Entry Rev, but still moves the line's updated_at
// (§20.4) and the day header (live screens refresh).
// Also here: the owner marking an entry's replies seen.
//
// §20: the day header lock (lockEntryDay) serialises every write on the day,
// so "next Entry Rev number" is read and written under it in ONE statement;
// the unique (line_id, entry_rev_no) index is the backstop. The text UPDATE is
// conditional on the updatedAt the screen loaded (§20.4).

import {
  DAY_LOG_ENTRY_REF,
  DAY_LOG_FILES_MAX,
  DAY_LOG_FILES_MAX_TEXT,
  type DayLogDetail,
  type UpdateDayLogWorkInput,
} from '@innovic/shared';
import { sql } from 'drizzle-orm';
import type { AuthContext } from '../../db/with-user-context';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { assertCanWrite, resolveAccess, viewerOf } from './access';
import { REV_COLS, returning, revisionAfter, writeLines } from './entry-write';
import {
  type FileOwner,
  checkNewFiles,
  filesChanged,
  insertFiles,
  readUploads,
  removeFiles,
} from './files';
import { dayTx, lockEntryDay, requireHeader } from './lock';
import { type DayLogClock, istClock } from './rules';
import { readSnapshot } from './snapshot';
import { guardOwnerWrite, ownerDetailAfter, requireCompany, staleEntryError } from './writes';

/** PATCH /day-logs/entries/:id/work — the owner's direct Working On edit. */
export async function updateWork(
  entryId: string,
  input: UpdateDayLogWorkInput,
  user: AuthContext,
  clock: DayLogClock = istClock(), // tests only — routes never pass it
): Promise<DayLogDetail> {
  const companyId = requireCompany(user);
  return dayTx(async (tx) => {
    // The day lock (§20.3) — owner only: someone else's entry → not found.
    const locked = await lockEntryDay(tx, user, companyId, entryId);
    const eff = await resolveAccess(user, locked.access);
    assertCanWrite(eff);
    const h = requireHeader(locked);
    const snap = await readSnapshot(
      { companyId, viewerId: null, targetId: user.id, date: h.date, replies: true },
      tx,
    );
    guardOwnerWrite(h.date, clock.today);
    const self = snap.lines.find((l) => l.id === entryId);
    if (!self || !self.fromTime) throw new NotFoundError('Entry not found');
    // Old Break / Others (leave) rows keep their text.
    if (self.kind !== 'work') throw new ValidationError('This row cannot be edited');
    if (new Date(self.updatedAt).getTime() !== new Date(input.updatedAt).getTime()) {
      throw staleEntryError(self.updatedAt);
    }
    const text = input.description.trim();
    if (!text) throw new ValidationError('Write what you worked on');
    const textChanged = text !== self.description;
    const who: FileOwner = { companyId, userId: user.id };
    const live = self.files ?? [];
    const toAdd = input.addFiles ?? [];
    const toRemove = [...new Set(input.removeFileIds ?? [])];
    if (!textChanged && toAdd.length === 0 && toRemove.length === 0) {
      throw new ValidationError('Nothing changed');
    }
    if (toRemove.some((id) => !live.some((f) => f.id === id))) throw filesChanged();
    const newFiles = checkNewFiles(toAdd, await readUploads(tx, toAdd), who, new Set());
    if (live.length - toRemove.length + newFiles.length > DAY_LOG_FILES_MAX) {
      throw new ValidationError(DAY_LOG_FILES_MAX_TEXT);
    }
    // §20.4 — only over what was loaded. A waiting Start / Stop / SO edit
    // keeps carrying the live text (approval never copies it — ADR-255).
    const [w] = await writeLines(
      tx,
      h,
      user,
      sql`
      UPDATE public.daily_report_lines
      SET description = ${text},
          pending_description = CASE WHEN pending_at IS NULL THEN pending_description ELSE ${text} END,
          updated_at = now(), updated_by = ${user.id}::uuid
      WHERE id = ${entryId}::uuid AND deleted_at IS NULL
        AND date_trunc('milliseconds', updated_at) = date_trunc('milliseconds', ${input.updatedAt}::timestamptz)
      RETURNING ${returning(h)}, ${REV_COLS}`,
      // ADR-341 — files alone are not an Entry Rev.
      textChanged
        ? revisionAfter(user.id, {
            description: self.description,
            fromTime: self.fromTime,
            toTime: self.toTime,
            order: self.order,
          })
        : undefined,
    );
    if (!w) throw new ConflictError('This entry was changed — reload and redo your change');
    await removeFiles(tx, who, entryId, toRemove);
    const added = await insertFiles(tx, who, [{ lineId: entryId, files: newFiles }]);
    const files = [...live.filter((f) => !toRemove.includes(f.id)), ...(added.get(entryId) ?? [])];
    // No activity_log row (ADR-255).
    const lines = snap.lines.map((l) =>
      l.id === entryId
        ? {
            ...l,
            description: text,
            files,
            updatedAt: w.updatedAt,
            pending: l.pending ? { ...l.pending, description: text } : null,
          }
        : l,
    );
    return ownerDetailAfter(snap, h, lines, viewerOf(user, eff), clock);
  });
}

/**
 * POST /day-logs/entries/:id/replies/seen — the owner opened the entry: every
 * reply not yet seen gets seen_at = now, ONE conditional statement (a reply
 * already seen is left alone, so a second call changes nothing). The day
 * header is bumped only when something changed, so the other screens
 * (the Super Admin's, the 🔔) refresh. The task's dot clears in the same
 * statement: one fact (ADR-274).
 */
export async function markRepliesSeen(
  entryId: string,
  user: AuthContext,
): Promise<{ seen: number }> {
  const companyId = requireCompany(user);
  return dayTx(async (tx) => {
    // Owner only: the lock finds the line only on the caller's own day.
    const locked = await lockEntryDay(tx, user, companyId, entryId);
    await resolveAccess(user, locked.access);
    const h = requireHeader(locked);
    const [r] = (await tx.execute(sql`
      WITH s AS (
        UPDATE public.daily_report_line_replies
        SET seen_at = now()
        WHERE line_id = ${entryId}::uuid AND company_id = ${companyId}::uuid
          AND seen_at IS NULL AND deleted_at IS NULL
        RETURNING 1),
      t AS (
        UPDATE public.daily_reports SET updated_at = now(), updated_by = ${user.id}::uuid
        WHERE id = ${h.id}::uuid AND EXISTS (SELECT 1 FROM s)
        RETURNING 1),
      v AS (
        UPDATE public.tasks SET viewed_at = now()
        WHERE company_id = ${companyId}::uuid AND assigned_to = ${user.id}::uuid
          AND linked_ref_type = ${DAY_LOG_ENTRY_REF} AND linked_ref_id = ${entryId}
          AND deleted_at IS NULL AND status IN ('todo', 'in_progress')
          AND EXISTS (SELECT 1 FROM s)
        RETURNING 1)
      SELECT (SELECT count(*) FROM s)::int AS seen, (SELECT count(*) FROM t)::int AS touched
    `)) as unknown as Array<{ seen: number }>;
    return { seen: Number(r?.seen ?? 0) };
  });
}
