// Item + Drawing Rev on an SO / JWSO line — ONE hook for both line writers
// (sales-orders and job-work-orders: create insert and mergeLines; approved
// line edits replay through mergeLines, so they pass here too).
//
//   • resolveLineRevision — links the line to ABC/<rev> (lib/item-revision.ts
//     resolveItemRevision, the one writer of the register) and says what the
//     line's drawing copy should be.
//   • ADR-291 Step 4 (replaces D1 "Rev change moves open Job Cards") — a Rev
//     change on a line with an OPEN Job Card or OPEN Production Order is
//     refused: the work moves only through an Engineering Change (ECR), which
//     splits finished / started / not-started pieces. Plans with no PRO still
//     move; all Job Cards closed → refused (add a new line). The ECR implement
//     calls in with `ecrImplement` to record the line's change after it has
//     moved the work itself. Job Cards locked FOR UPDATE first.
//   • ADR-352 — the Rev may go up OR down until a PRO / Job Card (ECR), a PO
//     for the line's own item, or dispatched / invoiced / booked pieces exist.
//     readLineRevRules is the ONE reader of that rule (SO / JWSO detail and the
//     writer); assertRevMayChange asks it under the locks.
//     LOCK ORDER: order header → order line(s) (the caller) → the line's plans
//     → PRs → ml_plans (id order, SKIP LOCKED — see lockRevRuleSources) →
//     item_revisions → job_cards.

import {
  ActivityAction,
  REV_CHANGE_REASON_MIN,
  itemRevLabel,
  type LineRevChangeState,
  normalizeRevision,
  REV_RELEASE_STATUS_LABELS,
} from '@innovic/shared';
import { inArray, type SQL, sql } from 'drizzle-orm';
import { itemRevisionChanges, itemRevisions, items } from '../../db/schema';
import type { AuthContext, DbTransaction } from '../../db/with-user-context';
import { ConflictError, ValidationError } from '../../lib/errors';
import {
  assertRevReleasedForWork,
  fillRevDrawingNo,
  resolveItemRevision,
} from '../../lib/item-revision';
import { emitActivityLog } from '../activity-log/service';

export type LineKind = 'so' | 'jw';

/** ADR-323 (owner 26-Nov-2026) — SO and JWSO lines take NO drawing file: the
 *  PDF is uploaded only in the Drawing Register. A sent drawingFilePath is
 *  ignored (kept optional in the input so old screens do not 400); the line's
 *  copy follows the register. A line Drawing No. fills a blank register
 *  Drawing No. (never overwrites one). */

export interface StoredLineRev {
  id: string;
  lineNo: number;
  itemId: string | null;
  revision: string | null;
  itemRevisionId: string | null;
  drawingFilePath: string | null;
}

export interface LineRevInput {
  kind: LineKind;
  /** The order (sales_orders.id / job_work_orders.id) and its code. */
  orderId: string;
  docCode: string;
  lineNo: number;
  /** Item and Rev the line will carry AFTER this save. */
  itemId: string | null;
  rev: string | null | undefined;
  /** The file field as sent: undefined = not sent, null = cleared. */
  sentFile: string | null | undefined;
  sentDrawingNo: string | null | undefined;
  /** The stored line, or null for a new line. */
  stored: StoredLineRev | null;
  /** ADR-289 — why the Rev changed; required once the line has a Plan / PRO /
   *  Job Card (applyLineRevChange). */
  revChangeReason?: string | null | undefined;
}

export interface LineRevResult {
  /** false = nothing about Item / Rev / file changed: leave the line as is. */
  touched: boolean;
  itemRevisionId: string | null;
  /** The line's drawing copy to store; undefined = keep today's behaviour. */
  drawingFilePath: string | null | undefined;
  /** The register's Drawing No., to fill a blank line Drawing No. only. */
  registerDrawingNo: string | null;
}

const norm = (v: string | null | undefined): string | null => {
  const t = typeof v === 'string' ? v.trim() : '';
  return t === '' ? null : t;
};

// ─── ADR-352 — may this line's Drawing Rev change? ─────────────────────────

export interface LineRevRules extends LineRevChangeState {
  itemCode: string | null;
  /** The documents behind the rule, by kind (codes). */
  jobCards: string[];
  pros: Array<{ code: string; status: string }>;
  pos: string[];
  /** Those of `pos` with goods received: they can no longer be cancelled. */
  receivedPos: string[];
  dispatches: string[];
  invoices: string[];
  dispatchedQty: number;
  invoicedQty: number;
  /** Pieces booked from stock and still held. */
  bookedQty: number;
}

const uuidList = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((i) => sql`${i}::uuid`),
    sql`, `,
  );

/**
 * THE reader of the ADR-352 rule — one query for all the lines asked, live
 * documents only (header and line not deleted, not cancelled). Used by the SO /
 * JWSO detail (`revChange`) and, under locks, by the writer.
 *   blocked — a Job Card or PRO for the line's own item (any status), a PO line
 *             for the line's own item (by SO line, by a PR of the line, or by a
 *             PR its plans raised), or pieces dispatched / invoiced / booked.
 *             A raw-material PO is another item, so it does not block; nor does
 *             customer material received (Party GRN).
 *   reason  — any plan (BOM child plans too), Multi-Level Plan or PR.
 * A line not found is absent from the map.
 */
