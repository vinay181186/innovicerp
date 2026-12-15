#!/usr/bin/env node
// Tests for hooks/work-savepoint.mjs — sandbox git repos under the OS temp folder.
// Run: node .claude/agent-loop/tests/savepoint.test.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../hooks/work-savepoint.mjs');
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'savepoint-test-')).replace(/\\/g, '/');
const ROOT = `${box}/ws`;
const ORIGIN = `${box}/origin.git`;
const STATE = `${box}/state`;
const env = {
  ...process.env,
  SAVEPOINT_ROOT: ROOT,
  SAVEPOINT_STATE: STATE,
  SAVEPOINT_LOG: `${box}/log.tsv`,
  SAVEPOINT_SYNC: '1',
  SAVEPOINT_PUSH_EVERY_MIN: '0',
  GIT_AUTHOR_NAME: 't',
  GIT_AUTHOR_EMAIL: 't@t',
  GIT_COMMITTER_NAME: 't',
  GIT_COMMITTER_EMAIL: 't@t',
};
const git = (cwd, ...a) => execFileSync('git', a, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const hook = (mode, input) =>
  execFileSync(process.execPath, [HOOK, mode], { env, input: JSON.stringify(input), encoding: 'utf8' });
let fails = 0;
const ok = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${cond ? '' : '  ' + extra}`);
  if (!cond) fails++;
};
const remoteHas = (branch) => {
  try {
    return git(ORIGIN, 'rev-parse', '--verify', `refs/heads/${branch}`);
  } catch {
    return '';
  }
};
const treeFiles = (sha) => git(ORIGIN, 'ls-tree', '-r', '--name-only', sha).split('\n');

// --- sandbox: origin, main clone "innovicerp", worktrees
fs.mkdirSync(ROOT, { recursive: true });
git(box, 'init', '-q', '--bare', ORIGIN);
git(ROOT, 'clone', '-q', ORIGIN, 'innovicerp');
const MAIN = `${ROOT}/innovicerp`;
fs.writeFileSync(`${MAIN}/.gitignore`, 'node_modules/\n.env\n.env.*\n');
fs.writeFileSync(`${MAIN}/a.txt`, 'one\n');
git(MAIN, 'add', '.');
git(MAIN, 'commit', '-q', '-m', 'init');
git(MAIN, 'branch', '-M', 'test');
git(MAIN, 'push', '-q', 'origin', 'test');
git(MAIN, 'worktree', 'add', '-q', '-b', 'feat/x', `${ROOT}/wt-x`, 'test');
git(MAIN, 'worktree', 'add', '-q', '-b', 'layout-fix', `${ROOT}/wt-layout`, 'test');
git(MAIN, 'worktree', 'add', '-q', '-b', 'feat/y', `${ROOT}/wt-y`, 'test');
const WX = `${ROOT}/wt-x`;

// 1. edit + track + stop → wip/wt-x on origin, branch/index untouched
const headBefore = git(WX, 'rev-parse', 'HEAD');
fs.writeFileSync(`${WX}/a.txt`, 'two\n');
fs.writeFileSync(`${WX}/new.txt`, 'new\n');
fs.writeFileSync(`${WX}/.env.local`, 'SECRET=1\n');
fs.writeFileSync(`${WX}/app.secret.json`, '{}');
fs.writeFileSync(`${WX}/big.bin`, Buffer.alloc(6 * 1024 * 1024));
const statusBefore = git(WX, 'status', '--porcelain');
hook('track', { session_id: 'S1', tool_name: 'Edit', tool_input: { file_path: `${WX}/a.txt` }, cwd: box });
const out1 = hook('stop', { session_id: 'S1', cwd: box });
const wip = remoteHas('wip/wt-x');
ok('1 save-point pushed to origin wip/wt-x', !!wip);
const files = wip ? treeFiles(wip) : [];
ok('1 edited + new file saved', files.includes('a.txt') && files.includes('new.txt'));
ok('1 .env.local NOT saved', !files.includes('.env.local'));
ok('1 *secret* file NOT saved', !files.includes('app.secret.json'));
ok('1 6 MB file NOT saved', !files.includes('big.bin'));
ok('1 branch HEAD unchanged', git(WX, 'rev-parse', 'HEAD') === headBefore);
ok('1 index/working state unchanged', git(WX, 'status', '--porcelain') === statusBefore);
ok('1 owner warned about secret + big file', /secret file/.test(out1) && /over 5 MB/.test(out1), out1);
ok('1 branch feat/x not pushed', !remoteHas('feat/x'));

// 2. no change → no new save-point, no repeat warning
const out2 = hook('stop', { session_id: 'S1', cwd: box });
ok('2 no change → same save-point', remoteHas('wip/wt-x') === wip);
ok('2 no repeat warning', out2.trim() === '', out2);

// 3. more work → new save-point is a fast-forward of the old one
fs.writeFileSync(`${WX}/a.txt`, 'three\n');
hook('stop', { session_id: 'S1', cwd: box });
const wip3 = remoteHas('wip/wt-x');
ok('3 new save-point pushed', wip3 && wip3 !== wip);
ok('3 old save-point is an ancestor (no force push)', (() => {
  try { git(ORIGIN, 'merge-base', '--is-ancestor', wip, wip3); return true; } catch { return false; }
})());

// 4. protected: wt-layout (folder) — nothing pushed
fs.writeFileSync(`${ROOT}/wt-layout/a.txt`, 'changed\n');
hook('track', { session_id: 'S2', tool_name: 'Write', tool_input: { file_path: `${ROOT}/wt-layout/a.txt` }, cwd: box });
hook('stop', { session_id: 'S2', cwd: box });
ok('4 wt-layout never saved', !remoteHas('wip/wt-layout'));

// 5. protected: worktree on branch test
git(MAIN, 'worktree', 'add', '-q', '--detach', `${ROOT}/wt-t`, 'test');
git(`${ROOT}/wt-t`, 'checkout', '-q', '-B', 'tmp-x');
git(`${ROOT}/wt-t`, 'checkout', '-q', '--detach');
fs.writeFileSync(`${ROOT}/wt-t/a.txt`, 'changed\n');
hook('track', { session_id: 'S2', tool_name: 'Write', tool_input: { file_path: `${ROOT}/wt-t/a.txt` }, cwd: box });
hook('stop', { session_id: 'S2', cwd: box });
ok('5 detached HEAD never saved', !remoteHas('wip/wt-t'));

// 6. another session's live claim on wt-y → not saved, warned once
fs.mkdirSync(`${ROOT}/.ai-coord/active`, { recursive: true });
fs.writeFileSync(`${ROOT}/.ai-coord/active/aaaaaaaa-1111-2222-3333-444444444444.json`, JSON.stringify({ sid: 'aaaaaaaa-1111-2222-3333-444444444444', worktree: `${ROOT}/wt-y` }));
fs.writeFileSync(`${ROOT}/wt-y/a.txt`, 'mine\n');
hook('track', { session_id: 'S3', tool_name: 'Edit', tool_input: { file_path: `${ROOT}/wt-y/a.txt` }, cwd: box });
const out6 = hook('stop', { session_id: 'S3', cwd: box });
ok('6 claimed by other → not saved', !remoteHas('wip/wt-y'));
ok('6 owner warned', /another terminal/.test(out6), out6);
// the claimer itself does save
hook('track', { session_id: 'aaaaaaaa-1111-2222-3333-444444444444', tool_name: 'Edit', tool_input: { file_path: `${ROOT}/wt-y/a.txt` }, cwd: box });
hook('stop', { session_id: 'aaaaaaaa-1111-2222-3333-444444444444', cwd: box });
ok('6 claimer saves', !!remoteHas('wip/wt-y'));

// 6b. claim with a non-uuid id (scratchpad number) on wt-x → still saved
fs.writeFileSync(`${ROOT}/.ai-coord/active/568659274198.json`, JSON.stringify({ sid: '568659274198', worktree: WX, lastActivity: new Date().toISOString() }));
fs.writeFileSync(`${WX}/a.txt`, 'three-b\n');
hook('stop', { session_id: 'S1', cwd: box });
ok('6b non-uuid claim does not block saving', remoteHas('wip/wt-x') !== wip3);
fs.rmSync(`${ROOT}/.ai-coord/active/568659274198.json`);
const wip6b = remoteHas('wip/wt-x');

// 7. stale claim (> 24 h) is ignored
fs.rmSync(`${ROOT}/.ai-coord/active/aaaaaaaa-1111-2222-3333-444444444444.json`);
fs.writeFileSync(`${ROOT}/.ai-coord/active/OLD.json`, JSON.stringify({ sid: 'bbbbbbbb-1111-2222-3333-444444444444', worktree: WX }));
const old = (Date.now() - 48 * 3600e3) / 1000;
fs.utimesSync(`${ROOT}/.ai-coord/active/OLD.json`, old, old);
fs.writeFileSync(`${WX}/a.txt`, 'four\n');
hook('stop', { session_id: 'S1', cwd: box });
ok('7 stale claim ignored → saved', remoteHas('wip/wt-x') !== wip6b);

// 8. remote moved (another PC pushed wip/wt-x) → joined, pushed without force
const wip7 = remoteHas('wip/wt-x');
const tree = git(ORIGIN, 'rev-parse', `${wip7}^{tree}`);
const foreign = git(ORIGIN, 'commit-tree', tree, '-p', wip7, '-m', 'other pc');
git(ORIGIN, 'update-ref', 'refs/heads/wip/wt-x', foreign);
fs.writeFileSync(`${WX}/a.txt`, 'five\n');
hook('stop', { session_id: 'S1', cwd: box });
const wip8 = remoteHas('wip/wt-x');
ok('8 diverged remote joined + pushed', wip8 !== foreign && (() => {
  try { git(ORIGIN, 'merge-base', '--is-ancestor', foreign, wip8); return true; } catch { return false; }
})());

// 9. offline → kept locally, warned, pushed later
git(WX, 'remote', 'set-url', 'origin', `${box}/missing.git`);
fs.writeFileSync(`${WX}/a.txt`, 'six\n');
hook('stop', { session_id: 'S1', cwd: box });
const out9 = hook('stop', { session_id: 'S1', cwd: box });
const localRef = git(WX, 'rev-parse', 'refs/savepoints/wt-x');
ok('9 offline: save-point kept on this PC', localRef !== wip8);
ok('9 offline: owner told "not on GitHub yet"', /not on GitHub yet/.test(out9), out9);
git(WX, 'remote', 'set-url', 'origin', ORIGIN);
hook('end', { session_id: 'S1', cwd: box });
ok('9 back online: pushed at session end', remoteHas('wip/wt-x') === git(WX, 'rev-parse', 'refs/savepoints/wt-x'));

// 10. file outside ROOT / garbage input never crashes
let crashed = false;
try {
  hook('track', { session_id: 'S1', tool_name: 'Edit', tool_input: { file_path: 'C:/elsewhere/x.ts' } });
  execFileSync(process.execPath, [HOOK, 'stop'], { env, input: 'not json' });
} catch {
  crashed = true;
}
ok('10 bad input → exit 0', !crashed);

// 12. background mode (real hook behaviour): stop returns at once, warning shows next turn
{
  const e2 = { ...env, SAVEPOINT_SYNC: '0' };
  const run = (mode, input) => execFileSync(process.execPath, [HOOK, mode], { env: e2, input: JSON.stringify(input), encoding: 'utf8' });
  fs.writeFileSync(`${WX}/server.pem`, 'X=1\n');
  fs.writeFileSync(`${WX}/a.txt`, 'seven\n');
  const t0 = Date.now();
  const first = run('stop', { session_id: 'S1', cwd: box });
  const took = Date.now() - t0;
  ok('12 stop returns fast (< 1.5 s)', took < 1500, `${took} ms`);
  let next = '';
  for (let i = 0; i < 40 && !next; i++) {
    execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},250)']);
    const st = JSON.parse(fs.readFileSync(`${STATE}/savepoint-S1.json`, 'utf8'));
    if ((st.pendingNotes || []).length) next = run('stop', { session_id: 'S1', cwd: box });
  }
  ok('12 warning shown on the next turn', /server\.pem/.test(next) && !/server\.pem/.test(first), next);
}

// 13. shell edits are tracked (Bash command naming the worktree, and cwd)
{
  git(MAIN, 'worktree', 'add', '-q', '-b', 'feat/z', `${ROOT}/wt-z`, 'test');
  fs.writeFileSync(`${ROOT}/wt-z/a.txt`, 'by sed\n');
  hook('track', { session_id: 'S5', tool_name: 'Bash', tool_input: { command: `sed -i s/a/b/ "${ROOT.replace(/\//g, '\\')}\\wt-z\\a.txt"` }, cwd: box });
  hook('stop', { session_id: 'S5', cwd: box });
  ok('13 Bash edit (Windows path in command) saved', !!remoteHas('wip/wt-z'));
  git(MAIN, 'worktree', 'add', '-q', '-b', 'feat/w', `${ROOT}/wt-w`, 'test');
  fs.writeFileSync(`${ROOT}/wt-w/a.txt`, 'by powershell\n');
  hook('track', { session_id: 'S6', tool_name: 'PowerShell', tool_input: { command: 'Set-Content a.txt x' }, cwd: `${ROOT}/wt-w` });
  hook('stop', { session_id: 'S6', cwd: `${ROOT}/wt-w` });
  ok('13 PowerShell edit in cwd worktree saved', !!remoteHas('wip/wt-w'));
}

// 14. a folder NAMED secrets is not a secret file; one rule on the file name
{
  fs.mkdirSync(`${ROOT}/wt-z/apps/secrets-vault`, { recursive: true });
  fs.writeFileSync(`${ROOT}/wt-z/apps/secrets-vault/service.ts`, 'export {}\n');
  fs.writeFileSync(`${ROOT}/wt-z/pgpass.conf`, 'x\n');
  const o = hook('stop', { session_id: 'S5', cwd: box });
  const files = treeFiles(remoteHas('wip/wt-z'));
  ok('14 file inside a "secrets-vault" folder saved', files.includes('apps/secrets-vault/service.ts'));
  ok('14 not reported as secret', !/secrets-vault/.test(o), o);
  ok('14 pgpass file left out + reported', !files.includes('pgpass.conf') && /pgpass\.conf/.test(o), o);
}

// 15. session end waits for a held lock instead of skipping the final push
{
  fs.writeFileSync(`${ROOT}/wt-z/a.txt`, 'last words\n');
  const lock = `${STATE}/savepoint-S5.json.lock`;
  fs.writeFileSync(lock, 'held');
  const before = remoteHas('wip/wt-z');
  const { spawn } = await import('node:child_process');
  spawn(process.execPath, ['-e', `setTimeout(()=>require('fs').rmSync(${JSON.stringify(lock)},{force:true}),1500)`], { detached: true, stdio: 'ignore' }).unref();
  hook('end', { session_id: 'S5', cwd: box });
  ok('15 session-end save happened after the lock was released', remoteHas('wip/wt-z') !== before);
  fs.writeFileSync(lock, 'held');
  fs.writeFileSync(`${ROOT}/wt-z/a.txt`, 'mid turn\n');
  const b2 = remoteHas('wip/wt-z');
  hook('stop', { session_id: 'S5', cwd: box });
  ok('15 normal turn with lock held gives up (caught up later)', remoteHas('wip/wt-z') === b2);
  fs.rmSync(lock, { force: true });
}

// 11. real branches on origin untouched: only test + wip/*
const heads = git(ORIGIN, 'for-each-ref', '--format=%(refname)', 'refs/heads').split('\n');
ok('11 origin holds only test + wip/* branches', heads.every((h) => h === 'refs/heads/test' || h.startsWith('refs/heads/wip/')), heads.join(' '));

try {
  if (!process.env.KEEP) fs.rmSync(box, { recursive: true, force: true }); else console.log(box);
} catch {}
console.log(fails ? `\n${fails} FAILED` : '\nALL PASS');
process.exit(fails ? 1 : 0);
