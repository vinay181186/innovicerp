#!/usr/bin/env node
// folder-report.mjs — daily work-folder report for the Innovic ERP workspace (plan PLAN-work-folder-hygiene.md, item B).
//
// Usage: node folder-report.mjs [--root C:/Innovic_projects/innovic-erp] [--main wt-layout]
//                               [--auto-archive] [--idle-days 30] [--out <dir>]
// Default = REPORT ONLY: reads git state, writes <out>/folder-report.md + one line in <out>/folder-report-log.txt.
// --auto-archive: for each NON-protected worktree idle >= --idle-days with no live .ai-coord claim:
//   snapshot (temp index, secrets + >5 MB files left out) -> tag archive/<folder>-<yyyy-mm> -> push the TAG only
//   -> verify on origin -> remove the worktree + its branch. Any error stops that folder only.
// Exit code is 0 unless the script itself crashes.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

// ---------- args ----------
function parseArgs(argv) {
  const a = { root: 'C:/Innovic_projects/innovic-erp', main: 'wt-layout', autoArchive: false, idleDays: 30, out: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => argv[++i];
    if (k === '--root') a.root = v();
    else if (k === '--main') a.main = v();
    else if (k === '--auto-archive') a.autoArchive = true;
    else if (k === '--idle-days') a.idleDays = Number(v());
    else if (k === '--out') a.out = v();
    else throw new Error(`unknown argument ${k}`);
  }
  if (!Number.isFinite(a.idleDays) || a.idleDays < 1) throw new Error('--idle-days must be a positive number');
  a.root = path.resolve(a.root);
  a.out = path.resolve(a.out || path.join(a.root, 'Release-Speed'));
  return a;
}

// ---------- constants ----------
const PROTECTED_FOLDERS = new Set(['innovicerp']);
const PROTECTED_BRANCHES = new Set(['test', 'main', 'release-main', 'layout-fix']);
const SKIP_NAMES = new Set(['node_modules', 'dist', 'build', '.turbo', '.git']);
const WALK_CAP = 20000;
const BIG_FILE = 5 * 1024 * 1024;
const CLAIM_LIVE_MS = 24 * 3600 * 1000;
const DAY = 24 * 3600 * 1000;
// One secret rule, tested on the file NAME — the same rule as hooks/work-savepoint.mjs.
const SECRET_RE = [/^\.env/i, /\.pem$/i, /\.key$/i, /credential/i, /secret/i, /pgpass/i];
// ignored paths that are only rebuilt output — safe to lose when a folder is archived
const REBUILDABLE = /(^|\/)(node_modules|dist|build|\.turbo|coverage|\.vite|\.next|test-results|playwright-report)(\/|$)|\.(log|tsbuildinfo)$/i;
const isSecret = (p) => { const b = path.posix.basename(p); return SECRET_RE.some((r) => r.test(b)); };

const norm = (p) => path.resolve(p).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

// ---------- git ----------
const BASE_ENV = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' };
function git(cwd, args, env) {
  return new Promise((resolve) => {
    execFile('git', ['-C', cwd, ...args], { env: env || BASE_ENV, maxBuffer: 64 * 1024 * 1024, windowsHide: true, timeout: 300000 },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '').trim() }));
  });
}
async function gitOk(cwd, args, env) {
  const r = await git(cwd, args, env);
  if (!r.ok) throw new Error(`git ${args.join(' ')}: ${r.err.split('\n')[0]}`);
  return r.out;
}

