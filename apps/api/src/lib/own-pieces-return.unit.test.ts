import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { ownPiecesPoLineSql, ownPiecesReturnSql } from './own-pieces-return';
import { ON_PO_LINE_PENDING_SQL } from './po-pending';

const text = (q: Parameters<PgDialect['sqlToQuery']>[0]): string =>
  new PgDialect().sqlToQuery(q).sql;

describe('own pieces back from a vendor', () => {
  it('takes the PO types that send material out, and no purchase PO', () => {
    expect(text(ownPiecesReturnSql('l'))).toContain("po_type IN ('job_work', 'service')");
  });

  it('leaves out Job Card lines and parts the vendor makes', () => {
    for (const q of [text(ownPiecesReturnSql('l')), text(ownPiecesPoLineSql('pol', 'po'))]) {
      expect(q).toContain('source_jc_op_id IS NULL');
      expect(q).toContain("pr_type = 'jw_osp'");
    }
  });

  it('follows a JW DC receipt, also through the NC of a replacement', () => {
    expect(text(ownPiecesReturnSql('l'))).toContain('WITH RECURSIVE up');
    expect(text(ownPiecesReturnSql('l'))).toContain('public.jw_dc_inward');
  });

  it('is the rule On PO reads, counting only what a JW DC sent', () => {
    const onPo = text(ON_PO_LINE_PENDING_SQL);
    expect(onPo).toContain(`CASE WHEN ${text(ownPiecesPoLineSql('pol', 'po'))}`);
    expect(onPo).toContain('public.jw_dc_outward_lines');
  });

  it('refuses anything that is not a plain alias', () => {
    expect(() => ownPiecesReturnSql('l; DROP')).toThrow();
    expect(() => ownPiecesPoLineSql('pol', 'po)')).toThrow();
  });
});