export async function readLineRevRules(
  tx: DbTransaction,
  companyId: string,
  kind: LineKind,
  scope: readonly string[] | { orderId: string },
): Promise<Map<string, LineRevRules>> {
  const out = new Map<string, LineRevRules>();
  if (!('orderId' in scope) && scope.length === 0) return out;
  const so = kind === 'so';
  const co = sql`${companyId}::uuid`;
  const lineTbl = sql.raw(so ? 'sales_order_lines' : 'job_work_order_lines');
  const orderCol = sql.raw(so ? 'sales_order_id' : 'job_work_order_id');
  const planCol = sql.raw(so ? 'so_line_id' : 'jw_line_id');
  const jcCol = sql.raw(so ? 'source_so_line_id' : 'source_jw_line_id');
  const inScope =
    'orderId' in scope
      ? sql`l.${orderCol} = ${scope.orderId}::uuid`
      : sql`l.id IN (${uuidList(scope)})`;
  const rows = (await tx.execute(sql`
    WITH ln AS MATERIALIZED (
      SELECT l.id, l.item_id, i.code AS item_code,
             ${so ? sql`l.dispatched_qty` : sql`l.returned_qty`} AS out_qty,
             ${so ? sql`0` : sql`l.invoiced_qty`} AS inv_qty
        FROM public.${lineTbl} l
        LEFT JOIN public.items i ON i.id = l.item_id
       WHERE l.company_id = ${co} AND l.deleted_at IS NULL AND ${inScope}
    ), pl AS MATERIALIZED (
      SELECT p.id, p.code, p.item_id, p.plan_status, p.dp_pr_id, p.fo_pr_id,
             ln.id AS line_id, ln.item_id AS line_item_id
        FROM public.plans p JOIN ln ON ln.id = p.${planCol}
       WHERE p.company_id = ${co} AND p.deleted_at IS NULL
    ), pr (line_id, pr_id) AS MATERIALIZED (
      ${
        so
          ? sql`SELECT ln.id AS line_id, r.id AS pr_id
                  FROM public.purchase_requests r JOIN ln ON ln.id = r.source_so_line_id
                 WHERE r.company_id = ${co} AND r.deleted_at IS NULL
                UNION`
          : sql``
      }
      SELECT line_id, dp_pr_id FROM pl WHERE dp_pr_id IS NOT NULL
      UNION
      SELECT line_id, fo_pr_id FROM pl WHERE fo_pr_id IS NOT NULL
    )
    SELECT ln.id AS "lineId", 'line' AS kind, ln.item_code AS code, NULL AS status,
           ln.out_qty::float8 AS qty, ln.inv_qty::float8 AS qty2
      FROM ln
    UNION ALL
    SELECT ln.id, 'jc', jc.code, NULL, 0, 0
      FROM public.job_cards jc JOIN ln ON ln.id = jc.${jcCol} AND ln.item_id = jc.item_id
     WHERE jc.company_id = ${co} AND jc.deleted_at IS NULL
    UNION ALL
    SELECT pl.line_id, 'pro', po.code, po.status, 0, 0
      FROM public.production_orders po
      JOIN pl ON pl.id = po.plan_id AND pl.item_id = pl.line_item_id
             AND pl.plan_status <> 'cancelled'
     WHERE po.company_id = ${co} AND po.deleted_at IS NULL
    UNION ALL
    SELECT ln.id, 'po', h.code,
           CASE WHEN h.status IN ('partial', 'qc_pending', 'closed') OR SUM(x.received_qty) > 0
                THEN 'received' END, 0::float8, 0::float8
      FROM public.purchase_order_lines x
      JOIN public.purchase_orders h
        ON h.id = x.purchase_order_id AND h.deleted_at IS NULL AND h.status <> 'cancelled'
      JOIN ln ON ln.item_id = x.item_id
     WHERE x.company_id = ${co} AND x.deleted_at IS NULL
       AND (${so ? sql`x.source_so_line_id = ln.id OR` : sql``}
            EXISTS (SELECT 1 FROM pr WHERE pr.line_id = ln.id AND pr.pr_id = x.source_pr_id))
     GROUP BY ln.id, h.code, h.status
    UNION ALL
    ${
      so
        ? sql`
    SELECT DISTINCT ln.id, 'dispatch', h.code, NULL, 0::float8, 0::float8
      FROM public.customer_dispatch_lines x
      JOIN public.customer_dispatches h
        ON h.id = x.customer_dispatch_id AND h.deleted_at IS NULL AND h.status <> 'cancelled'
      JOIN ln ON ln.id = x.sales_order_line_id
     WHERE x.company_id = ${co} AND x.deleted_at IS NULL
    UNION ALL
    SELECT DISTINCT ln.id, 'invoice', h.code, NULL, 0::float8, 0::float8
      FROM public.invoice_lines x
      JOIN public.invoices h
        ON h.id = x.invoice_id AND h.deleted_at IS NULL AND h.status <> 'cancelled'
      JOIN ln ON ln.id = x.sales_order_line_id
     WHERE x.company_id = ${co} AND x.deleted_at IS NULL
    UNION ALL
    SELECT ln.id, 'plan', m.code, NULL, 0, 0
      FROM public.ml_plans m JOIN ln ON ln.id = m.so_line_id
     WHERE m.company_id = ${co} AND m.deleted_at IS NULL AND m.status <> 'cancelled'`
        : sql`
    SELECT ln.id, 'dispatch', x.code, NULL, 0, 0
      FROM public.jw_return_challans x JOIN ln ON ln.id = x.job_work_order_line_id
     WHERE x.company_id = ${co} AND x.deleted_at IS NULL AND x.status <> 'cancelled'
    UNION ALL
    SELECT ln.id, 'invoice', x.code, NULL, 0, 0
      FROM public.jw_invoices x JOIN ln ON ln.id = x.job_work_order_line_id
     WHERE x.company_id = ${co} AND x.deleted_at IS NULL AND x.status <> 'cancelled'`
    }
    UNION ALL
    -- so_line_id holds an SO line or a JWSO line id (schema.ts).
    SELECT ln.id, 'booked', NULL, NULL, SUM(b.qty - b.consumed_qty - b.released_qty)::float8, 0
      FROM public.so_stock_reservations b JOIN ln ON ln.id = b.so_line_id
     WHERE b.company_id = ${co} AND b.deleted_at IS NULL
       AND b.status IN ('active', 'partially_consumed')
       AND b.qty - b.consumed_qty - b.released_qty > 0
     GROUP BY ln.id
    UNION ALL
    SELECT pl.line_id, 'plan', pl.code, NULL, 0, 0 FROM pl WHERE pl.plan_status <> 'cancelled'
    UNION ALL
    SELECT pr.line_id, 'pr', r.code, NULL, 0, 0
      FROM pr JOIN public.purchase_requests r ON r.id = pr.pr_id
     WHERE r.deleted_at IS NULL AND r.status <> 'cancelled'
    ORDER BY 2, 3`)) as unknown as Array<{
    lineId: string;
    kind: string;
    code: string | null;
    status: string | null;
    qty: number;
    qty2: number;
  }>;

  for (const r of rows) {
    if (r.kind !== 'line') continue;
    out.set(r.lineId, {
      rule: 'free',
      docs: [],
      itemCode: r.code,
      jobCards: [],
      pros: [],
      pos: [],
      receivedPos: [],
      dispatches: [],
      invoices: [],
      dispatchedQty: Number(r.qty),
      invoicedQty: Number(r.qty2),
      bookedQty: 0,
    });
  }
  const softDocs = new Map<string, string[]>();
  for (const r of rows) {
    const x = out.get(r.lineId);
    if (!x) continue;
    const code = r.code ?? '';
    if (r.kind === 'jc') x.jobCards.push(code);
    else if (r.kind === 'pro') x.pros.push({ code, status: r.status ?? '' });
    else if (r.kind === 'po') {
      x.pos.push(code);
      if (r.status === 'received') x.receivedPos.push(code);
    } else if (r.kind === 'dispatch') x.dispatches.push(code);
    else if (r.kind === 'invoice') x.invoices.push(code);
    else if (r.kind === 'booked') x.bookedQty = Number(r.qty);
    else if (r.kind === 'plan' || r.kind === 'pr')
      softDocs.set(r.lineId, [...(softDocs.get(r.lineId) ?? []), code]);
  }
  for (const [lineId, x] of out) {
    // Old / imported pieces may have no document behind them: say the qty.
    const hard = [
      ...x.pros.map((p) => p.code),
      ...x.jobCards,
      ...x.pos,
      ...(x.dispatches.length > 0 || x.dispatchedQty <= 0
        ? x.dispatches
        : [`${x.dispatchedQty} dispatched`]),
      ...(x.invoices.length > 0 || x.invoicedQty <= 0 ? x.invoices : [`${x.invoicedQty} invoiced`]),
      ...(x.bookedQty > 0 ? [`${x.bookedQty} booked from stock`] : []),
    ];
    const soft = softDocs.get(lineId) ?? [];
    x.rule = hard.length > 0 ? 'blocked' : soft.length > 0 ? 'reason' : 'free';
    x.docs = hard.length > 0 ? hard : soft;
  }
  return out;
}

