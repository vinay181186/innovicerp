// Customer Dispatches service (migration 0050). Dispatch of ready (produced +
// QC-accepted) qty against SO lines — the customer Dispatch Register that gates
// invoicing. Maintains sales_order_lines.dispatched_qty (increment on create,
// decrement on cancel). Mirror of legacy dispatchLog / renderDispatchRegister.

import type {
  CancelBlocker,
  CreateCustomerDispatchInput,
  CustomerDispatchDetail,
  CustomerDispatchLineRow,
  DocumentEditStagedResult,
  ListCustomerDispatchesQuery,
  CustomerDispatchRow,
  DispatchableLine,
  DispatchableSoResponse,
  FinanceSoOption,
  ListCustomerDispatchesResponse,
} from '@innovic/shared';
import { ActivityAction, bumpDocRevision, parseDocRevision } from '@innovic/shared';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  clients,
  customerDispatchLines,
  customerDispatches,
  itemRevisions,
  items,
  salesOrderLines,
  salesOrders,
} from '../../db/schema';
import { type AuthContext, type DbTransaction, withUserContext } from '../../db/with-user-context';
import { canSeeFormPrice, requireFormAccess } from '../../lib/access';
import { assertActiveParty } from '../../lib/active-party';
import {
  AuthorizationError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../../lib/errors';
import { lockDocSeries } from '../../lib/doc-series-lock';
import { assertRowUpdated } from '../../lib/row-lock';
import { postStockMove } from '../../lib/stock-ledger';
import {
  bucketLabel,
  consumeForLine,
  readReservedByLine,
  readReservedByLineRev,
  readRevBuckets,
  readStockPositions,
  reconcileLineReservations,
  revKeyOf,
  unconsumeForDispatch,
} from '../../lib/stock-reservation';
import { diffFields } from '../../lib/audit-trail';
import { assertUnchangedSinceOpened } from '../../lib/edit-conflict';
import { editConflicts, rowChangedByName } from '../../lib/row-changed-by';
import { emitActivityLog } from '../activity-log/service';
import { blockerRefusal } from '../cancel-requests/messages';
import { assertNoPendingCancel } from '../cancel-requests/pending-guard';
import { billedStatusOf, loadBilledQtyByDispatch } from './billed';
import { applyDispatchRev } from './rev-check';
import { assertSoAcceptsWork } from '../../lib/so-accepts-work';
import { clientCopyValues, loadClientForCopy, readClientCopy } from '../../lib/party-copy';
import type { UpdateCustomerDispatchInput } from './schema';
import {
  DISPATCH_HEADER_EDIT_FIELDS,
  dispatchLineDiffFields,
  dispatchLineQtyKey,
} from './edit-fields';

const requireCompany = (user: AuthContext): string => {
  if (!user.companyId) throw new AuthorizationError('User is not assigned to a company');
  return user.companyId;
};

/**
 * Fix A — keep the SO header's `dispatched` state a function of real shipping.
 *
 * Dispatch used to touch only sales_order_lines.dispatched_qty, never the
 * header, so a fully-shipped SO stayed `open`/`closed` forever and the cyan
 * `dispatched` badge was unreachable. Now: once every non-cancelled line is
 * fully shipped (dispatched_qty >= order_qty) the header flips to `dispatched`;
 * if a later cancel drops a line back below its order qty the header reverts —
 * to `closed` when production is still complete (all active lines closed), else
 * `open`. `draft` and `cancelled` are the user's explicit call and are left
 * alone. Mirrors the JWSO return→dispatched flip (jw-returns/service.ts).
 */
async function syncSoDispatchStatus(
  tx: DbTransaction,
  companyId: string,
  soId: string,
  soCode: string,
  user: AuthContext,
): Promise<void> {
  const lines = await tx
    .select({
      orderQty: salesOrderLines.orderQty,
      dispatchedQty: salesOrderLines.dispatchedQty,
      status: salesOrderLines.status,
    })
    .from(salesOrderLines)
    .where(and(eq(salesOrderLines.salesOrderId, soId), isNull(salesOrderLines.deletedAt)));
  const active = lines.filter((l) => l.status !== 'cancelled');
  if (active.length === 0) return;

  const fullyShipped = active.every((l) => Number(l.dispatchedQty) >= Number(l.orderQty));

  const hdr = await tx
    .select({ status: salesOrders.status })
    .from(salesOrders)
    .where(and(eq(salesOrders.id, soId), eq(salesOrders.companyId, companyId)))
    .limit(1);
  const current = hdr[0]?.status;
  // Only ever move between open/closed/dispatched.
  if (current !== 'open' && current !== 'closed' && current !== 'dispatched') return;

  let next: 'open' | 'closed' | 'dispatched';
  if (fullyShipped) {
    next = 'dispatched';
  } else if (current === 'dispatched') {
    // A cancel pulled shipping back below full: production is unchanged, so fall
    // back to closed when every active line is closed, else open.
    next = active.every((l) => l.status === 'closed') ? 'closed' : 'open';
  } else {
    return; // not fully shipped and not currently dispatched — nothing to do.
  }
  if (next === current) return;

  await tx
    .update(salesOrders)
    .set({ status: next, updatedBy: user.id })
    .where(eq(salesOrders.id, soId));

  if (user.companyId) {
    await emitActivityLog(
      tx,
      {
        // Fully shipped is an auto roll-up (COMPLETE); a cancel dropping it back is REOPEN.
        action: next === 'dispatched' ? ActivityAction.Complete : ActivityAction.Reopen,
        entity: 'SalesOrder',
        entityId: soId,
        detail:
          next === 'dispatched'
            ? `${soCode} — All lines fully dispatched`
            : `${soCode} — Dispatch cancelled; status back to ${next === 'closed' ? 'Closed' : 'Open'}`,
        refId: soCode,
      },
      companyId,
      user,
    );
  }
}

const n = (s: string | number | null): number => Number(s ?? 0) || 0;

// Move finished-goods stock on dispatch (out) / cancel (in). Inserts a
// store_transactions row; the apply_store_txn_to_balance trigger (migration
// 0020) updates item_stock_balances. Free-text lines (no itemId) skip stock.
async function moveDispatchStock(
  tx: DbTransaction,
  companyId: string,
  userId: string,
  dir: 'out' | 'in',
  code: string,
  date: string,
  lineNo: number,
  itemId: string | null,
  qty: number,
  // Only CANCEL still passes a component: it reverses OLD dispatches that were
  // written one ledger row per component (before the Assembly Tracker credited
  // the parent finished good — ADR-115). New dispatches move the parent itself,
  // so `component` is undefined and the insufficient-stock error names no child.
  component?: { code: string },
  // Drawing Rev Phase C — the Item + Rev bucket shipped / put back (null =
  // blank bucket: Buy items, old rows).
  itemRevisionId: string | null = null,
): Promise<void> {
  if (!itemId || qty <= 0) return;
  // On-hand floor: never dispatch more finished goods than physically in stock
  // (readiness math is decoupled from the ledger, so without this guard a
  // dispatch could drive on_hand negative — SO-517 class of bug). On-hand, not
  // Available: the dispatch consumes its OWN booking.
  await postStockMove(tx, {
    companyId,
    itemId,
    itemRevisionId,
    txnType: dir,
    qty,
    sourceType: 'dispatch',
    sourceRef:
      `${code} / ln ${lineNo}` +
      `${component ? ` / ${component.code}` : ''}${dir === 'in' ? ' (cancel)' : ''}`,
    remarks:
      dir === 'out' ? `Customer dispatch · ${qty} pcs` : `Dispatch cancel reversal · ${qty} pcs`,
    txnDate: date,
    userId,
    itemCodeText: null,
    guard: dir === 'out' ? 'on_hand' : 'none',
    qtyLabel: 'Dispatch Qty',
  });
}

// ─── Shared in-tx stock primitives (ADR-202 Phase 3) ────────────────────────
// create, cancel and edit all move dispatch stock the same way. Extracted so the
// edit's REVERSE-then-REPOST reuses the EXACT create/cancel behaviour (§20.1 one
// stock writer — every path goes through moveDispatchStock → postStockMove) with
// no copy-paste that could drift.

// POST one line OUT: bump the SO line's dispatched_qty, ship its booking first,
// then debit finished-goods stock. The single physical move is moveDispatchStock
// ('out', guard 'on_hand'). Used by createDispatch (after inserting the line) and
// by the edit REPOST (after updating the line's qty).
async function dispatchLineOut(
  tx: DbTransaction,
  companyId: string,
  user: AuthContext,
  code: string,
  dispatchDate: string,
  lineNo: number,
  line: {
    /** customer_dispatch_lines.id (ADR-292 — a substitution use is recorded on it). */
    dispatchLineId: string;
    salesOrderLineId: string | null;
    itemId: string | null;
    qty: number;
    /** Drawing Rev Phase C — the bucket this row ships (null = blank). */
    itemRevisionId: string | null;
  },
  customerDispatchId: string,
): Promise<void> {
  // ADR-292 — only a Drawing Rev the order accepts ships; a Rev allowed by an
  // approved substitution uses it up here (create and edit repost alike).
  await applyDispatchRev(tx, companyId, user.id, line, 'out');
  if (line.salesOrderLineId) {
    // Maintain cumulative dispatched qty on the SO line (single writer).
    await tx
      .update(salesOrderLines)
      .set({
        dispatchedQty: sql`${salesOrderLines.dispatchedQty} + ${line.qty}`,
        updatedBy: user.id,
      })
      .where(eq(salesOrderLines.id, line.salesOrderLineId));
    // Ship this line's booking first (writes no ledger row — ADR-180). Shipping
    // more than is booked is fine; the surplus comes out of free stock.
    await consumeForLine(
      tx,
      {
        companyId,
        soLineId: line.salesOrderLineId,
        qty: line.qty,
        dispatchCode: code,
        customerDispatchId,
        // Drawing Rev Phase C — only this Rev's bookings ship with this row.
        itemRevisionId: line.itemRevisionId,
      },
      user,
    );
  }
  // Reduce on-hand stock (finished goods out). Free-text lines (no itemId) and a
  // 0 qty skip stock inside moveDispatchStock.
  await moveDispatchStock(
    tx,
    companyId,
    user.id,
    'out',
    code,
    dispatchDate,
    lineNo,
    line.itemId,
    line.qty,
    undefined,
    line.itemRevisionId,
  );
  // Drawing Rev Phase C — the line may now hold more than it is still owed.
  // 0234 fix: release that excess ONLY from the bucket this row shipped;
  // bookings in other buckets stay (the line close / short-close releases
  // them). Tagged with this dispatch, so its cancel / edit holds them again
  // (unconsumeForDispatch).
  if (line.salesOrderLineId) {
    const sol = await tx
      .select({ orderQty: salesOrderLines.orderQty, dispatchedQty: salesOrderLines.dispatchedQty })
      .from(salesOrderLines)
      .where(eq(salesOrderLines.id, line.salesOrderLineId))
      .limit(1);
    if (sol[0]) {
      await reconcileLineReservations(
        tx,
        {
          companyId,
          soLineId: line.salesOrderLineId,
          newOrderQty: Number(sol[0].orderQty),
          dispatchedQty: Number(sol[0].dispatchedQty),
          reason: `${code}: booking above what the line is still owed`,
          itemRevisionId: line.itemRevisionId,
          customerDispatchId,
        },
        user,
      );
    }
  }
}

// REVERSE one line (the inverse of dispatchLineOut): give the dispatched_qty back
// and put the stock back on the shelf, replaying the EXACT ledger rows this
// dispatch wrote (loadDispatchedComponents) so a BOM edited between dispatch and
// reversal never unbalances the ledger. `code` is the code the original 'out'
// rows carry. Used by cancelDispatchTx and by the edit REVERSE.
async function reverseDispatchLineStock(
  tx: DbTransaction,
  companyId: string,
  user: AuthContext,
  code: string,
  dispatchDate: string,
  line: {
    /** customer_dispatch_lines.id — its substitution use is given back. */
    dispatchLineId: string;
    salesOrderLineId: string | null;
    lineNo: number;
    itemId: string | null;
    qty: number;
    /** Drawing Rev Phase C — the bucket this row shipped; goes back there. */
    itemRevisionId: string | null;
  },
): Promise<void> {
  // ADR-292 — a row shipped on an approved substitution gives back what it used.
  await applyDispatchRev(tx, companyId, user.id, line, 'in');
  if (line.salesOrderLineId) {
    await tx
      .update(salesOrderLines)
      .set({
        dispatchedQty: sql`GREATEST(0, ${salesOrderLines.dispatchedQty} - ${line.qty})`,
        updatedBy: user.id,
      })
      .where(eq(salesOrderLines.id, line.salesOrderLineId));
  }
  // Put back exactly what went out. For a legacy BOM line that is one row per
  // component, replayed from the ledger (see loadDispatchedComponents).
  const moved = await loadDispatchedComponents(tx, companyId, code, line.lineNo);
  if (moved.length > 0) {
    for (const m of moved) {
      await moveDispatchStock(
        tx,
        companyId,
        user.id,
        'in',
        code,
        dispatchDate,
        line.lineNo,
        m.itemId,
        m.qty,
        { code: m.itemCode },
        m.itemRevisionId,
      );
    }
  } else {
    await moveDispatchStock(
      tx,
      companyId,
      user.id,
      'in',
      code,
      dispatchDate,
      line.lineNo,
      line.itemId,
      line.qty,
      undefined,
      line.itemRevisionId,
    );
  }
}

type DispatchableRow = {
  so_line_id: string;
  line_no: number;
  item_id: string | null;
  item_code: string | null;
  item_revision: string | null;
  client_po_line_no: string | null;
  item_name: string;
  master_item_name: string | null;
  order_qty: string | number;
  dispatched_qty: string | number;
  rate: string | number;
  ready_qty: string | number;
  customer_dispatch_date: string | null;
  short_closed: boolean;
  procurement_type: string | null;
  line_item_revision_id: string | null;
};

/** loadDispatchable's line plus two server-only facts the create / edit checks
 *  need (stripped before the screen sees the line). */
type DispatchableLineX = DispatchableLine & {
  /** Drawing Rev Phase C — the SO line's own Rev (the default bucket). */
  lineItemRevisionId: string | null;
  /** A MAKE item: its stock is counted per Item + Rev bucket. */
  makeItem: boolean;
};

// Which BOM does this SO line build? Two places carry it and BOTH are load-
// bearing:
//
//   * assembly lines  -> sales_order_lines.source_bom_master_id (uuid)
//   * EQUIPMENT SOs   -> sales_orders.bom_master_id, on the HEADER (text until
//                        0184, a uuid FK since — the ::text regex guard below
//                        keeps the query valid on either side of that change)
//
// Keying only on the line column silently skipped every equipment SO — all five
// in the database had a header BOM and a NULL line BOM — so those orders fell
// back to SUMming unlike components: IN-SO-00011 read "Ready 9" from 4 plungers
// plus 5 levers, an assembly count that cannot exist. Same rule as so-planning
// (`so.type === 'equipment' && UUID_RE.test(so.bomMasterId)`), and the regex
// guard matters: the text column holds legacy non-uuid values that would make a
// bare ::uuid cast throw for the whole query.
const UUID_SQL_RE = '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
const EFFECTIVE_BOM_ID = `COALESCE(
  sol.source_bom_master_id,
  CASE WHEN so.type = 'equipment' AND so.bom_master_id::text ~ '${UUID_SQL_RE}'
       THEN so.bom_master_id::uuid END
)`;

// Per-SO-line readiness: final-op effective output (QC-accepted for QC/qc-required
// ops, received for completed outsource, else completed qty) summed across the
// line's JCs, PLUS direct-purchase received-and-QC-accepted qty (a direct_purchase
// plan buys the finished item — no JC — so its GRN feeds readiness directly),
// minus already-dispatched.
//
// BOM (assembly) / equipment lines are the exception and read stock directly.
// The Assembly Tracker now BUILDS the finished good: completing a batch debits
// the components and CREDITS the parent item into finished-goods stock (ADR-115
// assembly output). So "ready to dispatch" is simply the parent's on-hand stock
// — the real, physical count of assembled units — not a parts rollup.
//
// This replaced the old "phantom parent" model, which summed the weakest BOM
// component's child-JC output: MIN over components of FLOOR(componentReady /
// qtyPerSet). That was correct only while nothing ever credited the parent. Now
// the tracker credits it, and equipment SOs built on the tracker have NO child
// JCs at all, so the component rollup read 0 and blocked dispatch of units that
// were physically assembled and in stock.
//
// on_hand is NET of dispatch (each dispatch debits the parent), so we add back
// this line's dispatched_qty to make the displayed "Ready" read GROSS assembled
// — availableQty subtracts dispatched again, netting to
// min(on_hand, order - dispatched): you can ship what is on the shelf, capped by
// the outstanding order.
async function loadDispatchable(
  tx: DbTransaction,
  companyId: string,
  soId: string,
): Promise<DispatchableLineX[]> {
  const cid = `'${companyId}'::uuid`;
  const sid = `'${soId}'::uuid`;
  const res = await tx.execute(
    sql.raw(`
      SELECT sol.id AS so_line_id, sol.line_no, sol.item_id,
        COALESCE(i.code, sol.item_code_text) AS item_code,
        -- The customer's drawing revision, typed on this SO line itself. Cast to
        -- text because the contract types it as a string and the column is only
        -- text on a database that has had migration 0119; on one that has not it
        -- is still the old integer. Never i.revision — a different column, about
        -- the item rather than about this order's drawing.
        sol.revision::text AS item_revision,
        -- POL: the line number on the CUSTOMER's own purchase order, not ours.
        sol.client_po_line_no,
        sol.part_name AS item_name, sol.order_qty, sol.dispatched_qty, sol.rate,
        -- Drawing Rev Phase C: make items carry per-Rev stock buckets.
        i.procurement_type::text AS procurement_type,
        sol.item_revision_id AS line_item_revision_id,
        -- The item master's name, shown beside a differing line name (plan v3 Step 4).
        i.name AS master_item_name,
        -- ADR-196 — a line closed short takes no more dispatch.
        (sol.short_closed_at IS NOT NULL) AS short_closed,
        -- The plan's Customer Dispatch Date (migration 0137): earliest across
        -- this line's live plans — the date the dispatch team works to. ::text
        -- so it arrives as YYYY-MM-DD; NULL when no plan carries one.
        cdd.customer_dispatch_date,
        CASE
          -- Assembly / equipment line: read the parent finished-good's on-hand
          -- stock (assembled units credited by the Tracker), gross of this
          -- line's dispatch. See the loadDispatchable header comment.
          WHEN ${EFFECTIVE_BOM_ID} IS NOT NULL
            THEN COALESCE(fg.on_hand_qty, 0) + COALESCE(sol.dispatched_qty, 0)
          ELSE COALESCE(rdy.ready, 0) + COALESCE(dp.ready, 0)
        END AS ready_qty
      FROM sales_order_lines sol
      JOIN sales_orders so ON so.id = sol.sales_order_id
      LEFT JOIN items i ON i.id = sol.item_id AND i.deleted_at IS NULL
      -- Finished-goods on-hand for the assembly/equipment branch above.
      LEFT JOIN v_item_stock fg
        ON fg.company_id = sol.company_id AND fg.item_id = sol.item_id
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(
          CASE WHEN x.sc_cap IS NULL THEN x.eff ELSE LEAST(x.eff, x.sc_cap) END
        ), 0) AS ready FROM (
          SELECT DISTINCT ON (jc.id)
            CASE
              WHEN vs.op_type = 'qc' OR vs.qc_required THEN vs.qc_accepted_qty
              -- Outsource final op: dispatch up to the qty that actually came
              -- back and passed Incoming QC. Derived straight from the GRN lines
              -- against this op's PO line (self-healing — works for returns QC'd
              -- before outsource_returned_qty tracking existed), so partial
              -- vendor returns are dispatchable instead of all-or-nothing.
              WHEN vs.op_type = 'outsource' THEN COALESCE((
                SELECT SUM(grl.qc_accepted_qty)
                FROM goods_receipt_note_lines grl
                WHERE grl.purchase_order_line_id = jo.outsource_po_line_id
                  AND grl.deleted_at IS NULL
              ), 0)
              ELSE vs.completed_qty
            END AS eff,
            -- ADR-184 — a short-closed order's card counts only up to what the
            -- order CREDITED: those pieces are real stock and may ship. NULL
            -- for every other card (no cap).
            CASE WHEN spo.id IS NULL THEN NULL ELSE COALESCE(spo.credited_qty, 0) END AS sc_cap
          FROM job_cards jc
          JOIN v_jc_op_status vs ON vs.job_card_id = jc.id
          LEFT JOIN jc_ops jo
            ON jo.job_card_id = jc.id AND jo.op_seq = vs.op_seq AND jo.deleted_at IS NULL
          LEFT JOIN production_orders spo
            ON spo.id = jc.production_order_id
           AND spo.status = 'short_closed'
           AND spo.deleted_at IS NULL
          WHERE jc.source_so_line_id = sol.id AND jc.deleted_at IS NULL
            -- A rework/repair child inherits the parent's line link, but its
            -- accepted pieces are re-injected into the PARENT's route and
            -- counted on the parent's last op (sales-cascade producedForLine
            -- applies the same filter). Counting the child too read "ready
            -- 12" on a 10-piece line with 2 reworked (QC-NC audit 2026-09-21,
            -- gap 4) and would let 2 phantom pieces be dispatched.
            AND jc.recovery_kind IS NULL
            -- ADR-182 / ADR-184 — a short-closed Production Order's Job Card
            -- is capped at its credited qty (sc_cap above), not dropped: the
            -- un-credited pieces are abandoned work and must not look ready to
            -- ship, but the pieces it credited are real stock. The SIBLING
            -- orders' pieces on the same SO line count as before.
          ORDER BY jc.id, vs.op_seq DESC
        ) x
      ) rdy ON TRUE
      -- Direct-purchase readiness: a direct_purchase plan buys the finished item
      -- outright (PR -> PO -> GRN, no Job Card). Sum the QC-accepted GRN qty on
      -- that plan's PO line(s) for this SO line — the same qc_accepted_qty that
      -- credits store stock, so ready == what actually passed Incoming QC. Scoped
      -- via plans.dp_pr_id -> pr.po_id so ONLY direct-purchase POs count (never
      -- raw-material or outsource POs); source_jc_op_id IS NULL is a belt-and-
      -- suspenders guard against ever picking up an outsource line (those are
      -- already counted by the JC branch above, so no double count).
      LEFT JOIN LATERAL (
        SELECT COALESCE(SUM(grl.qc_accepted_qty), 0) AS ready
        FROM purchase_order_lines pol
        JOIN goods_receipt_note_lines grl
          ON grl.purchase_order_line_id = pol.id AND grl.deleted_at IS NULL
        WHERE pol.source_so_line_id = sol.id
          AND pol.source_jc_op_id IS NULL
          AND pol.deleted_at IS NULL
          AND EXISTS (
            SELECT 1 FROM plans p
            JOIN purchase_requests pr ON pr.id = p.dp_pr_id AND pr.deleted_at IS NULL
            WHERE p.plan_type = 'direct_purchase'
              AND p.so_line_id = sol.id
              AND p.deleted_at IS NULL
              AND pr.po_id = pol.purchase_order_id
          )
      ) dp ON TRUE
      -- Earliest Customer Dispatch Date over the non-deleted plans on this line
      -- (one aggregate per line, no per-line query).
      LEFT JOIN LATERAL (
        SELECT MIN(p.customer_dispatch_date)::text AS customer_dispatch_date
        FROM plans p
        WHERE p.so_line_id = sol.id AND p.deleted_at IS NULL AND p.plan_status <> 'cancelled'
      ) cdd ON TRUE
      WHERE sol.sales_order_id = ${sid} AND sol.company_id = ${cid} AND sol.deleted_at IS NULL
      ORDER BY sol.line_no
    `),
  );
  // Booked stock per line, and the item's PHYSICAL / AVAILABLE position — all
  // of it through lib/stock-reservation, two batched reads for the whole SO
  // (ADR-180). Under the booking model a reservation no longer moves stock, so
  // the shelf figure and the booked figure are separate facts and the dispatch
  // screen must show both: "8 on the shelf, 5 of them promised to this order".
  const rows = res as unknown as DispatchableRow[];
  const lineIds = rows.map((r) => r.so_line_id);
  const itemIds = [
    ...new Set(rows.map((r) => r.item_id).filter((id): id is string => id !== null)),
  ];
  const reservedByLine = await readReservedByLine(tx, companyId, lineIds);
  const positions = await readStockPositions(tx, companyId, itemIds);
  // Drawing Rev Phase C — per-Rev buckets of the MAKE items, the line's own
  // bookings per bucket, and the Rev texts for the labels.
  const makeItemIds = [
    ...new Set(
      rows.filter((r) => r.item_id && r.procurement_type === 'make').map((r) => r.item_id!),
    ),
  ];
  const bucketsByItem = await readRevBuckets(tx, companyId, makeItemIds);
  const heldByLineRev = await readReservedByLineRev(tx, companyId, lineIds);
  const revIds = [
    ...new Set(
      [...bucketsByItem.values()].flatMap((bs) =>
        bs.map((b) => b.itemRevisionId).filter((v): v is string => v !== null),
      ),
    ),
  ];
  const revText = new Map(
    revIds.length
      ? (
          await tx
            .select({ id: itemRevisions.id, rev: itemRevisions.rev })
            .from(itemRevisions)
            .where(inArray(itemRevisions.id, revIds))
        ).map((r) => [r.id, r.rev])
      : [],
  );

  return rows.map((r) => {
    const ready = Math.max(0, Math.round(n(r.ready_qty)));
    const reserved = reservedByLine.get(r.so_line_id) ?? 0;
    const dispatched = Math.round(n(r.dispatched_qty));
    // ADR-196 — a line closed short (SO "Close") owes the customer nothing
    // more: its undelivered qty was dropped, so Pending and Dispatchable are 0.
    const orderQty = Math.round(n(r.order_qty));
    const owed = r.short_closed ? 0 : Math.max(0, orderQty - dispatched);
    const position = r.item_id ? positions.get(r.item_id) : undefined;
    // Drawing Rev Phase C — ready per bucket = this line's own bookings in the
    // bucket + the bucket's free stock (same rule as availableQty below, per
    // bucket), never more than the bucket holds, capped at what is owed.
    const makeItem = Boolean(r.item_id) && r.procurement_type === 'make';
    const held = heldByLineRev.get(r.so_line_id);
    const code = r.item_code ?? r.item_name;
    const revBuckets = makeItem
      ? (bucketsByItem.get(r.item_id!) ?? [])
          .map((b) => {
            const own = held?.get(revKeyOf(b.itemRevisionId)) ?? 0;
            const ready = Math.floor(
              Math.max(0, Math.min(b.onHandQty, own + Math.max(0, b.freeQty), owed)),
            );
            return {
              itemRevisionId: b.itemRevisionId,
              label: bucketLabel(
                code,
                b.itemRevisionId ? (revText.get(b.itemRevisionId) ?? '?') : null,
              ),
              readyQty: ready,
            };
          })
          .filter((b) => b.readyQty > 0)
          .sort((a, b) =>
            a.itemRevisionId === null
              ? 1
              : b.itemRevisionId === null
                ? -1
                : a.label.localeCompare(b.label),
          )
      : [];
    return {
      lineItemRevisionId: r.line_item_revision_id ?? null,
      makeItem,
      revBuckets,
      salesOrderLineId: r.so_line_id,
      lineNo: Number(r.line_no) || 0,
      itemCode: r.item_code,
      itemRevision: r.item_revision ?? null,
      clientPoLineNo: r.client_po_line_no ?? null,
      itemName: r.item_name,
      masterItemName: r.master_item_name ?? null,
      orderQty,
      readyQty: ready,
      reservedQty: reserved,
      dispatchedQty: dispatched,
      // Dispatchable = what this line can actually take off the shelf today:
      // its OWN booking plus whatever is still free, capped at what the
      // customer is still owed.
      //
      // It used to read `ready + reserved`. That was right only while a
      // reservation MOVED stock out of on-hand (migration 0099): the reserved
      // pieces were not in `ready`, so adding them back was the whole point.
      // Under ADR-180 a booking leaves the pieces on the shelf, and the
      // automatic booking made at a Production Order close books the very
      // pieces that close credited — so those pieces counted twice and the
      // screen offered more than exists. `moveDispatchStock` would have caught
      // it at save, but only after the user had typed a qty that could never
      // ship.
      //
      // A free-text line (no item_id) has no stock record at all, so it keeps
      // the produced-qty basis — otherwise it would read 0 and block a
      // dispatch that works today.
      availableQty: Math.max(
        0,
        Math.min(position ? reserved + Math.max(0, position.availableQty) : ready + reserved, owed),
      ),
      // Still owed to the customer on this line — the hard ceiling on any one
      // dispatch, independent of how ready the goods are.
      pendingQty: owed,
      physicalQty: Math.max(0, position?.physicalQty ?? 0),
      // Free stock of this item: on the shelf minus everything booked to ANY
      // line. A dispatch ships this line's own booking first and only then digs
      // into this.
      itemAvailableQty: Math.max(0, position?.availableQty ?? 0),
      // The plan's Customer Dispatch Date (migration 0137) — already ::text in SQL.
      customerDispatchDate: r.customer_dispatch_date ?? null,
      rate: n(r.rate),
    };
  });
}

// What the dispatch ACTUALLY moved out for a BOM line, read back from the
// ledger rows createDispatch wrote. Cancel reverses these exact rows rather
// than re-exploding the BOM, so a BOM edited between dispatch and cancel can
// never leave the ledger unbalanced.
async function loadDispatchedComponents(
  tx: DbTransaction,
  companyId: string,
  code: string,
  lineNo: number,
): Promise<
  Array<{ itemId: string; itemCode: string; qty: number; itemRevisionId: string | null }>
> {
  const prefix = `${code} / ln ${lineNo} / `;
  const rows = (await tx.execute(sql`
    SELECT st.item_id, st.qty, i.code AS item_code, st.item_revision_id
    FROM public.store_transactions st
    LEFT JOIN public.items i ON i.id = st.item_id
    WHERE st.company_id = ${companyId}::uuid
      AND st.source_type = 'dispatch'
      AND st.txn_type = 'out'
      AND st.source_ref LIKE ${prefix} || '%'
  `)) as unknown as Array<{
    item_id: string | null;
    qty: number;
    item_code: string | null;
    item_revision_id: string | null;
  }>;
  return rows.flatMap((r) =>
    r.item_id
      ? [
          {
            itemId: r.item_id,
            itemCode: r.item_code ?? r.item_id.slice(0, 8),
            qty: n(r.qty),
            itemRevisionId: r.item_revision_id ?? null,
          },
        ]
      : [],
  );
}

async function loadSo(
  tx: DbTransaction,
  companyId: string,
  soId: string,
): Promise<{
  id: string;
  code: string;
  internalSoNo: string | null;
  customer: string | null;
  status: string;
  clientId: string | null;
}> {
  const rows = await tx
    .select({
      id: salesOrders.id,
      code: salesOrders.code,
      internalSoNo: salesOrders.internalSoNo,
      customer: salesOrders.customerName,
      status: salesOrders.status,
      clientId: salesOrders.clientId,
    })
    .from(salesOrders)
    .where(
      and(
        eq(salesOrders.id, soId),
        eq(salesOrders.companyId, companyId),
        isNull(salesOrders.deletedAt),
      ),
    )
    .limit(1);
  const so = rows[0];
  if (!so) throw new NotFoundError('SO not found. Refresh the page.');
  return so;
}

export async function listFinanceSoOptions(user: AuthContext): Promise<FinanceSoOption[]> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const rows = await tx
      .select({
        id: salesOrders.id,
        code: salesOrders.code,
        internal: salesOrders.internalSoNo,
        customer: salesOrders.customerName,
      })
      .from(salesOrders)
      .where(
        and(
          eq(salesOrders.companyId, companyId),
          isNull(salesOrders.deletedAt),
          sql`${salesOrders.status} <> 'cancelled'`,
        ),
      )
      .orderBy(desc(salesOrders.code));
    return rows.map((r) => ({
      salesOrderId: r.id,
      soCode: r.code,
      soInternalNo: r.internal,
      customer: r.customer,
    }));
  });
}

