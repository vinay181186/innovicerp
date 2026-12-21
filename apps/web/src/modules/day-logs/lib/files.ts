// Day Log files (ADR-341): the files picked or pasted in a Working On box before
// Save. The checks are the shared contract's; the bytes go up on Save, and each
// file keeps the path it got, so a retry sends the same body and uploads nothing
// twice (the save key needs an identical body).

import type { DayLogFile, DayLogFileInput } from '@innovic/shared';
import {
  attachmentSizeError,
  attachmentTypeAllowed,
  DAY_LOG_FILE_ACCEPT,
  DAY_LOG_FILE_TYPE_TEXT,
  DAY_LOG_FILES_MAX,
  DAY_LOG_FILES_MAX_TEXT,
} from '@innovic/shared';
import { errText, istStamp } from './format';

/** A file on a new row / edit, not saved yet. */
export interface PickedFile {
  key: number;
  file: File;
  /** Set once its bytes are up. */
  storagePath: string | null;
}

let nextKey = 1;

/** Why this one file is refused, else null. */
function fileError(f: File): string | null {
  if (!attachmentTypeAllowed(f.name, DAY_LOG_FILE_ACCEPT)) {
    return `${f.name}: ${DAY_LOG_FILE_TYPE_TEXT}`;
  }
  if (f.size === 0) return `${f.name}: The file is empty.`;
  if (f.name.length > 255) return `${f.name}: The file name is too long.`;
  return attachmentSizeError(f);
}

/** Add files to the ones already picked. Every file left out is named in
 *  `errors`. `savedCount`: files the entry already holds and keeps. */
export function addPicked(
  picked: readonly PickedFile[],
  savedCount: number,
  incoming: readonly File[],
): { picked: PickedFile[]; errors: string[] } {
  const next = [...picked];
  const errors: string[] = [];
  for (const file of incoming) {
    const bad = fileError(file);
    if (bad) errors.push(bad);
    else if (savedCount + next.length >= DAY_LOG_FILES_MAX) {
      errors.push(`${file.name}: ${DAY_LOG_FILES_MAX_TEXT}`);
    } else next.push({ key: nextKey++, file, storagePath: null });
  }
  return { picked: next, errors };
}

const IMAGE_EXT: Record<string, string> = { jpeg: 'jpg', 'svg+xml': 'svg' };

/** "Screenshot 21-12-2026 02-35 PM.png"; " (2)" when the name is taken. */
function screenshotName(type: string, taken: ReadonlySet<string>, now: Date): string {
  const at = istStamp(now.toISOString());
  const stem = `Screenshot ${at.date} ${at.time.replace(':', '-')}`;
  const sub = type.slice('image/'.length);
  const ext = IMAGE_EXT[sub] ?? sub;
  let name = `${stem}.${ext}`;
  for (let n = 2; taken.has(name); n += 1) name = `${stem} (${n}).${ext}`;
  return name;
}

/** The pictures of a Ctrl+V, named; none when the clipboard holds any text
 *  (Excel cells carry text AND a picture: the text wins). */
export function pastedPictures(
  data: Pick<DataTransfer, 'getData' | 'files'>,
  takenNames: readonly string[],
  now: Date = new Date(),
): File[] {
  if (data.getData('text/plain') !== '') return [];
  const taken = new Set(takenNames);
  return Array.from(data.files)
    .filter((f) => f.type.startsWith('image/'))
    .map((f) => {
      const name = screenshotName(f.type, taken, now);
      taken.add(name);
      return new File([f], name, { type: f.type });
    });
}

export const UPLOAD_STOPPED = 'Upload stopped.';

/** Longest wait for one upload: a minute, plus the file at a slow 50 KB a second. */
export const uploadLimitMs = (bytes: number): number => 60_000 + (bytes / 50_000) * 1000;

/** `work`, given up when `signal` stops it or after `ms`: the storage library has
 *  no limit of its own, and a stalled line would leave Save on "Saving…". */
export function stoppable<T>(work: Promise<T>, signal: AbortSignal, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(new Error(UPLOAD_STOPPED));
    if (signal.aborted) return stop();
    const timer = setTimeout(
      () => reject(new Error('It took too long. Check the network and try again.')),
      ms,
    );
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    });
  });
}

/** Send the bytes of every file not up yet, one by one, and answer the save's
 *  file list. `onUploaded` keeps each path at once, so a later failure loses
 *  none. A failure names its file. */
export async function uploadPicked(
  picked: readonly PickedFile[],
  send: (file: File) => Promise<string>,
  onUploaded: (key: number, storagePath: string) => void,
): Promise<DayLogFileInput[]> {
  const out: DayLogFileInput[] = [];
  for (const p of picked) {
    let storagePath = p.storagePath;
    if (storagePath === null) {
      try {
        storagePath = await send(p.file);
      } catch (e) {
        throw new Error(`Could not upload ${p.file.name}. Nothing saved. ${errText(e)}`);
      }
      onUploaded(p.key, storagePath);
    }
    out.push({
      storagePath,
      fileName: p.file.name,
      fileSize: p.file.size,
      fileType: p.file.type || null,
    });
  }
  return out;
}

/** `picked` with one file's uploaded path filled in. */
export function withPath(
  picked: readonly PickedFile[],
  key: number,
  storagePath: string,
): PickedFile[] {
  return picked.map((p) => (p.key === key ? { ...p, storagePath } : p));
}

export const filesCountText = (n: number): string => `${n} file${n === 1 ? '' : 's'}`;

/** The page an Excel file name links to (signed-in, permission checked). */
export const dayLogFileHref = (f: Pick<DayLogFile, 'id'>): string =>
  `${window.location.origin}/day-log-file/${f.id}`;