/** What the detail screens show: the rule and its documents only. */
export const toRevChangeState = (r: LineRevRules | undefined): LineRevChangeState | undefined =>
  r ? { rule: r.rule, docs: r.docs } : undefined;

/**
 * §20.3 — hold the rows a new PRO / PO / Multi-Level order hangs off, so none
 * can appear between the check and the write: the line's live plans, the PRs
 * that could be ordered for it, its Multi-Level Plan. New plans / PRs / Job
 * Cards / dispatches already wait on the order line, which the caller holds.
 *
 * SKIP LOCKED, never a wait: Create Production Order holds the plan and then
 * wants the order line (which we hold), and Create PO holds the PR and then
 * wants the line through its foreign key — waiting here would deadlock. A row
 * someone else holds means exactly that work is being made now: refuse (409).
 */
async function lockRevRuleSources(
  tx: DbTransaction,
  companyId: string,
  kind: LineKind,
  lineId: string,
  lineNo: number,
): Promise<void> {
  const co = sql`${companyId}::uuid`;
  const line = sql`${lineId}::uuid`;
  const planCol = sql.raw(kind === 'so' ? 'so_line_id' : 'jw_line_id');
  const planWhere = sql`company_id = ${co} AND deleted_at IS NULL
    AND plan_status <> 'cancelled' AND ${planCol} = ${line}`;
  const prWhere = sql`company_id = ${co} AND deleted_at IS NULL AND status <> 'cancelled'
    AND (${kind === 'so' ? sql`source_so_line_id = ${line} OR` : sql``}
         id IN (SELECT dp_pr_id FROM public.plans WHERE ${planWhere} AND dp_pr_id IS NOT NULL
                UNION
                SELECT fo_pr_id FROM public.plans WHERE ${planWhere} AND fo_pr_id IS NOT NULL))`;
  const mlWhere = sql`company_id = ${co} AND deleted_at IS NULL AND status <> 'cancelled'
    AND so_line_id = ${line}`;
  const sources: Array<{ tbl: SQL; where: SQL }> = [
    { tbl: sql.raw('plans'), where: planWhere },
    { tbl: sql.raw('purchase_requests'), where: prWhere },
    ...(kind === 'so' ? [{ tbl: sql.raw('ml_plans'), where: mlWhere }] : []),
  ];
  const busy: string[] = [];
  for (const s of sources) {
    const got = (await tx.execute(sql`
      SELECT id FROM public.${s.tbl} WHERE ${s.where}
       ORDER BY id FOR UPDATE SKIP LOCKED`)) as unknown as Array<{ id: string }>;
    // A later statement, so a row cancelled meanwhile is not called busy.
    const left = (await tx.execute(sql`
      SELECT code FROM public.${s.tbl}
       WHERE ${s.where} ${got.length > 0 ? sql`AND id NOT IN (${uuidList(got.map((g) => g.id))})` : sql``}
       ORDER BY code`)) as unknown as Array<{ code: string }>;
    busy.push(...left.map((l) => l.code));
  }
  if (busy.length > 0) {
    throw new ConflictError(
      `Ln ${lineNo}: ${busy.join(', ')} ${busy.length === 1 ? 'is' : 'are'} being used by someone else right now — try again in a moment.`,
    );
  }
}