export async function getDispatchableSo(
  soId: string,
  user: AuthContext,
): Promise<DispatchableSoResponse> {
  const companyId = requireCompany(user);
  // Money-hiding for L1 Viewers ("Can See Price"): the SO-line rate shown on the
  // dispatch-create form rides the Sales price permission. Masked only on this
  // read — loadDispatchable also feeds createDispatch, which needs the rate.
  const showMoney = await canSeeFormPrice(user, 'so_create');
  return withUserContext(user, async (tx) => {
    const so = await loadSo(tx, companyId, soId);
    const lines = (await loadDispatchable(tx, companyId, soId)).map(
      ({ lineItemRevisionId: _r, makeItem: _m, ...l }): DispatchableLine => l,
    );
    const out = showMoney ? lines : lines.map((l) => ({ ...l, rate: null }));
    return {
      salesOrderId: so.id,
      soCode: so.code,
      soInternalNo: so.internalSoNo,
      customer: so.customer,
      // The SO's customer — the create screen reads GSTIN + Address from it.
      clientId: so.clientId ?? null,
      lines: out,
    };
  });
}

async function nextCode(tx: DbTransaction, companyId: string): Promise<string> {
  // S2: queue behind any other save numbering this series (lib/doc-series-lock).
  await lockDocSeries(tx, companyId, 'customer_dispatches');
  const rows = await tx
    .select({ code: customerDispatches.code })
    .from(customerDispatches)
    .where(eq(customerDispatches.companyId, companyId));
  let max = 0;
  for (const r of rows) {
    // Strip any /R revision suffix FIRST (an edit bumps a dispatch to DSP-0001/R2
    // — ADR-202 Phase 3): the series number is the digits of the BASE only.
    // Without this, replace(/\D/g,'') on 'DSP-0001/R2' would read '00012' = 12
    // and the next dispatch would jump the counter.
    const base = parseDocRevision(r.code || '').base;
    const m = Number(base.replace(/\D/g, '')) || 0;
    if (m > max) max = m;
  }
  return `DSP-${String(max + 1).padStart(4, '0')}`;
}

