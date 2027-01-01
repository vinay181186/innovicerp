// ADR-264 — department checks on the new home: the shape every check
// declares, the runner, and the pure helpers (IST windows, row status).
//
// A check's query is a list-query.ts INNER query (same columns as the
// ADR-250 home lists), so the per-person home and the checks reuse ONE
// predicate per fact: rows-*.ts are imported, never copied. The runner is
// list-query.ts runList plus one more window figure: how many rows are due
// TODAY (the check's orange tone). Rows: newest created first (ADR-318).

import {
  type AccessFormKey,
  type DashCheck,
  type DashCheckDept,
  type DashCheckExtraCol,
  type DashCheckKey,
  type DashCheckRow,
  type DashTone,
  DASH_CHECK_ROW_LIMIT,
} from '@innovic/shared';
import { type SQL, sql } from 'drizzle-orm';
import type { DbTransaction } from '../../../db/with-user-context';
import type { DashAccess } from '../access';
import type { RawRow } from '../personal/list-query';
import { addDays, dayDiff, num, plural, shortDate, str } from '../personal/util';

export interface CheckCtx {
  cid: string;
  /** Today, India time (YYYY-MM-DD). */
  today: string;
}

export interface CheckDef {
  key: DashCheckKey;
  dept: DashCheckDept;
  label: string;
  /** [document, reference, date] — names per docs/NAMING.md. */
  head: DashCheck['head'];
  /** Names for the Qty / Status columns when those words alone are unclear
   *  (ADR-342); left out = "Qty" / "Status". */
  qtyHead?: string;
  statusHead?: string;
  /** ADR-349: columns only this check shows; each figure comes from the inner
   *  query's optional `extra` json, by column key. */
  extraCols?: DashCheckExtraCol[];
  /** "View all" page. Visibility is the department tier (checks/service.ts);
   *  the web shows this as plain text when the page does not open. */
  href: string;
  query: (c: CheckCtx) => SQL;
  docHref: (r: RawRow) => string;
  /** ADR-312: the page where the check's next step is done, for a caller
   *  holding that right (checks/next-step.ts nextStep) — null = docHref. */
  actionHref?: (r: RawRow, a: DashAccess) => string | null;
  refCode?: (r: RawRow) => string | null;
  refHref?: (r: RawRow) => string | null;
  /** The row's date is a deadline (due_date) — or, when false, the document's
   *  own date and the status reads its age. */
  dated: boolean;
  /** Status words when the row's state, not its date, is the news. */
  statusText?: (r: RawRow) => string | null;
  /** Qty is not a quantity on this check (e.g. a Route Card's op count). */
  noQty?: true;
  /** Qty is a MONEY figure: shown only to a caller with the Price right on
   *  this page (dashboard/access.ts canSeePrice) — else qty / uom are null. */
  priceForm?: AccessFormKey;
}

// ── IST windows (Monday-start week, CLAUDE.md §6.5: never CURRENT_DATE) ──

/** The Sunday that ends today's week (today itself on a Sunday). */
export function weekEnd(today: string): string {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return addDays(today, (7 - dow) % 7);
}