const allClosedMessage = (lineNo: number): string =>
  `Ln ${lineNo}: All Job Cards are closed — Rev and drawing locked. For a new Rev add a new line`;
const inProgressMessage = (lineNo: number, from: string, to: string): string =>
  `Ln ${lineNo}: ${from} has work in progress — raise an Engineering Change (ECR) to move it to ${to}.`;
const reasonMessage = (lineNo: number): string =>
  `Ln ${lineNo}: give a reason for changing the Drawing Rev`;

/** The line's live Job Cards for its own item, and whether each is finished. */
async function readLineJobCards(
  tx: DbTransaction,
  companyId: string,
  kind: LineKind,
  lineId: string,
  itemId: string,
): Promise<Array<{ id: string; code: string; closed: boolean }>> {
  const lineCol = sql.raw(kind === 'so' ? 'source_so_line_id' : 'source_jw_line_id');
  return (await tx.execute(sql`
    SELECT jc.id, jc.code,
           (jc.closed_at IS NOT NULL
             OR js.computed_status IN ('complete', 'closed')
             OR po.status IN ('closed', 'short_closed')) AS closed
      FROM public.job_cards jc
      LEFT JOIN public.v_jc_status js ON js.job_card_id = jc.id
      LEFT JOIN public.production_orders po
        ON po.id = jc.production_order_id AND po.deleted_at IS NULL
     WHERE jc.company_id = ${companyId}::uuid AND jc.deleted_at IS NULL
       AND jc.${lineCol} = ${lineId}::uuid AND jc.item_id = ${itemId}::uuid
     ORDER BY jc.code`)) as unknown as Array<{ id: string; code: string; closed: boolean }>;
}

const isProDone = (status: string): boolean => status === 'closed' || status === 'short_closed';

/**
 * ADR-352 — the writer's guard: a changed Rev TEXT on a saved line, make or Buy
 * item alike. The caller holds the order line FOR UPDATE. Locks first, then the
 * rule in a later statement (READ COMMITTED), then refuse or return the rule.
 */
async function assertRevMayChange(
  tx: DbTransaction,
  companyId: string,
  c: {
    kind: LineKind;
    docCode: string;
    lineId: string;
    lineNo: number;
    /** The line's stored item. */
    itemId: string | null;
    /** The line has a Drawing Register row. An ECR moves only those. */
    registered: boolean;
    fromRev: string | null;
    toRev: string | null;
    reason: string | null | undefined;
  },
): Promise<LineRevRules | null> {
  await lockRevRuleSources(tx, companyId, c.kind, c.lineId, c.lineNo);
  const r = (await readLineRevRules(tx, companyId, c.kind, [c.lineId])).get(c.lineId);
  if (!r) return null;
  const ln = `Ln ${c.lineNo}`;
  if (r.jobCards.length > 0 || r.pros.length > 0) {
    const jcs =
      r.jobCards.length > 0 && c.itemId
        ? await readLineJobCards(tx, companyId, c.kind, c.lineId, c.itemId)
        : [];
    const allJcClosed = jcs.length > 0 && jcs.every((j) => j.closed);
    const openWork = jcs.some((j) => !j.closed) || r.pros.some((p) => !isProDone(p.status));
    if (openWork && !allJcClosed && !c.registered) {
      throw new ValidationError(
        `${ln}: work has started (${[...r.pros.map((p) => p.code), ...r.jobCards].join(', ')}) — the Drawing Rev is locked. For a new Rev add a new line.`,
      );
    }
    throw new ValidationError(
      openWork && !allJcClosed
        ? inProgressMessage(
            c.lineNo,
            itemRevLabel(r.itemCode, c.fromRev),
            itemRevLabel(r.itemCode, c.toRev),
          )
        : allClosedMessage(c.lineNo),
    );
  }
  if (r.receivedPos.length > 0) {
    throw new ValidationError(
      `${ln}: goods are already received on ${r.receivedPos.join(', ')} — the Drawing Rev is locked. For a new Rev add a new line.`,
    );
  }
  if (r.pos.length > 0) {
    const one = r.pos.length === 1;
    throw new ValidationError(
      `${ln}: ${r.pos.join(', ')} ${one ? 'is' : 'are'} already made for this item — cancel ${one ? 'it' : 'them'} first, then change the Drawing Rev.`,
    );
  }
  const named = (codes: string[]): string => (codes.length > 0 ? ` (${codes.join(', ')})` : '');
  if (r.dispatchedQty > 0 || r.dispatches.length > 0) {
    throw new ValidationError(
      `${ln}: pieces are already dispatched${named(r.dispatches)} — the Drawing Rev is locked. For a new Rev add a new line.`,
    );
  }
  if (r.invoicedQty > 0 || r.invoices.length > 0) {
    throw new ValidationError(
      `${ln}: pieces are already invoiced${named(r.invoices)} — the Drawing Rev is locked. For a new Rev add a new line.`,
    );
  }
  if (r.bookedQty > 0) {
    throw new ValidationError(
      `${ln}: ${r.bookedQty} booked from stock for ${c.docCode} — release the booking first, then change the Drawing Rev.`,
    );
  }
  if (r.rule === 'reason' && (c.reason ?? '').trim().length < REV_CHANGE_REASON_MIN) {
    throw new ValidationError(reasonMessage(c.lineNo));
  }
  return r;
}

/** 0234 fix — a Rev cannot be blanked under live work: the Job Cards carry it
 *  (D1 moves work between Revs; it never strips it). */
