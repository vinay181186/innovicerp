// The QC Call Register's Sort & Filter columns (ADR-200), checked as rendered
// SQL: no database is read.

import { type SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it, vi } from 'vitest';
import {
  QC_REGISTER_COMPLETED_SF_FIELDS,
  QC_REGISTER_PENDING_SF_FIELDS,
  QC_REGISTER_RESULT_VALUES,
  QC_REGISTER_STAGE_VALUES,
} from '@innovic/shared';
import type { SfColumnDef } from '../../lib/list-query';
import { IQC_DISPOSITION_SQL } from '../incoming-qc/sf-columns';
import { INC_PENDING_SELECT } from './register-incoming';
import { PGRN_PENDING_SELECT } from './register-party';
import {
  INC_COMPLETED_SF,
  INC_PENDING_SF,
  OP_COMPLETED_SF,
  OP_PENDING_SF,
  PGRN_COMPLETED_SF,
  PGRN_PENDING_SF,
  QC_REGISTER_COMPLETED_SF_COLUMNS,
  QC_REGISTER_PENDING_SF_COLUMNS,
  sfNulls,
} from './register-sf';

// The SQL pieces import services that open the database client; nothing here reads it.
vi.mock('../../db/client', () => ({ db: {} }));

const render = (s: SQL): string => new PgDialect().sqlToQuery(s).sql.replace(/\s+/g, ' ');

const PENDING = { op: OP_PENDING_SF, inc: INC_PENDING_SF, pgrn: PGRN_PENDING_SF };
const COMPLETED = { op: OP_COMPLETED_SF, inc: INC_COMPLETED_SF, pgrn: PGRN_COMPLETED_SF };

/** `<type> <alias>` of every sf_* column, in order. */
const tails = (s: SQL): string[] =>
  [...render(s).matchAll(/::(\w+) AS (sf_\w+)/g)].map((m) => `${m[1]} ${m[2]}`);

