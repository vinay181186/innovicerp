// Machine-wise Production (F4, owner 2026-11-30) — one row per Job Card
// operation × the machine that made the pieces: Completed, Production
// Deviated, entry count, first / last Log Date, and the machine's Run Time
// (Start → Stop) with the Actual Cycle Time worked out from it.
//
// RUN TIME (owner 2026-12-02, replaces Planned Cycle Time): the Op Entry run
// sessions (running_ops) of THIS op on THIS machine. A session counts from
// start_date + start_time (shop-floor IST wall clock) to ended_at, clipped to
// the From / To Date range the same way machine-utilisation clips it. Only
// stopped sessions count; a session still running flags the row "Running"
// and adds nothing until Stop. OSP sessions are never machine time.
// Actual CT (min) = Run Time ÷ (Completed + Production Deviated) of the row.
//
// THE SAME RULES AS v_op_machine_output (0179) — the JC Operations "Qty per
// Machine" cell and Machine › Production history read that view, and this
// report must agree with them (CLAUDE.md §26.3):
//   • op_log rows with log_type = 'complete' and qty <> 0; reversal rows carry
//     a NEGATIVE qty / reject_qty, so plain SUMs net them out;
//   • entry count = +1 per entry, −1 per reversal;
//   • machine = COALESCE(op_log.machine_id, jc_ops.machine_id), code
//     COALESCE(machines.code, op_log text, jc_ops text, '—');
//   • a group whose Completed nets to 0 drops out (HAVING SUM(qty) <> 0).
// The view cannot take a date range, so the SQL is written out here with the
// Log Date filter applied to the entries BEFORE grouping: every figure counts
// only the entries inside the range.
// Live documents only (§26.1): op and Job Card not deleted, Job Card not
// cancelled — the same rule as GET /op-entry/machine-output?machineId=.
//
// 'search' filters (machineGroup / machine / jcNo) carry the picked row's CODE
// and are matched exactly (trimmed) inside the SQL.

import { opSrNo } from '@innovic/shared';
import { sql } from 'drizzle-orm';
import { drawingRevOf } from '../../../lib/drawing-rev';
import type { RegisteredReport } from '../registry';
import {
  dateCell,
  isoDateFilter,
  numCell,
  REPORT_ROW_CAP,
  textCell,
  type SqlRow,
} from './report-helpers';

/** A 'search' filter value (a master / document code), trimmed; blank → null. */
function codeFilter(v: string | undefined): string | null {
  const s = v?.trim() ?? '';
  return s ? s : null;
}

/** Minutes as "12 h 05 m". */
function hm(min: number): string {
  const m = min % 60;
  return `${Math.floor(min / 60)} h ${m < 10 ? '0' : ''}${m} m`;
}

/** Run Time text and Actual CT for one row: run minutes of stopped sessions,
 *  whether a session is still running, and the row's pieces. */
function runTimeCells(
  runMin: number,
  running: boolean,
  pcs: number,
): { run_time: string | null; actual_cycle_time: number | null } {
  const parts = [runMin > 0 ? hm(runMin) : null, running ? 'Running' : null].filter(Boolean);
  return {
    run_time: parts.length ? parts.join(' + ') : null,
    actual_cycle_time: runMin > 0 && pcs > 0 ? Math.round((runMin / pcs) * 10) / 10 : null,
  };
}