async function refuseClearUnderJobCard(
  tx: DbTransaction,
  companyId: string,
  input: LineRevInput,
  lineId: string,
): Promise<void> {
  const lineCol = sql.raw(input.kind === 'so' ? 'source_so_line_id' : 'source_jw_line_id');
  const live = (await tx.execute(sql`
    SELECT 1 FROM public.job_cards
     WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL
       AND ${lineCol} = ${lineId}::uuid
     LIMIT 1`)) as unknown as unknown[];
  if (live.length > 0) {
    throw new ValidationError(
      `Ln ${input.lineNo}: Drawing Rev cannot be cleared once a Job Card exists`,
    );
  }
}

/** The reason of a Rev change that writes no item_revision_changes row (Buy
 *  item, blank Rev — that table needs a register row) goes to History. */
async function logRevReasonOnly(
  tx: DbTransaction,
  user: AuthContext,
  companyId: string,
  input: LineRevInput,
  st: StoredLineRev,
): Promise<void> {
  const reason = norm(input.revChangeReason);
  if (!reason) return;
  const from = norm(st.revision);
  const to = norm(input.rev);
  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Edit,
      entity: input.kind === 'so' ? 'SalesOrder' : 'JobWorkOrder',
      entityId: input.orderId,
      refId: input.docCode,
      lineRef: `Line ${input.lineNo}`,
      changes: [{ field: 'drawingRev', label: 'Drawing Rev', before: from, after: to }],
      detail: `Drawing Rev ${from ?? '—'} → ${to ?? '—'} on ${input.docCode} ln ${input.lineNo}`,
      reason,
    },
    companyId,
    user,
  );
}

/**
 * ADR-359 — the line shows a Rev but has no link to the Drawing Register (0234
 * removed it from JWSO lines on Rev 0). A save that sends the same Rev puts the
 * link back, on the line and on its plans. Null = nothing to link: no Rev sent,
 * a Buy item, a finished line, or one with a Production Order / Job Card (that
 * work and its stock were booked without a Rev, so it is left as it is).
 */
async function linkUnlinkedRev(
  tx: DbTransaction,
  user: AuthContext,
  companyId: string,
  input: LineRevInput,
  st: StoredLineRev,
): Promise<LineRevResult | null> {
  if (st.itemRevisionId || !st.itemId || norm(input.rev) === null) return null;
  const lineTable = sql.raw(input.kind === 'so' ? 'sales_order_lines' : 'job_work_order_lines');
  const planCol = sql.raw(input.kind === 'so' ? 'so_line_id' : 'jw_line_id');
  const jcCol = sql.raw(input.kind === 'so' ? 'source_so_line_id' : 'source_jw_line_id');
  // Plans first (lock order above): a Production Order is raised under its
  // plan's lock, so none can appear between this check and the link.
  await tx.execute(sql`
    SELECT id FROM public.plans
     WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL AND ${planCol} = ${st.id}::uuid
     ORDER BY id FOR UPDATE`);
  const open = (await tx.execute(sql`
    SELECT 1 FROM public.${lineTable} l
     WHERE l.id = ${st.id}::uuid AND l.status::text NOT IN ('closed', 'cancelled')
       AND NOT EXISTS (SELECT 1 FROM public.job_cards jc
                        WHERE jc.${jcCol} = l.id AND jc.item_id = l.item_id AND jc.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM public.production_orders po
                         JOIN public.plans p ON p.id = po.plan_id
                        WHERE p.${planCol} = l.id AND p.item_id = l.item_id
                          AND p.deleted_at IS NULL AND po.deleted_at IS NULL)`)) as unknown as unknown[];
  if (open.length === 0) return null;
  const r = await resolveItemRevision(tx, user, companyId, {
    itemId: st.itemId,
    rev: input.rev,
    drawingNo: input.sentDrawingNo,
    sourceType: input.kind === 'so' ? 'so_line' : 'jw_line',
    sourceRef: `${input.docCode} ln ${input.lineNo}`,
  });
  if (!r) return null;
  await applyLineRevChange(tx, user, companyId, {
    kind: input.kind,
    orderId: input.orderId,
    docCode: input.docCode,
    lineId: st.id,
    lineNo: input.lineNo,
    itemId: st.itemId,
    fromId: null,
    toId: r.id,
    revTextChanged: false,
  });
  await fillRevDrawingNo(tx, companyId, r.id, input.sentDrawingNo);
  return {
    touched: true,
    itemRevisionId: r.id,
    drawingFilePath: r.drawingFilePath ?? norm(st.drawingFilePath),
    registerDrawingNo: r.drawingNo,
  };
}

