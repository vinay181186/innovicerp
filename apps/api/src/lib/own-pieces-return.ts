import { PO_TYPES, poSendsMaterialOut } from '@innovic/shared';
import { sql, type SQL } from 'drizzle-orm';

// Our own pieces at, or coming back from, a Job Work / Service vendor, with no
// Job Card.
//
// The DC that sends them takes nothing out of store stock, so their QC must add
// nothing either, or they are counted twice (owner, 01-01-2027). Not this:
//   - a line of a Job Card operation: its stock follows the Job Card;
//   - a PR for a part the vendor makes from his own material (a Full Outsource
//     plan, or an Outsource part of an SO's BOM): the return is new goods (ADR-095);
//   - pieces a JW DC sent: that one DOES take them out of stock.
//
// The ONE rule: creditGrnQcStock (the stock entry), the QC lists (the note in the
// inspect box), On PO (po-pending.ts) and the Reorder List's vendor all read it.

const ALIAS = /^[a-z_][a-z0-9_]*$/;
const SEND_OUT_TYPES = PO_TYPES.filter((t) => poSendsMaterialOut(t))
  .map((t) => `'${t}'`)
  .join(', ');

const checked = (a: string): string => {
  if (!ALIAS.test(a)) throw new Error(`own-pieces-return: bad alias "${a}"`);
  return a;
};

/** The PO line sends out our own pieces. `pol` / `po` = line and header aliases. */
function ownPiecesPoLineRaw(pol: string, po: string): string {
  return (
    `(${po}.po_type IN (${SEND_OUT_TYPES}) AND ${pol}.source_jc_op_id IS NULL ` +
    `AND NOT EXISTS (SELECT 1 FROM public.jc_op_po_lines oj ` +
    `WHERE oj.purchase_order_line_id = ${pol}.id AND oj.deleted_at IS NULL) ` +
    `AND NOT EXISTS (SELECT 1 FROM public.jc_ops oo ` +
    `WHERE oo.outsource_po_line_id = ${pol}.id AND oo.deleted_at IS NULL) ` +
    // An old PO can name its Job Card operation only through the PR on its header.
    // When another line already carries that operation, the PR is that line's.
    `AND NOT EXISTS (SELECT 1 FROM public.purchase_requests oh ` +
    `JOIN public.jc_ops ohp ON ohp.id = oh.source_jc_op_id AND ohp.deleted_at IS NULL ` +
    `WHERE oh.id = ${po}.pr_id AND NOT EXISTS (SELECT 1 FROM public.purchase_order_lines os ` +
    `WHERE os.purchase_order_id = ${po}.id AND os.deleted_at IS NULL ` +
    `AND os.source_jc_op_id = oh.source_jc_op_id)) ` +
    // New goods: the line's PR, or on an old PO the one on its header.
    `AND NOT EXISTS (SELECT 1 FROM public.purchase_requests op ` +
    `WHERE op.id = COALESCE(${pol}.source_pr_id, ${po}.pr_id) AND op.source_jc_op_id IS NULL ` +
    `AND (op.pr_type = 'jw_osp' OR op.operation = 'OUTSOURCE')))`
  );
}

/** The PO line sends out our own pieces (no Job Card, not new goods). */
export function ownPiecesPoLineSql(pol: string, po: string): SQL {
  return sql.raw(ownPiecesPoLineRaw(checked(pol), checked(po)));
}

/** Qty a PO line sent on JW DCs: the only own pieces that are out of stock. */
export function jwDcSentQtySql(pol: string): SQL {
  return sql.raw(
    `COALESCE((SELECT SUM(ool.sent_qty) FROM public.jw_dc_outward_lines ool ` +
      `JOIN public.jw_dc_outward oow ON oow.id = ool.jw_dc_outward_id AND oow.deleted_at IS NULL ` +
      `WHERE ool.purchase_order_line_id = ${checked(pol)}.id AND ool.deleted_at IS NULL), 0)`,
  );
}

/**
 * The GRN line brings our own pieces back and its QC adds no stock. `line` is a
 * goods_receipt_note_lines alias of the caller's FROM. A vendor replacement is
 * followed back through its NC (and the NC before it) to the first receipt: when
 * that came off a JW DC, the pieces are still out of stock and must go back in.
 */
export function ownPiecesReturnSql(line: string): SQL {
  const l = checked(line);
  return sql.raw(
    `(EXISTS (SELECT 1 FROM public.purchase_order_lines opl ` +
      `JOIN public.purchase_orders opo ON opo.id = opl.purchase_order_id ` +
      `WHERE opl.id = ${l}.purchase_order_line_id AND ${ownPiecesPoLineRaw('opl', 'opo')}) ` +
      `AND NOT EXISTS (WITH RECURSIVE up AS (` +
      `SELECT g0.id AS grn_id, COALESCE(${l}.nc_id, g0.nc_id) AS nc_id ` +
      `FROM public.goods_receipt_notes g0 WHERE g0.id = ${l}.goods_receipt_note_id ` +
      `UNION SELECT g1.id, COALESCE(l1.nc_id, g1.nc_id) FROM up ` +
      `JOIN public.nc_register n1 ON n1.id = up.nc_id ` +
      `JOIN public.goods_receipt_note_lines l1 ON l1.id = n1.grn_line_id ` +
      `JOIN public.goods_receipt_notes g1 ON g1.id = l1.goods_receipt_note_id) ` +
      `SELECT 1 FROM up JOIN public.jw_dc_inward ojd ` +
      `ON ojd.goods_receipt_note_id = up.grn_id AND ojd.deleted_at IS NULL))`,
  );
}
