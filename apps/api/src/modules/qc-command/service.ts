// QC Command Center service. Mirrors legacy renderQCCommandCenter (HTML
// L18613) + its helpers _qccQueueData / _qccFPYData / _qccPickUp / _qccAssign.
//
// getQcCommand — one aggregate read:
//   • queue   — pending QC ops enriched with attempt no. + assignment (legacy _qccQueueData)
//   • fpy     — First-Pass Yield by operation / inspector / item (legacy _qccFPYData)
//   • rework  — ops inspected more than once or with rejects (legacy _qccRenderRework)
//   • stats   — strip counters
//   • inspectors — active users for the Assign modal
//
// FPY + rework derive a per-op QC-attempt history by grouping op_log rows
// (log_type='qc') on jc_op_id, ordered by date. A group is "first-pass" when
// it has exactly one QC entry with zero rejects (legacy rule, L18339-18342).
//
// pickUpQc / assignQc — write qc_assignments (migration 0040). Pick-Up assigns
// to the caller; Assign-to-another allocates someone else's queue. Both are
// gated by the access matrix, not by a role list — see the guards below.

import { and, eq, isNull, sql } from 'drizzle-orm';
import { drawingRevOf } from '../../lib/drawing-rev';
import type {
  QcAssignInput,
  QcAssignmentResult,
  QcCommandPareto,
  QcCommandQuery,
  QcCommandResponse,
  QcCommandQueueRow,
  QcFpyGroupRow,
  QcFpyItemRow,
  QcInspectorOption,
  QcInspectorPerfRow,
  QcParetoRow,
  QcPickUpInput,
  QcReworkRow,
} from '@innovic/shared';
import { opSrNo, shortName } from '@innovic/shared';
import { qcAssignments } from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { requireFormAccess } from '../../lib/access';
import { createdByNameSql } from '../../lib/created-by-sql';
import { AuthorizationError, ConflictError, NotFoundError } from '../../lib/errors';
import { soOrJwCodeSql } from '../../lib/order-code';
import { raiseOrMoveQcCallTask } from '../tasks/qc-call-task';
import { istToday } from '../tasks/history';
import { polSql } from '../../lib/pol';
import { OP_DEVIATED_NOW_SQL, SO_QTY_SQL } from '../qc-history/register-facts';
import { QC_COMMAND_ALL, pageOf, sortQueue } from './paging';

function requireCompany(user: AuthContext): string {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
}

function dateOnly(v: unknown): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