export async function resolveLineRevision(
  tx: DbTransaction,
  user: AuthContext,
  companyId: string,
  input: LineRevInput,
): Promise<LineRevResult> {
  const untouched: LineRevResult = {
    touched: false,
    itemRevisionId: input.stored?.itemRevisionId ?? null,
    drawingFilePath: undefined,
    registerDrawingNo: null,
  };
  const sourceType = input.kind === 'so' ? 'so_line' : 'jw_line';
  const sourceRef = `${input.docCode} ln ${input.lineNo}`;
  // ADR-323 — the line's own file (input.sentFile) is never offered to the
  // register: the register is the only place a drawing PDF is uploaded.
  const st = input.stored;
  const lineDrawingNo = norm(input.sentDrawingNo);

  if (!st) {
    const r = await resolveItemRevision(tx, user, companyId, {
      itemId: input.itemId,
      rev: input.rev,
      drawingNo: input.sentDrawingNo,
      sourceType,
      sourceRef,
    });
    if (!r)
      return {
        touched: true,
        itemRevisionId: null,
        drawingFilePath: undefined,
        registerDrawingNo: null,
      };
    await fillRevDrawingNo(tx, companyId, r.id, lineDrawingNo);
    return {
      touched: true,
      itemRevisionId: r.id,
      // The line's copy is the register's file (or none).
      drawingFilePath: r.drawingFilePath,
      registerDrawingNo: r.drawingNo,
    };
  }

  const itemChanged = (input.itemId ?? null) !== (st.itemId ?? null);
  const revChanged =
    input.rev !== undefined &&
    normalizeRevision(input.rev ?? '') !== normalizeRevision(st.revision ?? '');
  const storedFile = norm(st.drawingFilePath);
  if (!itemChanged && !revChanged) {
    const linked = await linkUnlinkedRev(tx, user, companyId, input, st);
    if (linked) return linked;
    await fillRevDrawingNo(tx, companyId, st.itemRevisionId, lineDrawingNo);
    return untouched;
  }

  // ADR-359 — a stored '0' is a real Rev like any other.
  const rev = input.rev !== undefined ? input.rev : st.revision;

  // ADR-352 — before the register is resolved: a Buy item or a line with no
  // register row resolves to null below, and those are the lines we buy.
  let rules: LineRevRules | null = null;
  if (revChanged) {
    if (st.itemRevisionId && norm(rev) === null) {
      await refuseClearUnderJobCard(tx, companyId, input, st.id);
    }
    rules = await assertRevMayChange(tx, companyId, {
      kind: input.kind,
      docCode: input.docCode,
      lineId: st.id,
      lineNo: input.lineNo,
      itemId: st.itemId,
      registered: st.itemRevisionId !== null,
      fromRev: st.revision,
      toRev: normalizeRevision(rev ?? ''),
      reason: input.revChangeReason,
    });
  }
  const r = await resolveItemRevision(tx, user, companyId, {
    itemId: input.itemId,
    rev,
    drawingNo: input.sentDrawingNo,
    sourceType,
    sourceRef,
  });
  if (!r && st.itemRevisionId) await refuseClearUnderJobCard(tx, companyId, input, st.id);
  const recorded = r !== null && !itemChanged && st.itemRevisionId !== r.id;
  if (revChanged && !recorded) await logRevReasonOnly(tx, user, companyId, input, st);
  if (!r)
    return {
      touched: true,
      itemRevisionId: null,
      drawingFilePath: undefined,
      registerDrawingNo: null,
    };

  // The line's copy follows the register; a new Item / Rev with no file
  // leaves the line with none.
  const copy: string | null = r.drawingFilePath ?? (revChanged || itemChanged ? null : storedFile);

  if (recorded) {
    await applyLineRevChange(tx, user, companyId, {
      kind: input.kind,
      orderId: input.orderId,
      docCode: input.docCode,
      lineId: st.id,
      lineNo: input.lineNo,
      itemId: input.itemId!,
      fromId: st.itemRevisionId,
      toId: r.id,
      reason: input.revChangeReason ?? null,
      // A first-time link of the same Rev text (old line, item_revision_id
      // NULL) is not a Rev change: no reason asked.
      revTextChanged: normalizeRevision(rev ?? '') !== normalizeRevision(st.revision ?? ''),
      rules,
    });
  }
  await fillRevDrawingNo(tx, companyId, r.id, lineDrawingNo);
  return {
    touched: true,
    itemRevisionId: r.id,
    drawingFilePath: copy,
    registerDrawingNo: r.drawingNo,
  };
}

export interface LineRevChange {
  kind: LineKind;
  orderId: string;
  docCode: string;
  lineId: string;
  lineNo: number;
  itemId: string;
  fromId: string | null;
  toId: string;
  /** ADR-289 — the user's reason (stored in item_revision_changes.reason). */
  reason?: string | null;
  /** false = the Rev TEXT is the same (only the register link / file moved):
   *  no reason is required. Default true. */
  revTextChanged?: boolean;
  /** ADR-352 — the rule resolveLineRevision already checked under the locks;
   *  absent = applyLineRevChange checks it itself. */
  rules?: LineRevRules | null;
  /** ADR-291 — internal, set only by the ECR implement (never from a user
   *  request). Skips the work-in-progress refusal.
   *    'split'    — the ECR already moved the not-started pieces to a new PRO /
   *                 Job Card; open Job Cards / PROs keep the old Rev.
   *    'move_all' — documentation-only change: open Job Cards / PROs of the
   *                 line move to the new Rev (the old D1 move). */
  ecrImplement?: 'split' | 'move_all';
}

/** ADR-291 / ADR-352 — a line's Rev change. Open Job Card / open PRO → refused (raise
 *  an ECR); plans with no PRO move to the new Rev; all Job Cards closed →
 *  refused. "Closed JC" = closed_at set, or v_jc_status 'complete' / 'closed',
 *  or its PRO closed / short_closed. Cancelled JCs are soft-deleted
 *  (deleted_at) and so ignored. */
