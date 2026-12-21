// Day Log prints (ADR-341): an entry's files under its Working On text. Names
// and pictures sit in full-width rows of their own, because the paginator
// (sheet-print.ts) never splits a row and cuts one taller than a page. The
// pictures are loaded and shrunk BEFORE the sheet is built and passed in as
// data; one that cannot be loaded prints as its name, so a print never fails.

import type { DayLogFile, DayLogFileUrls } from '@innovic/shared';
import { DAY_LOG_FILE_URLS_MAX, isDayLogPicture } from '@innovic/shared';
import { esc } from '@/lib/print/doc-print';
import { GRID, td, tr } from './print-history-cells';

/** File id → small JPEG as a data URI. */
export type PrintPictures = ReadonlyMap<string, string>;
export const NO_PICTURES: PrintPictures = new Map();

const PER_ROW = 3;
/** The blank first cell, as wide as Sr No in both prints. */
const LEAD = 2;

export const FILES_STYLE = `
  .dlf-n{display:inline-block;margin-right:5mm}
  .dlf{display:grid;grid-template-columns:repeat(${PER_ROW},1fr);gap:0 3mm}
  .dlf-p{min-width:0;text-align:center;font-size:8pt}
  .dlf-b{height:42mm;display:flex;align-items:center;justify-content:center}
  .dlf-b img{display:block;max-width:100%;max-height:42mm}
`;

const nameText = (f: Pick<DayLogFile, 'fileName'>): string => `📎 ${esc(f.fileName)}`;
/** A picture printed by name only says why, so nobody takes it for a document. */
const namedText = (f: DayLogFile): string =>
  `${nameText(f)}${isDayLogPicture(f.fileName) ? ' (picture not loaded)' : ''}`;

function chunksOf<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** The rows under an entry; '' without files. `keepNext`: the last row moves
 *  with what follows it. */
export function fileRows(
  files: readonly DayLogFile[],
  pictures: PrintPictures,
  o: { carry: string; keepNext: boolean },
): string {
  const drawn = files.filter((f) => pictures.has(f.id));
  const named = files.filter((f) => !pictures.has(f.id));
  const rows = [
    ...(named.length
      ? [named.map((f) => `<span class="dlf-n">${namedText(f)}</span>`).join('')]
      : []),
    ...chunksOf(drawn, PER_ROW).map(
      (group) =>
        `<div class="dlf">${group
          .map(
            (f) =>
              `<div class="dlf-p"><div class="dlf-b"><img src="${esc(pictures.get(f.id) ?? '')}" alt=""></div>${nameText(f)}</div>`,
          )
          .join('')}</div>`,
    ),
  ];
  return rows
    .map((html, i) =>
      tr(td(LEAD, '') + td(GRID - LEAD, html), {
        carry: o.carry,
        keepNext: o.keepNext && i === rows.length - 1,
      }),
    )
    .join('');
}

// ── Loading the pictures ──

const MAX_W = 480;
const MAX_H = 640;
const AT_ONCE = 4;
const PICTURE_TIMEOUT_MS = 30_000;
/** All of a print's pictures together: what is not in by then prints as its name. */
const ALL_PICTURES_MS = 60_000;

/** Read one picture and shrink it to a small JPEG. */
async function smallJpeg(url: string, maxMs: number): Promise<string> {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(Math.min(maxMs, PICTURE_TIMEOUT_MS)),
  });
  if (!res.ok) throw new Error(`Picture not read (${res.status})`);
  const bmp = await createImageBitmap(await res.blob());
  try {
    const scale = Math.min(1, MAX_W / bmp.width, MAX_H / bmp.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No canvas');
    // JPEG has no see-through: a transparent PNG would come out black.
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    bmp.close();
  }
}

/** Every picture among `files`, ready to print. Never rejects: what cannot be
 *  read is left out and prints as its name. */
export async function loadPrintPictures(
  files: readonly DayLogFile[],
  readUrls: (ids: string[]) => Promise<DayLogFileUrls>,
  shrink: (url: string, maxMs: number) => Promise<string> = smallJpeg,
  now: () => number = Date.now,
): Promise<PrintPictures> {
  const out = new Map<string, string>();
  const end = now() + ALL_PICTURES_MS;
  const ids = files.filter((f) => isDayLogPicture(f.fileName)).map((f) => f.id);
  for (const chunk of chunksOf(ids, DAY_LOG_FILE_URLS_MAX)) {
    if (now() >= end) break;
    // Each chunk's links are read just before its pictures: they are short-lived.
    const links: DayLogFileUrls['files'] = await readUrls(chunk).then(
      (r) => [...r.files],
      () => [],
    );
    const worker = async (): Promise<void> => {
      for (let l = links.shift(); l; l = links.shift()) {
        const left = end - now();
        if (left <= 0) return;
        try {
          out.set(l.id, await shrink(l.url, left));
        } catch {
          // Its name prints instead.
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  }
  return out;
}