// ---------- small helpers ----------
async function pool(items, n, fn) {
  const res = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; res[k] = await fn(items[k], k); }
  }));
  return res;
}
const pad = (n) => String(n).padStart(2, '0');
function fmtStamp(d) {
  let h = d.getHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(h)}:${pad(d.getMinutes())} ${ap}`;
}
const fmtDate = (ms) => (ms ? fmtStamp(new Date(ms)).slice(0, 10) : '—');

// Walk a folder: newest mtime (files + folders) and total size, skipping heavy/generated folders and *.log. Capped.
async function walk(dir, cap = WALK_CAP) {
  let newest = 0, size = 0, count = 0, capped = false;
  try { newest = (await fsp.stat(dir)).mtimeMs; } catch { return { newest: 0, size: 0, capped: false, missing: true }; }
  const queue = [dir];
  while (queue.length) {
    if (count >= cap) { capped = true; break; }
    const d = queue.shift();
    let ents;
    try { ents = await fsp.readdir(d, { withFileTypes: true }); } catch { continue; }
    const keep = ents.filter((e) => !SKIP_NAMES.has(e.name) && !/\.log$/i.test(e.name));
    const take = keep.slice(0, Math.max(0, cap - count));
    if (take.length < keep.length) capped = true;
    count += take.length;
    const stats = await Promise.all(take.map((e) => fsp.lstat(path.join(d, e.name)).then((s) => [e, s], () => null)));
    for (const x of stats) {
      if (!x) continue;
      const [e, s] = x;
      if (s.mtimeMs > newest) newest = s.mtimeMs;
      if (s.isDirectory() && !s.isSymbolicLink()) queue.push(path.join(d, e.name));
      else if (s.isFile()) size += s.size;
    }
  }
  return { newest, size, capped };
}

// ---------- .ai-coord claims ----------
function readClaims(root) {
  const dir = path.join(root, '.ai-coord', 'active');
  const out = [];
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return out; }
  for (const n of names) {
    if (!n.endsWith('.json')) continue; // *.json.released is not a claim
    const f = path.join(dir, n);
    try {
      const st = fs.statSync(f);
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (!j || typeof j.worktree !== 'string' || !j.worktree) continue;
      const t = Math.max(st.mtimeMs, Date.parse(j.lastActivity || '') || 0, Date.parse(j.updatedAt || j.updated || '') || 0);
      const wt = path.isAbsolute(j.worktree) ? j.worktree : path.join(root, j.worktree);
      out.push({ file: n, worktree: norm(wt), time: t, live: Date.now() - t < CLAIM_LIVE_MS });
    } catch { /* half-written / malformed: skip */ }
  }
  return out;
}
const liveClaimFor = (claims, wtPath) => claims.find((c) => c.live && c.worktree === norm(wtPath)) || null;

// ---------- worktree list ----------
function parsePorcelain(text) {
  const list = [];
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    if (!line) { if (cur) list.push(cur); cur = null; continue; }
    const sp = line.indexOf(' ');
    const key = sp < 0 ? line : line.slice(0, sp);
    const val = sp < 0 ? '' : line.slice(sp + 1);
    if (key === 'worktree') { if (cur) list.push(cur); cur = { path: val, head: '', branch: null, detached: false, bare: false, locked: false, prunable: false }; }
    else if (!cur) continue;
    else if (key === 'HEAD') cur.head = val;
    else if (key === 'branch') cur.branch = val.replace(/^refs\/heads\//, '');
    else if (key === 'detached') cur.detached = true;
    else if (key === 'bare') cur.bare = true;
    else if (key === 'locked') cur.locked = true;
    else if (key === 'prunable') cur.prunable = true;
  }
  if (cur) list.push(cur);
  return list;
}

// ---------- per-worktree facts ----------
async function inspect(w, ctx) {
  const p = w.path;
  const folder = path.basename(p);
  const info = { ...w, folder, errors: [], dirty: [], secrets: [], unpushed: 0, merged: false, lastCommit: 0, lastFile: 0, lastWip: 0, claim: null, activity: 0, idleDays: 0, protectedWhy: null };
  if (w.prunable || !fs.existsSync(p)) { info.missing = true; return info; }

  const [st, up, ahead, ct, wip, fw] = await Promise.all([
    git(p, ['status', '--porcelain=v1', '-z', '--untracked-files=all']),
    git(p, ['rev-list', '--count', 'HEAD', '--not', '--remotes=origin']),
    git(p, ['rev-list', '--count', 'HEAD', '--not', 'refs/remotes/origin/test']),
    git(p, ['log', '-1', '--format=%ct', 'HEAD']),
    git(p, ['log', '-1', '--format=%ct', `refs/remotes/origin/wip/${folder}`, '--']),
    walk(p),
  ]);
  const save = await git(p, ['log', '-1', '--format=%ct', `refs/savepoints/${folder}`, '--']);
  if (save.ok) info.lastSave = (Number(save.out.trim()) || 0) * 1000;
  if (st.ok) {
    const parts = st.out.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const e = parts[i];
      if (e.length < 4) continue;
      const code = e.slice(0, 2), file = e.slice(3);
      info.dirty.push({ code, file });
      if (code[0] === 'R' || code[0] === 'C') i++; // rename source follows
    }
    info.secrets = info.dirty.map((d) => d.file).filter(isSecret);
  } else info.errors.push(`git status: ${st.err.split('\n')[0]}`);
  if (up.ok) info.unpushed = Number(up.out.trim()) || 0; else info.errors.push(`unpushed count: ${up.err.split('\n')[0]}`);
  info.merged = ahead.ok && Number(ahead.out.trim()) === 0 && info.dirty.length === 0 && st.ok;
  if (ct.ok) info.lastCommit = (Number(ct.out.trim()) || 0) * 1000;
  if (wip.ok) info.lastWip = (Number(wip.out.trim()) || 0) * 1000;
  info.lastFile = fw.newest;
  info.walkCapped = fw.capped;
  info.claim = liveClaimFor(ctx.claims, p);
  info.activity = Math.max(info.lastCommit, info.lastFile, info.lastWip, info.lastSave || 0, info.claim ? info.claim.time : 0);
  info.idleDays = info.activity ? Math.floor((Date.now() - info.activity) / DAY) : 0;

  if (norm(p) === ctx.mainNorm) info.protectedWhy = 'release folder';
  else if (w.isMainRepo) info.protectedWhy = 'main repo folder';
  else if (PROTECTED_FOLDERS.has(folder.toLowerCase()) || folder.toLowerCase() === ctx.mainName) info.protectedWhy = 'protected folder';
  else if (w.detached) info.protectedWhy = 'detached HEAD';
  else if (w.branch && PROTECTED_BRANCHES.has(w.branch)) info.protectedWhy = `branch ${w.branch}`;
  else if (w.locked) info.protectedWhy = 'locked worktree';
  else if (info.claim) info.protectedWhy = `live claim (${info.claim.file})`;
  else if (w.bare) info.protectedWhy = 'bare repo';
  return info;
}

// ---------- archive one worktree ----------
async function archiveOne(info, ctx, log) {
  const p = info.path, folder = info.folder;
  // a. re-check activity + claim right before acting
  const claims = readClaims(ctx.root);
  const again = await inspect({ ...info, path: p }, { ...ctx, claims });
  if (again.protectedWhy) return { skipped: `now protected (${again.protectedWhy})` };
  if (again.activity > info.activity || again.idleDays < ctx.idleDays) return { skipped: 'activity changed since scan' };
  if (again.errors.length) throw new Error(again.errors[0]);
  // never judge a folder we could not fully walk (deep recent edits could be missed)
  if (again.walkCapped) return { skipped: 'too many files to be sure it is idle — check by hand' };
  // never delete what the archive cannot hold: secret files, files > 5 MB, ignored non-rebuildable files
  const keep = [...again.secrets];
  for (const d of again.dirty) {
    try { if (fs.statSync(path.join(p, d.file)).size > BIG_FILE && !keep.includes(d.file)) keep.push(d.file); } catch { /* deleted file */ }
  }
  const ign = await git(p, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
  if (!ign.ok) throw new Error(`ignored files: ${ign.err.split('\n')[0]}`);
  for (const f of ign.out.split('\0').filter(Boolean)) if (!REBUILDABLE.test(f)) keep.push(f);
  if (keep.length) return { skipped: `kept — holds files an archive cannot carry: ${keep.slice(0, 8).join(', ')}${keep.length > 8 ? ` +${keep.length - 8} more` : ''}` };

  // identity fallback for commit-tree
  const env = { ...BASE_ENV };
  const email = await git(p, ['config', 'user.email']);
  if (!email.ok || !email.out.trim()) Object.assign(env, { GIT_AUTHOR_NAME: 'folder-report', GIT_AUTHOR_EMAIL: 'folder-report@localhost', GIT_COMMITTER_NAME: 'folder-report', GIT_COMMITTER_EMAIL: 'folder-report@localhost' });

  // b. snapshot commit via a temp index (worktree branch + real index untouched)
  let sha = (await gitOk(p, ['rev-parse', 'HEAD'])).trim();
  const left = [];
  if (again.dirty.length) {
    const idx = path.join(os.tmpdir(), `folder-report-index-${process.pid}-${folder}-${Date.now()}`);
    const ienv = { ...env, GIT_INDEX_FILE: idx };
    try {
      await gitOk(p, ['read-tree', 'HEAD'], ienv);
      const big = [];
      for (const d of again.dirty) {
        try { if (fs.statSync(path.join(p, d.file)).size > BIG_FILE) big.push(d.file); } catch { /* deleted file */ }
      }
      const spec = ['.', ':(exclude).env*', ':(exclude)**/.env*', ':(exclude)*.pem', ':(exclude)*.key', ':(exclude)**/node_modules/**',
        ...big.map((f) => `:(exclude,literal)${f}`)];
      await gitOk(p, ['add', '-A', '--', ...spec], ienv);
      // belt and braces: drop anything staged that is secret-looking or > 5 MB
      const staged = (await gitOk(p, ['diff', '--cached', '--name-only', '-z', '--diff-filter=AM', 'HEAD'], ienv)).split('\0').filter(Boolean);
      for (const f of staged) {
        let sz = 0; try { sz = fs.statSync(path.join(p, f)).size; } catch { /* */ }
        if (isSecret(f) || sz > BIG_FILE) { await gitOk(p, ['reset', '-q', 'HEAD', '--', `:(literal)${f}`], ienv); left.push(f); }
      }
      for (const f of big) if (!left.includes(f)) left.push(f);
      for (const f of again.secrets) if (!left.includes(f)) left.push(f);
      const tree = (await gitOk(p, ['write-tree'], ienv)).trim();
      const headTree = (await gitOk(p, ['rev-parse', 'HEAD^{tree}'])).trim();
      if (tree !== headTree) {
        sha = (await gitOk(p, ['commit-tree', tree, '-p', 'HEAD', '-m', `WIP archived ${ctx.dateIso} — folder-report`], env)).trim();
      }
    } finally { try { fs.unlinkSync(idx); } catch { /* */ } }
  }

  // c. tag name: archive/<folder>-<yyyy-mm>, -2, -3 ... if taken elsewhere
  const base = `archive/${folder}-${ctx.yyyymm}`;
  let name = null, remoteHas = false, localHas = false;
  for (let n = 1; n <= 50 && !name; n++) {
    const cand = n === 1 ? base : `${base}-${n}`;
    const rem = await git(p, ['ls-remote', '--tags', 'origin', `refs/tags/${cand}`]);
    if (!rem.ok) throw new Error(`ls-remote origin: ${rem.err.split('\n')[0]}`);
    const rsha = rem.out.trim().split(/\s+/)[0] || '';
    const loc = await git(p, ['rev-parse', '-q', '--verify', `refs/tags/${cand}^{commit}`]);
    const lsha = loc.ok ? loc.out.trim() : '';
    if ((rsha && rsha !== sha) || (lsha && lsha !== sha)) continue;
    name = cand; remoteHas = rsha === sha; localHas = lsha === sha;
  }
  if (!name) throw new Error(`no free tag name for ${base}`);
  let createdLocal = false;
  if (!localHas) { await gitOk(p, ['tag', name, sha]); createdLocal = true; }
  if (!remoteHas) {
    const push = await git(p, ['push', 'origin', `refs/tags/${name}:refs/tags/${name}`]);
    if (!push.ok) {
      if (createdLocal) await git(p, ['tag', '-d', name]);
      throw new Error(`tag push failed: ${push.err.split('\n').filter(Boolean).pop()}`);
    }
  }
  // d. verify on origin
  const ver = await git(p, ['ls-remote', '--tags', 'origin', `refs/tags/${name}`]);
  const vsha = ver.ok ? (ver.out.trim().split(/\s+/)[0] || '') : '';
  if (vsha !== sha) throw new Error(`tag ${name} not verified on origin (got ${vsha || 'nothing'}) — folder kept`);
  log(`archive ${folder} | tag ${name} ${sha.slice(0, 10)} verified on origin${left.length ? ` | left out: ${left.join(', ')}` : ''}`);

  // e. remove worktree, branch, prune
  await gitOk(ctx.mainPath, ['worktree', 'remove', '--force', p]);
  log(`remove ${folder} | worktree removed`);
  if (info.branch) {
    const others = parsePorcelain((await gitOk(ctx.mainPath, ['worktree', 'list', '--porcelain'])).toString()).filter((x) => x.branch === info.branch);
    if (!others.length) { await gitOk(ctx.mainPath, ['branch', '-D', info.branch]); log(`branch ${folder} | deleted local branch ${info.branch}`); }
  }
  await gitOk(ctx.mainPath, ['worktree', 'prune']);
  return { tag: name, sha, left };
}

// ---------- report ----------
function row(i, extra) {
  const br = i.detached ? 'detached' : (i.branch || '?');
  return `- **${i.folder}** — ${br} — last activity ${fmtDate(i.activity)} (${i.idleDays} d)${extra ? ' — ' + extra : ''}`;
}

async function main() {
  const t0 = Date.now();
  const args = parseArgs(process.argv.slice(2));
  const now = new Date();
  const ctx = {
    root: args.root, idleDays: args.idleDays, mainName: args.main.toLowerCase(),
    mainPath: path.join(args.root, args.main), mainNorm: norm(path.join(args.root, args.main)),
    dateIso: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    yyyymm: `${now.getFullYear()}-${pad(now.getMonth() + 1)}`,
    claims: readClaims(args.root),
  };
  fs.mkdirSync(args.out, { recursive: true });
  const logFile = path.join(args.out, 'folder-report-log.txt');
  const actionLines = [];
  const log = (msg) => { const l = `${new Date().toISOString()} | ${msg}`; actionLines.push(l); fs.appendFileSync(logFile, l + '\n'); };
  const errors = [];

  const wl = await git(ctx.mainPath, ['worktree', 'list', '--porcelain']);
  if (!wl.ok) throw new Error(`cannot list worktrees from ${ctx.mainPath}: ${wl.err}`);
  const wts = parsePorcelain(wl.out);
  if (wts.length) wts[0].isMainRepo = true; // first entry = the main repo folder (cannot be removed)
  const registered = new Set(wts.map((w) => norm(w.path)));

  const infos = await pool(wts, 6, (w) => inspect(w, ctx));
  for (const i of infos) for (const e of i.errors) errors.push(`${i.folder}: ${e}`);

  // stray wt-* folders (not registered worktrees) — report only
  const strays = [];
  for (const e of fs.readdirSync(args.root, { withFileTypes: true })) {
    if (!e.isDirectory() || !/^wt-/i.test(e.name)) continue;
    const full = path.join(args.root, e.name);
    if (registered.has(norm(full))) continue;
    const wk = await walk(full, 50000);
    const heavy = [...SKIP_NAMES].filter((n) => n !== '.git' && fs.existsSync(path.join(full, n)));
    strays.push({ folder: e.name, sizeMb: wk.size / 1048576, capped: wk.capped, heavy, isGit: fs.existsSync(path.join(full, '.git')) });
  }

  // auto-archive
  const archived = [];
  if (args.autoArchive) {
    const cands = infos.filter((i) => !i.missing && !i.protectedWhy && i.idleDays >= args.idleDays && !i.claim);
    for (const i of cands) {
      try {
        const r = await archiveOne(i, ctx, log);
        if (r.skipped) { i.archiveSkipped = r.skipped; log(`skip ${i.folder} | ${r.skipped}`); continue; }
        i.archived = r; archived.push(i);
      } catch (e) {
        const msg = `${i.folder}: archive stopped — ${e.message}`;
        errors.push(msg); i.archiveError = e.message; log(`error ${msg}`);
      }
    }
  }

  // group (one group per worktree)
  const g = { unsaved: [], unpushed: [], merged: [], idle: [], archived: [], protected: [], missing: [], clean: [] };
  for (const i of infos) {
    if (i.archived) g.archived.push(i);
    else if (i.missing) g.missing.push(i);
    else if (i.protectedWhy) g.protected.push(i);
    else if (i.dirty.length) g.unsaved.push(i);
    else if (i.unpushed) g.unpushed.push(i);
    else if (i.merged) g.merged.push(i);
    else if (i.idleDays >= args.idleDays) g.idle.push(i);
    else g.clean.push(i);
  }
  const byIdle = (a, b) => a.activity - b.activity; // oldest first inside a group
  Object.values(g).forEach((l) => l.sort(byIdle));
  const live = infos.filter((i) => !i.missing && !i.archived);
  const idleCount = live.filter((i) => !i.protectedWhy && i.idleDays >= args.idleDays).length;
  const archNote = (i) => (i.idleDays >= args.idleDays ? (args.autoArchive ? (i.archiveError ? `archive failed: ${i.archiveError}` : i.archiveSkipped ? `not archived: ${i.archiveSkipped}` : '') : i.walkCapped ? 'too many files to judge — will not be auto-archived' : 'would be archived (auto-archive is off)') : '');

  const L = [];
  L.push(`# Folder report — ${fmtStamp(now)}`, '');
  L.push(`Mode: ${args.autoArchive ? `auto-archive ON (idle ≥ ${args.idleDays} days)` : 'report only — nothing changed'}. Remote state = last fetch. Root: ${args.root}`, '');
  const summary = `${infos.length - g.missing.length} worktrees · ${g.unsaved.length} unsaved · ${g.unpushed.length} not pushed · ${g.merged.length} merged · ${idleCount} idle ≥ ${args.idleDays} d · ${g.archived.length} archived today · ${g.protected.length} protected · ${strays.length} stray · ${g.clean.length} clean · ${errors.length} errors`;
  L.push(`**Summary:** ${summary}`, '');
  const sec = (title, list, fn) => { if (!list.length) return; L.push(`## ${title} (${list.length})`, ''); list.forEach((x) => L.push(fn(x))); L.push(''); };
  sec('⚠ unsaved', g.unsaved, (i) => row(i, [`${i.dirty.length} files not committed`, i.unpushed ? `${i.unpushed} commits not pushed` : '', archNote(i)].filter(Boolean).join(' · ')));
  sec('⚠ not pushed', g.unpushed, (i) => row(i, [`${i.unpushed} commits not on GitHub`, archNote(i)].filter(Boolean).join(' · ')));
  sec('🗑 merged — can be removed', g.merged, (i) => row(i, archNote(i) || 'all work is on test'));
  sec(`💤 idle ≥ ${args.idleDays} days`, g.idle, (i) => row(i, archNote(i)));
  sec('📦 archived today', g.archived, (i) => row(i, `tag ${i.archived.tag} (${i.archived.sha.slice(0, 10)}) — folder removed${i.archived.left.length ? ` — left out: ${i.archived.left.join(', ')}` : ''} — restore: git worktree add ../${i.folder} ${i.archived.tag}`));
  sec('🛡 protected', g.protected, (i) => row(i, [i.protectedWhy, i.dirty.length ? `${i.dirty.length} uncommitted` : '', i.unpushed ? `${i.unpushed} not pushed` : ''].filter(Boolean).join(' · ')));
  sec('❓ stray folder (not a registered worktree — not touched)', strays, (s) => `- **${s.folder}** — ${s.capped ? '≥ ' : ''}${s.sizeMb.toFixed(1)} MB${s.heavy.length ? ` + ${s.heavy.join(', ')} (not measured)` : ''}${s.isGit ? ' — has a .git entry' : ''}`);
  sec('❓ registered but folder missing (run git worktree prune)', g.missing, (i) => `- **${i.folder}** — ${i.branch || 'detached'}`);
  sec('✓ clean', g.clean, (i) => row(i, i.unpushed ? '' : 'pushed'));
  const sec2 = infos.filter((i) => i.secrets && i.secrets.length);
  if (sec2.length) {
    L.push('## ⚠ secret files present (names only, never committed by this script)', '');
    sec2.forEach((i) => L.push(`- **${i.folder}** — ${i.secrets.join(', ')}`));
    L.push('');
  }
  if (errors.length) { L.push(`## Errors (${errors.length})`, ''); errors.forEach((e) => L.push(`- ${e}`)); L.push(''); }
  if (actionLines.length) { L.push('## Actions', ''); actionLines.forEach((a) => L.push(`- ${a}`)); L.push(''); }
  L.push(`_Run took ${((Date.now() - t0) / 1000).toFixed(1)} s._`, '');
  fs.writeFileSync(path.join(args.out, 'folder-report.md'), L.join('\n'), 'utf8');

  const line = `${new Date().toISOString()} | worktrees ${infos.length - g.missing.length} | unsaved ${g.unsaved.length} | unpushed ${g.unpushed.length} | idle ${idleCount} | archived ${g.archived.length} | errors ${errors.length}`;
  fs.appendFileSync(logFile, line + '\n');
  console.log(line);
  console.log(`report: ${path.join(args.out, 'folder-report.md')} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}

main().then(() => process.exit(0), (e) => { console.error('folder-report crashed:', e && e.stack || e); process.exit(2); });
