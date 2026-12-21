// The vendor PO lines raised for Job Cards' operations — the ONE list of the
// links between the two. Older rows carry only some of them.

import { type SQL, sql } from 'drizzle-orm';

/** A parenthesised subquery of purchase_order_lines ids. `cards` is the inside
 *  of an IN (…): one or more job_cards ids. */
export const cardPoLineIds = (cards: SQL): SQL => sql`(
  SELECT o.outsource_po_line_id FROM public.jc_ops o
   WHERE o.job_card_id IN (${cards}) AND o.outsource_po_line_id IS NOT NULL
  UNION
  SELECT l.purchase_order_line_id FROM public.jc_op_po_lines l
    JOIN public.jc_ops o ON o.id = l.jc_op_id
   WHERE o.job_card_id IN (${cards}) AND l.deleted_at IS NULL
  UNION
  SELECT p.id FROM public.purchase_order_lines p
    JOIN public.jc_ops o ON o.id = p.source_jc_op_id
   WHERE o.job_card_id IN (${cards})
)`;
