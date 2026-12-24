// ADR-350: "item to issue" notices in the bell. The caller's own work_notices
// rows (work-notices/jc-issue.ts, the one writer); the same row drives the
// pop-up. The newest notice of a card reads the LIVE Available to Issue and
// asks to issue it; an older one, or a card with nothing left to issue, reads
// as the fact at that time.

import { docNavPage, jcIssueNoticeText } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { jcToIssueSql } from '../checks/jc-issue';
import { jcIssueHref } from '../../push/payload';
import type { ExtraNote, NoteSource } from './note-sources';
import { codePart } from './util';

const JC_ISSUE_NOTE_SCAN = 200;

export interface JcIssueNoteRow {
  id: string;
  jobCardId: string;
  code: string;
  ts: string;
  /** Available to Issue when the notice was written. */
  qty: number;
  /** Available to Issue now (0 = nothing left). */
  liveQty: number;
  /** The caller's newest notice of this card. */
  newest: boolean;
}

/** The caller's note for one notice. Pure. */
export function jcIssueNote(r: JcIssueNoteRow): ExtraNote {
  const open = r.newest && r.liveQty > 0;
  return {
    key: `jcissue:${r.id}`,
    ts: r.ts,
    tone: open ? 'due' : 'ok',
    actorName: null,
    open,
    unseen: false,
    text: [
      codePart(r.code, open ? jcIssueHref(r.jobCardId) : docNavPage('job-card', r.jobCardId)),
      { text: ` ${jcIssueNoticeText({ qty: open ? r.liveQty : r.qty, open })}` },
    ],
  };
}

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();

/** The caller's source (read with readSources; the caller checks the rights). */
export function jcIssueSources(
  c: { cid: string; today: string },
  me: string,
  since: SQL,
): NoteSource[] {
  return [
    {
      source: 'job-card:item-to-issue',
      query: sql`SELECT n.id::text AS id, n.job_card_id::text AS jc_id, jc.code,
          n.event_at AS ts, n.qty, COALESCE(q.qty, 0) AS live_qty,
          (row_number() OVER (PARTITION BY n.job_card_id
            ORDER BY n.event_at DESC, n.id DESC) = 1) AS newest
        FROM public.work_notices n
        JOIN public.job_cards jc ON jc.id = n.job_card_id AND jc.company_id = n.company_id
        LEFT JOIN (${jcToIssueSql(c)}) q ON q.id = n.job_card_id
        WHERE n.company_id = ${c.cid}::uuid AND n.recipient_id = ${me}::uuid
          AND n.kind = 'jc_issue_ready' AND n.deleted_at IS NULL AND n.event_at >= ${since}
          AND (jc.deleted_at IS NULL OR jc.cancelled_at IS NOT NULL)
        ORDER BY n.event_at DESC, n.id DESC LIMIT ${JC_ISSUE_NOTE_SCAN}`,
      orderCol: 'ts',
      toNotes: (rows) =>
        rows.map((r) =>
          jcIssueNote({
            id: String(r['id']),
            jobCardId: String(r['jc_id']),
            code: String(r['code'] ?? ''),
            ts: iso(r['ts']),
            qty: Number(r['qty']),
            liveQty: Number(r['live_qty']),
            newest: r['newest'] === true,
          }),
        ),
    },
  ];
}