// Read-only preview of the code createDispatch will assign on save. Reuses this
// module's own nextCode generator so the preview matches the eventual value.
export async function getNextDispatchCode(user: AuthContext): Promise<{ code: string }> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => ({ code: await nextCode(tx, companyId) }));
}

function rowToHeader(
  r: typeof customerDispatches.$inferSelect,
  lineCount: number,
  totalQty: number,
): CustomerDispatchRow {
  return {
    id: r.id,
    code: r.code,
    dispatchDate: r.dispatchDate,
    salesOrderId: r.salesOrderId,
    soCode: r.soCodeText,
    customer: r.customerText,
    transport: r.transport,
    vehicleNo: r.vehicleNo,
    status: r.status,
    cancelReason: r.cancelReason ?? null,
    cancelledAt: r.cancelledAt ? r.cancelledAt.toISOString() : null,
    remarks: r.remarks,
    lineCount,
    totalQty,
  };
}

export async function listDispatches(
  input: ListCustomerDispatchesQuery,
  user: AuthContext,
): Promise<ListCustomerDispatchesResponse> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => {
    const live = and(
      eq(customerDispatches.companyId, companyId),
      isNull(customerDispatches.deletedAt),
    );
    // ADR-201: optional page; ends on id so a page never skips / repeats a row.
    const base = tx
      .select()
      .from(customerDispatches)
      .where(live)
      .orderBy(
        desc(customerDispatches.dispatchDate),
        desc(customerDispatches.createdAt),
        desc(customerDispatches.id),
      )
      .offset(input.offset ?? 0);
    const headers = input.limit !== undefined ? await base.limit(input.limit) : await base;
    const [cnt] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(customerDispatches)
      .where(live);

    const aggRows = await tx
      .select({
        id: customerDispatchLines.customerDispatchId,
        cnt: sql<number>`count(*)::int`,
        qty: sql<number>`coalesce(sum(${customerDispatchLines.qty}), 0)::int`,
      })
      .from(customerDispatchLines)
      .where(
        and(
          eq(customerDispatchLines.companyId, companyId),
          isNull(customerDispatchLines.deletedAt),
        ),
      )
      .groupBy(customerDispatchLines.customerDispatchId);
    const agg = new Map(aggRows.map((a) => [a.id, { cnt: Number(a.cnt), qty: Number(a.qty) }]));
    const billed = await loadBilledQtyByDispatch(tx, companyId);
    // Live customer name per SO off the client master (plan v3 Step 4) — the
    // list shows it; the dispatch's saved customer_text is the fallback when
    // the SO has no client_id, and stays the copy the DC print reads.
    const soIds = [...new Set(headers.map((h) => h.salesOrderId))];
    // LEFT join: the same read also carries the SO's live Internal SO No.
    // (ADR-207), which an SO without a client still has.
    const liveSoRows = soIds.length
      ? await tx
          .select({ soId: salesOrders.id, name: clients.name, internal: salesOrders.internalSoNo })
          .from(salesOrders)
          .leftJoin(clients, and(eq(clients.id, salesOrders.clientId), isNull(clients.deletedAt)))
          .where(inArray(salesOrders.id, soIds))
      : [];
    const liveCustomer = new Map(
      liveSoRows.filter((r) => r.name !== null).map((r) => [r.soId, r.name as string]),
    );
    const liveInternal = new Map(liveSoRows.map((r) => [r.soId, r.internal]));

    return {
      total: Number(cnt?.total ?? 0),
      dispatches: headers.map((h) => {
        const a = agg.get(h.id) ?? { cnt: 0, qty: 0 };
        const billedQty = billed.get(h.id) ?? 0;
        return {
          ...rowToHeader(h, a.cnt, a.qty),
          customer: liveCustomer.get(h.salesOrderId) ?? h.customerText,
          soInternalNo: liveInternal.get(h.salesOrderId) ?? null,
          billedQty,
          billedStatus: billedStatusOf(billedQty, a.qty),
        };
      }),
    };
  });
}

