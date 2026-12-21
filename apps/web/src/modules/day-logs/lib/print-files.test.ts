// Day Log files in the prints, the CSV and the Excel (ADR-341).

import type { DayLogFile, DayLogPersonDay, DayLogPersonDayEntry } from '@innovic/shared';
import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';

// export.ts → the Export log call → apiFetch → env.
vi.mock('@/lib/env', () => ({ env: {} }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
import { buildWorksheet, personDayTable } from './export';
import { fileRows, loadPrintPictures } from './print-files';
import { build, count, day, entry, history } from './print-history-fixture';

const FIRST_SAVE = '2026-10-22T07:47:00Z';
const f = (n: number, fileName: string, addedAt = FIRST_SAVE): DayLogFile => ({
  id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
  fileName,
  fileSize: 10,
  fileType: null,
  addedAt,
});
const DATA = 'data:image/jpeg;base64,AAAA';
const OPTS = { carry: 'k', keepNext: false };

describe('An entry’s files on paper', () => {
  it('prints nothing for an entry without files', () => {
    expect(fileRows([], new Map(), { ...OPTS, keepNext: true })).toBe('');
    expect(build(history([day()]))).not.toContain('📎');
  });

  it('prints names, and pictures three to a row, each row carrying the heading', () => {
    const pics = [1, 2, 3, 4].map((n) => f(n, `p${n}.png`));
    const html = fileRows([f(9, '<b>.pdf'), ...pics], new Map(pics.map((p) => [p.id, DATA])), {
      carry: 'k',
      keepNext: true,
    });
    expect(count(html, /<tr /g)).toBe(3);
    expect(count(html, /data-carry-head="k"/g)).toBe(3);
    expect(count(html, /<img /g)).toBe(4);
    expect(html).toContain('📎 &lt;b&gt;.pdf');
    // Only the last row holds on to what follows.
    expect(count(html, /data-keep-next/g)).toBe(1);
    expect(html.lastIndexOf('<tr ')).toBe(html.indexOf('<tr data-keep-next'));
  });

  it('prints the name of a picture that could not be loaded', () => {
    const html = fileRows([f(1, 'a.png')], new Map(), OPTS);
    expect(html).toContain('📎 a.png (picture not loaded)');
    expect(fileRows([f(1, 'a.pdf')], new Map(), OPTS)).not.toContain('not loaded');
    expect(html).not.toContain('<img');
  });
});

describe('Loading the pictures', () => {
  it('asks 50 links at a time, for pictures only, and survives every failure', async () => {
    const files = [
      f(0, 'x.pdf'),
      f(0, 'y.heic'),
      ...Array.from({ length: 60 }, (_, i) => f(i, `${i}.jpg`)),
    ];
    const readUrls = vi
      .fn()
      .mockImplementationOnce(async (ids: string[]) => ({
        files: ids.map((id) => ({ id, url: id })),
      }))
      .mockRejectedValueOnce(new Error('offline'));
    const pictures = await loadPrintPictures(files, readUrls, async (url) => {
      if (url === f(3, '').id) throw new Error('broken');
      return DATA;
    });
    expect(readUrls.mock.calls.map((c) => (c[0] as string[]).length)).toEqual([50, 10]);
    expect(pictures.size).toBe(49);
    expect(pictures.has(f(3, '').id)).toBe(false);
  });

  it('stops after a minute in all: the rest print by name', async () => {
    let at = 0;
    const readUrls = vi.fn(async (ids: string[]) => ({
      files: ids.map((id) => ({ id, url: id })),
    }));
    const files = Array.from({ length: 60 }, (_, i) => f(i, `${i}.jpg`));
    const shrink = async (): Promise<string> => {
      at += 10_000;
      return DATA;
    };
    const pictures = await loadPrintPictures(files, readUrls, shrink, () => at);
    expect(pictures.size).toBeGreaterThan(0);
    expect(pictures.size).toBeLessThan(12);
    expect(readUrls).toHaveBeenCalledTimes(1);
  });
});

describe('History timeline', () => {
  it('lists later files and removed files, not the ones of the first save', () => {
    const e = entry({
      files: [f(1, 'first.pdf'), f(2, 'later.pdf', '2026-10-23T05:35:00Z')],
      removedFiles: [{ ...f(3, 'gone.pdf'), removedAt: '2026-10-24T05:35:00Z' }],
    });
    const html = build(history([day({ entries: [e] })]));
    expect(count(html, />File added</g)).toBe(1);
    expect(count(html, />File removed</g)).toBe(1);
    expect(html).toMatch(/>File added<.*?>23-10-2026 11:05 AM<.*?>later\.pdf</s);
    expect(html).toMatch(/>File removed<.*?>24-10-2026 11:05 AM<.*?>gone\.pdf</s);
    expect(count(html, /gone\.pdf/g)).toBe(1);
    expect(html).toContain('📎 first.pdf');
  });

  it('adds no timeline when the files came with the first save', () => {
    const html = build(history([day({ entries: [entry({ files: [f(1, 'first.pdf')] })] })]));
    expect(html).not.toContain('First saved');
  });
});

describe('CSV and Excel', () => {
  const person = { isSuperAdmin: false } as DayLogPersonDay;
  const row = (files: DayLogFile[]): DayLogPersonDayEntry => entry({ files });

  it('has no File column when no row has a file', () => {
    const labels = personDayTable(person, [row([])]).columns.map((c) => c.label);
    expect(labels.at(-1)).toBe('Working On');
  });

  it('has as many File columns as the fullest row, each name linked in Excel', () => {
    const files = [f(1, 'a.pdf'), f(2, 'b.xlsx')];
    const t = personDayTable(person, [row([]), row(files)]);
    expect(t.columns.slice(-2).map((c) => c.label)).toEqual(['File 1', 'File 2']);
    const url = `${window.location.origin}/day-log-file/${files[0]!.id}`;
    const plain = buildWorksheet(XLSX, t, '');
    expect(plain.I1.v).toBe('File 1');
    expect(plain.I2?.l).toBeUndefined();
    expect(plain.I3).toMatchObject({ v: 'a.pdf', l: { Target: url } });
    expect(plain.J3.v).toBe('b.xlsx');
    // The Filter line moves everything two rows down.
    expect(buildWorksheet(XLSX, t, 'x').I5).toMatchObject({ v: 'a.pdf', l: { Target: url } });
    // The link is really in the saved file.
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, plain, 'Day Log');
    const back = XLSX.read(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }), { type: 'array' });
    expect(back.Sheets['Day Log']?.I3.l.Target).toBe(url);
  });
});
