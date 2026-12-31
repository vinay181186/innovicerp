import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { receivedLineRevSql } from './received-line-rev';

const A = { sol: 'sol', jwl: 'rev_jwl', pol: 'pol', jc: 'jc', line: 'l' };

describe('receivedLineRevSql', () => {
  it('asks for the same item only when the line has no Job Card', () => {
    const text = new PgDialect().sqlToQuery(receivedLineRevSql(A)).sql;
    expect(text).toBe(
      'COALESCE(CASE WHEN pol.source_so_line_id IS NULL OR jc.id IS NOT NULL ' +
        'OR sol.item_id = l.item_id THEN sol.revision::text END, rev_jwl.revision::text)',
    );
  });

  it('refuses anything that is not a plain alias', () => {
    expect(() => receivedLineRevSql({ ...A, line: 'l; DROP' })).toThrow(/bad alias/);
  });
});