async function getDispatchInternal(
  tx: DbTransaction,
  id: string,
  companyId: string,
): Promise<CustomerDispatchDetail> {
  const rows = await tx
    .select()
    .from(customerDispatches)
    .where(
      and(
        eq(customerDispatches.id, id),
        eq(customerDispatches.companyId, companyId),
        isNull(customerDispatches.deletedAt),
      ),
    )
    .limit(1);
  const h = rows[0];
  if (!h) throw new NotFoundError('Dispatch not found. Refresh the page.');

  const lineRows = await tx
    .select({
      id: customerDispatchLines.id,
      lineNo: customerDispatchLines.lineNo,
      salesOrderLineId: customerDispatchLines.salesOrderLineId,
      itemCode: items.code,
      // The customer's drawing revision, off the SO line this dispatch line
      // shipped against. Cast to text because the contract types it as a string
      // and the column is only text on a database that has had migration 0119.
      // Never items.revision — a different column, about the item master.
      // ADR-289 — the Rev SHIPPED (stored on the line) first; the SO line's
      // live text only for an old line with none.
      itemRevision: sql<
        string | null
      >`COALESCE(${itemRevisions.rev}, ${salesOrderLines.revision}::text)`,
      itemCodeText: customerDispatchLines.itemCodeText,
      itemName: customerDispatchLines.itemName,
      // The item master's name — the detail screen notes it when the line's
      // saved name differs (plan v3 Step 4). Display only; the print keeps itemName.
      masterItemName: items.name,
      qty: customerDispatchLines.qty,
      // Drawing Rev Phase C — the Item + Rev actually shipped on this row.
      itemRevisionId: customerDispatchLines.itemRevisionId,
      drawingRev: itemRevisions.rev,
      // POL + unit off the same SO line — the DC print carries both.
      clientPoLineNo: salesOrderLines.clientPoLineNo,
      uom: sql<string | null>`${salesOrderLines.uom}::text`,
      // HSN off the item master for the DC print (A4). Display only.
      hsnCode: items.hsnCode,
    })
    .from(customerDispatchLines)
    .leftJoin(items, and(eq(items.id, customerDispatchLines.itemId), isNull(items.deletedAt)))
    // LEFT, never inner: customer_dispatch_lines.sales_order_line_id is
    // nullable, and a line with no SO behind it must still come back — with a
    // null revision rather than vanishing from the dispatch.
    .leftJoin(salesOrderLines, eq(salesOrderLines.id, customerDispatchLines.salesOrderLineId))
    .leftJoin(itemRevisions, eq(itemRevisions.id, customerDispatchLines.itemRevisionId))
    .where(
      and(
        eq(customerDispatchLines.customerDispatchId, id),
        isNull(customerDispatchLines.deletedAt),
      ),
    )
    .orderBy(asc(customerDispatchLines.lineNo));

  const lines: CustomerDispatchLineRow[] = lineRows.map((l) => ({
    id: l.id,
    lineNo: l.lineNo,
    salesOrderLineId: l.salesOrderLineId,
    itemCode: l.itemCode,
    itemRevision: l.itemRevision ?? null,
    itemRevisionId: l.itemRevisionId ?? null,
    drawingRev: l.drawingRev ?? null,
    itemCodeText: l.itemCodeText,
    itemName: l.itemName,
    masterItemName: l.masterItemName ?? null,
    qty: l.qty,
    clientPoLineNo: l.clientPoLineNo ?? null,
    uom: l.uom ?? null,
    hsnCode: l.hsnCode ?? null,
  }));
  const totalQty = lines.reduce((s, l) => s + l.qty, 0);
  // The SO's customer + Client PO No. — the DC print reads the customer's
  // address and GSTIN off the client master.
  const soRows = await tx
    .select({
      clientId: salesOrders.clientId,
      clientPoNo: salesOrders.clientPoNo,
      internalSoNo: salesOrders.internalSoNo,
    })
    .from(salesOrders)
    .where(eq(salesOrders.id, h.salesOrderId))
    .limit(1);
  const billedQty = (await loadBilledQtyByDispatch(tx, companyId, h.salesOrderId)).get(h.id) ?? 0;
  return {
    ...rowToHeader(h, lines.length, totalQty),
    // §20.4 / ADR-226 — the version the edit screen loaded. It sends this back
    // as `expectedUpdatedAt`, and updateCustomerDispatchTx refuses a save made
    // on top of someone else's newer edit. Every single-dispatch read comes
    // through this function, so putting it here covers the detail screen, the
    // create response and the cancel response in one place.
    //
    // `updated_at` is NOT NULL on this table, so no fallback is needed; it is a
    // Date from the driver and the contract is an ISO string.
    updatedAt: h.updatedAt.toISOString(),
    soInternalNo: soRows[0]?.internalSoNo ?? null,
    billedQty,
    billedStatus: billedStatusOf(billedQty, totalQty),
    clientId: soRows[0]?.clientId ?? null,
    clientPoNo: soRows[0]?.clientPoNo ?? null,
    // The DC's own copy of the customer (0186, plan D7) — the print reads it;
    // null only on a dispatch made before 0186 (print falls back to the master).
    clientCopy: readClientCopy({ ...h, clientName: h.customerText }),
    lines,
  };
}

