// Test for tools/folder-report.mjs — builds a throw-away workspace under os.tmpdir() and runs the script against it.
// node .claude/agent-loop/tests/folder-report.test.mjs      (exit 1 on any FAIL)
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SCRIPT = fileURLToPath(new URL('../tools/folder-report.mjs', import.meta.url));
const SB = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-report-test-'));
const ROOT = path.join(SB, 'ws');
const ORIGIN = path.join(SB, 'origin.git');
const OUT = path.join(SB, 'out');
const DAY = 86400000;
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_TERMINAL_PROMPT: '0' };
let pass = 0, fail = 0;
const check = (name, ok, extra = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !extra ? '' : '   <-- ' + extra}`); };

function git(cwd, args, env = {}) {
  return execFileSync('git', ['-C', cwd, ...args], { env: { ...GIT_ENV, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
const W = (name) => path.join(ROOT, name);
function write(p, s) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); }
function ageTree(dir, days) {
  const t = new Date(Date.now() - days * DAY);
  const rec = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) rec(f);
      fs.utimesSync(f, t, t);
    }
  };
  rec(dir); fs.utimesSync(dir, t, t);
}
function oldCommit(wt, file, days) {
  write(path.join(wt, file), `old ${file}\n`);
  const d = new Date(Date.now() - days * DAY).toISOString();
  git(wt, ['add', file]);
  git(wt, ['commit', '-q', '-m', `old ${file}`], { GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d });
}
function run(extra) {
  const t = Date.now();
  const r = spawnSync('node', [SCRIPT, '--root', ROOT, '--out', OUT, ...extra], { encoding: 'utf8' });
  return { ...r, ms: Date.now() - t };
}
function snapshot() {
  const s = {};
  s.worktrees = git(W('wt-layout'), ['worktree', 'list', '--porcelain']);
  s.tags = git(W('innovicerp'), ['tag', '-l']);
  s.branches = git(W('innovicerp'), ['branch', '-a']);
  s.origin = git(ORIGIN, ['for-each-ref']);
  s.dirs = fs.readdirSync(ROOT).sort().join(',');
  for (const d of fs.readdirSync(ROOT)) {
    const p = W(d);
    if (!fs.existsSync(path.join(p, '.git'))) continue;
    s['st:' + d] = git(p, ['status', '--porcelain', '-uall']) + '|' + git(p, ['rev-parse', 'HEAD']);
  }
  return JSON.stringify(s);
}

// ---------- build sandbox ----------
fs.mkdirSync(ROOT, { recursive: true });
execFileSync('git', ['init', '-q', '--bare', ORIGIN], { env: GIT_ENV });
const seed = path.join(SB, 'seed');
execFileSync('git', ['init', '-q', '-b', 'main', seed], { env: GIT_ENV });
write(path.join(seed, 'README.md'), 'seed\n');
write(path.join(seed, 'src/a.txt'), 'a\n');
write(path.join(seed, '.gitignore'), 'notes/\nnode_modules/\n');
const d60 = new Date(Date.now() - 60 * DAY).toISOString();
git(seed, ['add', '-A']);
git(seed, ['commit', '-q', '-m', 'seed'], { GIT_AUTHOR_DATE: d60, GIT_COMMITTER_DATE: d60 });
git(seed, ['branch', 'test']);
git(seed, ['remote', 'add', 'origin', ORIGIN]);
git(seed, ['push', '-q', 'origin', 'main', 'test']);
execFileSync('git', ['clone', '-q', ORIGIN, W('innovicerp')], { env: GIT_ENV });
const M = W('innovicerp');
git(M, ['config', 'user.name', 't']); git(M, ['config', 'user.email', 't@t']);
git(M, ['checkout', '-q', 'main']);
git(M, ['worktree', 'add', '-q', W('wt-layout'), 'test']);
const add = (name, branch) => git(M, ['worktree', 'add', '-q', '-b', branch, W(name), 'origin/test']);

add('wt-clean', 'feat/clean');                     // merged + clean, fresh
add('wt-unsaved', 'feat/unsaved');                 // fresh, uncommitted
write(path.join(W('wt-unsaved'), 'src/new.txt'), 'new\n');
add('wt-unpushed', 'feat/unpushed');               // fresh, 1 unpushed commit
write(path.join(W('wt-unpushed'), 'x.txt'), 'x\n'); git(W('wt-unpushed'), ['add', 'x.txt']); git(W('wt-unpushed'), ['commit', '-q', '-m', 'x']);
add('wt-idle40', 'feat/idle40');                   // 40 days idle, unpushed commit + uncommitted incl. secret + 6 MB
oldCommit(W('wt-idle40'), 'feature.txt', 40);
write(path.join(W('wt-idle40'), 'src/a.txt'), 'a modified\n');
write(path.join(W('wt-idle40'), 'src/wip.txt'), 'wip\n');
write(path.join(W('wt-idle40'), '.env.local'), 'SECRET_TOKEN=hunter2-do-not-leak\n');
write(path.join(W('wt-idle40'), 'apps/web/.env'), 'NESTED=hunter2-do-not-leak\n');
fs.writeFileSync(path.join(W('wt-idle40'), 'big.bin'), Buffer.alloc(6 * 1024 * 1024, 1));
add('wt-idle40c', 'feat/idle40c');                 // 40 days idle, unpushed commit + plain WIP + rebuildable ignored
oldCommit(W('wt-idle40c'), 'feature.txt', 40);
write(path.join(W('wt-idle40c'), 'src/a.txt'), 'a modified\n');
write(path.join(W('wt-idle40c'), 'src/wip.txt'), 'wip\n');
write(path.join(W('wt-idle40c'), 'node_modules/pkg/index.js'), 'x\n');
add('wt-idle40n', 'feat/idle40n');                 // 40 days idle, clean, but an ignored notes file (not rebuildable)
write(path.join(W('wt-idle40n'), 'notes/todo.md'), 'my notes\n');
add('wt-idle40s', 'feat/idle40s');                 // 40 days idle files, but a save-point made today
add('wt-idle40b', 'feat/idle40b');                 // 40 days idle, clean, merged
add('wt-claimed', 'feat/claimed');                 // 40 days idle but live claim
oldCommit(W('wt-claimed'), 'c.txt', 40);
add('wt-idle20', 'feat/idle20');                   // 20 days idle
oldCommit(W('wt-idle20'), 'i20.txt', 20);
add('wt-pushfail', 'feat/pushfail');               // 40 days idle, its tag push will fail
oldCommit(W('wt-pushfail'), 'pf.txt', 40);
git(M, ['worktree', 'add', '-q', '--detach', W('wt-detached'), 'origin/test']); // detached, 40 days
// one worktree pushes to a missing path (worktree-only config)
git(M, ['config', 'extensions.worktreeConfig', 'true']);
git(W('wt-pushfail'), ['config', '--worktree', 'remote.origin.pushurl', path.join(SB, 'missing-origin.git')]);
// stray non-git folder
write(path.join(ROOT, 'wt-stray', 'junk.txt'), 'x'.repeat(2048));
// live claim for wt-claimed + a stale claim for wt-idle40b (2 days old → ignored)
write(path.join(ROOT, '.ai-coord/active/x.json'), JSON.stringify({ sid: 'x', worktree: W('wt-claimed').replace(/\\/g, '/'), lastActivity: new Date().toISOString() }));
write(path.join(ROOT, '.ai-coord/active/old.json'), JSON.stringify({ sid: 'old', worktree: W('wt-idle40b'), lastActivity: new Date(Date.now() - 2 * DAY).toISOString() }));
const oldT = new Date(Date.now() - 2 * DAY); fs.utimesSync(path.join(ROOT, '.ai-coord/active/old.json'), oldT, oldT);
write(path.join(ROOT, '.ai-coord/active/rel.json.released'), JSON.stringify({ sid: 'r', worktree: W('wt-idle40'), lastActivity: new Date().toISOString() }));
// age the idle folders (files + dirs)
for (const n of ['wt-idle40', 'wt-idle40b', 'wt-idle40c', 'wt-idle40n', 'wt-idle40s', 'wt-claimed', 'wt-pushfail', 'wt-detached']) ageTree(W(n), 40);
{ // save-point made today in wt-idle40s (local ref only, as the hook's --local mode does)
  const tree = git(W('wt-idle40s'), ['rev-parse', 'HEAD^{tree}']);
  const sp = git(W('wt-idle40s'), ['commit-tree', tree, '-p', 'HEAD', '-m', 'WIP save-point']);
  git(W('wt-idle40s'), ['update-ref', 'refs/savepoints/wt-idle40s', sp]);
}
ageTree(W('wt-idle20'), 20);
git(M, ['fetch', '-q', 'origin']);

// ---------- case 1: report only ----------
const before = snapshot();
const r1 = run([]);
check('report-only exits 0', r1.status === 0, r1.stderr);
check('report-only changes nothing (worktrees, branches, tags, origin, status)', snapshot() === before);
const rep = fs.existsSync(path.join(OUT, 'folder-report.md')) ? fs.readFileSync(path.join(OUT, 'folder-report.md'), 'utf8') : '';
const section = (title) => { const i = rep.indexOf('## ' + title); if (i < 0) return ''; const j = rep.indexOf('\n## ', i + 3); return rep.slice(i, j < 0 ? undefined : j); };
check('report file written with title', /^# Folder report — \d\d-\d\d-\d{4} \d\d:\d\d (AM|PM)/.test(rep), rep.slice(0, 80));
check('wt-unsaved + wt-idle40 under ⚠ unsaved', section('⚠ unsaved').includes('wt-unsaved') && section('⚠ unsaved').includes('wt-idle40'));
check('wt-unpushed under ⚠ not pushed', section('⚠ not pushed').includes('wt-unpushed'));
check('wt-clean under 🗑 merged', section('🗑 merged').includes('wt-clean'));
check('wt-idle40b under merged with "would be archived"', /wt-idle40b.*would be archived/.test(section('🗑 merged')));
check('wt-layout, wt-detached, wt-claimed, innovicerp protected', ['wt-layout', 'wt-detached', 'wt-claimed', 'innovicerp'].every((n) => section('🛡 protected').includes(`**${n}**`)));
check('wt-idle20 not marked "would be archived"', !/wt-idle20\*\*.*would be archived/.test(rep));
check('stray folder reported', section('❓ stray').includes('wt-stray'));
check('secret files listed by name', section('⚠ secret files').includes('.env.local') && section('⚠ secret files').includes('apps/web/.env'));
check('secret contents never printed', !rep.includes('hunter2') && !r1.stdout.includes('hunter2'));
const log1 = fs.readFileSync(path.join(OUT, 'folder-report-log.txt'), 'utf8').trim().split('\n');
check('log line format', /^\S+ \| worktrees \d+ \| unsaved \d+ \| unpushed \d+ \| idle \d+ \| archived 0 \| errors 0$/.test(log1.at(-1)), log1.at(-1));

// ---------- case 2: auto-archive ----------
const r2 = run(['--auto-archive', '--idle-days', '30']);
check('auto-archive exits 0 (even with a push error)', r2.status === 0, r2.stderr);
const gone = ['wt-idle40c', 'wt-idle40b'], kept = ['wt-idle40', 'wt-idle40n', 'wt-idle40s', 'wt-claimed', 'wt-idle20', 'wt-layout', 'wt-detached', 'wt-clean', 'wt-unsaved', 'wt-unpushed', 'innovicerp', 'wt-stray', 'wt-pushfail'];
check('40-day unclaimed folders with nothing un-archivable removed', gone.every((n) => !fs.existsSync(W(n))), gone.filter((n) => fs.existsSync(W(n))).join(','));
check('secret/big, ignored-notes, saved-today, claimed, 20-day, protected, stray, fresh folders kept', kept.every((n) => fs.existsSync(W(n))), kept.filter((n) => !fs.existsSync(W(n))).join(','));
const wl = git(W('wt-layout'), ['worktree', 'list', '--porcelain']);
check('removed worktrees unregistered (pruned)', !wl.includes('wt-idle40c') && !wl.includes('wt-idle40b'));
const branches = git(M, ['branch', '--list']);
check('archived branches deleted, others kept', (() => { const b = branches.split('\n').map((x) => x.replace(/^[*+]?\s*/, '').trim()); return !b.includes('feat/idle40c') && b.includes('feat/idle40') && b.includes('feat/claimed'); })() && branches.includes('feat/pushfail'));
const ym = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;
const tag = `archive/wt-idle40c-${ym}`;
const originTags = git(ORIGIN, ['tag', '-l']);
check(`tag ${tag} on bare origin`, originTags.split('\n').includes(tag), originTags);
check('tag for wt-idle40b on origin', originTags.split('\n').includes(`archive/wt-idle40b-${ym}`), originTags);
check('no tag for secret/big, notes, saved-today, claimed, 20-day, pushfail', !/wt-idle40-|wt-idle40n|wt-idle40s|wt-claimed|wt-idle20|wt-pushfail/.test(originTags), originTags);
const files = originTags.includes(tag) ? git(ORIGIN, ['ls-tree', '-r', '--name-only', tag]).split('\n') : [];
check('archived tree has WIP + committed files', ['src/wip.txt', 'feature.txt', 'src/a.txt'].every((f) => files.includes(f)), files.join(','));
check('archived tree has the modified content', files.length > 0 && git(ORIGIN, ['show', `${tag}:src/a.txt`]) === 'a modified');
check('rebuildable node_modules not archived', !files.some((f) => f.includes('node_modules')));
check('no branch pushed to origin', git(ORIGIN, ['branch', '--list']).split('\n').map((s) => s.replace('*', '').trim()).sort().join(',') === 'main,test');
const rep2 = fs.readFileSync(path.join(OUT, 'folder-report.md'), 'utf8');
check('wt-idle40 kept with reason naming .env.local + big.bin', /wt-idle40\*\*.*not archived: kept — holds files an archive cannot carry:.*\.env\.local/.test(rep2) && /wt-idle40\*\*.*big\.bin/.test(rep2), rep2.split('\n').find((l) => l.includes('**wt-idle40**')));
check('wt-idle40n kept with reason naming notes/', /wt-idle40n\*\*.*not archived: kept.*notes\//.test(rep2), rep2.split('\n').find((l) => l.includes('wt-idle40n')));
check('secret contents still never printed', !rep2.includes('hunter2'));
check('report shows 📦 archived today with tag', rep2.includes('## 📦 archived today') && rep2.includes(tag));
check('push failure reported, folder kept, no local tag left', /wt-pushfail: archive stopped/.test(rep2) && !git(M, ['tag', '-l']).includes('wt-pushfail'));
const log2 = fs.readFileSync(path.join(OUT, 'folder-report-log.txt'), 'utf8');
check('log has archive + remove + error lines and summary archived 2 errors 1', /\| archive wt-idle40c \|/.test(log2) && /\| remove wt-idle40c \|/.test(log2) && /\| error wt-pushfail/.test(log2) && /archived 2 \| errors 1\s*$/.test(log2.trim()), log2.trim().split('\n').at(-1));

// ---------- case 3: re-run is a no-op ----------
const before3 = snapshot();
const r3 = run(['--auto-archive']);
check('second auto-archive run archives nothing new (only pushfail retried)', r3.status === 0 && snapshot() === before3 && /archived 0 \| errors 1/.test(r3.stdout), r3.stdout);

console.log(`\n${pass} passed, ${fail} failed  (sandbox ${SB}, report-only run ${r1.ms} ms)`);
if (!fail) { try { fs.rmSync(SB, { recursive: true, force: true }); } catch { /* Windows file locks: leave it */ } }
process.exit(fail ? 1 : 0);
