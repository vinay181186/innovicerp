// Day Log — files on an entry's Working On (ADR-341, owner 2026-12-21).
//   ticket  POST /day-logs/files/upload-ticket — a one-time upload link into the
//           private bucket; the server picks the path <company>/<user>/<uuid>-<name>.
//   save    readUploads → checkNewFiles → insertFiles / removeFiles, called by the
//           entry's own save (sheet.ts, text.ts) inside its transaction and under
//           its day lock (§20.3), so an entry and its files are saved together or
//           not at all. No file = none of these statements runs.
//   open    GET /day-logs/files/:id/url and /files/urls — short-lived links, only
//           for a person who may see that entry (canSeeUser).
// The storage path never leaves the API except in the ticket, and no file name is
// written to activity_log (readable by every user, ADR-255).

import {
  DAY_LOG_FILES_MAX,
  DAY_LOG_FILES_MAX_TEXT,
  DAY_LOG_FILE_BUCKET,
  type DayLogFile,
  type DayLogFileInput,
  type DayLogFileUrl,
  type DayLogFileUrlQuery,
  type DayLogFileUrls,
  type DayLogFileUrlsQuery,
  type DayLogUploadTicket,
  type DayLogUploadTicketInput,
} from '@innovic/shared';
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { db } from '../../db/client';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { AppError, ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { supabaseAdmin } from '../../lib/supabase-admin';
import {
  type DayUser,
  accessJson,
  assertCanWrite,
  canSeeUser,
  dayUserJson,
  matesJson,
  resolveAccess,
  viewerOf,
} from './access';
import { ENTRY_FILE_FIELDS } from './day';
import { requireCompany } from './writes';

const VIEW_SECONDS = 600;
const DOWNLOAD_SECONDS = 120;

const bucket = () => supabaseAdmin.storage.from(DAY_LOG_FILE_BUCKET);

const storeError = (): AppError =>
  new AppError(502, 'storage_error', 'The file store did not answer. Try again.');

/** The store answered that it holds no such file — not that it is down. (It says
 *  so with HTTP 400 and its own code 404, or with a plain 404.) */
export const isGone = (e: {
  status?: number | undefined;
  statusCode?: string | undefined;
}): boolean => e.status === 404 || e.statusCode === '404';

/** Who is saving. */
export interface FileOwner {
  companyId: string;
  userId: string;
}

/** The folder a person's uploads go to, and the only one their saves may name. */
const folderOf = (who: FileOwner): string => `${who.companyId}/${who.userId}/`;

/** The file name as a storage key allows it: plain letters, never "..", the
 *  extension kept. The real name is stored on the row. */
export function safeName(fileName: string): string {
  const safe = fileName.replace(/[^\w.-]+/g, '_');
  const dot = safe.lastIndexOf('.');
  const cut =
    dot < 0 ? safe.slice(0, 100) : `${safe.slice(0, Math.min(dot, 100))}${safe.slice(dot)}`;
  // Last, because the cut itself can end on a dot and put ".." back.
  return cut.replace(/\.{2,}/g, '.');
}

/** POST /day-logs/files/upload-ticket */
export async function uploadTicket(
  input: DayLogUploadTicketInput,
  user: AuthContext,
): Promise<DayLogUploadTicket> {
  const companyId = requireCompany(user);
  const [r] = (await db.execute(
    sql`SELECT ${accessJson(user.id, companyId)} AS access`,
  )) as unknown as Array<{ access: unknown }>;
  assertCanWrite(await resolveAccess(user, r?.access));
  const folder = folderOf({ companyId, userId: user.id });
  const storagePath = `${folder}${randomUUID()}-${safeName(input.fileName)}`;
  const { data, error } = await bucket().createSignedUploadUrl(storagePath);
  if (error || !data) throw storeError();
  return { storagePath, token: data.token };
}

// ── Saved with the entry ────────────────────────────────────────────────────

interface Upload {
  /** Bytes really stored; null when the store did not say. */
  size: number | null;
  /** Already on an entry (removed ones too). */
  used: boolean;
}

/** What is stored under the paths `files` name — ONE statement; none without files. */
export async function readUploads(
  tx: DbTransaction,
  files: readonly DayLogFileInput[],
): Promise<Map<string, Upload>> {
  if (files.length === 0) return new Map();
  const paths = sql.param([...new Set(files.map((f) => f.storagePath))]);
  const rows = (await tx.execute(sql`
    SELECT o.name AS path, (o.metadata->>'size')::bigint AS size,
      EXISTS (SELECT 1 FROM public.daily_report_line_files f WHERE f.storage_path = o.name) AS used
    FROM storage.objects o
    WHERE o.bucket_id = ${DAY_LOG_FILE_BUCKET} AND o.name = ANY(${paths}::text[])
  `)) as unknown as Array<{ path: string; size: string | number | null; used: boolean }>;
  return new Map(
    rows.map((r) => [r.path, { size: r.size === null ? null : Number(r.size), used: r.used }]),
  );
}

/**
 * The new files of one entry, refused unless each is the caller's own finished
 * upload and on no entry yet. `seen` = the paths of this save so far (one upload
 * cannot go on two rows of a batch). Returns them with the size really stored.
 */
export function checkNewFiles(
  files: readonly DayLogFileInput[],
  uploads: ReadonlyMap<string, Upload>,
  who: FileOwner,
  seen: Set<string>,
): DayLogFileInput[] {
  if (files.length > DAY_LOG_FILES_MAX) throw new ValidationError(DAY_LOG_FILES_MAX_TEXT);
  const folder = folderOf(who);
  return files.map((f) => {
    const p = f.storagePath;
    if (!p.startsWith(folder) || p.includes('..') || p.slice(folder.length).includes('/')) {
      throw new ValidationError(`${f.fileName} cannot be used — attach it again`);
    }
    const up = uploads.get(p);
    if (!up) throw new ValidationError(`${f.fileName} was not uploaded — attach it again`);
    if (up.used || seen.has(p)) {
      throw new ValidationError(`${f.fileName} is already on an entry — attach it again`);
    }
    if (up.size === 0) throw new ValidationError(`${f.fileName} is empty`);
    seen.add(p);
    return { ...f, fileSize: up.size ?? f.fileSize };
  });
}

/**
 * Put checked files on their entries — ONE statement; none without files. Returns
 * each entry's new files in the order given (created_at steps by a microsecond, so
 * every read keeps that order). The unique storage_path is the backstop for two
 * saves naming the same upload at once.
 */
export async function insertFiles(
  tx: DbTransaction,
  who: FileOwner,
  entries: ReadonlyArray<{ lineId: string; files: readonly DayLogFileInput[] }>,
): Promise<Map<string, DayLogFile[]>> {
  const by = new Map<string, DayLogFile[]>();
  const all = entries.flatMap((e) => e.files.map((f) => ({ lineId: e.lineId, f })));
  if (all.length === 0) return by;
  const values = all.map(
    ({ lineId, f }, i) => sql`(${who.companyId}::uuid, ${lineId}::uuid, ${f.storagePath},
      ${f.fileName}, ${f.fileSize}::int, ${f.fileType || null}::text,
      now() + ${i}::int * interval '1 microsecond', ${who.userId}::uuid, ${who.userId}::uuid)`,
  );
  const rows = (await tx.execute(sql`
    WITH f AS (
      INSERT INTO public.daily_report_line_files
        (company_id, line_id, storage_path, file_name, file_size, file_type, created_at,
         created_by, updated_by)
      VALUES ${sql.join(values, sql`, `)}
      ON CONFLICT (storage_path) DO NOTHING
      RETURNING *)
    SELECT f.line_id::text AS line_id, json_build_object(${ENTRY_FILE_FIELDS}) AS file
    FROM f ORDER BY f.created_at, f.id
  `)) as unknown as Array<{ line_id: string; file: DayLogFile }>;
  if (rows.length !== all.length) {
    throw new ValidationError('A file is already on an entry — attach it again');
  }
  for (const r of rows) by.set(r.line_id, [...(by.get(r.line_id) ?? []), r.file]);
  return by;
}

export const filesChanged = (): ConflictError =>
  new ConflictError('The files on this entry changed — reload and redo your change');

/** Take files off an entry (hidden; the stored object is kept) — ONE statement;
 *  none without ids. `ids` were judged live on this entry under the day lock. */
export async function removeFiles(
  tx: DbTransaction,
  who: FileOwner,
  lineId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  const rows = (await tx.execute(sql`
    UPDATE public.daily_report_line_files
    SET deleted_at = now(), deleted_by = ${who.userId}::uuid,
        updated_at = now(), updated_by = ${who.userId}::uuid
    WHERE id = ANY(${sql.param([...ids])}::uuid[]) AND line_id = ${lineId}::uuid
      AND company_id = ${who.companyId}::uuid AND deleted_at IS NULL
    RETURNING id
  `)) as unknown as unknown[];
  if (rows.length !== ids.length) throw filesChanged();
}

// ── Opening a file ──────────────────────────────────────────────────────────

interface StoredFile {
  id: string;
  path: string;
  fileName: string;
  fileType: string | null;
  removed: boolean;
  /** Whose Day Log it is on; null = that person is gone. */
  person: DayUser | null;
}

/** The files of `ids` the caller may open, in the order asked — ONE statement
 *  (access, mates, file → entry → day → person). Another company's file, one on a
 *  deleted entry or of a person the caller may not see is simply not there; a file
 *  taken off its entry opens for a Super Admin only. */
async function visibleFiles(ids: readonly string[], user: AuthContext): Promise<StoredFile[]> {
  const companyId = requireCompany(user);
  const [r] = (await db.execute(sql`
    SELECT ${accessJson(user.id, companyId)} AS access, ${matesJson(user.id, companyId)} AS mates,
      (SELECT COALESCE(json_agg(json_build_object(
                'id', f.id::text, 'path', f.storage_path, 'fileName', f.file_name,
                'fileType', f.file_type, 'removed', f.deleted_at IS NOT NULL,
                'person', ${dayUserJson(companyId, sql`dr.user_id`)})), '[]'::json)
       FROM public.daily_report_line_files f
       JOIN public.daily_report_lines l
         ON l.id = f.line_id AND l.company_id = f.company_id AND l.deleted_at IS NULL
       JOIN public.daily_reports dr ON dr.id = l.daily_report_id AND dr.deleted_at IS NULL
       WHERE f.company_id = ${companyId}::uuid AND f.id = ANY(${sql.param([...ids])}::uuid[])
      ) AS files
  `)) as unknown as Array<{ access: unknown; mates: unknown; files: StoredFile[] }>;
  const v = viewerOf(user, await resolveAccess(user, r?.access), r?.mates);
  const by = new Map((r?.files ?? []).map((f) => [f.id, f]));
  return ids.flatMap((id) => {
    const f = by.get(id);
    return f?.person && canSeeUser(v, f.person) && (!f.removed || v.isSuper) ? [f] : [];
  });
}

/** GET /day-logs/files/:id/url */
export async function fileUrl(
  id: string,
  query: DayLogFileUrlQuery,
  user: AuthContext,
): Promise<DayLogFileUrl> {
  const [f] = await visibleFiles([id], user);
  if (!f) throw new NotFoundError('File not found');
  const download = query.mode === 'download';
  const { data, error } = await bucket().createSignedUrl(
    f.path,
    download ? DOWNLOAD_SECONDS : VIEW_SECONDS,
  );
  if (error && isGone(error)) throw new NotFoundError('This file is no longer stored');
  if (error || !data?.signedUrl) throw storeError();
  // The storage library encodes a download name twice ("a & b" would be saved as
  // "a%20%26%20b"), so the name is added here; the link's token does not cover it.
  const url = download
    ? `${data.signedUrl}&download=${encodeURIComponent(f.fileName)}`
    : data.signedUrl;
  return { url, fileName: f.fileName, fileType: f.fileType };
}

/** GET /day-logs/files/urls — view links; what the caller may not open, or is no
 *  longer stored, is left out. */
export async function fileUrls(
  query: DayLogFileUrlsQuery,
  user: AuthContext,
): Promise<DayLogFileUrls> {
  const files = await visibleFiles(query.ids, user);
  if (files.length === 0) return { files: [] };
  const { data, error } = await bucket().createSignedUrls(
    files.map((f) => f.path),
    VIEW_SECONDS,
  );
  if (error || !data) throw storeError();
  const urlOf = new Map(data.map((d) => [d.path, d.signedUrl]));
  return {
    files: files.flatMap((f) => {
      const url = urlOf.get(f.path);
      return url ? [{ id: f.id, url }] : [];
    }),
  };
}