export async function getDispatch(id: string, user: AuthContext): Promise<CustomerDispatchDetail> {
  const companyId = requireCompany(user);
  return withUserContext(user, async (tx) => getDispatchInternal(tx, id, companyId));
}

/** Drawing Rev Phase C — refuse a row that ships more than its bucket has
 *  ready for this SO line. Buy items / free-text lines have no buckets. */
function assertBucketReady(d: DispatchableLineX, itemRevisionId: string | null, qty: number): void {
  if (!d.makeItem || qty <= 0) return;
  const b = d.revBuckets.find((x) => x.itemRevisionId === itemRevisionId);
  const ready = b?.readyQty ?? 0;
  if (qty > ready) {
    const name =
      b?.label ??
      (itemRevisionId
        ? `${d.itemCode ?? d.itemName} (that Rev)`
        : bucketLabel(d.itemCode ?? d.itemName, null));
    throw new ConflictError(
      `Ln ${d.lineNo} (${name}): Dispatch Qty (${qty}) cannot be more than Ready in ${name} (${ready}).` +
        (d.revBuckets.length > 0
          ? ` Ready by Drawing Rev: ${d.revBuckets.map((x) => `${x.label} ${x.readyQty}`).join(', ')}.`
          : ''),
    );
  }
}

/** Drawing Rev Phase C — the bucket of every create row (index-aligned).
 *  Given (uuid / null) = that bucket; omitted = Buy / no buckets → blank, else
 *  the SO line's own Rev bucket when it covers the row, otherwise the user
 *  must choose (ADR-292 — no auto-pick of another Rev); a line with no Drawing
 *  Rev takes the only bucket that covers the row. Same SO line + same Rev twice →
 *  refused. Each row is checked against its bucket's Ready. */
async function resolveDispatchRevs(
  tx: DbTransaction,
  companyId: string,
  lines: CreateCustomerDispatchInput['lines'],
  byLine: Map<string, DispatchableLineX>,
  itemIdByLine: Map<string, string | null>,
): Promise<Array<string | null>> {
  // One lookup for every Rev the rows name (was one query per row).
  const named = [...new Set(lines.map((l) => l.itemRevisionId).filter((v): v is string => !!v))];
  const revItem = new Map<string, string>();
  if (named.length > 0) {
    const rs = await tx
      .select({ id: itemRevisions.id, itemId: itemRevisions.itemId })
      .from(itemRevisions)
      .where(
        and(
          inArray(itemRevisions.id, named),
          eq(itemRevisions.companyId, companyId),
          isNull(itemRevisions.deletedAt),
        ),
      );
    for (const r of rs) revItem.set(r.id, r.itemId);
  }
  const out: Array<string | null> = [];
  const seen = new Set<string>();
  const qtyByBucket = new Map<string, number>();
  for (const l of lines) {
    const d = byLine.get(l.salesOrderLineId);
    if (!d) {
      out.push(null);
      continue;
    }
    let rev: string | null;
    if (l.itemRevisionId !== undefined) {
      rev = l.itemRevisionId;
      if (rev && !d.makeItem) {
        throw new ValidationError(
          `Ln ${d.lineNo} (${d.itemCode ?? d.itemName}) is not a Make item — it has no Drawing Rev stock.`,
        );
      }
      const itemId = d.makeItem ? (itemIdByLine.get(l.salesOrderLineId) ?? null) : null;
      if (rev && itemId && revItem.get(rev) !== itemId) {
        throw new ValidationError(
          'That Drawing Rev does not belong to this item. Pick the Item + Rev again.',
        );
      }
    } else if (!d.makeItem || d.revBuckets.length === 0) {
      rev = null;
    } else {
      // ADR-292 — a line WITH a Drawing Rev: no auto-pick of another Rev — its
      // own Rev bucket when it covers the row, else the user chooses (the Rev
      // check then applies). An old line with NO Drawing Rev is not
      // Rev-controlled: the only bucket that covers the row is taken, as before.
      const fits = d.revBuckets.filter((b) => b.readyQty >= l.qty);
      const own = d.lineItemRevisionId
        ? fits.find((b) => b.itemRevisionId === d.lineItemRevisionId)
        : fits.length === 1
          ? fits[0]
          : undefined;
      if (own) rev = own.itemRevisionId;
      else {
        throw new ValidationError(
          `Ln ${d.lineNo} (${d.itemCode ?? d.itemName}): choose which Drawing Rev to ship — ` +
            `Ready by Drawing Rev: ${d.revBuckets.map((x) => `${x.label} ${x.readyQty}`).join(', ')}.`,
        );
      }
    }
    const key = `${l.salesOrderLineId}|${rev ?? ''}`;
    if (seen.has(key)) {
      throw new ValidationError(
        `Ln ${d.lineNo} (${d.itemCode ?? d.itemName}) is listed twice for the same Drawing Rev — keep one row per Rev.`,
      );
    }
    seen.add(key);
    qtyByBucket.set(key, (qtyByBucket.get(key) ?? 0) + l.qty);
    assertBucketReady(d, rev, qtyByBucket.get(key)!);
    out.push(rev);
  }
  return out;
}

export async function createDispatch(
  input: CreateCustomerDispatchInput,
  user: AuthContext,
): Promise<CustomerDispatchDetail> {
  await requireFormAccess(user, 'dispatch_create', 'entry');
  const companyId = requireCompany(user);

  return withUserContext(user, async (tx) => {
    const so = await loadSo(tx, companyId, input.salesOrderId);
    // ADR-185 — nothing ships against a draft or cancelled order (the SO
    // picker already hides a cancelled one; the server now says so too).
    assertSoAcceptsWork(so.status, so.code, 'nothing can be dispatched against it');
    // A new dispatch to a customer switched off in the master is refused
    // (A10 inactive-master rule — 409 "Customer X is disabled", as in ERPNext).
    if (so.clientId) await assertActiveParty(tx, 'customer', so.clientId, companyId);
    // Lock the SO lines being dispatched BEFORE reading availability, so two
    // concurrent dispatches on the same line serialize instead of both passing
    // the qty check and over-dispatching.
    const lineIds = input.lines.map((l) => l.salesOrderLineId);
    if (lineIds.length > 0) {
      await tx
        .select({ id: salesOrderLines.id })
        .from(salesOrderLines)
        .where(and(eq(salesOrderLines.companyId, companyId), inArray(salesOrderLines.id, lineIds)))
        // ADR-185 review — the same row order invoice create locks in (by id),
        // so a dispatch and an invoice on one SO can never deadlock.
        .orderBy(asc(salesOrderLines.id))
        .for('update');

      // Also lock the ITEM rows these lines are for, in a stable order.
      // A dispatch draws on free stock, and Allocate books free stock — but
      // Allocate locks the item while this locks the SO line, so without this
      // the two never meet: a dispatch and a booking on the SAME item but
      // DIFFERENT lines could both pass their own check and between them
      // promise more than exists, driving AVAILABLE negative. Same lock, same
      // order as createReservation, so they serialise.
      const lineItems = await tx
        .select({ itemId: salesOrderLines.itemId })
        .from(salesOrderLines)
        .where(and(eq(salesOrderLines.companyId, companyId), inArray(salesOrderLines.id, lineIds)));
      const itemIds = [
        ...new Set(lineItems.map((r) => r.itemId).filter((v): v is string => !!v)),
      ].sort();
      for (const itemId of itemIds) {
        await tx.execute(sql`SELECT 1 FROM public.items WHERE id = ${itemId}::uuid FOR UPDATE`);
      }
      // ADR-235 — the status above was read before the line locks. The SO
      // cancel flips the header while it still holds these lines, so a fresh
      // read now (no header lock: that would invert line → header) sees a
      // cancel that won the race.
      const fresh = await tx
        .select({ status: salesOrders.status })
        .from(salesOrders)
        .where(and(eq(salesOrders.id, so.id), eq(salesOrders.companyId, companyId)))
        .limit(1);
      if (fresh[0]) {
        assertSoAcceptsWork(fresh[0].status, so.code, 'nothing can be dispatched against it');
      }
    }
    // ADR-182 — a short-closed Production Order's Job Card is excluded from the
    // readiness sum inside loadDispatchable, so its abandoned pieces are never
    // offered and the qty check below refuses them. The whole SO LINE is NOT
    // blocked: its other orders' finished pieces must still ship.

    const dispatchable = await loadDispatchable(tx, companyId, input.salesOrderId);
    const byLine = new Map(dispatchable.map((d) => [d.salesOrderLineId, d]));

    // Drawing Rev Phase C — each row ships ONE Item + Rev bucket; the same SO
    // line may appear once per Rev. Resolved + checked per bucket here, then
    // the line totals are checked against Dispatchable / Pending below.
    // Each SO line's item (stock movement + the Rev check) — read once.
    const solRows = await tx
      .select({ id: salesOrderLines.id, itemId: salesOrderLines.itemId })
      .from(salesOrderLines)
      .where(
        and(
          eq(salesOrderLines.companyId, companyId),
          inArray(
            salesOrderLines.id,
            input.lines.map((l) => l.salesOrderLineId),
          ),
        ),
      );
    const itemIdByLine = new Map(solRows.map((r) => [r.id, r.itemId]));
    const revByRow = await resolveDispatchRevs(tx, companyId, input.lines, byLine, itemIdByLine);
    const qtyByLine = new Map<string, number>();
    for (const l of input.lines) {
      qtyByLine.set(l.salesOrderLineId, (qtyByLine.get(l.salesOrderLineId) ?? 0) + l.qty);
    }

    // Validate every line belongs to the SO and qty <= available.
    for (const [soLineId, lineQty] of qtyByLine) {
      const d = byLine.get(soLineId);
      if (!d) {
        throw new ValidationError(`This line is not on SO ${so.code}. Please reload the SO.`);
      }
      const l = { qty: lineQty };
      if (l.qty > d.availableQty) {
        throw new ConflictError(
          `Ln ${d.lineNo} (${d.itemCode ?? d.itemName}): Dispatch Qty (${l.qty}) cannot be more than Dispatchable (${d.availableQty}).`,
        );
      }
      // The order itself is the outer ceiling. Readiness is derived from
      // production and stock and can legitimately exceed the order; shipping
      // more than the customer asked for is never right, and it would push
      // dispatched_qty past order_qty, which every downstream "pending" figure
      // and the invoice cap are computed from.
      if (l.qty > d.pendingQty) {
        throw new ConflictError(
          `Ln ${d.lineNo} (${d.itemCode ?? d.itemName}): Dispatch Qty (${l.qty}) cannot be more than ` +
            `Pending (${d.pendingQty}) — Order Qty ${d.orderQty}, Already Dispatched ${d.dispatchedQty}.`,
        );
      }
    }

    const code = await nextCode(tx, companyId);
    // Legal copy of the customer (plan D7, 0186) — the DC print reads it.
    const copy = clientCopyValues(await loadClientForCopy(tx, so.clientId, companyId));
    const inserted = await tx
      .insert(customerDispatches)
      .values({
        companyId,
        code,
        dispatchDate: input.dispatchDate,
        salesOrderId: so.id,
        soCodeText: so.code,
        customerText: copy.clientName ?? so.customer,
        clientGstText: copy.clientGstText,
        clientAddressLine1: copy.clientAddressLine1,
        clientCity: copy.clientCity,
        clientState: copy.clientState,
        clientStateCode: copy.clientStateCode,
        clientPincode: copy.clientPincode,
        placeOfSupply: copy.placeOfSupply,
        clientCopyAt: copy.clientCopyAt,
        transport: input.transport ?? null,
        vehicleNo: input.vehicleNo ?? null,
        status: 'dispatched',
        remarks: input.remarks ?? null,
        createdBy: user.id,
        updatedBy: user.id,
      })
      .returning();
    const header = inserted[0]!;

    let lineNo = 0;
    for (const [rowIdx, l] of input.lines.entries()) {
      lineNo += 1;
      const d = byLine.get(l.salesOrderLineId)!;
      const itemId = itemIdByLine.get(l.salesOrderLineId) ?? null;
      const itemRevisionId = revByRow[rowIdx] ?? null;
      const [dl] = await tx
        .insert(customerDispatchLines)
        .values({
          companyId,
          customerDispatchId: header.id,
          lineNo,
          salesOrderLineId: l.salesOrderLineId,
          itemId,
          itemRevisionId,
          itemCodeText: d.itemCode,
          itemName: d.itemName,
          qty: l.qty,
          createdBy: user.id,
          updatedBy: user.id,
        })
        .returning({ id: customerDispatchLines.id });
      // Bump dispatched_qty, ship the booking, debit finished-goods stock. The
      // SO lines were locked FOR UPDATE above, so two dispatches on one line
      // cannot consume the same booking twice. For assembly / equipment lines the
      // item is the parent finished good the Assembly Tracker credited into stock
      // (ADR-115) — debited directly, NOT the components.
      await dispatchLineOut(
        tx,
        companyId,
        user,
        code,
        input.dispatchDate,
        lineNo,
        {
          dispatchLineId: dl!.id,
          salesOrderLineId: l.salesOrderLineId,
          itemId,
          qty: l.qty,
          itemRevisionId,
        },
        header.id,
      );
    }

    // Fix A — flip the SO header to `dispatched` once every line is fully shipped.
    await syncSoDispatchStatus(tx, companyId, so.id, so.code, user);

    const totalQty = input.lines.reduce((s, l) => s + l.qty, 0);
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Create,
        entity: 'Dispatch',
        entityId: header.id,
        refId: code,
        qty: totalQty,
        detail: `${code} — ${so.code} (${totalQty} pcs)`,
      },
      companyId,
      user,
    );

    return getDispatchInternal(tx, header.id, companyId);
  });
}

