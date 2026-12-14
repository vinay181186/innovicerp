// ADR-332 — Job-Work JC customer-RM issue from the Store Issue screen.
// Database-free: the pure pieces (panel figures, the Store Issue refusal text,
// the activity-log tail, the register's Sort & Filter maps and the
// customer-RM branch SQL). The DB paths are in adr332.test.ts.

import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import { jwCardRefusal } from '../store-issues/guard';
import { pmiHeaderSelect, pmiLineSelect, pmiWhere } from '../store-issues/customer-rm-rows';
import {
  REGISTER_LINE_SF_COLUMNS,
  REGISTER_SF_COLUMNS,
  STORE_ISSUE_LINE_SF_COLUMNS,
  STORE_ISSUE_SF_COLUMNS,
} from '../store-issues/sf-columns';
import { issuedToLogTail } from './issued-to';
import { customerMaterialFigures } from './register';

// Database-free: guard.ts pulls in modules that read the settings at load time. Give them
// placeholders (never used to connect — the database client is stubbed) so CI, which has
// no database settings, can run this file.
vi.hoisted(() => {
  const placeholder: Record<string, string> = {
    DATABASE_URL: 'postgres://unit:unit@127.0.0.1:1/unit',
    DATABASE_URL_POOLED: 'postgres://unit:unit@127.0.0.1:1/unit',
    SUPABASE_URL: 'http://127.0.0.1:1',
    SUPABASE_ANON_KEY: 'unit-test-placeholder-key',
    SUPABASE_SERVICE_ROLE_KEY: 'unit-test-placeholder-key',
  };
  for (const [k, v] of Object.entries(placeholder)) process.env[k] ??= v;
});
vi.mock('../../db/client', () => ({ db: {} }));

const dialect = new PgDialect();
const RM = { rmItemCode: 'P-100-RM', rmItemName: 'P-100 bar', uom: 'NOS', stock: 12 };
const JC = { orderQty: 8, jwCode: 'IN-JW-00012', jwLineNo: 2 };
const issue = (id: string, qty: number, returned = 0) => ({
  id,
  code: `IN-PMI-${id}`,
  issueDate: '2026-12-05',
  qty,
  returnedToStoreQty: returned,
  issuedTo: 'Ravi',
  purpose: 'Turning',
});

describe('JC Customer Material figures (getJcMaterial.customerMaterial)', () => {
  it('nothing issued: To Issue = Order Qty', () => {
    const f = customerMaterialFigures(JC, RM, []);
    expect(f).toMatchObject({
      jwCode: 'IN-JW-00012',
      jwLineNo: 2,
      rmItemCode: 'P-100-RM',
      requiredQty: 8,
      issuedQty: 0,
      returnedToStoreQty: 0,
      toIssueQty: 8,
      partyStockQty: 12,
    });
  });

  it('rework / replacement card: nothing required, nothing to issue', () => {
    const f = customerMaterialFigures({ ...JC, recoveryKind: 'rework' }, RM, []);
    expect([f.requiredQty, f.toIssueQty]).toEqual([0, 0]);
  });

  it('issue 8 → return 4 → issue 4: To Issue 0 → 4 → 0', () => {
    const a = customerMaterialFigures(JC, RM, [issue('1', 8)]);
    expect([a.issuedQty, a.returnedToStoreQty, a.toIssueQty]).toEqual([8, 0, 0]);
    const b = customerMaterialFigures(JC, RM, [issue('1', 8, 4)]);
    expect([b.issuedQty, b.returnedToStoreQty, b.toIssueQty]).toEqual([8, 4, 4]);
    const c = customerMaterialFigures(JC, RM, [issue('2', 4), issue('1', 8, 4)]);
    expect([c.issuedQty, c.returnedToStoreQty, c.toIssueQty]).toEqual([12, 4, 0]);
    expect(c.issues.map((i) => i.id)).toEqual(['2', '1']);
  });

  it('never negative, and a line with no RM shows nulls / 0 stock', () => {
    const f = customerMaterialFigures({ ...JC, jwCode: null, jwLineNo: null }, null, [
      issue('1', 10),
    ]);
    expect(f.toIssueQty).toBe(0);
    expect(f).toMatchObject({ jwCode: '', jwLineNo: 0, rmItemCode: null, partyStockQty: 0 });
  });
});

describe('Store Issue refuses a Job-Work JC', () => {
  it('names the card and its JWSO line', () => {
    expect(jwCardRefusal({ code: 'IN-JC-26-00040', jwCode: 'TJC-JW-001', jwLineNo: 1 })).toBe(
      "IN-JC-26-00040 is a Job Work card (TJC-JW-001 Ln 1). Its material is the customer's RM — " +
        'pick the Job Card again on the Issue screen to issue it as Customer RM.',
    );
  });
});

describe('Customer Material Issue activity-log tail', () => {
  it('adds Issued To / Purpose only when given', () => {
    const base = { issuedToUserId: null, issuedToText: null };
    expect(issuedToLogTail({ ...base, purpose: null, issuedToName: null })).toBe('');
    expect(issuedToLogTail({ ...base, purpose: 'Turning', issuedToName: 'Ravi' })).toBe(
      ', Issued To Ravi, Purpose Turning',
    );
  });
});

describe('Issue Register union — Sort & Filter maps', () => {
  it('the union maps carry every field the store maps carry, plus kind', () => {
    for (const k of Object.keys(STORE_ISSUE_SF_COLUMNS)) {
      expect(Object.keys(REGISTER_SF_COLUMNS)).toContain(k);
    }
    for (const k of Object.keys(STORE_ISSUE_LINE_SF_COLUMNS)) {
      expect(Object.keys(REGISTER_LINE_SF_COLUMNS)).toContain(k);
    }
    expect(REGISTER_SF_COLUMNS['kind']?.type).toBe('list');
    expect(REGISTER_LINE_SF_COLUMNS['kind']?.type).toBe('list');
  });

  it('customer-RM branch: live rows only, the same query params', () => {
    const where = pmiWhere(
      '00000000-0000-0000-0000-000000000001',
      {
        limit: 50,
        offset: 0,
        search: 'x',
        itemId: '00000000-0000-0000-0000-000000000002',
        jobCardId: '00000000-0000-0000-0000-000000000003',
        salesOrderId: '00000000-0000-0000-0000-000000000004',
        fromDate: '2026-12-01',
        toDate: '2026-12-31',
      },
      '%x%',
      true,
    );
    const head = dialect.sqlToQuery(pmiHeaderSelect(where)).sql;
    expect(head).toContain('mi.deleted_at IS NULL');
    expect(head).toContain('pm.item_id =');
    expect(head).toContain('mi.job_card_id =');
    expect(head).toContain('mi.sales_order_id =');
    expect(head).toContain('mi.issue_date >=');
    expect(head).toContain('mi.issue_date <=');
    expect(head).toContain("'customer_rm'::text AS kind");
    const line = dialect.sqlToQuery(pmiLineSelect(where)).sql;
    expect(line).toContain('mi.id AS line_id, mi.id AS doc_id');
    expect(head).not.toContain('AND FALSE');
  });

  it('customer-RM branch is empty without Customer Material view', () => {
    const where = pmiWhere(
      '00000000-0000-0000-0000-000000000001',
      { limit: 50, offset: 0 },
      null,
      false,
    );
    expect(dialect.sqlToQuery(pmiHeaderSelect(where)).sql).toContain('AND FALSE');
  });
});
