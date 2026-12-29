// node --test scripts/rules.test.mjs    (works on a throwaway clone; changes nothing here)
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = mkdtempSync(join(tmpdir(), 'rules-test-'));
const repo = join(dir, 'r');
const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8', stdio: 'pipe' }).trim();
const run = (...a) => {
  const r = spawnSync(process.execPath, ['scripts/rules.mjs', ...a], {
    cwd: repo,
    encoding: 'utf8',
  });
  return { code: r.status, out: r.stdout + r.stderr };
};
const read = (p) => readFileSync(join(repo, p), 'utf8').replace(/\r\n/g, '\n');
const put = (p, t) => writeFileSync(join(repo, p), t);
const commit = (m) => {
  git('add', '-A', '--', 'apps', 'docs', 'scripts');
  git('commit', '-q', '-m', m);
  return git('rev-parse', 'HEAD');
};
const revOf = (f) => Number(/Latest Rev\*\* *\| *R(\d+)/.exec(read(`docs/features/${f}.md`))[1]);
const LIVE = '05-01-2027 03:30 PM';
let base;

before(() => {
  execFileSync('git', ['clone', '-q', '--shared', '--no-checkout', src, repo]);
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  git('config', 'core.hooksPath', 'none');
  git('checkout', '-q', '-B', 'work', git('rev-parse', 'HEAD'));
  for (const p of ['scripts', 'docs']) cpSync(join(src, p), join(repo, p), { recursive: true });
  // the real notes that wait for the next release would change the Revs this test counts
  for (const f of readdirSync(join(repo, 'docs/changes')))
    if (f !== 'README.md') rmSync(join(repo, 'docs/changes', f));
  copyFileSync(join(src, 'package.json'), join(repo, 'package.json'));
  symlinkSync(join(src, 'node_modules'), join(repo, 'node_modules'), 'junction');
  git('add', '-A', '--', 'docs', 'scripts');
  if (git('status', '--porcelain', '--', 'docs', 'scripts')) git('commit', '-q', '-m', 'base');
  base = git('rev-parse', 'HEAD');
});
after(() => {
  // remove the link first, so the real node_modules is never touched
  rmSync(join(repo, 'node_modules'), { force: true });
  rmSync(dir, { recursive: true, force: true });
});

test('changed code without a note is named; --block stops', () => {
  appendFileSync(join(repo, 'apps/api/src/modules/purchase-orders/service.ts'), '\n// x\n');
  commit('fix(po): show the vendor name');
  const w = run('check', '--base', base);
  assert.equal(w.code, 0);
  assert.match(w.out, /WARNING: the code of "purchase-order" changed/);
  assert.equal(run('check', '--base', base, '--block').code, 1);
});

