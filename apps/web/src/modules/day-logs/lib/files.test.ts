// Day Log files (ADR-341): picking, pasting, uploading, and a row holding only a file.

import { DAY_LOG_FILE_TYPE_TEXT, DAY_LOG_FILES_MAX, DAY_LOG_FILES_MAX_TEXT } from '@innovic/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  addPicked,
  pastedPictures,
  type PickedFile,
  stoppable,
  UPLOAD_STOPPED,
  uploadPicked,
  withPath,
} from './files';
import { blankDraft, checkDrafts, isFilled, toSheetRow } from './sheet';

const NOW = new Date('2026-12-21T09:05:00Z'); // 02:35 PM IST
const file = (name: string, type = 'application/pdf'): File => new File(['x'], name, { type });
const clipboard = (text: string, files: File[]) => ({
  getData: () => text,
  files: files as unknown as FileList,
});
const png = (): File => file('image.png', 'image/png');

describe('Ctrl+V in Working On', () => {
  it('leaves an Excel cell alone: it carries text and a picture', () => {
    expect(pastedPictures(clipboard('120\t45', [png()]), [], NOW)).toEqual([]);
  });

  it('leaves plain text and a copied document alone', () => {
    expect(pastedPictures(clipboard('hello', []), [], NOW)).toEqual([]);
    expect(pastedPictures(clipboard('', [file('a.pdf')]), [], NOW)).toEqual([]);
  });

  it('names a screenshot by date and time, the next in that minute (2)', () => {
    const [first] = pastedPictures(clipboard('', [png()]), [], NOW);
    expect(first?.name).toBe('Screenshot 21-12-2026 02-35 PM.png');
    expect(first?.type).toBe('image/png');
    const [second] = pastedPictures(clipboard('', [png()]), [first!.name], NOW);
    expect(second?.name).toBe('Screenshot 21-12-2026 02-35 PM (2).png');
  });
});

describe('Attach file', () => {
  it('adds the good files and names each refused one', () => {
    const big = file('big.pdf');
    Object.defineProperty(big, 'size', { value: 51 * 1024 * 1024 });
    const r = addPicked([], 0, [file('a.pdf'), file('b.exe'), big, new File([], 'empty.pdf')]);
    expect(r.picked.map((p) => p.file.name)).toEqual(['a.pdf']);
    expect(r.errors).toHaveLength(3);
    expect(r.errors[0]).toBe(`b.exe: ${DAY_LOG_FILE_TYPE_TEXT}`);
    expect(r.errors[1]).toContain('The limit is 50 MB');
    expect(r.errors[2]).toContain('empty.pdf');
  });

  it('counts the files the entry already holds', () => {
    const r = addPicked([], DAY_LOG_FILES_MAX - 1, [file('a.pdf'), file('b.pdf')]);
    expect(r.picked).toHaveLength(1);
    expect(r.errors).toEqual([`b.pdf: ${DAY_LOG_FILES_MAX_TEXT}`]);
  });
});

describe('Uploading on Save', () => {
  it('a retry sends the same list and uploads only what is missing', async () => {
    let picked: PickedFile[] = addPicked([], 0, [file('a.pdf'), file('b.pdf')]).picked;
    const keep = (key: number, path: string): void => {
      picked = withPath(picked, key, path);
    };
    const failing = vi.fn(async (f: File) => {
      if (f.name === 'b.pdf') throw new Error('No connection.');
      return `p/${f.name}`;
    });
    await expect(uploadPicked(picked, failing, keep)).rejects.toThrow(
      'Could not upload b.pdf. Nothing saved. No connection.',
    );
    const send = vi.fn(async (f: File) => `p/${f.name}`);
    const first = await uploadPicked(picked, send, keep);
    expect(send).toHaveBeenCalledTimes(1);
    expect(first.map((f) => f.storagePath)).toEqual(['p/a.pdf', 'p/b.pdf']);
    expect(await uploadPicked(picked, send, keep)).toEqual(first);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe('An upload that stalls', () => {
  const stalled = new Promise<string>(() => undefined);

  it('ends on Stop upload, and after its time limit', async () => {
    const ctl = new AbortController();
    const waiting = stoppable(stalled, ctl.signal, 60_000);
    ctl.abort();
    await expect(waiting).rejects.toThrow(UPLOAD_STOPPED);
    await expect(stoppable(stalled, new AbortController().signal, 5)).rejects.toThrow('too long');
    await expect(
      stoppable(Promise.resolve('p'), new AbortController().signal, 60_000),
    ).resolves.toBe('p');
  });
});

describe('A new row holding only a file', () => {
  const draft = { ...blankDraft('09:00 AM'), files: addPicked([], 0, [file('a.pdf')]).picked };

  it('counts as filled, and Save answers that Working On is compulsory', () => {
    expect(isFilled(blankDraft('09:00 AM'))).toBe(false);
    expect(isFilled(draft)).toBe(true);
    expect(checkDrafts('2026-12-21', [draft])).toEqual({
      index: 0,
      text: 'Write what you worked on',
    });
  });

  it('passes the check before its files are up, and sends no files key without files', () => {
    const full = { ...draft, stop: '10:00 AM', desc: 'Drawing check' };
    expect(checkDrafts('2026-12-21', [full])).toBeNull();
    expect(toSheetRow(full)).not.toHaveProperty('files');
  });
});
