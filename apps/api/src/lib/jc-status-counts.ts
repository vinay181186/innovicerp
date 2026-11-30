// Job Card counts by status — ONE reader (CLAUDE.md §26.3) for the Production
// Dashboard counters and the Home "Job Cards" widget (ADR-327), so the two never
// disagree.
//
// Level: one row per Job Card, from v_jc_status.computed_status (the view leaves
// out deleted Job Cards). Open = 'open'; Completed = 'complete' (every operation
// complete); No Ops = 'no_ops'; 'closed' and 'qc_pending' cards count only in Total.

import { sql } from 'drizzle-orm';
import type { DbTransaction } from '../db/with-user-context';

export interface JcStatusCounts {
  open: number;
  complete: number;
  noOps: number;
  total: number;
}

export async function readJcStatusCounts(
  tx: DbTransaction,
  companyId: string,
): Promise<JcStatusCounts> {
  const rows = await tx.execute(sql`
    SELECT
      COUNT(*) FILTER (WHERE computed_status = 'open')::int     AS "open",
      COUNT(*) FILTER (WHERE computed_status = 'complete')::int AS "complete",
      COUNT(*) FILTER (WHERE computed_status = 'no_ops')::int   AS "noOps",
      COUNT(*)::int                                              AS "total"
    FROM public.v_jc_status
    WHERE company_id = ${companyId}::uuid
  `);
  const r = (rows as unknown as Array<Record<string, unknown>>)[0] ?? {};
  return {
    open: Number(r['open'] ?? 0),
    complete: Number(r['complete'] ?? 0),
    noOps: Number(r['noOps'] ?? 0),
    total: Number(r['total'] ?? 0),
  };
}
