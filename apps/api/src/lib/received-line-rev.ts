import { sql, type SQL } from 'drizzle-orm';

// The customer's Drawing Rev on a bought or received line, read off its SO / JWSO line.
//
// A line bought straight for an SO (its PO line names the SO line and there is no
// Job Card) can be ANOTHER item than the one ordered: a part or raw material bought
// for it. The Rev belongs to the ordered item, so there it shows only when both are
// the same item (as PR_ITEM_REV does on the PR list). A line that comes through a
// Job Card, a DC or an NC is not touched.

const ALIAS = /^[a-z_][a-z0-9_]*$/;

/** Aliases from the caller's own FROM: the SO line, the JWSO line, the PO line, the
 *  PO line's Job Card, and the line that names the item (all but `line` may be outer joins). */
export function receivedLineRevSql(a: {
  sol: string;
  jwl: string;
  pol: string;
  jc: string;
  line: string;
}): SQL {
  for (const v of Object.values(a)) {
    if (!ALIAS.test(v)) throw new Error(`receivedLineRevSql: bad alias "${v}"`);
  }
  return sql.raw(
    `COALESCE(CASE WHEN ${a.pol}.source_so_line_id IS NULL OR ${a.jc}.id IS NOT NULL ` +
      `OR ${a.sol}.item_id = ${a.line}.item_id THEN ${a.sol}.revision::text END, ` +
      `${a.jwl}.revision::text)`,
  );
}