// ─── Cancel (ADR-235: only via an approved Cancel Request) ───────────────────

/** Read the dispatch header; `forUpdate` locks it (request / approve), the
 *  preview reads without a lock. */
export async function lockDispatchForCancel(
  tx: DbTransaction,
  companyId: string,
  id: string,
  forUpdate: boolean,
): Promise<typeof customerDispatches.$inferSelect | null> {
  const q = tx
    .select()
    .from(customerDispatches)
    .where(
      and(
        eq(customerDispatches.id, id),
        eq(customerDispatches.companyId, companyId),
        isNull(customerDispatches.deletedAt),
      ),
    )
    .limit(1);
  const rows = forUpdate ? await q.for('update') : await q;
  return rows[0] ?? null;
}

/**
 * THE dispatch cancel refusal rule (one place — the worker and the Cancel
 * preview both call it): reversing dispatched_qty below what live invoices bill
 * would leave an invoice billing goods no longer recorded as dispatched.
 *
 * Aggregated PER SO LINE: blocked when invoiced > dispatched − Σ(this
 * dispatch's qty on that SO line). Two lines of one dispatch on the same SO
 * line (5 + 5, 5 invoiced) are checked together, not one at a time. Each live
 * invoice on a blocked SO line is named; an SO line whose dispatched count is
 * already below this dispatch's qty with nothing invoiced is reported as out of
 * step (the per-line check used to refuse that too).
 */
export async function dispatchCancelBlockers(
  tx: DbTransaction,
  companyId: string,
  id: string,
): Promise<CancelBlocker[]> {
  const rows = (await tx.execute(sql`
    WITH mine AS (
      SELECT cdl.sales_order_line_id AS sol_id, SUM(cdl.qty)::int AS qty,
        string_agg(cdl.line_no::text, ', ' ORDER BY cdl.line_no) AS line_nos
      FROM public.customer_dispatch_lines cdl
      JOIN public.customer_dispatches cd ON cd.id = cdl.customer_dispatch_id
      WHERE cdl.customer_dispatch_id = ${id}::uuid AND cd.company_id = ${companyId}::uuid
        AND cdl.deleted_at IS NULL AND cdl.sales_order_line_id IS NOT NULL
      GROUP BY cdl.sales_order_line_id
    ), chk AS (
      SELECT m.sol_id, m.qty, m.line_nos, sol.line_no AS so_line_no,
        COALESCE(so.code, '') AS so_code, so.id AS so_id,
        COALESCE(sol.dispatched_qty, 0)::int AS dispatched,
        COALESCE((
          SELECT SUM(il.qty) FROM public.invoice_lines il
          JOIN public.invoices inv ON inv.id = il.invoice_id
          WHERE il.sales_order_line_id = m.sol_id
            AND inv.deleted_at IS NULL AND inv.status <> 'cancelled' AND il.deleted_at IS NULL
        ), 0)::int AS invoiced
      FROM mine m
      JOIN public.sales_order_lines sol ON sol.id = m.sol_id
      LEFT JOIN public.sales_orders so ON so.id = sol.sales_order_id
    )
    SELECT chk.line_nos AS "lineNos", chk.so_code AS "soCode", chk.so_id AS "soId",
      chk.so_line_no AS "soLineNo", chk.dispatched, chk.qty,
      inv.id AS "invoiceId", inv.code AS "invoiceCode", SUM(il.qty)::int AS "invoicedQty"
    FROM chk
    LEFT JOIN public.invoice_lines il
      ON il.sales_order_line_id = chk.sol_id AND il.deleted_at IS NULL
    LEFT JOIN public.invoices inv
      ON inv.id = il.invoice_id AND inv.deleted_at IS NULL AND inv.status <> 'cancelled'
    WHERE chk.invoiced > chk.dispatched - chk.qty
    GROUP BY chk.line_nos, chk.so_code, chk.so_id, chk.so_line_no, chk.dispatched, chk.qty,
      inv.id, inv.code
    ORDER BY chk.line_nos, inv.code
  `)) as unknown as Array<{
    lineNos: string;
    soCode: string;
    soId: string | null;
    soLineNo: number | null;
    dispatched: number;
    qty: number;
    invoiceId: string | null;
    invoiceCode: string | null;
    invoicedQty: number | null;
  }>;
  const out: CancelBlocker[] = [];
  const blockedLines = new Set<string>();
  for (const r of rows) {
    blockedLines.add(r.lineNos);
    if (!r.invoiceId || !r.invoiceCode) continue;
    out.push({
      docLabel: 'Invoice',
      docNo: r.invoiceCode,
      href: `/invoices/${r.invoiceId}`,
      reason: `Ln ${r.lineNos} is invoiced (${Number(r.invoicedQty ?? 0)} pcs)`,
    });
  }
  for (const lineNos of blockedLines) {
    if (out.some((b) => b.reason.startsWith(`Ln ${lineNos} `))) continue;
    const r = rows.find((x) => x.lineNos === lineNos)!;
    out.push({
      docLabel: 'SO',
      docNo: `${r.soCode} Ln ${r.soLineNo ?? '?'}`,
      href: r.soId ? `/sales-orders/${r.soId}` : null,
      reason:
        `its Dispatched count (${Number(r.dispatched)}) is below this dispatch's ${Number(r.qty)} — ` +
        `the count is out of step; report this to the administrator`,
    });
  }
  return out;
}

/** The ledger rows this dispatch wrote one-per-component (old dispatches,
 *  before ADR-115), for EVERY line in one read — the Cancel preview's stock
 *  lines. Same rows loadDispatchedComponents replays per line on cancel. */
export async function loadDispatchedComponentsByLine(
  tx: DbTransaction,
  companyId: string,
  code: string,
): Promise<Map<number, Array<{ itemCode: string; qty: number }>>> {
  const prefix = `${code} / ln `;
  const rows = (await tx.execute(sql`
    SELECT st.source_ref, st.item_id, st.qty, i.code AS item_code
    FROM public.store_transactions st
    LEFT JOIN public.items i ON i.id = st.item_id
    WHERE st.company_id = ${companyId}::uuid
      AND st.source_type = 'dispatch'
      AND st.txn_type = 'out'
      AND st.source_ref LIKE ${prefix} || '%'
  `)) as unknown as Array<{
    source_ref: string;
    item_id: string | null;
    qty: number;
    item_code: string | null;
  }>;
  const out = new Map<number, Array<{ itemCode: string; qty: number }>>();
  for (const r of rows) {
    // Component rows are "<code> / ln <n> / <component>"; the parent row has no
    // third part and is not a component (loadDispatchedComponents' prefix).
    const m = /^(\d+) \/ /.exec(r.source_ref.slice(prefix.length));
    if (!m || !r.item_id) continue;
    const lineNo = Number(m[1]);
    const list = out.get(lineNo) ?? [];
    list.push({ itemCode: r.item_code ?? r.item_id.slice(0, 8), qty: n(r.qty) });
    out.set(lineNo, list);
  }
  return out;
}

