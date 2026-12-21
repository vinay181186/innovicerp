// ADR-344: "ready to close" notices in the bell. The caller's own
// pro_close_notices rows (production-orders/close-notices.ts, the one writer);
// the same row drives the pop-up. The newest notice of an order reads the LIVE
// figures and asks to close while something is available; an older one, or one
// with nothing left to close, reads as the fact at that time.

import { docNavPage, proCloseNoticeText } from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import { finishedQtyByJcSql, proAvailableToCloseSql } from '../../production-orders/close-progress';
import type { ExtraNote, NoteSource } from './note-sources';
import { codePart } from './util';

const PRO_CLOSE_NOTE_SCAN = 200;

export interface ProCloseNoteRow {
  id: string;
  orderId: string;
  code: string;
  ts: string;
  /** The figures when the notice was written. */
  orderQty: number;
  finishedQty: number;
  /** The figures now. */
  liveOrderQty: number;
  liveFinishedQty: number;
  availableToClose: number;
  /** The caller's newest notice of this order. */
  newest: boolean;
}

/** The caller's note for one notice. Pure. */
export function proCloseNote(r: ProCloseNoteRow): ExtraNote {
  const open = r.newest && r.availableToClose > 0;
  const words = open
    ? proCloseNoticeText({
        orderQty: r.liveOrderQty,
        finishedQty: r.liveFinishedQty,
        availableToClose: r.availableToClose,
      })
    : proCloseNoticeText({
        orderQty: r.orderQty,
        finishedQty: r.finishedQty,
        availableToClose: 0,
      });
  return {
    key: `proclose:${r.id}`,
    ts: r.ts,
    tone: open ? 'due' : 'ok',
    actorName: null,
    open,
    unseen: false,
    text: [codePart(r.code, docNavPage('production-order', r.orderId)), { text: `: ${words}` }],
  };
}

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();

/** The caller's source (read with readSources; the caller checks the right). */
export function proCloseSources(cid: string, me: string, since: SQL): NoteSource[] {
  const finished = sql`COALESCE(jf.finished_qty, 0)`;
  const available = proAvailableToCloseSql({
    status: sql`pro.status`,
    cancelledAt: sql`pro.cancelled_at`,
    creditedQty: sql`pro.credited_qty`,
    jcFinishedQty: finished,
  });
  return [
    {
      source: 'production-order:ready-to-close',
      query: sql`SELECT n.id::text AS id, n.production_order_id::text AS order_id, pro.code,
          n.event_at AS ts, n.order_qty, n.finished_qty, pro.order_qty AS live_order_qty,
          ${finished}::int AS live_finished_qty, ${available} AS available,
          (row_number() OVER (PARTITION BY n.production_order_id
            ORDER BY n.event_at DESC, n.id DESC) = 1) AS newest
        FROM public.pro_close_notices n
        JOIN public.production_orders pro ON pro.id = n.production_order_id
          AND pro.company_id = n.company_id
        LEFT JOIN (${finishedQtyByJcSql(cid)}) jf ON jf.job_card_id = pro.job_card_id
        WHERE n.company_id = ${cid}::uuid AND n.recipient_id = ${me}::uuid
          AND n.deleted_at IS NULL AND n.event_at >= ${since}
          AND (pro.deleted_at IS NULL OR pro.cancelled_at IS NOT NULL)
        ORDER BY n.event_at DESC, n.id DESC LIMIT ${PRO_CLOSE_NOTE_SCAN}`,
      orderCol: 'ts',
      toNotes: (rows) =>
        rows.map((r) =>
          proCloseNote({
            id: String(r['id']),
            orderId: String(r['order_id']),
            code: String(r['code'] ?? ''),
            ts: iso(r['ts']),
            orderQty: Number(r['order_qty']),
            finishedQty: Number(r['finished_qty']),
            liveOrderQty: Number(r['live_order_qty']),
            liveFinishedQty: Number(r['live_finished_qty']),
            availableToClose: Number(r['available']),
            newest: r['newest'] === true,
          }),
        ),
    },
  ];
}
