// Machine-wise Production (F4, owner 2026-11-30) — one row per Job Card
// operation × the machine that made the pieces: Completed, Production
// Deviated, entry count, first / last Log Date and the op's planned cycle time.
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

export const machineProductionReport: RegisteredReport = {
  definition: {
    slug: 'machine-production',
    title: 'Machine-wise Production',
    description:
      'Pieces each machine made on each Job Card operation: Completed, Production Deviated and Entries count only the entries logged between From Date and To Date. Actual cycle time will be added later with Run Time.',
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
      { key: 'planned_cycle_time', label: 'Planned Cycle Time (min)', type: 'number', sum: false },
    ],
    rowLink: { column: 'jc_code', route: '/job-cards/$id', idKey: 'jc_id' },
  },
  async run({ tx, companyId, filters }) {
    const fromDate = isoDateFilter(filters['fromDate']);
    const toDate = isoDateFilter(filters['toDate']);
    const groupCode = codeFilter(filters['machineGroup']);
    const machineCode = codeFilter(filters['machine']);
    const jcCode = codeFilter(filters['jcNo']);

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
        NULLIF(o.cycle_time_min, 0)::float          AS planned_cycle_time
      FROM outp x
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
      planned_cycle_time: r['planned_cycle_time'] == null ? null : numCell(r['planned_cycle_time']),
    }));

    return { columns: machineProductionReport.definition.columns, rows };
  },
};