test('--reads asks for the reading record of this folder, this version and this work', () => {
  const log = join(dir, 'reads.tsv');
  process.env.RULES_READ_LOG = log;
  const go = () => run('check', '--base', base, '--reads').out;
  const print = (f) =>
    createHash('sha1')
      .update(read(`docs/${f}`))
      .digest('hex')
      .slice(0, 16);
  const files = ['DECISIONS.md', 'features/purchase-order.md'];
  const line = (f, o = {}) =>
    [o.at ?? new Date().toISOString(), o.root ?? repo, f, o.hash ?? print(f), 's'].join('\t') +
    '\n';
  assert.match(go(), /no record that today's docs\/DECISIONS\.md/, 'no log at all');
  for (const o of [
    { root: 'C:/other' },
    { hash: '0'.repeat(16) },
    { at: '2020-01-01T00:00:00.000Z' },
  ]) {
    writeFileSync(log, files.map((f) => line(f, o)).join(''));
    assert.match(go(), /purchase-order\.md was read/, JSON.stringify(o));
  }
  writeFileSync(log, files.map((f) => line(f)).join(''));
  assert.doesNotMatch(go(), /no record/);
  assert.doesNotMatch(run('check', '--base', base).out, /no record/);
});

test('a wrong rule number is caught before the push', () => {
  put(
    'docs/changes/a.md',
    '---\nfeatures: purchase-order\nowner: 04-01-2027\nwhat: Test\n---\n\n- purchase-order change 999: No such rule.\n',
  );
  commit('docs: bad note');
  assert.match(run('check', '--base', base, '--block').out, /purchase-order has no rule 999/);
});

test('a rule change needs a decision or the owner', () => {
  put(
    'docs/changes/a.md',
    '---\nfeatures: purchase-order\nwhat: Test\n---\n\n- purchase-order add: A rule.\n',
  );
  commit('docs: note without a source');
  assert.match(run('check', '--base', base, '--block').out, /give "adr:/);
});

test('release: Rev, rules, old rules, common rules, decisions; newer notes wait; twice is safe', () => {
  put(
    'docs/decisions/ADR-900-test.md',
    "---\nid: ADR-900\ntopic: 'Purchase'\nsubject: 'Test'\nrev: R0\nstatus: Proposed\ndecided: 04-01-2027\nreplaces:\npartly_replaces: ADR-320\nreplaced_by:\npartly_replaced_by:\nchecked: ''\n---\n\n## ADR-900: Test\n",
  );
  execFileSync(process.execPath, ['scripts/decisions.mjs'], { cwd: repo });
  put(
    'docs/changes/a.md',
    '---\nfeatures: purchase-order, common\nadr: ADR-900\nwhat: A PO above Rs 5 lakh needs a second approval\n---\n\n- purchase-order add: A PO above Rs 5 lakh needs a second approval.\n- purchase-order change 6: The PO date can be any date.\n- purchase-order remove 7: Not needed.\n- common add ACC: A test rule.\n- common change ACC-5: L7 reads everything.\n',
  );
  appendFileSync(join(repo, 'apps/web/src/modules/plans/x.ts'), '// x\n');
  const to = commit('feat(plan): forgotten note | with a bar');
  const ok = run('check', '--base', base);
  assert.doesNotMatch(ok.out, /purchase-order/);
  assert.match(ok.out, /"plan" changed/);

  put(
    'docs/changes/late.md',
    '---\nfeatures: invoice\nwhat: Pushed after the version was locked\n---\n',
  );
  commit('feat(invoice): later work');
  const po = revOf('purchase-order');
  const plan = revOf('plan');
  const args = ['release', '--from', base, '--to', to, '--version', to.slice(0, 8), '--live', LIVE];
  const r = run(...args);
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /correct by hand/);

  const t = read('docs/features/purchase-order.md');
  assert.equal(revOf('purchase-order'), po + 1);
  assert.match(t, new RegExp(`${LIVE}, version ${to.slice(0, 8)}`));
  assert.match(t, /\| *6 *\| The PO date can be any date\. *\| ADR-900/);
  assert.doesNotMatch(t.split('## 3.')[0], /^\| *7 *\|/m);
  assert.match(
    t.split('## 4.')[1],
    /The PO date cannot be before the date of its PR\. *\| Rule 6 *\| 05-01-2027, ADR-900/,
  );
  assert.match(t.split('## 3.')[0], /needs a second approval/);
  assert.equal(revOf('plan'), plan + 1);
  assert.match(
    read('docs/features/plan.md'),
    /No change note was written\. Commits: feat\(plan\): forgotten note \/ with a bar/,
  );
  assert.match(
    read('docs/features/README.md'),
    new RegExp(`purchase-order\\.md\` *\\| R${po + 1} `),
  );
  const d = read('docs/DECISIONS.md');
  assert.match(d, /## Access rights \(Rev R1, 05-01-2027\)/);
  assert.match(d, /\*\*ACC-5\*\* L7 reads everything\. \[ADR-900\]/);
  assert.match(d, /A test rule\. \[ADR-900\]/);
  const adr = (id) =>
    read(
      `docs/decisions/${readdirSync(join(repo, 'docs/decisions')).find((f) => f.startsWith(id))}`,
    );
  assert.match(adr('ADR-900'), /status: Latest/);
  assert.match(adr('ADR-320'), /partly_replaced_by: .*ADR-900/);
  assert.match(adr('ADR-320'), /status: Partly replaced/);
  assert.ok(!existsSync(join(repo, 'docs/changes/a.md')));
  assert.ok(existsSync(join(repo, 'docs/changes/late.md')), 'a note pushed after the lock waits');
  assert.equal(revOf('invoice'), 0);
  const dc = spawnSync(process.execPath, ['scripts/decisions.mjs', '--check'], {
    cwd: repo,
    encoding: 'utf8',
  });
  assert.equal(dc.status, 0, dc.stdout + dc.stderr);
  assert.equal(
    spawnSync(
      process.execPath,
      [
        'node_modules/prettier/bin/prettier.cjs',
        '--check',
        'docs/features/*.md',
        'docs/DECISIONS.md',
        'docs/decisions/*.md',
      ],
      { cwd: repo },
    ).status,
    0,
  );

  commit('docs: revs');
  const before2 = git('rev-parse', 'HEAD^{tree}');
  assert.equal(run(...args).code, 0);
  git('add', '-A', '--', 'docs');
  assert.equal(git('write-tree'), before2, 'the second run changes nothing');
});

test('every document file takes a Rev', () => {
  const map = JSON.parse(read('docs/features/map.json'));
  for (const [f, paths] of Object.entries(map)) {
    const p = paths[0].endsWith('/') ? `${paths[0]}zz.ts` : paths[0];
    if (p.endsWith('zz.ts') || existsSync(join(repo, p))) appendFileSync(join(repo, p), '// y\n');
    assert.ok(existsSync(join(repo, 'docs/features', `${f}.md`)), f);
  }
  const from = git('rev-parse', 'HEAD');
  const revs = Object.fromEntries(Object.keys(map).map((f) => [f, revOf(f)]));
  const to = commit('chore: touch all');
  const r = run('release', '--from', from, '--to', to, '--version', to.slice(0, 8), '--live', LIVE);
  assert.equal(r.code, 0, r.out);
  for (const f of Object.keys(map)) assert.equal(revOf(f), revs[f] + 1, f);
});

test('a new code folder without a rules file is named', () => {
  const from = git('rev-parse', 'HEAD');
  mkdirSync(join(repo, 'apps/api/src/modules/gate-pass'));
  put('apps/api/src/modules/gate-pass/service.ts', 'export const x = 1;\n');
  commit('feat: gate pass');
  const r = run('check', '--base', from, '--block');
  assert.equal(r.code, 1);
  assert.match(r.out, /modules\/gate-pass\/ belongs to no rules file/);
  const m = JSON.parse(read('docs/features/map.json'));
  m['item-master'].push('apps/api/src/modules/gate-pass/');
  put('docs/features/map.json', `${JSON.stringify(m, null, 2)}\n`);
  commit('docs: map');
  assert.doesNotMatch(run('check', '--base', from).out, /belongs to no rules file/);
});

test('the number of a removed rule is not used again', () => {
  const p = 'docs/features/invoice.md';
  const top = Math.max(
    ...read(p)
      .match(/^\| *\d+ *\|/gm)
      .map((x) => Number(/\d+/.exec(x)[0])),
  );
  const go = (name, line, version) => {
    put(
      `docs/changes/${name}.md`,
      `---\nfeatures: invoice\nowner: 04-01-2027\nwhat: Test\n---\n\n- invoice ${line}\n`,
    );
    const from = git('rev-parse', 'HEAD');
    const to = commit(`docs: ${name}`);
    const r = run('release', '--from', from, '--to', to, '--version', version, '--live', LIVE);
    assert.equal(r.code, 0, r.out);
    commit(`docs: rev ${name}`);
  };
  go('x', `remove ${top}: Not needed.`, 'aaaaaaa1');
  go('y', 'add: A later rule.', 'aaaaaaa2');
  assert.match(read(p), new RegExp(`^\\| *${top + 1} *\\| A later rule`, 'm'));
});
