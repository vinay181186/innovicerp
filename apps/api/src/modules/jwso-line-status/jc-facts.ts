// Counted JCs of order lines with started / done — one reader for the JWSO
// (ADR-333) and SO (ADR-358) Line / Qty Status reports. The caller names the
// documents counted: its own header comment lists them.

import { and, eq, sql, type SQL } from 'drizzle-orm';
import { jcOps, type jobCards, opLog, runningOps } from '../../db/schema';
import type { DbTransaction } from '../../db/with-user-context';
import { enrichOps, opHasStartedWork, rollupJC } from '../../lib/calc-engine';
import { loadOpenReworkByOp } from '../../lib/open-rework';
import { loadOspAcceptedByOp } from '../../lib/osp-accepted';
import { JC_ID_CHUNK } from './constants';
import type { JcFact } from './day-rules';

type JcRow = typeof jobCards.$inferSelect;
type JcOpRow = typeof jcOps.$inferSelect;
type OpLogRow = typeof opLog.$inferSelect;

/** Which order lines the JCs hang off. */
export interface JcFactSource {
  /** Subquery: ids of the counted JCs. */
  jcIds: SQL;
  /** The order line table. */
  lineTable: SQL;
  /** The JC's column naming that line, on alias `j`. */
  lineColumn: SQL;
}

export interface JcItemFact extends JcFact {
  itemId: string;
}

/** The counted JCs with started / done. Each table is read once, keyed on the
 *  JC subquery; fed to enrichOps exactly as so-jwso-status countRunningJcs
 *  (and getSoOverview) feed it. */
export async function loadJcFacts(
  tx: DbTransaction,
  companyId: string,
  { jcIds: jcIdsSql, lineTable, lineColumn }: JcFactSource,
): Promise<JcItemFact[]> {
  const jcRows = (await tx.execute(sql`
    SELECT j.id, j.order_qty AS "orderQty", ${lineColumn} AS "lineId", j.item_id AS "itemId",
           (j.item_id IS NOT DISTINCT FROM l.item_id) AS "ownItem"
      FROM public.job_cards j
      JOIN ${lineTable} l ON l.id = ${lineColumn}
     WHERE j.id IN (${jcIdsSql})
  `)) as unknown as Array<{
    id: string;
    orderQty: number;
    lineId: string;
    itemId: string;
    ownItem: boolean;
  }>;
  if (jcRows.length === 0) return [];

  const jcIds = jcRows.map((j) => j.id);
  const opIdsSql = sql`SELECT o.id FROM public.jc_ops o
     WHERE o.deleted_at IS NULL AND o.job_card_id IN (${jcIdsSql})`;
  const chunks: string[][] = [];
  for (let i = 0; i < jcIds.length; i += JC_ID_CHUNK) chunks.push(jcIds.slice(i, i + JC_ID_CHUNK));

  const [opRows, logRows, runningRows, ospParts, reworkParts] = await Promise.all([
    tx
      .select({
        id: jcOps.id,
        jobCardId: jcOps.jobCardId,
        opSeq: jcOps.opSeq,
        operation: jcOps.operation,
        opType: jcOps.opType,
        machineId: jcOps.machineId,
        machineCodeText: jcOps.machineCodeText,
        outsourceStatus: jcOps.outsourceStatus,
        outsourcePrId: jcOps.outsourcePrId,
        outsourcePoLineId: jcOps.outsourcePoLineId,
        qcRequired: jcOps.qcRequired,
        reworkQty: jcOps.reworkQty,
        outsourceSentQty: jcOps.outsourceSentQty,
      })
      .from(jcOps)
      .where(sql`${jcOps.id} IN (${opIdsSql})`),
    tx
      .select({
        jcOpId: opLog.jcOpId,
        logType: opLog.logType,
        qty: opLog.qty,
        rejectQty: opLog.rejectQty,
      })
      .from(opLog)
      .where(sql`${opLog.jcOpId} IN (${opIdsSql})`),
    tx
      .select({ jcOpId: runningOps.jcOpId })
      .from(runningOps)
      .where(and(eq(runningOps.status, 'running'), sql`${runningOps.jcOpId} IN (${opIdsSql})`)),
    Promise.all(chunks.map((ids) => loadOspAcceptedByOp(tx, companyId, ids))),
    Promise.all(chunks.map((ids) => loadOpenReworkByOp(tx, companyId, ids))),
  ]);
  const ospAcceptedByOp = new Map(ospParts.flatMap((m) => [...m]));
  const openReworkByOp = new Map(reworkParts.flatMap((m) => [...m]));

  const opsByJc = new Map<string, JcOpRow[]>();
  for (const op of opRows) {
    const arr = opsByJc.get(op.jobCardId);
    // enrichOps reads only the columns selected above.
    const full = op as unknown as JcOpRow;
    if (arr) arr.push(full);
    else opsByJc.set(op.jobCardId, [full]);
  }
  const logsByOp = new Map<string, OpLogRow[]>();
  for (const log of logRows) {
    const arr = logsByOp.get(log.jcOpId);
    const full = log as unknown as OpLogRow;
    if (arr) arr.push(full);
    else logsByOp.set(log.jcOpId, [full]);
  }
  const runningOpIds = new Set(runningRows.map((r) => r.jcOpId));

  return jcRows.map((j) => {
    // enrichOps / rollupJC read only id and orderQty of the JC.
    const jc = { id: j.id, orderQty: Number(j.orderQty) } as unknown as JcRow;
    const ops = opsByJc.get(j.id) ?? [];
    const logs = ops.flatMap((o) => logsByOp.get(o.id) ?? []);
    const enriched = enrichOps(jc, ops, logs, runningOpIds, ospAcceptedByOp, openReworkByOp);
    return {
      jcId: j.id,
      lineId: j.lineId,
      itemId: j.itemId,
      ownItem: j.ownItem,
      orderQty: Number(j.orderQty),
      doneQty: rollupJC(jc, enriched).doneQty,
      started: enriched.some(opHasStartedWork),
    };
  });
}
