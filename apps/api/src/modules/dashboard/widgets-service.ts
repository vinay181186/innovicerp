// Widgets view data — mirror of legacy _dashWidgets render fns (L3495). Each
// data widget's numbers are computed server-side; the web renders the card.
// my_alerts + quick_links are composed client-side (alerts query + registry).

import type { ListWidgetsResponse, WidgetData } from '@innovic/shared';
import { DASHBOARD_WIDGETS } from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { AuthorizationError } from '../../lib/errors';
import { readJcStatusCounts } from '../../lib/jc-status-counts';
import { canSeeWidget, type DashAccess, loadAccess } from './access';
import { getConfig } from './config-service';
import { getMachineLoading } from '../machine-loading/service';
import { readBelowReorder } from '../store-inventory/reorder-rule';
import { istToday } from './personal/util';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};
type Row = Record<string, string | number | null>;
async function q(tx: DbTransaction, text: string): Promise<Row[]> {
  return (await tx.execute(sql.raw(text))) as unknown as Row[];
}
const num = (v: string | number | null | undefined): number => Number(v ?? 0) || 0;

function shell(key: string): WidgetData {
  const def = DASHBOARD_WIDGETS.find((w) => w.key === key)!;
  return {
    key: def.key,
    label: def.label,
    icon: def.icon,
    color: def.color,
    dept: def.dept,
    navPage: def.navPage,
    emptyText: null,
    stats: [],
    bars: [],
    rows: [],
  };
}