/** The last day of today's month. */
export function monthEnd(today: string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

// ── Row status ──

/** Status words + colour of one row. Late = the query's is_late (the same
 *  test the row was counted with); due = deadline today; else ok. */
export function rowStatus(
  d: Pick<CheckDef, 'dated' | 'statusText'>,
  r: RawRow,
  today: string,
): { statusLabel: string; tone: DashTone } {
  const due = d.dated ? r.dueDate : null;
  const tone: DashTone = r.isLate ? 'late' : due && due === today ? 'due' : 'ok';
  const fixed = d.statusText?.(r) ?? null;
  if (fixed) return { statusLabel: fixed, tone };
  if (due) {
    const diff = dayDiff(today, due);
    if (diff < 0) return { statusLabel: `${plural(-diff, 'day')} late`, tone };
    if (diff === 0) return { statusLabel: 'Due today', tone };
    return { statusLabel: `Due ${shortDate(due)}`, tone };
  }
  if (r.isLate) return { statusLabel: 'Late', tone };
  const since = r.docDate;
  if (!since) return { statusLabel: '', tone };
  const age = Math.max(0, dayDiff(since, today));
  return { statusLabel: age === 0 ? 'Today' : `Waiting ${plural(age, 'day')}`, tone };
}

/** The check's own colour: late if any row is late, else due if any row is
 *  due today, else ok. Counted over EVERY matching row, not the first page. */
export function checkTone(lateTotal: number, dueTodayTotal: number): DashTone {
  if (lateTotal > 0) return 'late';
  if (dueTodayTotal > 0) return 'due';
  return 'ok';
}

// ── Runner ──

const LIST_COLUMNS = [
  'row_key',
  'id',
  'code',
  'kind',
  'doc_date',
  'due_date',
  'sort_key',
  'party',
  'item_code',
  'item_name',
  'qty',
  'uom',
  'amount',
  'created_by',
  'is_late',
  'x1',
  'x2',
  'x3',
] as const;

/** The list-query column set, read from alias `a`. */
export const colsOf = (a: string): SQL => sql.raw(LIST_COLUMNS.map((c) => `${a}.${c}`).join(', '));

export const COLS = colsOf('x');

/** ADR-312: the optional x4 column (an extra id for CheckDef.actionHref) of
 *  row alias `a`, read through the row's json so an inner query that does
 *  not carry x4 reads NULL — shared rows-*.ts fragments need no change. */
export const x4Of = (a: string): SQL => sql.raw(`to_jsonb(${a})->>'x4' AS x4`);

/** ADR-349: the optional `extra` json column (CheckDef.extraCols figures) of
 *  row alias `a`, NULL when the inner query carries none — as x4Of. */
export const extraOf = (a: string): SQL => sql.raw(`to_jsonb(${a})->'extra' AS extra`);

/** `inner` narrowed by `where` (a condition over the inner columns, alias x),
 *  keeping every inner column (the list-query set, plus x4 / extra when present) —
 *  for "the same rule, plus …" checks. */
export function narrow(inner: SQL, where: SQL): SQL {
  return sql`SELECT x.* FROM (${inner}) x WHERE ${where}`;
}

export interface CheckResult {
  rows: RawRow[];
  total: number;
  lateTotal: number;
  dueTodayTotal: number;
}

/** The rows order of every check (ADR-318): newest first by the document's
 *  Created On time (sort_key = lib/list-order createdKey), then number, then
 *  row key so ties are stable. Late rows stay red but are NOT pulled to the
 *  top. One definition, both paths. */
export const ROW_ORDER = (a: string): SQL =>
  sql.raw(`${a}.sort_key DESC NULLS LAST, ${a}.code DESC, ${a}.row_key DESC`);

/** THE one definition of a check's figures over its inner query, as ONE json
 *  value (a parenthesised scalar subquery):
 *    { total, late, dueToday, rows: [first `limit` rows, ROW_ORDER] }
 *  total = every matching row; late = Σ is_late; dueToday = not late and the
 *  deadline is `today`. runCheck (one check per statement) and the fast path
 *  (checks/service.ts: every check in one statement) both read this, and
 *  parseCheckSummary turns it back into a CheckResult. */
export function checkSummarySql(inner: SQL, today: string, limit = DASH_CHECK_ROW_LIMIT): SQL {
  return sql`(WITH x AS (${inner})
    SELECT json_build_object(
      'total', (SELECT COUNT(*) FROM x)::int,
      'late', (SELECT COALESCE(SUM(x.is_late), 0) FROM x)::int,
      'dueToday', (SELECT COUNT(*) FROM x WHERE x.is_late = 0 AND x.due_date = ${today})::int,
      'rows', (SELECT COALESCE(json_agg(r ORDER BY ${ROW_ORDER('r')}), '[]'::json)
               FROM (SELECT ${COLS}, ${x4Of('x')}, ${extraOf('x')} FROM x ORDER BY ${ROW_ORDER('x')} LIMIT ${limit}) r)))`;
}

/** One row of the summary's `rows` (or any list-query row) → RawRow. */
function toRawRow(r: Record<string, unknown>): RawRow {
  return {
    rowKey: String(r['row_key'] ?? r['id']),
    id: String(r['id']),
    code: String(r['code'] ?? ''),
    kind: str(r['kind']),
    docDate: str(r['doc_date']),
    dueDate: str(r['due_date']),
    party: str(r['party']),
    itemCode: str(r['item_code']),
    itemName: str(r['item_name']),
    qty: r['qty'] === null || r['qty'] === undefined ? null : num(r['qty']),
    uom: str(r['uom']),
    amount: null,
    createdBy: str(r['created_by']),
    isLate: num(r['is_late']) > 0,
    x1: str(r['x1']),
    x2: str(r['x2']),
    x3: str(r['x3']),
    x4: str(r['x4']),
    extra: (r['extra'] ?? null) as Record<string, unknown> | null,
  };
}

/** The figures of the check's own columns, by column key (absent = null). */
function extraFigures(
  cols: DashCheckExtraCol[],
  extra: RawRow['extra'],
): NonNullable<DashCheckRow['extra']> {
  return Object.fromEntries(
    cols.map(({ key, text }) => {
      const v = extra?.[key];
      if (v === null || v === undefined) return [key, null];
      return [key, text ? str(v) : num(v)];
    }),
  );
}

/** checkSummarySql's json (object, or its text form) → CheckResult. Throws on
 *  anything that is not a summary, so a missing key can never read as 0. */
export function parseCheckSummary(v: unknown): CheckResult {
  const o = (typeof v === 'string' ? JSON.parse(v) : v) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object' || !Array.isArray(o['rows'])) {
    throw new Error('not a check summary');
  }
  return {
    rows: (o['rows'] as Array<Record<string, unknown>>).map(toRawRow),
    total: num(o['total']),
    lateTotal: num(o['late']),
    dueTodayTotal: num(o['dueToday']),
  };
}

