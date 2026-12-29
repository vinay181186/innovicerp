// node --test scripts/code-map.test.mjs    Known answers of the code map, on this folder and on a tiny throwaway one.
// A line fails because the code moved on (rename: correct the name here) or because the map misses something.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = join(dirname(fileURLToPath(import.meta.url)), 'code-map.mjs');
const dir = mkdtempSync(join(tmpdir(), 'code-map-test-'));
const env = { ...process.env, CODE_MAP_LOG: join(dir, 'log.tsv') };
const ask = (q, ...more) =>
  new Promise((done) =>
    execFile(process.execPath, [script, q, ...more], { env, maxBuffer: 1 << 26 }, (e, out, err) =>
      done(e && !out ? `ERROR ${err}` : out),
    ),
  );
const has = (out, ...want) => {
  for (const w of want) assert.ok(out.includes(w), `missing: ${w}\n${out.slice(0, 1500)}`);
};
before(() => ask('job card edit')); // reads the code once, the tests then share the saved result
after(() => rmSync(dir, { recursive: true, force: true }));

test('a screen by its words: parts, server, tables, rules', async () => {
  const [jc, so, pro, inv] = await Promise.all(
    ['job card edit', 'sales order edit', 'pro edit', '/invoices/$id'].map((q) => ask(q)),
  );
  has(jc, 'screen: /job-cards/$id/edit', 'docs/features/job-card.md', 'jc-edit-op-row.tsx');
  has(jc, 'jc-edit-op-popup.tsx', 'PATCH /job-cards/:id', 'updateJobCardTx', 'jc-op-edit.ts');
  has(
    so,
    'screen: /sales-orders/$id/edit',
    'docs/features/sales-order.md',
    'PATCH /sales-orders/:id',
  );
  has(pro, 'screen: /production-orders/$id/edit', 'updateProductionOrderTx');
  has(inv, 'docs/features/invoice.md', 'GET /invoices/:id');
});

test('every name in the menu gives its own page', async () => {
  const out = await ask('', '--menu');
  has(out, 'JC Operations -> /jc-ops', 'Party GRN -> /party-grn');
  const wrong = out.split('\n').filter((l) => l.includes('WRONG'));
  assert.deepEqual(wrong, []);
});

test('a figure: every writer, the readers and the screens', async () => {
  const [due, target, wrong] = await Promise.all(
    ['job card due date', 'productionOrders.targetDate', 'job_cards.nothing'].map((q) => ask(q)),
  );
  has(due, 'figure: job_cards.due_date', 'createJobCard', 'updateJobCardTx', 'buildJobCardFromOps');
  has(due, 'createRecoveryJobCard', 'print-job-card.ts', '/job-cards/$id/edit');
  has(target, 'updateProductionOrderTx (update)', 'createProductionOrderTx (insert)');
  has(target, '/production-orders/$id/edit');
  has(wrong, 'has no "nothing"', 'due_date');
});

test('a function, a file, a wrong word; each answer is noted for the gate', async () => {
  const [fn, file, none] = await Promise.all(
    [
      'updateJobCardTx',
      'apps/web/src/modules/job-cards/components/jc-edit-op-row.tsx',
      'zebra crossing',
    ].map((q) => ask(q)),
  );
  has(fn, 'USED BY', 'jobCardEditRegistryEntry', '/job-cards/$id/edit');
  has(file, 'JcEditOpRow', 'jc-edit-ops-table.tsx');
  has(none, 'Nothing found');
  const log = readFileSync(env.CODE_MAP_LOG, 'utf8');
  assert.match(
    log,
    /\tjob-card\tapps\/web\/src\/modules\/job-cards\/components\/jc-edit-op-row\.tsx/,
  );
  assert.doesNotMatch(log, /zebra/);
});

test('changed, new and deleted files show in the next answer; doubt is said', async () => {
  const r = join(dir, 'r');
  const put = (p, lines) => {
    mkdirSync(dirname(join(r, p)), { recursive: true });
    writeFileSync(join(r, p), lines.join('\n') + '\n');
  };
  const web = 'apps/web/src/modules/gate-pass';
  const api = 'apps/api/src/modules/gate-pass';
  mkdirSync(r);
  execFileSync('git', ['init', '-q', r]);
  put('docs/features/map.json', [JSON.stringify({ 'gate-pass': [`${web}/`] })]);
  put('apps/api/src/db/schema.ts', [
    "import { pgTable, text } from 'drizzle-orm/pg-core';",
    "export const gatePasses = pgTable('gate_passes', { outQty: text('out_qty') }).enableRLS();",
  ]);
  put('apps/api/src/db/migrations/0001_x.sql', [
    'create trigger gp_check before update on gate_passes for each row execute function gp_check_fn();',
    'create view v_gp as select out_qty from gate_passes;',
    'create view v_old as select 1 from gate_passes;',
  ]);
  put('apps/api/src/db/migrations/0002_y.sql', ['drop view if exists v_old;']);
  put(`${api}/service.ts`, [
    "import { gatePasses } from '../../db/schema';",
    'export async function savePass(tx, i) {',
    '  const u: Record<string, unknown> = {};',
    "  u['outQty'] = i.q;",
    '  await tx.update(gatePasses).set(u);',
    '}',
    'export async function anyPass(tx, body) {',
    '  await tx.update(gatePasses).set(body);',
    '}',
  ]);
  put(`${api}/routes.ts`, [
    "import * as service from './service';",
    'export async function gpRoutes(app) {',
    "  app.patch('/gate-pass/:id', async (req) => service.savePass(req.tx, req.body));",
    '}',
  ]);
  put(`${web}/api.ts`, [
    "import { apiFetch } from '@/lib/api';",
    'export function useSave(id) {',
    "  return apiFetch(`/gate-pass/${id}`, { method: 'PATCH' });",
    '}',
    'export function useOdd(u) {',
    '  return apiFetch(u);',
    '}',
  ]);
  put(`${web}/routes/edit.tsx`, [
    "import { createRoute } from '@tanstack/react-router';",
    "import { useOdd, useSave } from '../api';",
    "import { Box } from '../components/box';",
    "export const gpRoute = createRoute({ path: 'gate-pass/$id/edit', component: Page });",
    'function Page() {',
    "  useSave('1');",
    "  useOdd('x');",
    '  return <Box />;',
    '}',
  ]);
  put(`${web}/components/box.tsx`, [
    'export function Box() {',
    '  return <b>{row.outQty}</b>;',
    '}',
  ]);
  const go = (q) => ask(q, '--root', r);
  const one = await go('gate pass edit');
  has(one, 'docs/features/gate-pass.md', 'box.tsx: Box 1-3', 'PATCH /gate-pass/:id', 'savePass');
  has(one, 'gp_check runs gp_check_fn', 'v_gp', 'an address built while running');
  assert.ok(!one.includes('v_old'), 'a dropped view is gone');
  const fig = await go('gate_passes.out_qty');
  has(fig, 'savePass (update)', 'anyPass saves fields that are chosen while running');
  has(fig, '/gate-pass/$id/edit');

  put(`${web}/components/box.tsx`, [
    "import { Extra } from './extra';",
    '',
    '',
    'export function Box() {',
    '  return <Extra />;',
    '}',
  ]);
  put(`${web}/components/extra.tsx`, ['export function Extra() {', '  return null;', '}']);
  has(await go('gate pass edit'), 'box.tsx: Box 4-6', 'extra.tsx: Extra 1-3');
  rmSync(join(r, `${web}/components/extra.tsx`));
  assert.ok(!(await go('gate pass edit')).includes('Extra 1-3'), 'a deleted file is gone');
});
