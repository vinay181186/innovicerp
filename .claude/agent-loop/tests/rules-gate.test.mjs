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
const env = { ...process.env, RULES_GATE_STATE: `${dir}/state`, RULES_GATE_LOG: `${dir}/log.tsv`, RULES_GATE_MODE_FILE: `${dir}/mode` };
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
  call('read', { tool_name: 'Bash', tool_input: { command: 'grep x docs/features/plan.md; head -3 docs/features/plan.md; cat docs/features/plan.md | head' } });
  assert.equal(edit(PLAN).permissionDecision, 'deny', 'a part is not the file');
  call('read', { tool_name: 'Bash', cwd: '/', tool_input: { command: `cd ${dir} && cat docs/features/plan.md` } });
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
  assert.match(edit(PLAN).additionalContext, /Rules gate/, 'no switch file = warn');
  mode('off');
  assert.equal(edit(PLAN), null);
  mode('block');
  assert.equal(edit(`${dir}/docs/x.md`), null);
  assert.equal(edit('C:/somewhere/else.ts'), null);
  assert.equal(call('edit', 'not json'), null);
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