/** One check in its own statement (the per-check / fallback path). */
export async function runCheck(
  tx: Pick<DbTransaction, 'execute'>,
  inner: SQL,
  today: string,
  limit = DASH_CHECK_ROW_LIMIT,
): Promise<CheckResult> {
  const res = (await tx.execute(
    sql`SELECT ${checkSummarySql(inner, today, limit)} AS j`,
  )) as unknown as Array<Record<string, unknown>>;
  return parseCheckSummary(res[0]?.['j']);
}

/** One raw row → the contract row. With the caller's access `a`, the
 *  document number opens the next step's page when d.actionHref allows it. */
export function toCheckRow(
  d: CheckDef,
  r: RawRow,
  today: string,
  showMoney = true,
  a?: DashAccess,
): DashCheckRow {
  const { statusLabel, tone } = rowStatus(d, r, today);
  const hideQty = d.noQty === true || (d.priceForm !== undefined && !showMoney);
  return {
    key: `${d.key}:${r.rowKey}`,
    docCode: r.code,
    docHref: (a && d.actionHref?.(r, a)) || d.docHref(r),
    refCode: d.refCode?.(r) ?? null,
    refHref: d.refHref?.(r) ?? null,
    party: r.party,
    itemCode: r.itemCode,
    itemName: r.itemName,
    qty: hideQty ? null : r.qty,
    uom: hideQty ? null : r.uom,
    checkDate: (d.dated ? r.dueDate : r.docDate)?.slice(0, 10) ?? null,
    statusLabel,
    tone,
    ...(d.extraCols ? { extra: extraFigures(d.extraCols, r.extra) } : {}),
  };
}

/** The check's own Qty / Status column names and extra columns, keys left out
 *  when it has none. */
export function extraHeads(
  d: Pick<DashCheck, 'qtyHead' | 'statusHead' | 'extraCols'>,
): Pick<DashCheck, 'qtyHead' | 'statusHead' | 'extraCols'> {
  return {
    ...(d.qtyHead !== undefined ? { qtyHead: d.qtyHead } : {}),
    ...(d.statusHead !== undefined ? { statusHead: d.statusHead } : {}),
    ...(d.extraCols !== undefined ? { extraCols: d.extraCols } : {}),
  };
}

/** `showMoney` = the caller may see d.priceForm's prices (ignored when the
 *  check carries no priceForm). */
export function toCheck(
  d: CheckDef,
  res: CheckResult,
  today: string,
  showMoney = true,
  a?: DashAccess,
): DashCheck {
  return {
    key: d.key,
    dept: d.dept,
    label: d.label,
    count: res.total,
    // An undated check (approvals, QC) has no deadline: never orange.
    tone: checkTone(res.lateTotal, d.dated ? res.dueTodayTotal : 0),
    head: d.head,
    ...extraHeads(d),
    rows: res.rows.map((r) => toCheckRow(d, r, today, showMoney, a)),
    href: d.href,
  };
}
