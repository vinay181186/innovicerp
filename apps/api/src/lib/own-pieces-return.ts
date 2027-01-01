import { PO_TYPES, poSendsMaterialOut } from '@innovic/shared';
import { sql, type SQL } from 'drizzle-orm';

// Our own pieces at, or coming back from, a Job Work / Service vendor, with no
// Job Card.
//
// The DC that sends them takes nothing out of store stock, so their QC must add
// nothing either, or they are counted twice (owner, 01-01-2027). Not this:
//   - a line of a Job Card operation: its stock follows the Job Card;
//   - a Job Work PR with no Job Card: a Full Outsource plan, where the vendor
//     supplies his own material and the return is new goods (ADR-095);
//   - pieces a JW DC sent: that one DOES take them out of stock.
//
// The ONE rule: creditGrnQcStock (the stock entry), the QC lists (the note in the
// inspect box) and On PO (po-pending.ts) all read it.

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
    `AND NOT EXISTS (SELECT 1 FROM public.purchase_requests op ` +
    `WHERE op.id = ${pol}.source_pr_id AND op.pr_type = 'jw_osp'))`
  );
}

/** PO lines whose qty will never add to stock: our own pieces, not sent on a JW DC. */
export function ownPiecesNotSupplySql(pol: string, po: string): SQL {
  const l = checked(pol);
  return sql.raw(
    `(${ownPiecesPoLineRaw(l, checked(po))} ` +
      `AND NOT EXISTS (SELECT 1 FROM public.jw_dc_outward_lines ool ` +
      `JOIN public.jw_dc_outward oow ON oow.id = ool.jw_dc_outward_id AND oow.deleted_at IS NULL ` +
      `WHERE ool.purchase_order_line_id = ${l}.id AND ool.deleted_at IS NULL))`,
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