/** A timestamptz as an ISO string (ADR-261 lead Created On). */
function tsOrNull(v: unknown): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function daysBetween(fromIso: string | null, toIso: string): number {
  if (!fromIso) return 0;
  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

interface PendingDbRow {
  jcOpId: string;
  jcCode: string;
  jcDate: string | null;
  opSeq: number;
  operation: string | null;
  itemCode: string | null;
  itemRevision: string | null;
  clientPoLineNo: string | null;
  itemName: string | null;
  soCode: string | null;
  soInternalNo: string | null;
  customer: string | null;
  dueDate: unknown;
  qcPending: number;
  soQty: unknown;
  jcQty: unknown;
  qcAcceptedQty: unknown;
  qcRejectedQty: unknown;
  lastComplete: unknown;
  jcCreatedAt: unknown;
  opCreatedAt: unknown;
  opCreatedByName: string | null;
}

interface QcLogDbRow {
  jcOpId: string;
  jcCode: string;
  jcDate: string | null;
  opSeq: number;
  operation: string | null;
  itemCode: string | null;
  itemRevision: string | null;
  clientPoLineNo: string | null;
  itemName: string | null;
  soCode: string | null;
  soInternalNo: string | null;
  qty: number;
  rejectQty: number;
  logDate: unknown;
  inspector: string;
  opCreatedAt: unknown;
  opCreatedByName: string | null;
}

interface OpGroup {
  jcOpId: string;
  jcCode: string;
  jcDate: string | null;
  opSeq: number;
  operation: string;
  itemCode: string | null;
  itemRevision: string | null;
  clientPoLineNo: string | null;
  itemName: string | null;
  soCode: string | null;
  soInternalNo: string | null;
  opCreatedAt: string | null;
  opCreatedByName: string | null;
  entries: QcLogDbRow[];
}

function pct(passed: number, total: number): number {
  return total > 0 ? Math.round((passed / total) * 100) : 0;
}

export async function getQcCommand(
  user: AuthContext,
  query: QcCommandQuery = QC_COMMAND_ALL,
): Promise<QcCommandResponse> {
  const companyId = requireCompany(user);
  const today = new Date().toISOString().slice(0, 10);

  return withUserContext(user, async (tx) => {
    const [pendingRes, logRes, assignRes, inspectorRes, paretoRes] = await Promise.all([
      // 1. Pending QC ops (the queue base).
      tx.execute(sql`
        SELECT
          vos.jc_op_id AS "jcOpId", jc.code AS "jcCode",
          to_char(jc.jc_date, 'YYYY-MM-DD') AS "jcDate", vos.op_seq AS "opSeq",
          jo.operation, i.code AS "itemCode",
          -- The customer's drawing revision, read live off the SO line the card
          -- was raised against. It rides the sol LEFT JOIN that already produces
          -- soCode, so a JW-sourced or standalone card comes back null and renders
          -- as the bare code. It is NOT items.revision, which describes the item
          -- master and would point the inspector at the wrong drawing.
          --
          -- Cast to text on purpose: the contract types this as a string, and the
          -- column is only text on a database that has had migration 0119. On one
          -- that has not it is still the old integer and would arrive here as a
          -- number wearing a string type. The cast is a no-op once 0119 is in.
          COALESCE(${drawingRevOf(sql`jc.item_revision_id`)}, sol.revision::text, rev_jwl.revision::text) AS "itemRevision",
          -- POL = the line number printed on the CUSTOMER's own purchase
          -- order, off the SAME sol / rev_jwl joins as the revision above: SO
          -- line first, else the JWSO line (ADR-236). Never sol.line_no,
          -- which is OUR line number.
          ${polSql('sol', 'rev_jwl')} AS "clientPoLineNo",
          -- WHAT is being made. A job-card number says which job, not which
          -- part, so the item name rides along beside the code off the items
          -- LEFT JOIN that is already here for i.code. The QC-log query below
          -- has selected it all along; the queue was the one place it was
          -- missing, which is why the board could show a JC with no part.
          i.name AS "itemName",
          ${soOrJwCodeSql('so', 'rev_jwl')} AS "soCode", so.internal_so_no AS "soInternalNo",
          so.customer_name AS "customer", jc.due_date AS "dueDate",
          vos.qc_pending AS "qcPending", ${SO_QTY_SQL} AS "soQty", jc.order_qty AS "jcQty",
          vos.qc_accepted_qty AS "qcAcceptedQty", ${OP_DEVIATED_NOW_SQL} AS "qcRejectedQty",
          (SELECT MAX(ol.log_date) FROM public.op_log ol
            WHERE ol.jc_op_id = vos.jc_op_id AND ol.log_type = 'complete') AS "lastComplete",
          jc.created_at AS "jcCreatedAt", jo.created_at AS "opCreatedAt",
          ${createdByNameSql(sql`jo.created_by`)} AS "opCreatedByName"
        FROM public.v_jc_op_status vos
        JOIN public.jc_ops jo ON jo.id = vos.jc_op_id AND jo.deleted_at IS NULL
        JOIN public.job_cards jc ON jc.id = vos.job_card_id AND jc.deleted_at IS NULL
        LEFT JOIN public.items i ON i.id = jc.item_id
        LEFT JOIN public.sales_order_lines sol
          ON sol.id = jc.source_so_line_id AND sol.deleted_at IS NULL
        LEFT JOIN public.job_work_order_lines rev_jwl
          ON rev_jwl.id = jc.source_jw_line_id AND rev_jwl.deleted_at IS NULL
        LEFT JOIN public.sales_orders so
          ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
        WHERE vos.company_id = ${companyId}::uuid
          AND (vos.qc_required OR vos.op_type = 'qc')
          AND vos.qc_pending > 0
        ORDER BY jc.created_at DESC, jc.id DESC, vos.op_seq, vos.jc_op_id
      `),

      // 2. Every QC op_log row (for attempt counts, FPY, rework). Ordered so
      // each op's entries arrive oldest-first — entry[0] is the first attempt.
      tx.execute(sql`
        SELECT
          l.jc_op_id AS "jcOpId", jc.code AS "jcCode",
          to_char(jc.jc_date, 'YYYY-MM-DD') AS "jcDate", jo.op_seq AS "opSeq",
          jo.operation, i.code AS "itemCode",
          -- Same live SO-line read as the queue query above: cast to text so a
          -- pre-0119 database cannot hand the UI a number, null for cards with no
          -- SO behind them, and never items.revision. It reaches the Rework tab
          -- through the per-op group built from these rows.
          COALESCE(${drawingRevOf(sql`jc.item_revision_id`)}, sol.revision::text, rev_jwl.revision::text) AS "itemRevision",
          -- POL = the line number printed on the CUSTOMER's own purchase
          -- order, off the SAME sol / rev_jwl joins as the revision above: SO
          -- line first, else the JWSO line (ADR-236). Never sol.line_no,
          -- which is OUR line number.
          ${polSql('sol', 'rev_jwl')} AS "clientPoLineNo",
          i.name AS "itemName", ${soOrJwCodeSql('so', 'rev_jwl')} AS "soCode",
          so.internal_so_no AS "soInternalNo",
          l.qty AS "qty", l.reject_qty AS "rejectQty", l.log_date AS "logDate",
          COALESCE(NULLIF(l.operator_name, ''), '(unknown)') AS "inspector",
          jo.created_at AS "opCreatedAt",
          ${createdByNameSql(sql`jo.created_by`)} AS "opCreatedByName"
        FROM public.op_log l
        JOIN public.jc_ops jo ON jo.id = l.jc_op_id AND jo.deleted_at IS NULL
        JOIN public.job_cards jc ON jc.id = jo.job_card_id AND jc.deleted_at IS NULL
        LEFT JOIN public.items i ON i.id = jc.item_id
        LEFT JOIN public.sales_order_lines sol
          ON sol.id = jc.source_so_line_id AND sol.deleted_at IS NULL
        LEFT JOIN public.job_work_order_lines rev_jwl
          ON rev_jwl.id = jc.source_jw_line_id AND rev_jwl.deleted_at IS NULL
        LEFT JOIN public.sales_orders so
          ON so.id = sol.sales_order_id AND so.deleted_at IS NULL
        WHERE l.company_id = ${companyId}::uuid AND l.log_type = 'qc'
        ORDER BY l.jc_op_id, l.log_date, l.id
      `),

      // 3. Active assignments → queue "Assigned To".
      tx.execute(sql`
        SELECT jc_op_id AS "jcOpId", inspector_name AS "inspectorName"
        FROM public.qc_assignments
        WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL
      `),

      // 4. Active users → Assign modal options.
      tx.execute(sql`
        SELECT id, COALESCE(NULLIF(full_name, ''), email) AS "name", role::text AS "role"
        FROM public.users
        WHERE company_id = ${companyId}::uuid AND is_active = true AND deleted_at IS NULL
        ORDER BY "name"
      `),

      // 5. Every NC (for the rejection Pareto — ALL records, legacy L18835).
      tx.execute(sql`
        SELECT reason_category AS "reason", rejected_qty AS "rejectedQty",
               item_code_text AS "itemCode"
        FROM public.nc_register
        WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL
          AND status <> 'cancelled' -- ADR-346: a cancelled NC was no rejection
        ORDER BY id
      `),
    ]);

    const logs = logRes as unknown as QcLogDbRow[];
    const assignments = assignRes as unknown as Array<{ jcOpId: string; inspectorName: string }>;
    const assignMap = new Map(assignments.map((a) => [a.jcOpId, a.inspectorName]));

    // ── Group QC logs by op ──
    const groups = new Map<string, OpGroup>();
    for (const r of logs) {
      let g = groups.get(r.jcOpId);
      if (!g) {
        g = {
          jcOpId: r.jcOpId,
          jcCode: r.jcCode,
          jcDate: r.jcDate ?? null,
          opSeq: Number(r.opSeq),
          // display rule — see opSrNo in @innovic/shared
          operation: r.operation ?? `Op ${opSrNo(Number(r.opSeq))}`,
          itemCode: r.itemCode ?? null,
          itemRevision: r.itemRevision ?? null,
          clientPoLineNo: r.clientPoLineNo ?? null,
          itemName: r.itemName ?? null,
          soCode: r.soCode ?? null,
          soInternalNo: r.soInternalNo ?? null,
          opCreatedAt: tsOrNull(r.opCreatedAt),
          opCreatedByName: r.opCreatedByName ?? null,
          entries: [],
        };
        groups.set(r.jcOpId, g);
      }
      g.entries.push(r);
    }
    const attemptByOp = new Map<string, number>();
    for (const g of groups.values()) attemptByOp.set(g.jcOpId, g.entries.length);

    // ── Queue ──
    const queue: QcCommandQueueRow[] = (pendingRes as unknown as PendingDbRow[]).map((r) => {
      const since = dateOnly(r.lastComplete) ?? dateOnly(r.jcCreatedAt);
      const dueDate = dateOnly(r.dueDate);
      return {
        jcOpId: r.jcOpId,
        jcCode: r.jcCode,
        jcDate: r.jcDate ?? null,
        opSeq: Number(r.opSeq),
        operation: r.operation ?? '',
        itemCode: r.itemCode ?? null,
        itemRevision: r.itemRevision ?? null,
        clientPoLineNo: r.clientPoLineNo ?? null,
        itemName: r.itemName ?? null,
        soCode: r.soCode ?? null,
        soInternalNo: r.soInternalNo ?? null,
        createdAt: tsOrNull(r.opCreatedAt),
        createdByName: r.opCreatedByName ?? null,
        customer: r.customer ?? null,
        pendingQty: Number(r.qcPending ?? 0),
        soQty: r.soQty != null ? Number(r.soQty) : null,
        jcQty: r.jcQty != null ? Number(r.jcQty) : null,
        qcAcceptedQty: Number(r.qcAcceptedQty ?? 0),
        qcRejectedQty: Number(r.qcRejectedQty ?? 0),
        ageDays: daysBetween(since, today),
        attemptNo: (attemptByOp.get(r.jcOpId) ?? 0) + 1,
        isOverdue: dueDate !== null && dueDate < today,
        dueDate,
        assignedTo: assignMap.get(r.jcOpId) ?? null,
      };
    });

    // ── First-Pass Yield ──
    const allGroups = [...groups.values()];
    const isFirstPass = (g: OpGroup): boolean =>
      g.entries.length === 1 && Number(g.entries[0]!.rejectQty) === 0;
    const fpyTotal = allGroups.length;
    const fpyPassed = allGroups.filter(isFirstPass).length;

    const byOpAcc = new Map<string, { total: number; passed: number }>();
    const byInspAcc = new Map<string, { total: number; passed: number }>();
    const byItemAcc = new Map<string, { name: string; total: number; passed: number }>();
    for (const g of allGroups) {
      const ok = isFirstPass(g);
      const op = byOpAcc.get(g.operation) ?? { total: 0, passed: 0 };
      op.total += 1;
      if (ok) op.passed += 1;
      byOpAcc.set(g.operation, op);

      const insp = g.entries[0]!.inspector;
      const ip = byInspAcc.get(insp) ?? { total: 0, passed: 0 };
      ip.total += 1;
      if (ok) ip.passed += 1;
      byInspAcc.set(insp, ip);

      const code = g.itemCode ?? '—';
      const it = byItemAcc.get(code) ?? { name: g.itemName ?? '', total: 0, passed: 0 };
      it.total += 1;
      if (ok) it.passed += 1;
      byItemAcc.set(code, it);
    }
    const toGroupRows = (m: Map<string, { total: number; passed: number }>): QcFpyGroupRow[] =>
      [...m.entries()]
        .map(([name, v]) => ({
          name,
          total: v.total,
          passed: v.passed,
          pct: pct(v.passed, v.total),
        }))
        .sort((a, b) => a.pct - b.pct || a.name.localeCompare(b.name));
    const byItem: QcFpyItemRow[] = [...byItemAcc.entries()]
      .map(([code, v]) => ({
        code,
        name: v.name,
        total: v.total,
        passed: v.passed,
        pct: pct(v.passed, v.total),
      }))
      .sort((a, b) => a.pct - b.pct || a.code.localeCompare(b.code))
      .slice(0, 10);

    // ── Rework ──
    const rework: QcReworkRow[] = allGroups
      .filter((g) => g.entries.length > 1 || Number(g.entries[0]!.rejectQty) > 0)
      .map((g) => {
        const first = dateOnly(g.entries[0]!.logDate);
        const last = dateOnly(g.entries[g.entries.length - 1]!.logDate);
        return {
          jcOpId: g.jcOpId,
          jcCode: g.jcCode,
          jcDate: g.jcDate,
          opSeq: g.opSeq,
          operation: g.operation,
          itemCode: g.itemCode,
          itemRevision: g.itemRevision,
          clientPoLineNo: g.clientPoLineNo,
          // The per-op group has carried the item name since it was added for
          // the FPY by-item table; the Rework tab simply never passed it on.
          itemName: g.itemName,
          soCode: g.soCode,
          soInternalNo: g.soInternalNo,
          createdAt: g.opCreatedAt,
          createdByName: g.opCreatedByName,
          attempts: g.entries.length,
          totalRejected: g.entries.reduce((s, e) => s + Number(e.rejectQty), 0),
          firstEntry: first,
          lastEntry: last,
          daysElapsed: daysBetween(first, last ?? today),
        };
      })
      .sort((a, b) => b.attempts - a.attempts || a.jcOpId.localeCompare(b.jcOpId));

    const inspectors = inspectorRes as unknown as QcInspectorOption[];

    // ── Rejection Pareto (legacy _qccRenderPareto: group ALL NCs by reason,
    // sort by rejected qty desc, % of total qty, top-3 item codes) ──
    interface NcRow {
      reason: string | null;
      rejectedQty: string | number | null;
      itemCode: string | null;
    }
    const reasonAcc = new Map<string, { count: number; qty: number; items: Map<string, number> }>();
    for (const nc of paretoRes as unknown as NcRow[]) {
      const reason = nc.reason ?? 'other';
      const acc = reasonAcc.get(reason) ?? { count: 0, qty: 0, items: new Map() };
      acc.count += 1;
      acc.qty += Number(nc.rejectedQty ?? 0);
      if (nc.itemCode) acc.items.set(nc.itemCode, (acc.items.get(nc.itemCode) ?? 0) + 1);
      reasonAcc.set(reason, acc);
    }
    const paretoSorted = [...reasonAcc.entries()].sort(
      (a, b) => b[1].qty - a[1].qty || a[0].localeCompare(b[0]),
    );
    const paretoTotalQty = paretoSorted.reduce((s, [, v]) => s + v.qty, 0);
    const paretoRows: QcParetoRow[] = paretoSorted.map(([reason, v]) => ({
      reason,
      count: v.count,
      rejectedQty: v.qty,
      pct: paretoTotalQty > 0 ? Math.round((v.qty / paretoTotalQty) * 100) : 0,
      topItems: [...v.items.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([code]) => code)
        .join(', '),
    }));
    const pareto: QcCommandPareto = {
      rows: paretoRows,
      totalCount: paretoSorted.reduce((s, [, v]) => s + v.count, 0),
      totalQty: paretoTotalQty,
    };

    // ── Inspector Performance (legacy _qccRenderInspector: per-inspector over
    // ALL QC entries + current assigned load; Avg-Hrs dropped — no hours data) ──
    const inspAcc = new Map<
      string,
      { inspections: number; accepted: number; rejected: number; jcs: Set<string> }
    >();
    for (const l of logs) {
      const name = l.inspector || '(unknown)';
      const acc = inspAcc.get(name) ?? {
        inspections: 0,
        accepted: 0,
        rejected: 0,
        jcs: new Set<string>(),
      };
      acc.inspections += 1;
      acc.accepted += Number(l.qty);
      acc.rejected += Number(l.rejectQty);
      acc.jcs.add(l.jcCode);
      inspAcc.set(name, acc);
    }
    const loadByInspector = new Map<string, number>();
    for (const a of assignments) {
      loadByInspector.set(a.inspectorName, (loadByInspector.get(a.inspectorName) ?? 0) + 1);
    }
    // Inspectors with a current load but no entries yet still appear (legacy).
    for (const name of loadByInspector.keys()) {
      if (!inspAcc.has(name)) {
        inspAcc.set(name, { inspections: 0, accepted: 0, rejected: 0, jcs: new Set<string>() });
      }
    }
    const inspectorPerf: QcInspectorPerfRow[] = [...inspAcc.entries()]
      .map(([name, v]) => {
        const tot = v.accepted + v.rejected;
        return {
          name,
          inspections: v.inspections,
          jcs: v.jcs.size,
          accepted: v.accepted,
          rejected: v.rejected,
          rejRate: tot > 0 ? Math.round((v.rejected / tot) * 100) : 0,
          currentLoad: loadByInspector.get(name) ?? 0,
        };
      })
      .sort((a, b) => b.inspections - a.inspections || a.name.localeCompare(b.name));

    const byOperation = toGroupRows(byOpAcc);
    const byInspector = [...byInspAcc.entries()]
      .map(([name, v]) => ({
        name,
        total: v.total,
        passed: v.passed,
        pct: pct(v.passed, v.total),
      }))
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
    const { limit, orderCode } = query;
    // ADR-267 — the order dropdown narrows the Queue and Rework lists and their
    // totals. The stats strip, FPY, Pareto and inspector figures stay whole-company.
    const orderQueue = orderCode ? queue.filter((q) => q.soCode === orderCode) : queue;
    const orderRework = orderCode ? rework.filter((r) => r.soCode === orderCode) : rework;
    const sortedQueue = sortQueue(orderQueue, query.queueSort);

    // Stats + totals are over EVERY row; only the table bodies are paged.
    return {
      stats: {
        pendingOps: queue.length,
        overdue: queue.filter((q) => q.isOverdue).length,
        oldestAgeDays: queue.reduce((m, q) => Math.max(m, q.ageDays), 0),
        reworkItems: queue.filter((q) => q.attemptNo > 1).length,
        fpyPct: pct(fpyPassed, fpyTotal),
      },
      totals: {
        queue: orderQueue.length,
        fpyByOperation: byOperation.length,
        fpyByInspector: byInspector.length,
        fpyByItem: byItem.length,
        pareto: paretoRows.length,
        inspectorPerf: inspectorPerf.length,
        rework: orderRework.length,
      },
      queue: pageOf(sortedQueue, limit, query.queueOffset),
      fpy: {
        overallPct: pct(fpyPassed, fpyTotal),
        total: fpyTotal,
        passed: fpyPassed,
        byOperation: pageOf(byOperation, limit, query.fpyOpOffset),
        byInspector: pageOf(byInspector, limit, query.fpyInspOffset),
        // Top 10 by design — always one page.
        byItem,
      },
      rework: pageOf(orderRework, limit, query.reworkOffset),
      pareto: { ...pareto, rows: pageOf(pareto.rows, limit, query.paretoOffset) },
      inspectorPerf: pageOf(inspectorPerf, limit, query.inspectorOffset),
      inspectors,
    };
  });
}

/**
 * Resolves a user's display name, SHORT (`Jinal Jayantibhai Rohit` → `Jinal R.`).
 *
 * The SQL is untouched on purpose — the e-mail fallback still happens in the
 * database, and `shortName` hands an address back unchanged — so there is one
 * rule for the stored form and it is the same rule the web side applies.
 * Inspector Performance keys on this TEXT (it matches `op_log.operator_name`
 * against `qc_assignments.inspector_name`), so a long name written here would
 * split one person into two rows.
 */
async function userName(tx: DbTransaction, userId: string): Promise<string> {
  const rows = (await tx.execute(sql`
    SELECT COALESCE(NULLIF(full_name, ''), email) AS "name"
    FROM public.users WHERE id = ${userId}::uuid
  `)) as unknown as Array<{ name: string }>;
  return shortName(rows[0]?.name) || 'Unknown';
}

/** Verifies the jc_op exists in the caller's company; throws NotFound otherwise. */
interface QcCall {
  /** "JC-0123 · Op 20" */
  label: string;
  operation: string | null;
  /** The JC's due date, or today when it is blank or already past. */
  taskDue: string;
}

/** Lock the op row (two Assigns on one call take turns, §20.3) and read what
 *  its task needs. 404 when the op is gone or in another company. */
async function lockQcCall(tx: DbTransaction, companyId: string, jcOpId: string): Promise<QcCall> {
  const rows = (await tx.execute(sql`
    SELECT jc.code AS "jcCode", jo.op_seq AS "opSeq", jo.operation,
           to_char(jc.due_date, 'YYYY-MM-DD') AS "dueDate",
           (SELECT vos.qc_pending FROM public.v_jc_op_status vos
             WHERE vos.jc_op_id = jo.id) AS "qcPending"
    FROM public.jc_ops jo
    JOIN public.job_cards jc ON jc.id = jo.job_card_id
    WHERE jo.id = ${jcOpId}::uuid AND jo.company_id = ${companyId}::uuid
      AND jo.deleted_at IS NULL
    FOR UPDATE OF jo
  `)) as unknown as Array<{
    jcCode: string;
    opSeq: number;
    operation: string | null;
    dueDate: string | null;
    qcPending: number | string | null;
  }>;
  const r = rows[0];
  if (!r) throw new NotFoundError('Operation not found. Refresh the page.');
  // An inspected call would raise a task that nothing ever closes (the ADR-190
  // auto-close runs only when an inspection is logged).
  if (Number(r.qcPending ?? 0) <= 0) {
    throw new ConflictError(
      `${r.jcCode} Op ${opSrNo(Number(r.opSeq))} has nothing left to inspect. Refresh the page.`,
    );
  }
  const today = istToday();
  return {
    label: `${r.jcCode} · Op ${opSrNo(Number(r.opSeq))}`,
    operation: r.operation,
    taskDue: r.dueDate && r.dueDate >= today ? r.dueDate : today,
  };
}

/** Upserts the single active assignment for an op (insert, or update if present). */
async function upsertAssignment(
  tx: DbTransaction,
  args: {
    companyId: string;
    jcOpId: string;
    inspectorUserId: string;
    inspectorName: string;
    note: string | null;
    assignedByText: string | null;
    call: QcCall;
  },
  user: AuthContext,
): Promise<string | null> {
  const existing = await tx
    .select({ id: qcAssignments.id, taskId: qcAssignments.taskId })
    .from(qcAssignments)
    .where(
      and(
        eq(qcAssignments.companyId, args.companyId),
        eq(qcAssignments.jcOpId, args.jcOpId),
        isNull(qcAssignments.deletedAt),
      ),
    )
    .limit(1);

  // ADR-298: the inspector's Task Board task — raised, or moved to them.
  const task = await raiseOrMoveQcCallTask(
    tx,
    {
      companyId: args.companyId,
      jcOpId: args.jcOpId,
      currentTaskId: existing[0]?.taskId ?? null,
      inspectorUserId: args.inspectorUserId,
      callLabel: args.call.label,
      operation: args.call.operation,
      dueDate: args.call.taskDue,
      note: args.note,
    },
    user,
  );
  // An inspector without the Task Board keeps the old task id: that task was
  // left with its holder, and a later Assign to someone who can moves it.
  const taskId = task?.id ?? existing[0]?.taskId ?? null;

  if (existing.length > 0) {
    await tx
      .update(qcAssignments)
      .set({
        inspectorUserId: args.inspectorUserId,
        inspectorName: args.inspectorName,
        note: args.note,
        assignedByText: args.assignedByText,
        taskId,
        updatedBy: user.id,
        updatedAt: new Date(),
      })
      .where(eq(qcAssignments.id, existing[0]!.id));
  } else {
    await tx.insert(qcAssignments).values({
      companyId: args.companyId,
      jcOpId: args.jcOpId,
      inspectorUserId: args.inspectorUserId,
      inspectorName: args.inspectorName,
      note: args.note,
      assignedByText: args.assignedByText,
      taskId,
      createdBy: user.id,
      updatedBy: user.id,
    });
  }
  return task?.code ?? null;
}

/** Pick Up — assign this op to the calling QC user. */
export async function pickUpQc(
  input: QcPickUpInput,
  user: AuthContext,
): Promise<QcAssignmentResult> {
  const companyId = requireCompany(user);
  // ADR-035: the matrix decides, not an inline role list. Taking an op for
  // yourself is `entry` on the QC Call Register form (QC dept). The old
  // QC_WRITERS check let a manager whose QC tier is L1 view-only pick up work,
  // and blocked an L2/L3 QC hand whose derived role happened to be `operator`.
  // Admins bypass inside requireFormAccess.
  await requireFormAccess(user, 'qc_submit', 'entry');
  return withUserContext(user, async (tx) => {
    const call = await lockQcCall(tx, companyId, input.jcOpId);
    const me = await userName(tx, user.id);
    const taskCode = await upsertAssignment(
      tx,
      {
        companyId,
        jcOpId: input.jcOpId,
        inspectorUserId: user.id,
        inspectorName: me,
        note: null,
        assignedByText: me,
        call,
      },
      user,
    );
    return { jcOpId: input.jcOpId, inspectorName: me, taskCode };
  });
}

/** Assign — allocate an op to another inspector (qc_submit `advance`). */
export async function assignQc(
  input: QcAssignInput,
  user: AuthContext,
): Promise<QcAssignmentResult> {
  const companyId = requireCompany(user);
  // Re-assigning ANOTHER person's queue moves saved work on to the next
  // inspector, so it is `advance` rather than `entry` — L2 and above, plus L4
  // (ADR-231).
  await requireFormAccess(user, 'qc_submit', 'advance');
  return withUserContext(user, async (tx) => {
    const call = await lockQcCall(tx, companyId, input.jcOpId);
    const inspectorRows = (await tx.execute(sql`
      SELECT COALESCE(NULLIF(full_name, ''), email) AS "name"
      FROM public.users
      WHERE id = ${input.inspectorUserId}::uuid
        AND company_id = ${companyId}::uuid AND deleted_at IS NULL
    `)) as unknown as Array<{ name: string }>;
    if (inspectorRows.length === 0) throw new NotFoundError('Inspector not found');
    // Short, for the same reason as userName above: this is what lands in
    // qc_assignments.inspector_name and what the performance table matches on.
    const inspectorName = shortName(inspectorRows[0]!.name) || 'Unknown';
    const assignedBy = await userName(tx, user.id);
    const taskCode = await upsertAssignment(
      tx,
      {
        companyId,
        jcOpId: input.jcOpId,
        inspectorUserId: input.inspectorUserId,
        inspectorName,
        note: input.note ?? null,
        assignedByText: assignedBy,
        call,
      },
      user,
    );
    return { jcOpId: input.jcOpId, inspectorName, taskCode };
  });
}