/**
 * The ONE dispatch cancel writer, run only by an approved Cancel Request
 * (ADR-235). In-tx body, no rights check — the Cancel Request checks the
 * ticks. Gives the SO dispatched qty and the stock back exactly once (row lock
 * first, conditional status write).
 */
export async function cancelDispatchTx(
  tx: DbTransaction,
  companyId: string,
  id: string,
  reason: string,
  user: AuthContext,
): Promise<void> {
  // S4 — cancel once. The dispatch row is locked FIRST, so a second Cancel
  // (double click, another tab) waits here, then reads 'cancelled' and is
  // refused — the SO dispatched qty and the stock go back exactly once.
  const h = await lockDispatchForCancel(tx, companyId, id, true);
  if (!h) throw new NotFoundError('Dispatch not found. Refresh the page.');
  if (h.status === 'cancelled')
    throw new ConflictError(
      `Dispatch ${h.code} is already Cancelled — someone else may have cancelled it just now. Reload the page.`,
    );

  const lineRows = await tx
    .select()
    .from(customerDispatchLines)
    .where(
      and(
        eq(customerDispatchLines.customerDispatchId, id),
        isNull(customerDispatchLines.deletedAt),
      ),
    );

  // Lock the SO lines being given back, in the same id order dispatch and
  // invoice create use (no deadlock), so an invoice cannot be raised on
  // them between the "already invoiced?" check below and the reversal.
  const soLineIds = [
    ...new Set(lineRows.flatMap((l) => (l.salesOrderLineId ? [l.salesOrderLineId] : []))),
  ];
  if (soLineIds.length > 0) {
    await tx
      .select({ id: salesOrderLines.id })
      .from(salesOrderLines)
      .where(and(eq(salesOrderLines.companyId, companyId), inArray(salesOrderLines.id, soLineIds)))
      .orderBy(asc(salesOrderLines.id))
      .for('update');
  }

  // The refusal rule, under the SO-line locks — before anything moves.
  const blockers = await dispatchCancelBlockers(tx, companyId, id);
  if (blockers.length > 0) {
    throw new ConflictError(blockerRefusal(h.code, blockers), { blockers });
  }

  // Reverse the dispatched-qty bump + add the stock back on each line.
  for (const l of lineRows) {
    await reverseDispatchLineStock(tx, companyId, user, h.code, h.dispatchDate, {
      dispatchLineId: l.id,
      salesOrderLineId: l.salesOrderLineId,
      lineNo: l.lineNo,
      itemId: l.itemId,
      qty: Number(l.qty),
      itemRevisionId: l.itemRevisionId ?? null,
    });
  }

  // The goods are back on the shelf, so the booking they were shipped against
  // must hold them again (ADR-180) — otherwise the pieces return as FREE
  // stock and the customer's order silently loses its cover. Replayed from
  // this dispatch's own consume events, so it can give back only what this
  // dispatch actually took.
  await unconsumeForDispatch(tx, { companyId, customerDispatchId: id }, user);

  // Fix A — a cancel may drop the SO below fully-shipped; revert the header
  // from `dispatched` back to closed/open to match.
  await syncSoDispatchStatus(tx, companyId, h.salesOrderId, h.soCodeText ?? h.code, user);

  const cancelledRows = await tx
    .update(customerDispatches)
    .set({
      status: 'cancelled',
      // ADR-235 (0217) — the reason on the row, as invoices carry it.
      cancelReason: reason,
      cancelledAt: new Date(),
      cancelledBy: user.id,
      updatedBy: user.id,
      updatedAt: new Date(),
    })
    .where(and(eq(customerDispatches.id, id), eq(customerDispatches.status, h.status)))
    .returning({ id: customerDispatches.id });
  assertRowUpdated(cancelledRows, `Dispatch ${h.code}`);

  await emitActivityLog(
    tx,
    {
      action: ActivityAction.Cancel,
      entity: 'Dispatch',
      entityId: h.id,
      refId: h.code,
      qty: lineRows.reduce((sum, l) => sum + Number(l.qty), 0),
      reason,
      detail: `${h.code} cancelled`,
    },
    companyId,
    user,
  );
}

// ─── Edit (ADR-202 Phase 3) ──────────────────────────────────────────────────
//
// Editing a dispatch's line QTY is STOCK-CRITICAL: on apply it REVERSES the whole
// dispatch's stock movement (as a cancel would) and REPOSTS the corrected qtys
// (as a create would), in ONE transaction, reusing the shared primitives above.
// The reverse first makes the SO lines read as if this dispatch never happened,
// so the repost validates each new qty as a fresh dispatch against the remaining
// order — the exact caps createDispatch enforces. §20.1: every stock change goes
// through moveDispatchStock; dispatched_qty has one writer (the two primitives).

/** The in-tx body — also replayed by the edit-approval engine's applyEdit, which
 *  already holds the dispatch row FOR UPDATE. */
