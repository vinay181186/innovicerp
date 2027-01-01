import { PO_TYPES, poSendsMaterialOut } from '@innovic/shared';
import { sql, type SQL } from 'drizzle-orm';

// Our own pieces coming back from a Job Work / Service vendor, with no Job Card.
//
// The DC that sent them took nothing out of store stock, so their QC must add
// nothing either, or they are counted twice (owner, 01-01-2027). A JW DC is the
// exception: it DOES take the pieces out of stock, so its receipt puts them back.
// A line of a Job Card operation is never this: its stock follows the Job Card.
//
// The ONE rule: creditGrnQcStock (the stock entry) and the QC lists (the note in
// the inspect box) both read it.

const ALIAS = /^[a-z_][a-z0-9_]*$/;
const SEND_OUT_TYPES = PO_TYPES.filter((t) => poSendsMaterialOut(t))
  .map((t) => `'${t}'`)
  .join(', ');

/** Boolean SQL over a goods_receipt_note_lines alias of the caller's FROM. */
export function ownPiecesReturnSql(line: string): SQL {
  if (!ALIAS.test(line)) throw new Error(`ownPiecesReturnSql: bad alias "${line}"`);
  return sql.raw(
    `(EXISTS (SELECT 1 FROM public.purchase_order_lines opl ` +
      `JOIN public.purchase_orders opo ON opo.id = opl.purchase_order_id ` +
      `WHERE opl.id = ${line}.purchase_order_line_id AND opl.source_jc_op_id IS NULL ` +
      `AND opo.po_type IN (${SEND_OUT_TYPES})) ` +
      `AND NOT EXISTS (SELECT 1 FROM public.jw_dc_inward ojd ` +
      `WHERE ojd.goods_receipt_note_id = ${line}.goods_receipt_note_id AND ojd.deleted_at IS NULL))`,
  );
}