export async function applyLineRevChange(
  tx: DbTransaction,
  user: AuthContext,
  companyId: string,
  c: LineRevChange,
): Promise<{ movedDocs: string[]; keptDocs: string[] }> {
  const lineCol = c.kind === 'so' ? sql.raw('source_so_line_id') : sql.raw('source_jw_line_id');
  const planLineCol = c.kind === 'so' ? sql.raw('so_line_id') : sql.raw('jw_line_id');

  const revIds = [c.toId, ...(c.fromId ? [c.fromId] : [])];
  const revRows = await tx
    .select({ id: itemRevisions.id, rev: itemRevisions.rev, code: items.code })
    .from(itemRevisions)
    .innerJoin(items, sql`${items.id} = ${itemRevisions.itemId}`)
    .where(inArray(itemRevisions.id, revIds));
  const revOf = (id: string | null): string | null => revRows.find((x) => x.id === id)?.rev ?? null;

  // ADR-352 — the ECR implement and a first-time link of the same Rev text are
  // not judged by this rule.
  let rules = c.rules ?? null;
  if (!c.ecrImplement && c.revTextChanged !== false && !rules) {
    rules = await assertRevMayChange(tx, companyId, {
      kind: c.kind,
      docCode: c.docCode,
      lineId: c.lineId,
      lineNo: c.lineNo,
      itemId: c.itemId,
      registered: c.fromId !== null,
      fromRev: revOf(c.fromId),
      toRev: revOf(c.toId),
      reason: c.reason,
    });
  }

  // Lock the line's Job Cards first (§20.3 — check and write under the lock).
  await tx.execute(sql`
    SELECT jc.id FROM public.job_cards jc
     WHERE jc.company_id = ${companyId}::uuid AND jc.deleted_at IS NULL
       AND jc.${lineCol} = ${c.lineId}::uuid AND jc.item_id = ${c.itemId}::uuid
     FOR UPDATE`);
  const jcs = await readLineJobCards(tx, companyId, c.kind, c.lineId, c.itemId);

  const closed = jcs.filter((j) => j.closed);
  // ADR-291 — with ecrImplement the ECR has already split the open work; the
  // Job Cards themselves are not moved here.
  const open = c.ecrImplement === 'split' ? [] : jcs.filter((j) => !j.closed);
  if (jcs.length > 0 && jcs.every((j) => j.closed)) {
    throw new ValidationError(allClosedMessage(c.lineNo));
  }

  const lbl = (id: string | null): string => {
    const r = revRows.find((x) => x.id === id);
    return r ? itemRevLabel(r.code, r.rev) : '—';
  };

  // ADR-291 Step 4 — work in progress moves only through an Engineering
  // Change. Checked under the Job Card locks above; an open PRO counts even
  // before its Job Card has a piece logged.
  if (!c.ecrImplement) {
    const openPros =
      open.length > 0
        ? []
        : ((await tx.execute(sql`
      SELECT po.id FROM public.production_orders po
       WHERE po.company_id = ${companyId}::uuid AND po.deleted_at IS NULL
         AND po.status NOT IN ('closed', 'short_closed')
         AND po.plan_id IN (
           SELECT p.id FROM public.plans p
            WHERE p.company_id = ${companyId}::uuid AND p.deleted_at IS NULL
              AND p.${planLineCol} = ${c.lineId}::uuid AND p.item_id = ${c.itemId}::uuid)
       LIMIT 1`)) as unknown as unknown[]);
    if (open.length > 0 || openPros.length > 0) {
      throw new ValidationError(inProgressMessage(c.lineNo, lbl(c.fromId), lbl(c.toId)));
    }
  }
  // ADR-289 — once the line has any Plan / PR / PRO / Job Card, a Rev change
  // needs a reason (stored on the change row and in every moved document's log).
  const reason = (c.reason ?? '').trim();
  let hasWork = jcs.length > 0 || rules?.rule === 'reason';
  if (!hasWork && !rules) {
    const pl = (await tx.execute(sql`
      SELECT 1 FROM public.plans
       WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL
         AND ${planLineCol} = ${c.lineId}::uuid
       LIMIT 1`)) as unknown as unknown[];
    hasWork = pl.length > 0;
  }
  if (c.revTextChanged !== false && hasWork && reason.length < REV_CHANGE_REASON_MIN) {
    throw new ValidationError(reasonMessage(c.lineNo));
  }
  // ADR-323 — open Plan / PRO / Job Card work moves to the new Rev, so the
  // new Rev must allow work (Verified or Unverified; only Obsolete refused).
  if (hasWork) {
    await assertRevReleasedForWork(
      tx,
      companyId,
      c.toId,
      // Names the Drawing Register, where a new Rev is added (POST
      // /item-revisions) — the way out of a refused save.
      (label, status) =>
        `${label} is ${REV_RELEASE_STATUS_LABELS[status]}. Pick another Drawing Rev, or add a new one in the Drawing Register first.`,
    );
  }
  const closedIds = closed.map((j) => j.id);
  const closedArr =
    closedIds.length > 0
      ? sql`ARRAY[${sql.join(
          closedIds.map((i) => sql`${i}::uuid`),
          sql`, `,
        )}]`
      : sql`ARRAY[]::uuid[]`;

  // The APPROVED Route Card of the new Item + Rev, if any: open PROs and their Job
  // Cards move to it together, by this one rule, or both keep the old card.
  const newRevCard = sql`
    SELECT id, code, current_revision FROM public.route_cards
     WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL
       AND item_revision_id = ${c.toId}::uuid AND approval_status = 'approved'
     LIMIT 1`;

  const movedDocs: string[] = [];
  if (open.length > 0) {
    // ADR-282 — the Job Card's stamp stays in step with its PRO. A change held back
    // for the old card is not for the new one. A Job Card that never recorded a
    // card stays blank (never guessed).
    await tx.execute(sql`
      WITH rc AS (${newRevCard})
      UPDATE public.job_cards jc
         SET item_revision_id = ${c.toId}::uuid,
             updated_by = ${user.id}::uuid,
             route_card_id = CASE WHEN jc.route_card_id IS NULL THEN NULL
               ELSE COALESCE((SELECT id FROM rc), jc.route_card_id) END,
             route_card_revision = CASE WHEN jc.route_card_id IS NULL THEN NULL
               ELSE COALESCE((SELECT current_revision FROM rc), jc.route_card_revision) END,
             route_card_not_sent = CASE
               WHEN jc.route_card_id IS DISTINCT FROM (SELECT id FROM rc)
                AND EXISTS (SELECT 1 FROM rc) THEN false
               ELSE jc.route_card_not_sent END
       WHERE jc.id IN (${sql.join(
         open.map((j) => sql`${j.id}::uuid`),
         sql`, `,
       )})`);
    movedDocs.push(...open.map((j) => j.code));
  }
  const plans = (await tx.execute(sql`
    UPDATE public.plans SET item_revision_id = ${c.toId}::uuid, updated_by = ${user.id}::uuid
     WHERE company_id = ${companyId}::uuid AND deleted_at IS NULL
       AND ${planLineCol} = ${c.lineId}::uuid AND item_id = ${c.itemId}::uuid
       AND (jc_id IS NULL OR NOT (jc_id = ANY(${closedArr})))
       ${rules ? sql`AND plan_status <> 'cancelled'` : sql``}
       AND item_revision_id IS DISTINCT FROM ${c.toId}::uuid
    RETURNING id, code`)) as unknown as Array<{ id: string; code: string }>;
  movedDocs.push(...plans.map((p) => p.code));
  // 0234 fix — open PROs move by plan LINKAGE (every live plan of this line +
  // item), not only plans changed by the statement above: a plan already on
  // the new Rev may still have PROs on the old one. A PRO moving to the new
  // Rev takes the APPROVED Route Card of the new Item + Rev when one exists
  // (route card id / code / revision snapshot together); otherwise it keeps
  // its old card (the screen then shows the card for the new Rev is missing).
  const pros =
    c.ecrImplement === 'split'
      ? []
      : ((await tx.execute(sql`
    WITH rc AS (${newRevCard})
    UPDATE public.production_orders po
       SET item_revision_id = ${c.toId}::uuid,
           updated_by = ${user.id}::uuid,
           route_card_id = COALESCE((SELECT id FROM rc), po.route_card_id),
           route_card_code_text = COALESCE((SELECT code FROM rc), po.route_card_code_text),
           route_card_revision = COALESCE((SELECT current_revision FROM rc), po.route_card_revision)
     WHERE po.company_id = ${companyId}::uuid AND po.deleted_at IS NULL
       AND po.plan_id IN (
         SELECT p.id FROM public.plans p
          WHERE p.company_id = ${companyId}::uuid AND p.deleted_at IS NULL
            AND p.${planLineCol} = ${c.lineId}::uuid AND p.item_id = ${c.itemId}::uuid)
       AND po.status NOT IN ('closed', 'short_closed')
       AND (po.job_card_id IS NULL OR NOT (po.job_card_id = ANY(${closedArr})))
       AND po.item_revision_id IS DISTINCT FROM ${c.toId}::uuid
    RETURNING po.id, po.code`)) as unknown as Array<{ id: string; code: string }>);
  movedDocs.push(...pros.map((p) => p.code));
  // ADR-352 — a Multi-Level Plan keeps its own copy of the Rev: its row for the
  // line's own item moves too (never the child parts). Not on the ECR path.
  const mlPlans =
    c.kind !== 'so' || c.ecrImplement
      ? []
      : ((await tx.execute(sql`
    WITH moved AS (
      UPDATE public.ml_plan_nodes n
         SET item_revision_id = ${c.toId}::uuid, updated_at = now(), updated_by = ${user.id}::uuid
        FROM public.ml_plans m
       WHERE m.id = n.ml_plan_id AND m.company_id = ${companyId}::uuid AND m.deleted_at IS NULL
         AND m.status <> 'cancelled' AND m.so_line_id = ${c.lineId}::uuid
         AND n.deleted_at IS NULL AND n.item_id = ${c.itemId}::uuid
         AND n.item_revision_id IS NOT DISTINCT FROM ${c.fromId}::uuid
      RETURNING m.id, m.code)
    SELECT DISTINCT id, code FROM moved ORDER BY code`)) as unknown as Array<{
          id: string;
          code: string;
        }>);
  movedDocs.push(...mlPlans.map((m) => m.code));
  const keptDocs = closed.map((j) => j.code);

  await tx.insert(itemRevisionChanges).values({
    companyId,
    soLineId: c.kind === 'so' ? c.lineId : null,
    jwLineId: c.kind === 'jw' ? c.lineId : null,
    fromItemRevisionId: c.fromId,
    toItemRevisionId: c.toId,
    movedDocs,
    keptDocs,
    reason: reason || null,
    createdBy: user.id,
    updatedBy: user.id,
  });

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Edit,
      entity: c.kind === 'so' ? 'SalesOrder' : 'JobWorkOrder',
      entityId: c.orderId,
      refId: c.docCode,
      lineRef: `Line ${c.lineNo}`,
      changes: [
        { field: 'drawingRev', label: 'Drawing Rev', before: lbl(c.fromId), after: lbl(c.toId) },
      ],
      detail:
        `Drawing Rev ${lbl(c.fromId)} → ${lbl(c.toId)} on ${c.docCode} ln ${c.lineNo}` +
        (movedDocs.length > 0 ? ` — moved ${movedDocs.join(', ')}` : '') +
        (keptDocs.length > 0 ? ` — kept (closed) ${keptDocs.join(', ')}` : ''),
      ...(reason ? { reason } : {}),
    },
    companyId,
    user,
  );
  // ADR-289 — one row on EACH moved Job Card, PRO and Plan, so the change shows
  // in that document's own History, not only on the SO / JWSO.
  const revChange = {
    field: 'drawingRev',
    label: 'Drawing Rev',
    before: lbl(c.fromId),
    after: lbl(c.toId),
  };
  const moved: Array<{ entity: string; id: string; code: string }> = [
    ...open.map((j) => ({ entity: 'JobCard', id: j.id, code: j.code })),
    ...pros.map((p) => ({ entity: 'ProductionOrder', id: p.id, code: p.code })),
    ...plans.map((p) => ({ entity: 'Plan', id: p.id, code: p.code })),
    ...mlPlans.map((m) => ({ entity: 'MlPlan', id: m.id, code: m.code })),
  ];
  for (const m of moved) {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: m.entity,
        entityId: m.id,
        refId: m.code,
        changes: [revChange],
        detail: `Drawing Rev ${lbl(c.fromId)} → ${lbl(c.toId)} — moved with ${c.docCode} ln ${c.lineNo}`,
        ...(reason ? { reason } : {}),
      },
      companyId,
      user,
    );
  }
  return { movedDocs, keptDocs };
}
