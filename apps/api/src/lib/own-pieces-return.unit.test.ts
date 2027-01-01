import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { ownPiecesNotSupplySql, ownPiecesReturnSql } from './own-pieces-return';
import { onPoLinesFromSql } from './po-pending';

const text = (q: Parameters<PgDialect['sqlToQuery']>[0]): string =>
  new PgDialect().sqlToQuery(q).sql;

describe('own pieces back from a vendor', () => {
  it('takes the PO types that send material out, and no purchase PO', () => {
    expect(text(ownPiecesReturnSql('l'))).toContain("po_type IN ('job_work', 'service')");
  });

  it('leaves out Job Card lines, Full Outsource PRs and JW DC pieces', () => {
    for (const q of [text(ownPiecesReturnSql('l')), text(ownPiecesNotSupplySql('pol', 'po'))]) {
      expect(q).toContain('source_jc_op_id IS NULL');
      expect(q).toContain("pr_type = 'jw_osp'");
      expect(q).toContain('public.jw_dc_');
    }
  });

  it('is what On PO leaves out', () => {
    expect(text(onPoLinesFromSql('c'))).toContain(
      `NOT ${text(ownPiecesNotSupplySql('pol', 'po'))}`,
    );
  });

  it('refuses anything that is not a plain alias', () => {
    expect(() => ownPiecesReturnSql('l; DROP')).toThrow();
    expect(() => ownPiecesNotSupplySql('pol', 'po)')).toThrow();
  });
});
