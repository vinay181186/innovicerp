// Day Log — files on an entry's Working On (ADR-341), TEST database and TEST file
// store. Registered by service.test.ts (filesCases()) so it shares that file's
// fixture. Bytes go up with the browser's public key and the one-time ticket, as
// the screen does it; every object uploaded here is removed at the end.
import { DAY_LOG_FILES_MAX_TEXT, DAY_LOG_FILE_BUCKET, type DayLogEntry } from '@innovic/shared';
import { createClient } from '@supabase/supabase-js';
import { sql } from 'drizzle-orm';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { db } from '../../db/client';
import type { AuthContext } from '../../db/with-user-context';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { env } from '../../lib/env';
import { supabaseAdmin } from '../../lib/supabase-admin';
import { asAccess } from '../../lib/test-access';
import { errorHandlerPlugin } from '../../plugins/error-handler';
import { dayLogsRoutes } from './routes';
import * as service from './service';
import {
  MON,
  add,
  at,
  batch,
  fx,
  owner,
  ownerAsSuper,
  revisionsOf,
  sameDeptAdmin,
  superAdmin,
} from './test-fixture';

const C = at(MON, '17:00');
const BYTES = 'a day log test file';
const browser = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});
const uploaded: string[] = [];

/** The seed admin's id as a plain viewer: may not see the owner's day. */
const stranger = (): AuthContext =>
  asAccess(fx.admin, { departments: { [fx.otherDept]: 'L1', tasks: 'L1' } }, 'manager');

/** Ticket + bytes, as the screen does; what the save then sends. */
async function upload(fileName = 'report.pdf', as: AuthContext = owner()) {
  const t = await service.uploadTicket({ fileName, fileSize: BYTES.length }, as);
  uploaded.push(t.storagePath);
  const { error } = await browser.storage
    .from(DAY_LOG_FILE_BUCKET)
    .uploadToSignedUrl(t.storagePath, t.token, new Blob([BYTES]), {
      contentType: 'application/pdf',
    });
  if (error) throw error;
  return {
    storagePath: t.storagePath,
    fileName,
    fileSize: BYTES.length,
    fileType: 'application/pdf',
  };
}

type Sent = Awaited<ReturnType<typeof upload>>;
const withFiles = async (files: Sent[]) => (await batch(MON, C, [{ files }])).entries[0]!;
const names = (e: { files: { fileName: string }[] }) => e.files.map((f) => f.fileName);
const change = (
  e: DayLogEntry,
  f: { description?: string; addFiles?: Sent[]; removeFileIds?: string[] },
  as: AuthContext = owner(),
) => service.updateWork(e.id, { description: e.description, updatedAt: e.updatedAt, ...f }, as, C);
const myDay = () => service.getDay({ date: MON }, owner(), C);
const view = (id: string, as: AuthContext) => service.fileUrl(id, { mode: 'view' }, as);

