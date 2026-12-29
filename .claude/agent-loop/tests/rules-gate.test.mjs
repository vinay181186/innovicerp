// node --test .claude/agent-loop/tests/rules-gate.test.mjs
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const hook = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'rules-gate.mjs');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-')).replace(/\\/g, '/');
const mk = (p, t) => { fs.mkdirSync(path.dirname(`${dir}/${p}`), { recursive: true }); fs.writeFileSync(`${dir}/${p}`, t); };
mk('.git', 'x'); mk('docs/DECISIONS.md', 'common'); mk('docs/features/plan.md', 'plan rules'); mk('docs/features/job-card.md', 'jc rules');
mk('docs/features/map.json', JSON.stringify({ plan: ['apps/api/src/modules/plans/'], 'job-card': ['apps/api/src/modules/job-cards/'] }));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const env = { ...process.env, RULES_GATE_STATE: `${dir}/state`, RULES_GATE_LOG: `${dir}/log.tsv`, RULES_READ_LOG: `${dir}/reads.tsv`, CODE_MAP_LOG: `${dir}/maps.tsv`, RULES_GATE_MODE_FILE: `${dir}/mode` };
const call = (kind, o) => {
  const r = spawnSync(process.execPath, [hook, kind], { input: typeof o === 'string' ? o : JSON.stringify({ session_id: 's1', cwd: dir, ...o }), encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
};
const mode = (m) => fs.writeFileSync(`${dir}/mode`, m);
const edit = (f, o = {}) => call('edit', { tool_name: 'Edit', tool_input: { file_path: f }, ...o });
const readFile = (f, extra = {}, o = {}) => call('read', { tool_name: 'Read', tool_input: { file_path: f, ...extra }, ...o });
const PLAN = `${dir}/apps/api/src/modules/plans/service.ts`;

test('blocks until both files were read in full, then allows', () => {
  mode('block');
  assert.equal(edit(PLAN).permissionDecision, 'deny');
  readFile(`${dir}/docs/DECISIONS.md`);
  readFile(`${dir}/docs/features/plan.md`, { offset: 5 });
  assert.match(edit(PLAN).permissionDecisionReason, /plan\.md/);
  assert.doesNotMatch(edit(PLAN).permissionDecisionReason, /DECISIONS/);
  readFile(`${dir}/docs/features/plan.md`);
  assert.equal(edit(PLAN), null);
  assert.equal(edit(PLAN.replace(/\//g, '\\')), null, 'Windows path');
});
test('another document, another agent, a changed rule file and a compaction each need reading again', () => {
  assert.match(edit(`${dir}/apps/api/src/modules/job-cards/x.ts`).permissionDecisionReason, /job-card\.md/);
  assert.equal(edit(PLAN, { agent_id: 'a1' }).permissionDecision, 'deny');
  fs.writeFileSync(`${dir}/docs/features/plan.md`, 'plan rules, new Rev');
  assert.equal(edit(PLAN).permissionDecision, 'deny');
  call('edit', { tool_name: 'Bash', tool_input: { command: 'grep x docs/features/plan.md; head -3 docs/features/plan.md; cat docs/features/plan.md | head' } });
  assert.equal(edit(PLAN).permissionDecision, 'deny', 'a part is not the file');
  call('edit', { tool_name: 'Bash', cwd: '/', tool_input: { command: `cd ${dir} && cat docs/features/plan.md` } });
  assert.equal(edit(PLAN), null);
  call('reset', { source: 'compact' });
  assert.equal(edit(PLAN).permissionDecision, 'deny');
});
test('warn mode only tells, off is silent, other files and errors are free', () => {
  mode('warn');
  const w = edit(PLAN);
  assert.equal(w.permissionDecision, undefined);
  assert.match(w.additionalContext, /Rules gate/);
  fs.rmSync(`${dir}/mode`);
  assert.equal(edit(PLAN).permissionDecision, 'deny', 'no switch file = block');
  mode('off');
  assert.equal(edit(PLAN), null);
  mode('block');
  assert.equal(edit(`${dir}/docs/x.md`), null);
  assert.equal(edit('C:/somewhere/else.ts'), null);
  assert.equal(call('edit', 'not json'), null);
});
test('a typed command that changes code is refused, one that only reads, tests or releases is free', () => {
  mode('block');
  const F = 'apps/api/src/modules/plans/service.ts';
  const run = (command, tool_name = 'Bash', cwd = dir) => call('edit', { session_id: 'sh', cwd, tool_name, tool_input: { command } });
  mk('tmp/keep.txt', ''); mk('p.patch', `--- a/${F}\n+++ b/${F}\n`);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-out-')).replace(/\\/g, '/');
  fs.writeFileSync(`${out}/fix.py`, `p = '${dir}/${F}'\ns = open(p).read()\nopen(p, 'w').write(s)\n`);
  const refused = [
    `sed -i 's/a/b/' ${F}`, `sed -i.bak -e 's/a/b/' "${dir}/${F}"`, `perl -pi -e 's/a/b/' ${F}`,
    `echo x > ${F}`, `echo x >>${F}`, `cat a.txt | tee ${F}`, `cp a.ts ${F}`, `mv ${F} old.ts`, `rm -rf apps/api/src/modules/plans`,
    `cd ${dir}/apps/api && sed -i s/a/b/ src/modules/plans/service.ts`, `F=${F}; sed -i s/a/b/ $F`, `for f in ${F}; do sed -i s/a/b/ "$f"; done`,
    `grep -rl a apps/api/src/modules/plans | xargs sed -i s/a/b/`, `find apps/api/src/modules/plans -name '*.ts' -exec sed -i s/a/b/ {} +`,
    `cat > ${F} <<'EOF'\nx\nEOF`, 'git apply p.patch',
    `node -e "require('fs').writeFileSync('${F}','x')"`, `python - <<'EOF'\nimport pathlib\npathlib.Path('${F}').write_text('x')\nEOF`, `python ${out}/fix.py`,
  ];
  for (const c of refused) assert.match(run(c)?.permissionDecisionReason || 'ALLOWED', /plan\.md/, c);
  for (const c of [`Set-Content -Path ${F} -Value x`, `(Get-Content ${F}) -replace 'a','b' | Set-Content ${F}`, `'x' | Out-File ${F.replace(/\//g, '\\')}`, `$p = "${F}"; Remove-Item $p`, `[IO.File]::WriteAllText("${F}", "x")`])
    assert.match(run(c, 'PowerShell')?.permissionDecisionReason || 'ALLOWED', /plan\.md/, c);
  const free = [
    `cat ${F}`, `grep -n "a > b" ${F}`, `sed -n 1,20p ${F}`, `git diff -- ${F} > ${out}/d.txt`, `grep x ${F} 2>/dev/null`, `node x.mjs ${F} 2>&1 | tail -5`,
    `git add ${F} && git commit -m "fix: sed -i > ${F}"`, `git commit -m "$(cat <<'EOF'\nrm ${F}\necho x > ${F}\nEOF\n)"`, 'git merge origin/test', `git checkout -- ${F}`, 'git apply --check p.patch',
    `cp ${F} ${out}/copy.ts`, `pnpm exec prettier --write ${F}`, 'pnpm --filter web test > out.txt', 'rm -rf apps/web/dist',
    `cat ${F}; echo x > "$TEMP/q.sql"`, `(cd apps/api && ls); rm out.txt`, `cd apps/web && sed -i s/a/b/ ${out}/a.txt`, `S=$(mktemp -d); cp ${F} $S/x.ts`, 'node C:/Innovic_projects/innovic-erp/.ai-coord/ai-coord.mjs list',
    `python - <<'EOF'\nopen('README.md','w').write('see ${F} for more')\nEOF`,
    `node -e "console.log(require('fs').readFileSync('${F}','utf8'))"`, `node -e "const t=require('fs').readFileSync('${F}');require('fs').writeFileSync('out.txt',t)"`,
    `python -c "print(open('${F}', 'r').read())"`, 'sh "C:/Innovic_projects/innovic-erp/release/release-prod.sh"', 'sh C:/Innovic_projects/innovic-erp/release/deploy-test.sh --push',
  ];
  for (const c of free) assert.equal(run(c), null, c);
  readFile(`${dir}/docs/DECISIONS.md`, {}, { session_id: 'sh' }); readFile(`${dir}/docs/features/plan.md`, {}, { session_id: 'sh' });
  for (const c of refused) assert.equal(run(c), null, `after reading: ${c}`);
  assert.match(run(`sed -i s/a/b/ ${F} apps/api/src/modules/job-cards/x.ts`).permissionDecisionReason, /job-card\.md/, 'every document in the command');
  fs.rmSync(out, { recursive: true, force: true });
});
test('a folder with older rules than test is told to merge first', () => {
  const g = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { encoding: 'utf8' });
  fs.rmSync(`${dir}/.git`);
  spawnSync('git', ['init', '-q', dir]);
  g('add', 'docs'); g('commit', '-qm', 'v1'); g('update-ref', 'refs/remotes/origin/test', 'HEAD');
  mode('block');
  readFile(`${dir}/docs/DECISIONS.md`); readFile(`${dir}/docs/features/plan.md`);
  assert.equal(edit(PLAN), null);
  const v1 = g('rev-parse', 'HEAD').stdout.trim();
  fs.appendFileSync(`${dir}/docs/features/plan.md`, ' R1'); g('commit', '-qam', 'v2'); g('update-ref', 'refs/remotes/origin/test', 'HEAD'); g('reset', '-q', '--hard', v1);
  assert.match(edit(PLAN).permissionDecisionReason, /Merge origin\/test first/);
});
test('a folder without the rules files is named', () => {
  mk('old/.git', 'x'); mk('old/apps/api/src/modules/plans/service.ts', '');
  assert.match(edit(`${dir}/old/apps/api/src/modules/plans/service.ts`).permissionDecisionReason, /before the rules files/);
});

test('the code map is asked once per document; a broken map does not stop the work', () => {
  mk('m/.git', 'x');
  for (const f of ['docs/DECISIONS.md', 'docs/features/plan.md', 'docs/features/job-card.md', 'docs/features/map.json'])
    mk(`m/${f}`, fs.readFileSync(`${dir}/${f}`, 'utf8'));
  mk('m/scripts/code-map.mjs', '');
  mode('block');
  const o = { session_id: 'map' };
  const P = `${dir}/m/apps/api/src/modules/plans/service.ts`;
  const J = P.replace('plans', 'job-cards');
  for (const f of ['DECISIONS.md', 'features/plan.md', 'features/job-card.md']) readFile(`${dir}/m/docs/${f}`, {}, o);
  assert.match(edit(P, o).permissionDecisionReason, /ask the code map first.*Needed for: plan\./);
  const note = (at, root, f) => fs.writeFileSync(`${dir}/maps.tsv`, `${at}\t${root}\t${f}\tq\n`);
  note(new Date().toISOString(), `${dir}/other`, 'plan');
  assert.match(edit(P, o).permissionDecisionReason, /code map/, 'another folder');
  note('2020-01-01T00:00:00.000Z', `${dir}/m`, 'plan');
  assert.match(edit(P, o).permissionDecisionReason, /code map/, 'an old answer');
  note(new Date().toISOString(), `${dir}/m`, 'plan,invoice');
  assert.equal(edit(P, o), null);
  assert.match(edit(J, o).permissionDecisionReason, /Needed for: job-card/);
  call('edit', { ...o, tool_name: 'Bash', tool_input: { command: 'node scripts/code-map.mjs "job card"' } });
  assert.equal(edit(J, o), null, 'asked, no answer noted: the map is broken');
});
test('the reading record names the folder, the file and the version, once per version', () => {
  const lines = fs.readFileSync(`${dir}/reads.tsv`, 'utf8').trim().split('\n').map((l) => l.split('\t'));
  assert.ok(lines.some((l) => l[1] === dir && l[2] === 'features/plan.md' && l[3].length === 16));
  const keys = lines.filter((l) => l[4] === 'sh').map((l) => l.slice(1).join());
  assert.equal(new Set(keys).size, keys.length);
});
test('a rules file too long for one answer does not count as read by cat', () => {
  mode('block');
  mk('docs/features/plan.md', 'x'.repeat(30000));
  call('edit', { session_id: 'big', tool_name: 'Bash', tool_input: { command: 'cat docs/DECISIONS.md docs/features/plan.md' } });
  assert.match(edit(PLAN, { session_id: 'big' }).permissionDecisionReason, /plan\.md/);
});
test('a broken gate refuses ERP code, leaves other files free, and the self-test tells', () => {
  const b = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-broken-'));
  const go = (kind, tool_input) => spawnSync(process.execPath, [path.join(b, 'rules-gate.mjs'), kind], { input: JSON.stringify({ cwd: dir, tool_input }), encoding: 'utf8', env });
  fs.copyFileSync(hook, path.join(b, 'rules-gate.mjs'));
  fs.writeFileSync(path.join(b, 'rules-gate-core.mjs'), 'this is not code');
  assert.match(go('edit', { file_path: PLAN }).stdout, /deny.*has an error/);
  assert.match(go('edit', { command: 'sed -i s/a/b/ apps/api/x.ts' }).stdout, /deny/);
  assert.equal(go('edit', { file_path: `${dir}/docs/x.md` }).stdout, '');
  assert.equal(go('edit', { command: 'git status' }).stdout, '');
  assert.notEqual(go('selftest').status, 0);
  mode('off');
  assert.equal(go('edit', { file_path: PLAN }).stdout, '');
  mode('block');
  assert.equal(spawnSync(process.execPath, [hook, 'selftest'], { env }).status, 0);
  fs.rmSync(b, { recursive: true, force: true });
});