export const machineProductionReport: RegisteredReport = {
  definition: {
    slug: 'machine-production',
    title: 'Machine-wise Production',
    description:
      'Pieces each machine made on each Job Card operation, and how long the machine ran (Start to Stop). Completed, Production Deviated and Entries count only the entries logged between From Date and To Date; Run Time only the Start / Stop time inside them. Actual CT = Run Time ÷ (Completed + Production Deviated).',
    group: 'Production',
    dept: 'production',
    filters: [
      { key: 'fromDate', label: 'From Date', kind: 'date' },
      { key: 'toDate', label: 'To Date', kind: 'date' },
      { key: 'machineGroup', label: 'Machine Group', kind: 'search', source: 'machineGroup' },
      { key: 'machine', label: 'Actual Machine', kind: 'search', source: 'machine' },
      { key: 'jcNo', label: 'JC No.', kind: 'search', source: 'jobCard' },
    ],
    columns: [
      { key: 'machine_code', label: 'Actual Machine', type: 'text' },
      { key: 'machine_group', label: 'Machine Group', type: 'text' },
      { key: 'jc_code', label: 'JC No.', type: 'text' },
      { key: 'item_code', label: 'Item Code', type: 'text' },
      { key: 'item_name', label: 'Item Name', type: 'text' },
      { key: 'op_seq', label: 'Op', type: 'number', sum: false },
      { key: 'operation', label: 'Operation', type: 'text' },
      // Repeats on every machine row of the op — never totalled (§26.2).
      { key: 'jc_qty', label: 'JC Qty', type: 'number', sum: false },
      { key: 'completed_qty', label: 'Completed', type: 'number' },
      { key: 'reject_qty', label: 'Production Deviated', type: 'number' },
      { key: 'entry_count', label: 'Entries', type: 'number' },
      { key: 'first_log_date', label: 'First Log Date', type: 'date' },
      { key: 'last_log_date', label: 'Last Log Date', type: 'date' },
      { key: 'start_stop_count', label: 'Start / Stop', type: 'number' },
      // "12 h 00 m", "Running", or both; blank when no Start / Stop was pressed.
      { key: 'run_time', label: 'Run Time', type: 'text' },
      { key: 'actual_cycle_time', label: 'Actual CT (min)', type: 'number', sum: false },
    ],
    rowLink: { column: 'jc_code', route: '/job-cards/$id', idKey: 'jc_id' },
  },
  async run({ tx, companyId, filters }) {
    const fromDate = isoDateFilter(filters['fromDate']);
    const toDate = isoDateFilter(filters['toDate']);
    const groupCode = codeFilter(filters['machineGroup']);
    const machineCode = codeFilter(filters['machine']);
    const jcCode = codeFilter(filters['jcNo']);
    // The range as IST instants for clipping Start / Stop time; open ends are unbounded.
    const fromTs = fromDate
      ? sql`(${fromDate}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`
      : sql`'-infinity'::timestamptz`;
    const toTs = toDate
      ? sql`((${toDate}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`
      : sql`'infinity'::timestamptz`;

    const result = await tx.execute(sql`
      WITH outp AS (
        SELECT
          l.jc_op_id,
          COALESCE(l.machine_id, o.machine_id)                                AS machine_id,
          COALESCE(m.code, l.machine_code_text, o.machine_code_text, '—')     AS machine_code,
          SUM(l.qty)::integer                                                 AS completed_qty,
          SUM(l.reject_qty)::integer                                          AS reject_qty,
          SUM(CASE WHEN l.reversal_of_id IS NULL THEN 1 ELSE -1 END)::integer AS entry_count,
          MIN(COALESCE(orig.log_date, l.log_date))                            AS first_log_date,
          MAX(COALESCE(orig.log_date, l.log_date))                            AS last_log_date
        FROM public.op_log l
        -- A reversal row is dated the day it was made; it counts on the Log
        -- Date of the entry it cancels, so a date range never splits the two.
        LEFT JOIN public.op_log orig ON orig.id = l.reversal_of_id
        JOIN public.jc_ops o
          ON o.id = l.jc_op_id AND o.deleted_at IS NULL
        JOIN public.job_cards j
          ON j.id = o.job_card_id AND j.deleted_at IS NULL AND j.cancelled_at IS NULL
        LEFT JOIN public.machines m
          ON m.id = COALESCE(l.machine_id, o.machine_id) AND m.deleted_at IS NULL
        WHERE l.company_id = ${companyId}::uuid
          AND l.log_type = 'complete'
          AND l.qty <> 0
          ${fromDate ? sql`AND COALESCE(orig.log_date, l.log_date) >= ${fromDate}::date` : sql``}
          ${toDate ? sql`AND COALESCE(orig.log_date, l.log_date) <= ${toDate}::date` : sql``}
          ${jcCode ? sql`AND j.code = ${jcCode}` : sql``}
        GROUP BY
          l.jc_op_id,
          COALESCE(l.machine_id, o.machine_id),
          COALESCE(m.code, l.machine_code_text, o.machine_code_text, '—')
        HAVING SUM(l.qty) <> 0
      ),
      runs AS (
        -- Op Entry run sessions of each op × machine, clipped to the range.
        SELECT
          ro.jc_op_id,
          ro.machine_id,
          COUNT(*) FILTER (WHERE s.t_end IS NOT NULL)::integer AS sessions,
          ROUND(SUM(GREATEST(0, EXTRACT(EPOCH FROM (
            LEAST(s.t_end, ${toTs}) - GREATEST(s.t_start, ${fromTs})
          )) / 60.0)) FILTER (WHERE s.t_end IS NOT NULL))::integer AS run_min,
          BOOL_OR(ro.status = 'running')                        AS is_running
        FROM public.running_ops ro
        CROSS JOIN LATERAL (
          SELECT
            ((ro.start_date + ro.start_time) AT TIME ZONE 'Asia/Kolkata') AS t_start,
            CASE WHEN ro.status <> 'running' THEN ro.ended_at END         AS t_end
        ) s
        WHERE ro.company_id = ${companyId}::uuid
          AND ro.is_osp = false
          AND ro.machine_id IS NOT NULL
          AND (s.t_end IS NULL OR (s.t_end > ${fromTs} AND s.t_start < ${toTs}))
          AND (ro.status = 'running' OR s.t_end IS NOT NULL)
        GROUP BY ro.jc_op_id, ro.machine_id
      )
      SELECT
        x.machine_code,
        mg.code                                     AS machine_group,
        j.id                                        AS jc_id,
        j.code                                      AS jc_code,
        -- CODE/REV, the one way an item is written (same expression as wip-by-operation).
        (i.code
          || COALESCE('/' || NULLIF(btrim(COALESCE(${drawingRevOf(sql`j.item_revision_id`)}, sol.revision::text, jwl.revision::text)), ''), ''))
                                                    AS item_code,
        i.name                                      AS item_name,
        o.op_seq,
        o.operation,
        j.order_qty                                 AS jc_qty,
        x.completed_qty,
        x.reject_qty,
        x.entry_count,
        x.first_log_date::text                      AS first_log_date,
        x.last_log_date::text                       AS last_log_date,
        COALESCE(rs.sessions, 0)                    AS start_stop_count,
        rs.run_min,
        COALESCE(rs.is_running, false)              AS is_running
      FROM outp x
      LEFT JOIN runs rs
        ON rs.jc_op_id = x.jc_op_id AND rs.machine_id = x.machine_id
      JOIN public.jc_ops o     ON o.id = x.jc_op_id
      JOIN public.job_cards j  ON j.id = o.job_card_id
      LEFT JOIN public.items i ON i.id = j.item_id
      LEFT JOIN public.sales_order_lines sol
        ON sol.id = j.source_so_line_id AND sol.deleted_at IS NULL
      LEFT JOIN public.job_work_order_lines jwl
        ON jwl.id = j.source_jw_line_id AND jwl.deleted_at IS NULL
      LEFT JOIN public.machines m
        ON m.id = x.machine_id AND m.deleted_at IS NULL
      LEFT JOIN public.machine_groups mg
        ON mg.id = m.machine_group_id AND mg.deleted_at IS NULL
      WHERE TRUE
        ${machineCode ? sql`AND x.machine_code = ${machineCode}` : sql``}
        ${groupCode ? sql`AND mg.code = ${groupCode}` : sql``}
      ORDER BY x.last_log_date DESC, j.code, o.op_seq, x.machine_code
      LIMIT ${REPORT_ROW_CAP}
    `);

    const rows = (result as unknown as SqlRow[]).map((r) => ({
      machine_code: String(r['machine_code'] ?? ''),
      machine_group: textCell(r['machine_group']),
      jc_id: String(r['jc_id'] ?? ''),
      jc_code: String(r['jc_code'] ?? ''),
      item_code: textCell(r['item_code']),
      item_name: textCell(r['item_name']),
      op_seq: r['op_seq'] == null ? null : opSrNo(Number(r['op_seq'])),
      operation: textCell(r['operation']),
      jc_qty: numCell(r['jc_qty']),
      completed_qty: numCell(r['completed_qty']),
      reject_qty: numCell(r['reject_qty']),
      entry_count: numCell(r['entry_count']),
      first_log_date: dateCell(r['first_log_date']),
      last_log_date: dateCell(r['last_log_date']),
      ...runTimeCells(
        r['run_min'] == null ? 0 : numCell(r['run_min']),
        r['is_running'] === true,
        numCell(r['completed_qty']) + numCell(r['reject_qty']),
      ),
      start_stop_count: numCell(r['start_stop_count']),
    }));

    return { columns: machineProductionReport.definition.columns, rows };
  },
};