export function filesCases(): void {
  describe('Day Log — files on an entry (ADR-341)', () => {
    afterAll(async () => {
      if (uploaded.length > 0) {
        await supabaseAdmin.storage.from(DAY_LOG_FILE_BUCKET).remove(uploaded);
      }
    });

    it('ticket → upload → batch save → every reader gets files[] → the link opens it', async () => {
      const a = await upload('a & b #1 100%.pdf');
      const b = await upload('second.xlsx');
      const e = await withFiles([a, b]);
      expect(names(e)).toEqual([a.fileName, 'second.xlsx']); // the order given
      expect(e.files[0]).toMatchObject({ fileSize: BYTES.length, fileType: 'application/pdf' });

      // The answer to the save is what a fresh read gives; no path in either.
      const day = await myDay();
      expect(day.entries[0]!.files).toEqual(e.files);
      expect(JSON.stringify(day)).not.toContain(a.storagePath);
      for (const as of [sameDeptAdmin(), superAdmin()]) {
        const p = await service.getPersonDay({ userId: fx.ownerBase.id, date: MON }, as, C);
        expect(p.entries[0]!.files).toEqual(e.files);
      }

      const opened = await fetch((await view(e.files[0]!.id, owner())).url);
      expect([opened.status, await opened.text()]).toEqual([200, BYTES]);
      expect(opened.headers.get('content-disposition') ?? '').not.toContain('attachment');
      const dl = await service.fileUrl(e.files[0]!.id, { mode: 'download' }, owner());
      const saved = await fetch(dl.url);
      expect(await saved.text()).toBe(BYTES);
      const how = saved.headers.get('content-disposition') ?? '';
      expect(how).toContain('attachment');
      expect(how).toContain(encodeURIComponent(a.fileName));
    });

    it('a browser gets nothing from the bucket or the table without the API', async () => {
      const e = await withFiles([await upload()]);
      const path = uploaded[uploaded.length - 1]!;
      expect((await browser.storage.from(DAY_LOG_FILE_BUCKET).download(path)).data).toBeNull();
      const t = await browser.from('daily_report_line_files').select('id').eq('id', e.files[0]!.id);
      expect(t.data ?? []).toEqual([]);
    });

    it("refused: another user's path, a path that climbs, bytes never sent", async () => {
      const theirs = await upload('theirs.pdf', superAdmin());
      const mine = await upload();
      const climbs = { ...mine, storagePath: mine.storagePath.replace(/\/([^/]+)$/, '/../$1') };
      const t = await service.uploadTicket({ fileName: 'never.pdf', fileSize: 5 }, owner());
      const never = { ...mine, storagePath: t.storagePath, fileName: 'never.pdf' };
      for (const [f, why] of [
        [theirs, 'Row 1: theirs.pdf cannot be used'],
        [climbs, 'Row 1: report.pdf cannot be used'],
        [never, 'Row 1: never.pdf was not uploaded'],
      ] as const) {
        await expect(withFiles([f])).rejects.toThrow(why);
      }
      expect((await myDay()).entries).toHaveLength(0);
    });

    it('one upload goes on one entry only — in one batch, later, after removal, at once', async () => {
      const f = await upload();
      const two = [
        { startTime: '09:00', stopTime: '10:00', files: [f] },
        { startTime: '10:00', stopTime: '11:00', files: [f] },
      ];
      await expect(batch(MON, C, two)).rejects.toThrow('Row 2: report.pdf is already on an entry');
      const e = await withFiles([f]);
      const later = [{ startTime: '11:00', stopTime: '12:00', files: [f] }];
      await expect(batch(MON, C, later)).rejects.toThrow('already on an entry');
      await change(e, { removeFileIds: [e.files[0]!.id] });
      await expect(batch(MON, C, later)).rejects.toThrow('already on an entry');

      // Two days = two day locks: only the unique path stands between them.
      const g = await upload();
      const row = [{ startTime: '13:00', stopTime: '14:00', files: [g] }];
      const res = await Promise.allSettled([batch(MON, C, row), batch('2000-12-29', C, row)]);
      expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const lost = res.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(lost.reason).toBeInstanceOf(ValidationError);
    });

    it('a batch with a bad row saves no entry and no file; the upload is still usable', async () => {
      const f = await upload();
      await expect(
        batch(MON, C, [
          { startTime: '09:00', stopTime: '10:00', files: [f] },
          { startTime: '09:30', stopTime: '10:30' },
        ]),
      ).rejects.toThrow(/^Row 2: Overlaps/);
      const [r] = (await db.execute(sql`
        SELECT count(*)::int AS n FROM public.daily_report_line_files
        WHERE storage_path = ${f.storagePath}`)) as unknown as Array<{ n: number }>;
      expect(r!.n).toBe(0);
      expect(names(await withFiles([f]))).toEqual(['report.pdf']);
    });

    it('10 files at most, counting what the same save takes off', async () => {
      const f = await Promise.all(Array.from({ length: 12 }, (_, i) => upload(`f${i}.pdf`)));
      await expect(withFiles(f.slice(0, 11))).rejects.toThrow(DAY_LOG_FILES_MAX_TEXT);
      const e = await withFiles(f.slice(0, 10));
      expect(e.files).toHaveLength(10);
      await expect(change(e, { addFiles: [f[10]!] })).rejects.toThrow(DAY_LOG_FILES_MAX_TEXT);
      const swap = { addFiles: [f[10]!], removeFileIds: [e.files[0]!.id] };
      const after = (await change(e, swap)).entries[0]!;
      expect(names(after)).toEqual(f.slice(1, 11).map((x) => x.fileName));
      expect((await myDay()).entries[0]!.files).toEqual(after.files);
    });

    it('files only: no Entry Rev, a new updatedAt, the header moves; a stale tab is a 409', async () => {
      const e = (await add(MON, C)).entries[0]!;
      const header = async () =>
        (
          (await db.execute(sql`
            SELECT dr.updated_at::text AS at FROM public.daily_reports dr
            JOIN public.daily_report_lines l ON l.daily_report_id = dr.id
            WHERE l.id = ${e.id}::uuid`)) as unknown as Array<{ at: string }>
        )[0]!.at;
      const before = await header();
      const f = await upload();
      const after = (await change(e, { addFiles: [f] })).entries[0]!;
      expect(names(after)).toEqual(['report.pdf']);
      expect(after.updatedAt > e.updatedAt).toBe(true);
      expect(await header()).not.toBe(before);
      expect((await revisionsOf(e.id)).map((r) => r.entry_rev_no)).toEqual([0]);

      await expect(change(e, { addFiles: [await upload('b.pdf')] })).rejects.toBeInstanceOf(
        ConflictError,
      );
      await expect(change(after, {})).rejects.toThrow('Nothing changed');
      await expect(change(after, { addFiles: [], removeFileIds: [] })).rejects.toThrow(
        'Nothing changed',
      );
    });

    it('text and files in one save = one Entry Rev; no file name in the activity log', async () => {
      const marker = `dl-file-${Date.now()}`;
      const e = await withFiles([await upload(`${marker}.pdf`)]);
      const f = await upload(`${marker}-2.pdf`);
      const after = (
        await change(e, {
          description: 'new text',
          addFiles: [f],
          removeFileIds: [e.files[0]!.id],
        })
      ).entries[0]!;
      expect([after.description, names(after)]).toEqual(['new text', [f.fileName]]);
      expect((await revisionsOf(e.id)).map((r) => r.entry_rev_no)).toEqual([0, 1]);
      const [r] = (await db.execute(sql`
        SELECT count(*)::int AS n FROM public.activity_log
        WHERE company_id = ${fx.ownerBase.companyId}::uuid
          AND detail LIKE ${`%${marker}%`}`)) as unknown as Array<{ n: number }>;
      expect(r!.n).toBe(0);
    });

    it("another entry's file, or one already taken off, cannot be taken off", async () => {
      const e = await withFiles([await upload()]);
      const other = (
        await batch(MON, C, [
          { startTime: '11:00', stopTime: '12:00', files: [await upload('other.pdf')] },
        ])
      ).entries[1]!;
      await expect(change(e, { removeFileIds: [other.files[0]!.id] })).rejects.toBeInstanceOf(
        ConflictError,
      );
      const after = (await change(e, { removeFileIds: [e.files[0]!.id] })).entries[0]!;
      await expect(change(after, { removeFileIds: [e.files[0]!.id] })).rejects.toBeInstanceOf(
        ConflictError,
      );
      expect((await myDay()).entries.map(names)).toEqual([[], ['other.pdf']]);
    });

    it('a mate and a Dept Admin open; a stranger gets not found; neither can change', async () => {
      const e = await withFiles([await upload()]);
      const id = e.files[0]!.id;
      expect((await view(id, sameDeptAdmin())).fileName).toBe('report.pdf');
      await expect(view(id, stranger())).rejects.toBeInstanceOf(NotFoundError);
      expect(await service.fileUrls({ ids: [id] }, stranger())).toEqual({ files: [] });
      const pair = await service.addTeamMate(
        { userId: fx.admin.id, mateId: fx.ownerBase.id },
        superAdmin(),
      );
      try {
        expect((await view(id, stranger())).fileName).toBe('report.pdf');
        const theirs = await upload('theirs.pdf', stranger());
        for (const f of [{ addFiles: [theirs] }, { removeFileIds: [id] }]) {
          await expect(change(e, f, stranger())).rejects.toBeInstanceOf(NotFoundError);
        }
      } finally {
        await service.removeTeamMate(pair.id, superAdmin());
      }
      // The same id asked from another company is not there.
      const elsewhere = asAccess(
        { ...fx.admin, companyId: '00000000-0000-4000-8000-000000000000' },
        { fullAccess: true },
        'manager',
      );
      await expect(view(id, elsewhere)).rejects.toBeInstanceOf(NotFoundError);
    });

    it('a removed file: a Super Admin still opens it and History lists it; nobody else', async () => {
      const e = await withFiles([await upload('kept.pdf'), await upload('gone.pdf')]);
      const gone = e.files[1]!;
      await change(e, { removeFileIds: [gone.id] });
      for (const as of [owner(), sameDeptAdmin()]) {
        await expect(view(gone.id, as)).rejects.toBeInstanceOf(NotFoundError);
      }
      const res = await fetch((await view(gone.id, ownerAsSuper())).url);
      expect(await res.text()).toBe(BYTES);
      const h = await service.getPersonHistory(
        { userId: fx.ownerBase.id, from: MON, to: MON },
        superAdmin(),
        C,
      );
      const he = h.days[0]!.entries[0]!;
      expect([names(he), he.removedFiles.map((f) => f.fileName)]).toEqual([
        ['kept.pdf'],
        ['gone.pdf'],
      ]);
      expect(he.removedFiles[0]!.removedAt).toMatch(/^\d{4}-.*Z$/);
    });

    it('a deleted entry opens nothing; an Auditor gets no upload ticket but may open', async () => {
      const e = await withFiles([await upload()]);
      const id = e.files[0]!.id;
      const auditor = () =>
        asAccess(fx.admin, { auditor: true, departments: { tasks: 'L1' } }, 'manager');
      expect((await view(id, auditor())).fileName).toBe('report.pdf');
      await expect(
        service.uploadTicket({ fileName: 'x.pdf', fileSize: 1 }, auditor()),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await db.execute(
        sql`UPDATE public.daily_report_lines SET deleted_at = now() WHERE id = ${e.id}::uuid`,
      );
      await expect(view(id, superAdmin())).rejects.toBeInstanceOf(NotFoundError);
    });

    it('the routes: ticket 201, a wrong type 400, urls and :id/url 200', async () => {
      const e = await withFiles([await upload(), await upload('two.png')]);
      const app = Fastify();
      app.addHook('onRequest', async (req) => {
        req.user = owner();
      });
      await app.register(errorHandlerPlugin);
      await app.register(dayLogsRoutes);
      const ticket = (fileName: string) =>
        app.inject({
          method: 'POST',
          url: '/day-logs/files/upload-ticket',
          payload: { fileName, fileSize: 10 },
        });
      const ok = await ticket('../../x/y.pdf');
      expect(ok.statusCode).toBe(201);
      expect(Object.keys(ok.json()).sort()).toEqual(['storagePath', 'token']);
      const folder = `${fx.ownerBase.companyId}/${fx.ownerBase.id}/`;
      expect(ok.json().storagePath.startsWith(folder)).toBe(true);
      expect(ok.json().storagePath.slice(folder.length)).not.toMatch(/\/|\.\./);
      expect((await ticket('bad.exe')).statusCode).toBe(400);

      const ids = e.files.map((f) => f.id);
      const urls = await app.inject({ url: `/day-logs/files/urls?ids=${ids.join(',')}` });
      expect(urls.statusCode).toBe(200);
      expect(urls.json().files.map((f: { id: string }) => f.id)).toEqual(ids);
      expect(await (await fetch(urls.json().files[1].url)).text()).toBe(BYTES);
      const one = await app.inject({ url: `/day-logs/files/${ids[0]}/url` });
      expect([one.statusCode, one.json().fileName]).toEqual([200, 'report.pdf']);
      await app.close();
    });
  });
}
