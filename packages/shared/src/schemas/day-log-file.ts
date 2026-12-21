// Day Log — files on an entry's Working On (ADR-341, owner 2026-12-21).
//   - Optional. The entry's owner attaches files (or pastes a screenshot) in
//     the Working On box of a new row or of "Edit Working on".
//   - Everyone who may see the entry may open its files; nobody else. The files
//     sit in their own private bucket with no browser access: the server hands
//     out a one-time upload ticket and short-lived links to open.
//   - Files are saved WITH the entry (batch add / work edit), all or nothing.
//   - A removed file is hidden, never erased; only a Super Admin's History
//     still lists it. Adding / removing a file makes no Entry Rev.

import { z } from 'zod';
import {
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_MB,
  attachmentTypeAllowed,
  QC_REPORT_ACCEPT,
} from './attachment';

/** Private bucket (0277). */
export const DAY_LOG_FILE_BUCKET = 'day-log-files';
/** Live files one entry may hold. */
export const DAY_LOG_FILES_MAX = 10;
/** PDF, photo, Word or Excel. */
export const DAY_LOG_FILE_ACCEPT = QC_REPORT_ACCEPT;
export const DAY_LOG_FILES_MAX_TEXT = `An entry can hold ${DAY_LOG_FILES_MAX} files.`;
export const DAY_LOG_FILE_TYPE_TEXT = 'Attach a PDF, photo, Word or Excel file.';
/** Most ids one GET /day-logs/files/urls may ask for. */
export const DAY_LOG_FILE_URLS_MAX = 50;

const fileName = z
  .string()
  .trim()
  .min(1)
  .max(255)
  .refine((n) => attachmentTypeAllowed(n, DAY_LOG_FILE_ACCEPT), DAY_LOG_FILE_TYPE_TEXT);
const fileSize = z
  .number()
  .int()
  .positive('The file is empty.')
  .max(ATTACHMENT_MAX_BYTES, `The limit is ${ATTACHMENT_MAX_MB} MB a file.`);

/** A photo the browser can draw (print, preview). HEIC cannot be drawn. */
export const isDayLogPicture = (name: string): boolean => /\.(png|jpe?g|gif|webp|bmp)$/i.test(name);

/** POST /day-logs/files/upload-ticket — before the bytes are sent. */
export const dayLogUploadTicketInputSchema = z.object({ fileName, fileSize });
export type DayLogUploadTicketInput = z.infer<typeof dayLogUploadTicketInputSchema>;

/** Used with supabase.storage.from(DAY_LOG_FILE_BUCKET).uploadToSignedUrl(storagePath, token, file). */
export const dayLogUploadTicketSchema = z.object({ storagePath: z.string(), token: z.string() });
export type DayLogUploadTicket = z.infer<typeof dayLogUploadTicketSchema>;

/** An uploaded file, sent with the entry's save. */
export const dayLogFileInputSchema = z.object({
  /** From the upload ticket. */
  storagePath: z.string().min(1).max(500),
  fileName,
  fileSize,
  fileType: z.string().trim().max(200).nullish(),
});
export type DayLogFileInput = z.infer<typeof dayLogFileInputSchema>;

/** New files of one row / one edit. */
export const dayLogFilesInputSchema = z
  .array(dayLogFileInputSchema)
  .max(DAY_LOG_FILES_MAX, DAY_LOG_FILES_MAX_TEXT);

/** A saved file as every reader of the entry gets it — never its storage path. */
export const dayLogFileSchema = z.object({
  id: z.string().uuid(),
  fileName: z.string(),
  fileSize: z.number().int(),
  fileType: z.string().nullable(),
  addedAt: z.string(),
});
export type DayLogFile = z.infer<typeof dayLogFileSchema>;

/** History only (Super Admin): a file taken off the entry. */
export const dayLogRemovedFileSchema = dayLogFileSchema.extend({ removedAt: z.string() });
export type DayLogRemovedFile = z.infer<typeof dayLogRemovedFileSchema>;

/** GET /day-logs/files/:id/url?mode= — view = shown in the browser, download = saved. */
export const dayLogFileUrlQuerySchema = z.object({
  mode: z.enum(['view', 'download']).default('view'),
});
export type DayLogFileUrlQuery = z.infer<typeof dayLogFileUrlQuerySchema>;
export const dayLogFileUrlSchema = z.object({
  url: z.string(),
  fileName: z.string(),
  fileType: z.string().nullable(),
});
export type DayLogFileUrl = z.infer<typeof dayLogFileUrlSchema>;

/** GET /day-logs/files/urls?ids=a,b — view links for the print's pictures. */
export const dayLogFileUrlsQuerySchema = z.object({
  ids: z
    .string()
    .transform((s) => [...new Set(s.split(',').filter(Boolean))])
    .pipe(z.array(z.string().uuid()).min(1).max(DAY_LOG_FILE_URLS_MAX)),
});
export type DayLogFileUrlsQuery = z.infer<typeof dayLogFileUrlsQuerySchema>;
/** A file the caller may not see, or no longer stored, is simply left out. */
export const dayLogFileUrlsSchema = z.object({
  files: z.array(z.object({ id: z.string().uuid(), url: z.string() })),
});
export type DayLogFileUrls = z.infer<typeof dayLogFileUrlsSchema>;