export async function updateCustomerDispatchTx(
  tx: DbTransaction,
  id: string,
  input: UpdateCustomerDispatchInput,
  user: AuthContext,
): Promise<CustomerDispatchDetail> {
  const companyId = requireCompany(user);

  // Lock the dispatch header FIRST — a concurrent edit / cancel waits here.
  const rows = await tx
    .select()
    .from(customerDispatches)
    .where(
      and(
        eq(customerDispatches.id, id),
        eq(customerDispatches.companyId, companyId),
        isNull(customerDispatches.deletedAt),
      ),
    )
    .limit(1)
    .for('update');
  const h = rows[0];
  if (!h) throw new NotFoundError('Dispatch not found. Refresh the page.');
  // §20.4 / ADR-226 — refuse the save if someone else changed this dispatch after
  // the form loaded it, and say who. Checked under the lock above, so check-then-
  // write is atomic. The name lookup runs ONLY on the refusal path (see
  // lib/row-changed-by.ts), so a normal save pays nothing for it.
  //
  // It matters more here than on most edits: the save below bumps the dispatch's
  // revision (code) and reverses then reposts the whole dispatch's stock
  // movement, so a stale save does not just lose a field — it renumbers the
  // dispatch and re-books the goods out under the new number.
  if (editConflicts(h.updatedAt, input.expectedUpdatedAt)) {
    assertUnchangedSinceOpened(
      h.updatedAt,
      input.expectedUpdatedAt,
      await rowChangedByName(tx, h.updatedBy),
    );
  }
  if (h.status === 'cancelled') {
    throw new ConflictError(
      `Dispatch ${h.code} is Cancelled — a cancelled dispatch can't be edited.`,
    );
  }
  // ADR-235 — no edit (which reverses + reposts stock) while a cancel waits.
  await assertNoPendingCancel(tx, 'customer_dispatch', h.id);

  const currentLines = await tx
    .select()
    .from(customerDispatchLines)
    .where(
      and(
        eq(customerDispatchLines.customerDispatchId, id),
        isNull(customerDispatchLines.deletedAt),
      ),
    )
    .orderBy(asc(customerDispatchLines.lineNo));

  // The line SET is fixed: every input line must be a current line AND every
  // current line must be in the input. Add / remove is refused — a dispatch's
  // items come from the SO selection at create; only Dispatch Qty may change.
  const byId = new Map(currentLines.map((l) => [l.id, l]));
  const inputById = new Map<string, number>();
  for (const il of input.lines) {
    if (!byId.has(il.id)) {
      throw new ConflictError(
        `A line in this edit is not on Dispatch ${h.code} — reload the page. ` +
          `A dispatch's items are fixed from the SO selection.`,
      );
    }
    if (inputById.has(il.id)) {
      throw new ValidationError(`A dispatch line appears twice in the edit — reload the page.`);
    }
    inputById.set(il.id, il.qty);
  }
  for (const c of currentLines) {
    if (!inputById.has(c.id)) {
      throw new ConflictError(
        `Dispatch ${h.code}: lines cannot be added or removed — a dispatch's items are ` +
          `fixed from the SO selection. Only Dispatch Qty can be edited.`,
      );
    }
  }
  const newQtyById = new Map<string, number>();
  for (const c of currentLines) newQtyById.set(c.id, inputById.get(c.id) ?? Number(c.qty));
  if (![...newQtyById.values()].some((q) => q > 0)) {
    throw new ValidationError('Enter a Dispatch Qty greater than 0 on at least one line.');
  }

  // Lock the SO lines + their item rows in the SAME id order create / cancel use
  // (no deadlock; serialises a concurrent dispatch / booking on the same item).
  const soLineIds = [
    ...new Set(currentLines.flatMap((l) => (l.salesOrderLineId ? [l.salesOrderLineId] : []))),
  ];
  if (soLineIds.length > 0) {
    await tx
      .select({ id: salesOrderLines.id })
      .from(salesOrderLines)
      .where(and(eq(salesOrderLines.companyId, companyId), inArray(salesOrderLines.id, soLineIds)))
      .orderBy(asc(salesOrderLines.id))
      .for('update');
    const lineItems = await tx
      .select({ itemId: salesOrderLines.itemId })
      .from(salesOrderLines)
      .where(and(eq(salesOrderLines.companyId, companyId), inArray(salesOrderLines.id, soLineIds)));
    const itemIds = [
      ...new Set(lineItems.map((r) => r.itemId).filter((v): v is string => !!v)),
    ].sort();
    for (const itemId of itemIds) {
      await tx.execute(sql`SELECT 1 FROM public.items WHERE id = ${itemId}::uuid FOR UPDATE`);
    }
  }

  const so = await loadSo(tx, companyId, h.salesOrderId);
  // The repost is a fresh dispatch against the SO; it must still accept work.
  assertSoAcceptsWork(so.status, so.code, 'its dispatch cannot be edited');

  // INVOICE GUARD per line, against the NEW qty. The SO line's dispatched_qty
  // moves by (newQty - currentQty) and must not fall below what is already
  // invoiced on that SO line (else a live invoice bills goods no longer recorded
  // as dispatched). Same invoiced SQL as the cancel rule (dispatchCancelBlockers);
  // general form of the cancel guard (newQty = 0). For one-dispatch-per-line
  // this is "invoiced > newQty".
  for (const c of currentLines) {
    if (!c.salesOrderLineId) continue;
    const newQty = newQtyById.get(c.id)!;
    const chk = (await tx.execute(sql`
      SELECT sol.dispatched_qty::int AS dispatched,
        COALESCE((
          SELECT SUM(il.qty) FROM public.invoice_lines il
          JOIN public.invoices inv ON inv.id = il.invoice_id
          WHERE il.sales_order_line_id = sol.id
            AND inv.deleted_at IS NULL AND inv.status <> 'cancelled'
            AND il.deleted_at IS NULL
        ), 0)::int AS invoiced
      FROM public.sales_order_lines sol
      WHERE sol.id = ${c.salesOrderLineId}::uuid
      LIMIT 1
    `)) as unknown as Array<{ dispatched: number; invoiced: number }>;
    const dispatched = Number(chk[0]?.dispatched ?? 0);
    const invoiced = Number(chk[0]?.invoiced ?? 0);
    if (invoiced > dispatched - Number(c.qty) + newQty) {
      throw new ConflictError(
        `Cannot edit Dispatch ${h.code} Ln ${c.lineNo} below invoiced (Invoiced ${invoiced}) — ` +
          `cancel the invoice first.`,
      );
    }
  }

  // The before → after list (keys match the registry's `line:<id>:qty`),
  // computed BEFORE anything is written — because it is also the test for "did
  // this edit change anything at all?". Reused for the activity log at the end.
  const before: Record<string, unknown> = {
    dispatchDate: h.dispatchDate,
    transport: h.transport,
    vehicleNo: h.vehicleNo,
    remarks: h.remarks,
  };
  const after: Record<string, unknown> = {};
  if (input.dispatchDate !== undefined) after['dispatchDate'] = input.dispatchDate;
  if (input.transport !== undefined) after['transport'] = input.transport ?? null;
  if (input.vehicleNo !== undefined) after['vehicleNo'] = input.vehicleNo ?? null;
  if (input.remarks !== undefined) after['remarks'] = input.remarks ?? null;
  for (const c of currentLines) {
    before[dispatchLineQtyKey(c.id)] = Number(c.qty);
    after[dispatchLineQtyKey(c.id)] = newQtyById.get(c.id)!;
  }
  const changes = diffFields(before, after, [
    ...DISPATCH_HEADER_EDIT_FIELDS,
    ...dispatchLineDiffFields(currentLines),
  ]);
  // An edit that changes NOTHING is refused, not applied. This save is not free:
  // it bumps the dispatch's revision (DSP-0007 → DSP-0007-R1) and reverses then
  // reposts the whole dispatch's stock movement. Letting a no-op save through
  // would renumber a live dispatch and write a reverse + re-issue pair into the
  // stock ledger with no change behind it — worse for the store than an error on
  // screen.
  if (changes.length === 0) {
    throw new ConflictError(
      `Nothing was changed on Dispatch ${h.code}. Change a Dispatch Qty or the travel details ` +
        `before saving — saving with no change would give the dispatch a new revision number ` +
        `for nothing.`,
    );
  }

  const oldCode = h.code;
  const newCode = bumpDocRevision(oldCode);
  const newDispatchDate = input.dispatchDate ?? h.dispatchDate;

  // ── REVERSE every current line (as a cancel would) under the OLD code, then
  // give the bookings back. The SO lines now read as if this dispatch never ran.
  for (const c of currentLines) {
    await reverseDispatchLineStock(tx, companyId, user, oldCode, h.dispatchDate, {
      dispatchLineId: c.id,
      salesOrderLineId: c.salesOrderLineId,
      lineNo: c.lineNo,
      itemId: c.itemId,
      qty: Number(c.qty),
      itemRevisionId: c.itemRevisionId ?? null,
    });
  }
  await unconsumeForDispatch(tx, { companyId, customerDispatchId: id }, user);

  // ── REPOST: validate each new qty against the SO line's Dispatchable / Pending
  // caps the SAME way createDispatch does (computed on the reversed state).
  const dispatchable = await loadDispatchable(tx, companyId, h.salesOrderId);
  const byLine = new Map(dispatchable.map((d) => [d.salesOrderLineId, d]));
  // Drawing Rev Phase C — each row re-ships its own bucket: check it there,
  // and check the SO line's TOTAL (a line may sit on two rows, one per Rev).
  const editQtyByLine = new Map<string, number>();
  for (const c of currentLines) {
    if (!c.salesOrderLineId) continue;
    const newQty = newQtyById.get(c.id)!;
    editQtyByLine.set(c.salesOrderLineId, (editQtyByLine.get(c.salesOrderLineId) ?? 0) + newQty);
    const d = byLine.get(c.salesOrderLineId);
    if (d) assertBucketReady(d, c.itemRevisionId ?? null, newQty);
  }
  for (const c of currentLines) {
    if (!c.salesOrderLineId) continue;
    const newQty = editQtyByLine.get(c.salesOrderLineId)!;
    const d = byLine.get(c.salesOrderLineId);
    if (!d) throw new ValidationError(`Ln ${c.lineNo} is not on SO ${so.code}. Please reload.`);
    if (newQty > d.availableQty) {
      throw new ConflictError(
        `Ln ${d.lineNo} (${d.itemCode ?? d.itemName}): Dispatch Qty (${newQty}) cannot be more than ` +
          `Dispatchable (${d.availableQty}).`,
      );
    }
    if (newQty > d.pendingQty) {
      throw new ConflictError(
        `Ln ${d.lineNo} (${d.itemCode ?? d.itemName}): Dispatch Qty (${newQty}) cannot be more than ` +
          `Pending (${d.pendingQty}) — Order Qty ${d.orderQty}, Already Dispatched ${d.dispatchedQty}.`,
      );
    }
  }
  // Apply the new qtys + move the stock out under the NEW code (so a future
  // cancel's ledger replay matches the current code).
  for (const c of currentLines) {
    const newQty = newQtyById.get(c.id)!;
    await tx
      .update(customerDispatchLines)
      .set({ qty: newQty, updatedBy: user.id })
      .where(eq(customerDispatchLines.id, c.id));
    await dispatchLineOut(
      tx,
      companyId,
      user,
      newCode,
      newDispatchDate,
      c.lineNo,
      {
        dispatchLineId: c.id,
        salesOrderLineId: c.salesOrderLineId,
        itemId: c.itemId,
        qty: newQty,
        itemRevisionId: c.itemRevisionId ?? null,
      },
      id,
    );
  }

  // ── Header: travel details + the revision bump. Conditional on status (§20.2):
  // a concurrent cancel that moved status off h.status writes 0 rows here.
  const headerUpdates: Partial<typeof customerDispatches.$inferInsert> = {
    code: newCode,
    updatedBy: user.id,
    updatedAt: new Date(),
  };
  if (input.dispatchDate !== undefined) headerUpdates.dispatchDate = input.dispatchDate;
  if (input.transport !== undefined) headerUpdates.transport = input.transport ?? null;
  if (input.vehicleNo !== undefined) headerUpdates.vehicleNo = input.vehicleNo ?? null;
  if (input.remarks !== undefined) headerUpdates.remarks = input.remarks ?? null;
  const updatedRows = await tx
    .update(customerDispatches)
    .set(headerUpdates)
    .where(and(eq(customerDispatches.id, id), eq(customerDispatches.status, h.status)))
    .returning({ id: customerDispatches.id });
  assertRowUpdated(updatedRows, `Dispatch ${oldCode}`);

  // The reverse / repost may have moved the SO header across fully-shipped.
  await syncSoDispatchStatus(tx, companyId, h.salesOrderId, so.code, user);

  // ── Activity: EDIT with the before → after list computed above (keys match the
  // registry's `line:<id>:qty`). The engine emits REQUEST / APPROVE / REJECT for
  // a staged edit; this is the direct-apply log. `changes` is never empty — an
  // edit with nothing in it was refused before any of the writes above.
  {
    await emitActivityLog(
      tx,
      {
        action: ActivityAction.Edit,
        entity: 'Dispatch',
        entityId: id,
        refId: newCode,
        changes,
        ...(input.reason ? { reason: input.reason } : {}),
        detail: `${oldCode === newCode ? oldCode : `${oldCode} → ${newCode}`} — Dispatch edited`,
      },
      companyId,
      user,
    );
  }

  return getDispatchInternal(tx, id, companyId);
}

/** PUBLIC edit — access-gated wrapper around updateCustomerDispatchTx. */
export async function updateCustomerDispatch(
  id: string,
  input: UpdateCustomerDispatchInput,
  user: AuthContext,
): Promise<CustomerDispatchDetail> {
  await requireFormAccess(user, 'dispatch_create', 'edit');
  return withUserContext(user, async (tx) => updateCustomerDispatchTx(tx, id, input, user));
}

/**
 * The PATCH entry point (ADR-202). When the Document Edit Approval gate is ON and
 * the dispatch is LIVE (any status but cancelled), the edit is STAGED for approval
 * and the request row is returned; otherwise it applies directly. Add / remove of
 * lines is refused clearly on both paths (a dispatch's item set is fixed).
 */
export async function updateCustomerDispatchOrStage(
  id: string,
  input: UpdateCustomerDispatchInput,
  user: AuthContext,
): Promise<CustomerDispatchDetail | DocumentEditStagedResult> {
  await requireFormAccess(user, 'dispatch_create', 'edit');

  // Imported dynamically to avoid a static import cycle with the registry (which
  // imports updateCustomerDispatchTx from this file).
  const { requestDocumentEdit } = await import('../document-edits/service');
  // "Live" is the registry entry's own rule (a cancelled dispatch is not
  // editable; every other status is LIVE — a dispatch has no draft state),
  // read through the registry so the two can never drift. Nothing to stage
  // otherwise — fall through to the direct edit, which 404s a missing row.
  const request = await requestDocumentEdit(
    'Dispatch',
    id,
    input,
    input.expectedUpdatedAt,
    user,
    async (tx) => {
      // ADR-235 — no edit staged while a cancel request waits on this dispatch.
      await assertNoPendingCancel(tx, 'customer_dispatch', id);
      // Refuse add / remove at stage time too, so a staged edit never silently
      // drops or invents a line (the registry's applyEdit rebuilds from current
      // lines; this gives the user a clear message instead).
      const currentIds = (
        await tx
          .select({ id: customerDispatchLines.id })
          .from(customerDispatchLines)
          .where(
            and(
              eq(customerDispatchLines.customerDispatchId, id),
              isNull(customerDispatchLines.deletedAt),
            ),
          )
      ).map((r) => r.id);
      const currentSet = new Set(currentIds);
      const inputSet = new Set(input.lines.map((l) => l.id));
      const sameSet =
        currentSet.size === inputSet.size && [...inputSet].every((x) => currentSet.has(x));
      if (!sameSet) {
        throw new ConflictError(
          `Dispatch ${id}: lines cannot be added or removed — a dispatch's items are fixed from ` +
            `the SO selection. Only Dispatch Qty can be edited.`,
        );
      }
    },
  );
  if (request) return { staged: true, request };

  return updateCustomerDispatch(id, input, user);
}
