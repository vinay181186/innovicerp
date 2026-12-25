// ADR-261 guard — the SO No. / Internal SO No. / POL list columns are built ONLY
// by `leadColumns()` (ui/data/lead-columns.tsx), so every SO-linked list opens
// with the same locked lead block. A column array that hand-writes one of these headers
// fails this test. Detail panels, forms and prints (not DataTable columns) are
// not scanned: only files whose name says they hold list columns.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

const MODULES = join(__dirname, '..', '..', 'modules');

/** Hand-written lead headers inside a column object: `header: 'SO No.'` etc. */
const HAND_WRITTEN = /header:\s*['"](SO No\.|Internal SO No\.|POL|JWSO No\.|Drawing Rev)['"]/;

function columnFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...columnFiles(p));
    else if (/columns?\.tsx$|Tab\.tsx$/i.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

/** Lists whose row IS the SO / JWSO (or that have no own number): SO No. is
 *  the own number, so no `doc:` column goes in front of it. */
const ROW_IS_ORDER = new Set([
  'sales-orders/components/so-list-columns.tsx',
  'sales-orders/components/so-line-columns.tsx',
  'job-work-orders/components/jwso-list-columns.tsx',
  'so-overview/components/so-overview-columns.tsx',
  'so-costing/routes/list.tsx',
  'so-cycle-time/lib/columns.tsx',
  'pending-so-value/components/psv-columns.tsx',
  'so-planning/components/line-list-columns.tsx',
  'jwso-line-status/components/columns.tsx', // ADR-333: one row per JWSO line, no own number
  'customer-jwso-status/components/group-columns.tsx', // ADR-337: one row per JWSO, no own number
  'so-planning/components/planning-line-columns.tsx',
  'plans/components/needs-planning-table.tsx',
  'stuck-dashboard/routes/page.tsx',
  'store-inventory/components/reservation-drilldown.tsx',
  'qc-documents/components/so-status-columns.tsx',
  'qc-documents/components/register-columns.tsx',
  'item-revisions/components/fix-list-columns.tsx',
  // ADR-317 — one row per drawing (Item + Rev); it has no document number.
  'item-revisions/components/drawing-register-columns.tsx',
  'sc-dashboard/components/vendor-so-columns.tsx',
]);

function allFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...allFiles(p));
    else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

describe('own document number in the block (ADR-261, owner 31-Oct / rev 2-Nov)', () => {
  it('every leadColumns list passes its own number as `doc:` unless the row is the order', () => {
    const missing = allFiles(MODULES)
      .filter((f) => {
        const src = readFileSync(f, 'utf8');
        return /leadColumns</.test(src) && !/\bdoc:/.test(src);
      })
      .map((f) => relative(MODULES, f).replace(/\\/g, '/'))
      .filter((f) => !ROW_IS_ORDER.has(f));
    expect(missing).toEqual([]);
  });
});

/** Owner-approved column sets that do not open with the lead block. */
const OWN_ORDER = new Set([
  // ADR-354: a report by customer (Sr No · Customer · SO / JWSO No. · POL …), no Created On.
  'sales-report/components/columns.tsx',
]);

describe('lead columns guard (ADR-261)', () => {
  it('no list column file hand-writes SO No. / Internal SO No. / POL / JWSO No. / Drawing Rev', () => {
    const offenders = columnFiles(MODULES)
      .filter((f) => HAND_WRITTEN.test(readFileSync(f, 'utf8')))
      .map((f) => relative(MODULES, f).replace(/\\/g, '/'))
      .filter((f) => !OWN_ORDER.has(f));
    expect(offenders).toEqual([]);
  });
});

describe('no Created Time column (owner 15-Nov: the time sits under Created On)', () => {
  it('no list file hand-writes a Created Time header or label', () => {
    const offenders = allFiles(MODULES)
      .filter((f) => /(header|label):\s*['"]Created Time['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(MODULES, f).replace(/\\/g, '/'));
    expect(offenders).toEqual([]);
  });
});

describe('Created By on every lead list (ADR-261 rev, owner 2-Nov)', () => {
  it('every file that builds leadColumns also adds createdByColumn', () => {
    const missing = allFiles(MODULES)
      .filter((f) => {
        const src = readFileSync(f, 'utf8');
        return /leadColumns</.test(src) && !/createdByColumn[<(]/.test(src);
      })
      .map((f) => relative(MODULES, f).replace(/\\/g, '/'));
    expect(missing).toEqual([]);
  });
});