async function computeWidget(
  tx: DbTransaction,
  cid: string,
  userId: string,
  today: string,
  key: string,
  mlBars: WidgetData['bars'],
): Promise<WidgetData> {
  const w = shell(key);
  const d7 = new Date(Date.now() + 7 * 86400000 + 5.5 * 3600000).toISOString().slice(0, 10);

  switch (key) {
    case 'open_sos': {
      const r = (
        await q(
          tx,
          `SELECT COUNT(*)::int AS sos, COALESCE(SUM(order_qty),0)::int AS qty,
          COUNT(*) FILTER (WHERE due_min IS NOT NULL AND due_min <= '${d7}')::int AS due7 FROM (
            SELECT so.id, COALESCE(SUM(sol.order_qty),0) AS order_qty, MIN(sol.due_date) AS due_min
            FROM sales_orders so LEFT JOIN sales_order_lines sol ON sol.sales_order_id=so.id AND sol.deleted_at IS NULL
            WHERE so.company_id='${cid}'::uuid AND so.status='open' AND so.deleted_at IS NULL GROUP BY so.id) x`,
        )
      )[0];
      w.stats = [
        { label: 'SOs', value: num(r?.['sos']), tone: 'cyan' },
        { label: 'Total Qty', value: num(r?.['qty']), tone: null },
        {
          label: 'Due 7 days',
          value: num(r?.['due7']),
          tone: num(r?.['due7']) > 0 ? 'red' : 'green',
        },
      ];
      break;
    }
    case 'jc_status': {
      // Level: one row per Job Card — the SAME reader as the Production
      // Dashboard counters (lib/jc-status-counts.ts, §26.3).
      const c = await readJcStatusCounts(tx, cid);
      w.stats = [
        { label: 'Open', value: c.open, tone: 'amber' },
        { label: 'Completed', value: c.complete, tone: 'green' },
        { label: 'Total', value: c.total, tone: null },
        { label: 'No Ops', value: c.noOps, tone: c.noOps > 0 ? 'red' : null },
      ];
      break;
    }
    case 'running_machines': {
      const rows = await q(
        tx,
        `SELECT m.code AS machine, jc.code AS jc, o.operation FROM running_ops ro
          JOIN jc_ops o ON o.id=ro.jc_op_id JOIN job_cards jc ON jc.id=o.job_card_id
          LEFT JOIN machines m ON m.id=ro.machine_id
          WHERE ro.company_id='${cid}'::uuid AND ro.status='running' LIMIT 5`,
      );
      w.rows = rows.map((r) => ({
        left: String(r['machine'] ?? '—'),
        mid: String(r['jc'] ?? ''),
        right: String(r['operation'] ?? ''),
      }));
      w.emptyText = 'No machines running';
      break;
    }
    case 'machine_loading': {
      w.bars = mlBars;
      w.emptyText = 'No machines';
      break;
    }
    case 'qc_pending': {
      const opPend = num(
        (
          await q(
            tx,
            `SELECT COUNT(*)::int AS c FROM v_jc_op_status WHERE company_id='${cid}'::uuid AND qc_pending > 0`,
          )
        )[0]?.['c'],
      );
      const grnPend = num(
        (
          await q(
            tx,
            // GRN headers with a live line still QC 'pending'; deleted and
            // cancelled GRN headers out — same rule as the GRN QC Pending widget.
            `SELECT COUNT(DISTINCT g.id)::int AS c FROM goods_receipt_notes g JOIN goods_receipt_note_lines gl ON gl.goods_receipt_note_id=g.id AND gl.qc_status='pending' AND gl.deleted_at IS NULL WHERE g.company_id='${cid}'::uuid AND g.deleted_at IS NULL AND g.cancelled_at IS NULL`,
          )
        )[0]?.['c'],
      );
      w.stats = [
        { label: 'QC Ops Pending', value: opPend, tone: 'amber' },
        { label: 'GRN QC Pending', value: grnPend, tone: 'amber' },
      ];
      break;
    }
    case 'stock_alerts': {
      // Level: one row per item master; deleted items out. Below reorder =
      // readBelowReorder, THE rule (store-inventory/reorder-rule.ts —
      // reorderable type, Reorder Level > 0, Available + On PO < Reorder
      // Level), the same call the Production Dashboard makes. Zero stock = on
      // hand = 0 (not <= 0), the same SQL as production-dashboard zeroStockCount.
      const below = (await readBelowReorder(tx, cid)).length;
      const zero = num(
        (
          await q(
            tx,
            `SELECT COUNT(*) FILTER (WHERE COALESCE(vs.on_hand_qty,0) = 0)::int AS c FROM items i
          LEFT JOIN v_item_stock vs ON vs.item_id=i.id AND vs.company_id=i.company_id
          WHERE i.company_id='${cid}'::uuid AND i.deleted_at IS NULL`,
          )
        )[0]?.['c'],
      );
      w.stats = [
        { label: 'Below Reorder', value: below, tone: below > 0 ? 'amber' : 'green' },
        { label: 'Zero stock', value: zero, tone: zero > 0 ? 'red' : 'green' },
      ];
      break;
    }
    case 'pr_pending': {
      const r = (
        await q(
          tx,
          // PRs have no approval (owner rule 2026-10-31): 'open' and the
          // older 'approved' both mean ready for a PO.
          `SELECT
          COUNT(*) FILTER (WHERE status IN ('open','approved'))::int AS ready,
          COUNT(*) FILTER (WHERE status='po_created')::int AS pocreated
          FROM purchase_requests WHERE company_id='${cid}'::uuid AND deleted_at IS NULL`,
        )
      )[0];
      w.stats = [
        { label: 'Ready for PO', value: num(r?.['ready']), tone: 'amber' },
        { label: 'PO Created', value: num(r?.['pocreated']), tone: 'green' },
      ];
      break;
    }
    case 'po_status': {
      // Level: one row per PO header; deleted POs out. Open = status IN
      // ('open','partial','qc_pending') — the sc-dashboard / production-
      // dashboard openPos predicate. Total = every live PO except cancelled
      // (drafts and closed included).
      const r = (
        await q(
          tx,
          `SELECT COUNT(*) FILTER (WHERE status IN ('open','partial','qc_pending'))::int AS open,
          COUNT(*) FILTER (WHERE status <> 'cancelled')::int AS total
          FROM purchase_orders WHERE company_id='${cid}'::uuid AND deleted_at IS NULL`,
        )
      )[0];
      w.stats = [
        { label: 'Open', value: num(r?.['open']), tone: 'amber' },
        { label: 'Total', value: num(r?.['total']), tone: null },
      ];
      break;
    }
    case 'cost_summary': {
      // Level: PO line value (qty x rate, basic), summed. Left out: deleted and
      // cancelled PO headers, deleted lines. ADR-320 (0262 approved_qty): a
      // draft counts only what was approved before (approved_qty x rate; a
      // never-approved draft, or a line added since, counts 0); every other
      // live PO counts qty x rate. Buckets by po_type: Material = not job_work /
      // outsource / service; Outsource = job_work + outsource; Service = service.
      const r = (
        await q(
          tx,
          `SELECT
          COALESCE(SUM(v.val) FILTER (WHERE v.po_type NOT IN ('job_work','outsource','service')),0) AS mat,
          COALESCE(SUM(v.val) FILTER (WHERE v.po_type IN ('job_work','outsource')),0) AS osp,
          COALESCE(SUM(v.val) FILTER (WHERE v.po_type = 'service'),0) AS svc
          FROM (
            SELECT po.po_type::text AS po_type,
              (CASE WHEN po.status = 'draft' THEN COALESCE(pol.approved_qty,0) ELSE pol.qty END) * pol.rate AS val
            FROM purchase_order_lines pol
            JOIN purchase_orders po ON po.id=pol.purchase_order_id AND po.company_id=pol.company_id
              AND po.deleted_at IS NULL AND po.status <> 'cancelled'
            WHERE pol.company_id='${cid}'::uuid AND pol.deleted_at IS NULL) v`,
        )
      )[0];
      const mat = Math.round(num(r?.['mat'])),
        osp = Math.round(num(r?.['osp']));
      const svc = Math.round(num(r?.['svc']));
      w.stats = [
        { label: 'Material', value: `₹${mat}`, tone: 'blue' },
        { label: 'Outsource', value: `₹${osp}`, tone: 'amber' },
        { label: 'Service', value: `₹${svc}`, tone: 'purple' },
        { label: 'Total', value: `₹${mat + osp + svc}`, tone: 'green' },
      ];
      break;
    }
    case 'my_tasks': {
      const r = (
        await q(
          tx,
          `SELECT
          COUNT(*) FILTER (WHERE status='todo')::int AS todo,
          COUNT(*) FILTER (WHERE status='in_progress')::int AS inprog,
          COUNT(*) FILTER (WHERE status NOT IN ('completed','cancelled') AND due_date IS NOT NULL AND due_date < '${today}')::int AS overdue
          FROM tasks WHERE company_id='${cid}'::uuid AND assigned_to='${userId}'::uuid AND deleted_at IS NULL`,
        )
      )[0];
      // Level: the caller's own tasks (assigned_to = me), deleted out. Overdue
      // leaves out completed and cancelled tasks.
      w.stats = [
        // Same colours as the Task Board strip and badge (tasks/lib/format.ts
        // TASK_STATUS_TONE): To Do grey, In Progress amber.
        { label: 'To Do', value: num(r?.['todo']), tone: 'grey' },
        { label: 'In Progress', value: num(r?.['inprog']), tone: 'amber' },
        { label: 'Overdue', value: num(r?.['overdue']), tone: 'red' },
      ];
      break;
    }
    case 'so_progress': {
      const rows = await q(
        tx,
        `SELECT so.code || COALESCE(' · ' || NULLIF(btrim(so.internal_so_no), ''), '') AS code, COALESCE(SUM(sol.order_qty),0)::int AS order_qty,
          COALESCE(SUM(rdy.ready),0)::int AS done FROM sales_orders so
          JOIN sales_order_lines sol ON sol.sales_order_id=so.id AND sol.deleted_at IS NULL
          LEFT JOIN LATERAL (
            SELECT COALESCE(SUM(x.eff),0) AS ready FROM (
              SELECT DISTINCT ON (jc.id) CASE
                WHEN vs.op_type='qc' OR vs.qc_required THEN vs.qc_accepted_qty
                WHEN vs.op_type='outsource' AND vs.computed_status='complete' THEN vs.input_avail
                WHEN vs.op_type='outsource' THEN 0 ELSE vs.completed_qty END AS eff
              FROM job_cards jc JOIN v_jc_op_status vs ON vs.job_card_id=jc.id
              WHERE jc.source_so_line_id=sol.id AND jc.deleted_at IS NULL
              ORDER BY jc.id, vs.op_seq DESC) x) rdy ON TRUE
          WHERE so.company_id='${cid}'::uuid AND so.status='open' AND so.deleted_at IS NULL
          GROUP BY so.id, so.code`,
      );
      const list = rows
        .map((r) => ({
          code: String(r['code'] ?? ''),
          oq: num(r['order_qty']),
          done: num(r['done']),
        }))
        .map((s) => ({
          ...s,
          pct: s.oq > 0 ? Math.min(100, Math.round((s.done / s.oq) * 100)) : 0,
        }))
        .sort((x, y) => x.pct - y.pct)
        .slice(0, 5);
      w.bars = list.map((s) => ({
        label: s.code,
        pct: s.pct,
        tone: s.pct >= 100 ? 'green' : 'cyan',
      }));
      w.emptyText = 'No open SOs';
      break;
    }
    case 'grn_pending': {
      // Level: one row per GRN header with live lines still QC 'pending'.
      // Left out: deleted and cancelled GRN headers, deleted lines. mid = the
      // pending lines' item code from the items master (item_code_text only as
      // fallback, §26.6): first code, plus " +n" for more; right = pending
      // received qty.
      const rows = await q(
        tx,
        `SELECT g.code,
          (array_agg(COALESCE(i.code, gl.item_code_text) ORDER BY gl.line_no, gl.id))[1] AS first_code,
          COUNT(DISTINCT COALESCE(i.code, gl.item_code_text))::int AS codes,
          COALESCE(SUM(gl.received_qty),0)::numeric AS qty
          FROM goods_receipt_notes g
          JOIN goods_receipt_note_lines gl ON gl.goods_receipt_note_id=g.id AND gl.qc_status='pending' AND gl.deleted_at IS NULL
          LEFT JOIN items i ON i.id=gl.item_id
          WHERE g.company_id='${cid}'::uuid AND g.deleted_at IS NULL AND g.cancelled_at IS NULL
          GROUP BY g.id, g.code ORDER BY g.created_at DESC LIMIT 5`,
      );
      w.rows = rows.map((r) => {
        const extra = num(r['codes']) - 1;
        return {
          left: String(r['code'] ?? ''),
          mid: `${String(r['first_code'] ?? '')}${extra > 0 ? ` +${extra}` : ''}`,
          right: String(num(r['qty'])),
        };
      });
      w.emptyText = '✅ Nothing pending';
      break;
    }
    case 'daily_quick': {
      const r = (
        await q(
          tx,
          `SELECT COUNT(dr.id)::int AS reports, COALESCE(SUM(drl_cnt.cnt),0)::int AS tasks, COALESCE(SUM(drl_cnt.hrs),0)::numeric AS hours
          FROM daily_reports dr
          LEFT JOIN LATERAL (SELECT COUNT(*)::int AS cnt, COALESCE(SUM(hours),0)::numeric AS hrs FROM daily_report_lines WHERE daily_report_id=dr.id AND deleted_at IS NULL AND kind='work' AND to_time IS NOT NULL) drl_cnt ON TRUE
          WHERE dr.company_id='${cid}'::uuid AND dr.user_id='${userId}'::uuid AND dr.report_date='${today}' AND dr.deleted_at IS NULL`,
        )
      )[0];
      // Day Log (0222): a day row alone (opened by a timer or a reminder) and
      // its break lines are not a filing — only finished work entries count.
      const filed = num(r?.['tasks']) > 0;
      w.stats = filed
        ? [
            {
              label: 'Filed today',
              value: `${num(r?.['tasks'])} entries · ${num(r?.['hours']).toFixed(1)}h`,
              tone: 'green',
            },
          ]
        : [{ label: 'Today', value: 'No time logged', tone: 'amber' }];
      break;
    }
    default:
      break;
  }
  return w;
}

