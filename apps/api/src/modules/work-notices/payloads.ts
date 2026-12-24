// ADR-350: work_notices rows → pop-ups, with the figures of this moment. A
// notice whose work is already done is missing from the result (settled 'off').

import type { TaskPushPayload } from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { jcToIssueSql } from '../dashboard/checks/jc-issue';
import { istToday } from '../dashboard/personal/util';
import { QC_OPEN_SQL, QC_PENDING_QTY_SQL } from '../party-grn/qc-state';
import { buildJcIssuePushPayload, buildPartyGrnPushPayload } from '../push/payload';

type Row = Record<string, unknown>;
const s = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

export async function workPayloads(ids: readonly string[]): Promise<Map<string, TaskPushPayload>> {
  const claimed = sql`${sql.param([...ids])}::uuid[]`;
  const out = new Map<string, TaskPushPayload>();

  const companies = (await db.execute(sql`SELECT DISTINCT company_id::text AS id
    FROM public.work_notices
    WHERE id = ANY(${claimed}) AND kind = 'jc_issue_ready'`)) as unknown as Row[];
  for (const c of companies) {
    const cid = String(c['id']);
    const rows = (await db.execute(sql`
      SELECT n.id::text AS id, q.id::text AS jc_id, q.code, q.x1 AS jwso, q.item_code, q.qty
      FROM public.work_notices n
      JOIN (${jcToIssueSql({ cid, today: istToday() })}) q ON q.id = n.job_card_id
      WHERE n.company_id = ${cid}::uuid AND n.id = ANY(${claimed})`)) as unknown as Row[];
    for (const r of rows) {
      const noticeId = String(r['id']);
      out.set(
        noticeId,
        buildJcIssuePushPayload({
          noticeId,
          jobCardId: String(r['jc_id']),
          code: String(r['code']),
          jwsoCode: s(r['jwso']),
          itemCode: s(r['item_code']),
          qty: Number(r['qty']),
        }),
      );
    }
  }

  const grns = (await db.execute(sql`
    SELECT n.id::text AS id, g.id::text AS grn_id, g.code,
      COALESCE(c.name, g.client_code_text) AS customer,
      COALESCE(jw.code, g.jw_code_text, so.code) AS order_code,
      (SELECT SUM(${QC_PENDING_QTY_SQL}) FROM public.party_grn_lines pgl
        WHERE pgl.party_grn_id = g.id AND pgl.deleted_at IS NULL AND ${QC_OPEN_SQL}) AS qty
    FROM public.work_notices n
    JOIN public.party_grn g ON g.id = n.party_grn_id AND g.company_id = n.company_id
      AND g.deleted_at IS NULL
    LEFT JOIN public.clients c ON c.id = g.client_id
    LEFT JOIN public.job_work_orders jw ON jw.id = g.job_work_order_id
    LEFT JOIN public.sales_orders so ON so.id = g.sales_order_id
    WHERE n.id = ANY(${claimed}) AND n.kind = 'party_grn_qc'`)) as unknown as Row[];
  for (const r of grns) {
    const qty = Number(r['qty'] ?? 0);
    if (qty <= 0) continue;
    const noticeId = String(r['id']);
    out.set(
      noticeId,
      buildPartyGrnPushPayload({
        noticeId,
        partyGrnId: String(r['grn_id']),
        code: String(r['code']),
        customer: s(r['customer']),
        orderCode: s(r['order_code']),
        qty,
      }),
    );
  }
  return out;
}