/** One column's expression: what stands between the column before it and its cast. */
function exprOf(part: SQL, alias: string): string {
  const text = render(part);
  const end = text.search(new RegExp(`\\)::\\w+ AS ${alias}\\b`));
  expect(end, alias).toBeGreaterThan(-1);
  const before = [...text.slice(0, end).matchAll(/ AS sf_\w+, \(/g)].at(-1);
  return text.slice(before ? before.index + before[0].length : 0, end);
}

/** The words a CASE can return. */
const results = (expr: string): string[] =>
  [...expr.matchAll(/(?:THEN|ELSE) '([^']*)'/g)].map((m) => m[1] ?? '');

const TODAY = "((now()) AT TIME ZONE 'Asia/Kolkata')::date";
const days = (from: string, to: string): string =>
  `CASE WHEN ${from} IS NOT NULL AND ${to} IS NOT NULL THEN GREATEST(0, (${to} - ${from})) END`;

const VIEWS: Array<{
  view: 'pending' | 'completed';
  fields: readonly string[];
  map: Record<string, SfColumnDef>;
  parts: Record<string, SQL>;
}> = [
  {
    view: 'pending',
    fields: QC_REGISTER_PENDING_SF_FIELDS,
    map: QC_REGISTER_PENDING_SF_COLUMNS,
    parts: PENDING,
  },
  {
    view: 'completed',
    fields: QC_REGISTER_COMPLETED_SF_FIELDS,
    map: QC_REGISTER_COMPLETED_SF_COLUMNS,
    parts: COMPLETED,
  },
];

describe.each(VIEWS)('$view union columns', ({ view, fields, map, parts }) => {
  const aliases = Object.values(map).map((d) => render(d.sql).replace(/^k\./, ''));

  it('the map has exactly the shared fields, each with its own alias', () => {
    expect(Object.keys(map)).toEqual([...fields]);
    expect(new Set(aliases).size).toBe(fields.length);
  });

  it.each(Object.entries(parts))('%s gives every field, in the order of sfNulls', (_k, part) => {
    expect(tails(part).map((t) => t.split(' ')[1])).toEqual(aliases);
    expect(tails(part)).toEqual(tails(sfNulls(view)));
  });
});

describe('stage, waitDays, qcResult, responseDays', () => {
  it('map types', () => {
    expect(QC_REGISTER_PENDING_SF_COLUMNS.stage.type).toBe('list');
    expect(QC_REGISTER_PENDING_SF_COLUMNS.waitDays.type).toBe('num');
    expect(QC_REGISTER_COMPLETED_SF_COLUMNS.stage.type).toBe('list');
    expect(QC_REGISTER_COMPLETED_SF_COLUMNS.qcResult.type).toBe('list');
    expect(QC_REGISTER_COMPLETED_SF_COLUMNS.responseDays.type).toBe('num');
  });

  it('stage: a job-card call is In-Process, both receipts are Incoming', () => {
    const seen = new Set<string>();
    for (const parts of [PENDING, COMPLETED]) {
      expect(exprOf(parts.op, 'sf_stage')).toBe("'In-Process'");
      expect(exprOf(parts.inc, 'sf_stage')).toBe("'Incoming'");
      expect(exprOf(parts.pgrn, 'sf_stage')).toBe("'Incoming'");
      for (const p of Object.values(parts)) seen.add(exprOf(p, 'sf_stage').replace(/'/g, ''));
    }
    expect([...seen].sort()).toEqual([...QC_REGISTER_STAGE_VALUES].sort());
  });

  it('waitDays: India date; a receipt sorts on the expression its cell shows', () => {
    const inc = exprOf(INC_PENDING_SF, 'sf_wait_days');
    const pgrn = exprOf(PGRN_PENDING_SF, 'sf_wait_days');
    expect(inc).toBe(`GREATEST(0, (${TODAY} - h.grn_date))`);
    expect(pgrn).toBe(`GREATEST(0, (${TODAY} - pg.grn_date))`);
    expect(render(INC_PENDING_SELECT)).toContain(`${inc}::int AS "waitDays"`);
    expect(render(PGRN_PENDING_SELECT)).toContain(`${pgrn}::int AS "waitDays"`);
  });

  it('waitDays: a job-card call with no start date stays blank, not 0', () => {
    const called = exprOf(OP_PENDING_SF, 'sf_called_date');
    expect(called).toMatch(/^COALESCE\(jo\.qc_call_date, \(SELECT MAX/);
    expect(exprOf(OP_PENDING_SF, 'sf_wait_days')).toBe(days(called, TODAY));
  });

  it('responseDays: done minus start, blank when either is missing', () => {
    expect(exprOf(OP_COMPLETED_SF, 'sf_response_days')).toBe(
      days('jo.qc_call_date', 'ol.log_date'),
    );
    expect(exprOf(INC_COMPLETED_SF, 'sf_response_days')).toBe(days('h.grn_date', 'l.qc_date'));
    expect(exprOf(PGRN_COMPLETED_SF, 'sf_response_days')).toBe(
      days('pg.grn_date', "(pgl.qc_at AT TIME ZONE 'Asia/Kolkata')::date"),
    );
  });

  it('qcResult: each kind returns its own words, and only the shared ones', () => {
    const op = results(exprOf(OP_COMPLETED_SF, 'sf_qc_result'));
    // The GRN part reads the Incoming QC words first; only what it returns counts.
    const incExpr = exprOf(INC_COMPLETED_SF, 'sf_qc_result');
    const inner = render(IQC_DISPOSITION_SQL);
    expect(incExpr).toContain(inner);
    const inc = results(incExpr.replace(inner, ''));
    const pgrn = results(exprOf(PGRN_COMPLETED_SF, 'sf_qc_result'));
    expect(op).toEqual(['NC cancelled', 'Partly Accepted', 'Deviated', 'Accepted']);
    expect(inc).toEqual(['Partly Accepted', 'Deviated', 'Accepted']);
    expect(pgrn).toEqual(['Part QC', 'Partly Accepted', 'Deviated', 'Accepted']);
    expect([...new Set([...op, ...inc, ...pgrn])].sort()).toEqual(
      [...QC_REGISTER_RESULT_VALUES].sort(),
    );
  });

  it('qcResult: the GRN part knows every word the Incoming QC rule gives', () => {
    const inner = render(IQC_DISPOSITION_SQL);
    const outer = exprOf(INC_COMPLETED_SF, 'sf_qc_result').replace(inner, '');
    const mapped = [...outer.matchAll(/WHEN '([^']*)'/g)].map((m) => m[1]);
    // 'Accepted' is the ELSE: the same word on both screens.
    expect([...new Set(results(inner))].sort()).toEqual([...mapped, 'Accepted'].sort());
  });
});
