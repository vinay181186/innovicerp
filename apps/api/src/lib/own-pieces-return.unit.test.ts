import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { ownPiecesReturnSql } from './own-pieces-return';

const text = (line: string): string => new PgDialect().sqlToQuery(ownPiecesReturnSql(line)).sql;

describe('ownPiecesReturnSql', () => {
  it('takes the PO types that send material out, and no purchase PO', () => {
    expect(text('l')).toContain("'job_work'");
    expect(text('l')).toContain("'service'");
    expect(text('l')).not.toContain("'standard'");
  });

  it('leaves out Job Card lines and JW DC receipts', () => {
    expect(text('l')).toContain('opl.source_jc_op_id IS NULL');
    expect(text('l')).toContain('NOT EXISTS (SELECT 1 FROM public.jw_dc_inward');
  });

  it('refuses anything that is not a plain alias', () => {
    expect(() => ownPiecesReturnSql('l; DROP')).toThrow();
  });
});