export async function getWidgets(user: AuthContext): Promise<ListWidgetsResponse> {
  const companyId = requireCompany(user);
  const a: DashAccess = await loadAccess(user);
  const cfg = await getConfig(user);
  const today = istToday();

  // Ordered, selected, access-permitted widget keys. null config = all in
  // registry order. my_alerts + quick_links are returned as shells (web
  // composes them) so the chosen order is preserved. ADR-327: a saved EMPTY
  // list means the person switched every widget off (old file: "No widgets
  // selected") — only a never-saved layout (null) means "all".
  const order = cfg.widgets ?? DASHBOARD_WIDGETS.map((w) => w.key);
  const dataKeys = new Set([
    'open_sos',
    'jc_status',
    'running_machines',
    'machine_loading',
    'qc_pending',
    'stock_alerts',
    'pr_pending',
    'po_status',
    'cost_summary',
    'my_tasks',
    'so_progress',
    'grn_pending',
    'daily_quick',
  ]);

  // Machine-loading widget reuses the existing per-machine utilization service,
  // only when the person may have the widget (same rule as the loop below).
  // Tones follow machine-loading/service.ts loadStatus (>1 Overloaded red,
  // >0.7 High Load amber, else green) — read from it, not re-cut here.
  let mlBars: WidgetData['bars'] = [];
  const mlDef = DASHBOARD_WIDGETS.find((w) => w.key === 'machine_loading');
  if (mlDef && canSeeWidget(a, mlDef) && order.includes('machine_loading')) {
    const ml = await getMachineLoading(user);
    mlBars = ml.machines.slice(0, 6).map((m) => ({
      label: m.machineCode,
      pct: Math.min(100, Math.round((m.loadPct ?? 0) * 100)),
      tone:
        m.loadStatus === 'Overloaded' ? 'red' : m.loadStatus === 'High Load' ? 'amber' : 'green',
    }));
  }

  return withUserContext(user, async (tx) => {
    const widgets: WidgetData[] = [];
    for (const key of order) {
      const def = DASHBOARD_WIDGETS.find((w) => w.key === key);
      if (!def) continue;
      if (!canSeeWidget(a, def)) continue;
      if (dataKeys.has(key)) {
        widgets.push(await computeWidget(tx, companyId, user.id, today, key, mlBars));
      } else {
        widgets.push(shell(key)); // my_alerts / quick_links — web composes
      }
    }
    return { widgets };
  });
}
