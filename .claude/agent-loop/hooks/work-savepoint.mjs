#!/usr/bin/env node
// work-savepoint.mjs — WIP save-points for unfinished work (owner plan 14-Dec-2026, items C + D).
// Master copy: repo .claude/agent-loop/hooks/ — edit there first, then copy to ~/.claude/hooks/.
//
//   track  PostToolUse (Edit|Write|MultiEdit|NotebookEdit) → remember which worktree this session edited
//   stop   Stop          → snapshot each remembered worktree into refs/savepoints/<folder>
//                           (temp index: the worktree's branch, index and files are NEVER touched),
//                           push to origin wip/<folder> at most every 30 min (background)
//   end    SessionEnd    → push every remembered worktree now (background)
//   bg <sid> <0|1>       → internal: the detached save run started by stop / end
//   push <worktree>      → internal: push one worktree's save-point
//   --local              → save on this PC only, never push (first rollout step)
//
// Never: innovicerp, wt-layout, branch test/main/release-main/layout-fix, detached HEAD,
// a worktree another session claimed in .ai-coord in the last 24 h, secret files, files > 5 MB.
// Never pushes a real branch, never --force. Fails silent (exit 0) so it can never block Claude;
// speaks (systemMessage) only when something needs the owner's eye.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = norm(process.env.SAVEPOINT_ROOT || 'C:/Innovic_projects/innovic-erp');
const STATE = process.env.SAVEPOINT_STATE || path.join(os.homedir(), '.claude', 'hooks', 'state');
const LOG = process.env.SAVEPOINT_LOG || path.join(os.homedir(), '.claude', 'savepoint-log.tsv');
const PUSH_EVERY_MIN = Number(process.env.SAVEPOINT_PUSH_EVERY_MIN ?? 30);
const SYNC = process.env.SAVEPOINT_SYNC === '1'; // tests: push in-process
const LOCAL_ONLY = process.argv.includes('--local'); // rollout step 1: save on this PC, no push
const MAX_BYTES = 5 * 1024 * 1024;
const PROTECTED_DIRS = new Set(['innovicerp', 'wt-layout']);
const PROTECTED_BRANCHES = new Set(['test', 'main', 'release-main', 'layout-fix']);
// One secret rule, tested on the file NAME — the same rule as tools/folder-report.mjs.
const SECRET_RE = [/^\.env/i, /\.pem$/i, /\.key$/i, /credential/i, /secret/i, /pgpass/i];
const isSecret = (f) => SECRET_RE.some((r) => r.test(path.posix.basename(String(f))));
const ZERO = '0'.repeat(40);
const SELF = fileURLToPath(import.meta.url);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function norm(p) {
  return String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
}
function log(...cols) {
  try {
    fs.appendFileSync(LOG, [new Date().toISOString(), ...cols].join('\t') + '\n');
  } catch {}
}
function git(cwd, args, env) {
  return execFileSync('git', args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  }).trim();
}
function readStdin() {
  try {
    return JSON.parse(fs.readFileSync(0, 'utf8') || '{}');
  } catch {
    return {};
  }
}
function stateFile(sid) {
  return path.join(STATE, `savepoint-${String(sid || 'nosid').replace(/[^\w.-]/g, '_')}.json`);
}
function loadState(sid) {
  try {
    return JSON.parse(fs.readFileSync(stateFile(sid), 'utf8'));
  } catch {
    return { worktrees: {} };
  }
}
function saveState(sid, st) {
  fs.mkdirSync(STATE, { recursive: true });
  const f = stateFile(sid);
  fs.writeFileSync(f + '.tmp', JSON.stringify(st, null, 1));
  fs.renameSync(f + '.tmp', f);
}
function wtShared(wt) {
  // per-worktree facts shared by every session (last push), so two sessions don't double-push
  const f = path.join(STATE, `savepoint-wt-${path.basename(wt)}.json`);
  return {
    get() {
      try {
        return JSON.parse(fs.readFileSync(f, 'utf8'));
      } catch {
        return {};
      }
    },
    set(v) {
      fs.mkdirSync(STATE, { recursive: true });
      fs.writeFileSync(f + '.tmp', JSON.stringify(v));
      fs.renameSync(f + '.tmp', f);
    },
  };
}

// worktree folder for a file path under ROOT, or null
function worktreeOf(file) {
  const p = norm(path.resolve(norm(file)));
  const lo = p.toLowerCase();
  const root = ROOT.toLowerCase() + '/';
  if (!lo.startsWith(root)) return null;
  const folder = p.slice(root.length).split('/')[0];
  if (!folder) return null;
  const wt = `${ROOT}/${folder}`;
  return fs.existsSync(`${wt}/.git`) ? wt : null;
}

// another session's live (< 24 h) .ai-coord claim on this worktree?
function claimedByOther(wt, sid) {
  const dir = `${ROOT}/.ai-coord/active`;
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return null;
  }
  for (const n of names) {
    const f = `${dir}/${n}`;
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const seen = Date.parse(j.lastActivity || '') || fs.statSync(f).mtimeMs;
      if (Date.now() - seen > 24 * 3600e3) continue;
      const owner = j.sid || n.replace(/\.json$/, '');
      if (norm(j.worktree).toLowerCase() !== wt.toLowerCase()) continue;
      // Claims made with a scratchpad number (not a session uuid) cannot be matched to a
      // session: treat them as possibly ours. A save-point never touches the branch, index
      // or files, so saving a shared folder is harmless.
      if (!UUID.test(owner)) continue;
      if (sid && String(sid).startsWith(owner)) continue;
      if (sid && owner.startsWith(String(sid))) continue;
      return owner;
    } catch {}
  }
  return null;
}

function protectedReason(wt) {
  if (PROTECTED_DIRS.has(path.basename(wt).toLowerCase())) return 'protected folder';
  let branch = '';
  try {
    branch = git(wt, ['symbolic-ref', '--short', '-q', 'HEAD']);
  } catch {
    return 'detached HEAD';
  }
  if (!branch) return 'detached HEAD';
  if (PROTECTED_BRANCHES.has(branch)) return `branch ${branch}`;
  return null;
}

// Build a snapshot commit of the worktree WITHOUT touching its branch, index or files.
// Returns { sha|null, skippedSecret[], skippedBig[] }
function snapshot(wt) {
  const folder = path.basename(wt);
  const realIndex = git(wt, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  const tmpIndex = path.join(os.tmpdir(), `savepoint-${folder}-${process.pid}-${Date.now()}.idx`);
  const env = { GIT_INDEX_FILE: tmpIndex };
  const out = { sha: null, skippedSecret: [], skippedBig: [] };
  try {
    if (fs.existsSync(realIndex)) fs.copyFileSync(realIndex, tmpIndex);
    else git(wt, ['read-tree', 'HEAD'], env);
    // secret-looking or > 5 MB changed files are left out BEFORE git add (never written to git)
    const dirty = [];
    const entries = git(wt, ['status', '--porcelain=v1', '-z', '--untracked-files=all']).split('\0');
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.length < 4) continue;
      dirty.push(e.slice(3));
      if (e[0] === 'R' || e[0] === 'C') i++; // the old path of a rename/copy follows — not a file on disk
    }
    const skip = [];
    for (const f of dirty) {
      if (isSecret(f)) out.skippedSecret.push(f), skip.push(f);
      else {
        try {
          if (fs.statSync(`${wt}/${f}`).size > MAX_BYTES) out.skippedBig.push(f), skip.push(f);
        } catch {}
      }
    }
    git(wt, ['add', '-A', '--', '.', ...skip.map((f) => `:(exclude,literal)${f}`)], env);
    // belt and braces: anything staged that still breaks the rule comes back out
    for (const f of git(wt, ['diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD'], env).split('\0').filter(Boolean)) {
      let big = false;
      try {
        big = fs.statSync(`${wt}/${f}`).size > MAX_BYTES;
      } catch {}
      if (isSecret(f) || big) {
        git(wt, ['reset', '-q', 'HEAD', '--', `:(literal)${f}`], env);
        if (!skip.includes(f)) (big ? out.skippedBig : out.skippedSecret).push(f);
      }
    }
    const tree = git(wt, ['write-tree'], env);
    const headTree = git(wt, ['rev-parse', 'HEAD^{tree}']);
    const ref = `refs/savepoints/${folder}`;
    let prev = '';
    try {
      prev = git(wt, ['rev-parse', '-q', '--verify', ref]);
    } catch {}
    const prevTree = prev ? git(wt, ['rev-parse', `${prev}^{tree}`]) : '';
    if (tree === headTree || tree === prevTree) return out; // nothing new to save
    const head = git(wt, ['rev-parse', 'HEAD']);
    const parents = ['-p', head];
    if (prev && prev !== head) parents.push('-p', prev);
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    out.sha = git(wt, ['commit-tree', tree, ...parents, '-m', `WIP save-point ${stamp} — ${folder}`]);
    // only if nobody moved the save-point meanwhile; otherwise the caller retries once
    git(wt, ['update-ref', ref, out.sha, prev || ZERO]);
    return out;
  } finally {
    try {
      fs.rmSync(tmpIndex, { force: true });
    } catch {}
  }
}

function pushNow(wt) {
  const folder = path.basename(wt);
  const ref = `refs/savepoints/${folder}`;
  const dest = `refs/heads/wip/${folder}`;
  const shared = wtShared(wt);
  let local;
  try {
    local = git(wt, ['rev-parse', '-q', '--verify', ref]);
  } catch {
    return;
  }
  const s = shared.get();
  if (s.pushed === local) return;
  try {
    git(wt, ['push', '-q', 'origin', `${ref}:${dest}`]);
  } catch {
    // remote moved (another PC / session): join it as an extra parent, push once more
    try {
      git(wt, ['fetch', '-q', 'origin', `${dest}:refs/savepoints-remote/${folder}`]);
      const remote = git(wt, ['rev-parse', `refs/savepoints-remote/${folder}`]);
      const tree = git(wt, ['rev-parse', `${local}^{tree}`]);
      const joined = git(wt, ['commit-tree', tree, '-p', local, '-p', remote, '-m', `WIP save-point join — ${folder}`]);
      git(wt, ['update-ref', ref, joined, local]);
      git(wt, ['push', '-q', 'origin', `${ref}:${dest}`]);
      local = joined;
    } catch (e) {
      shared.set({ ...s, lastError: String(e.message).split('\n')[0], errorAt: Date.now() });
      log('push-failed', folder, String(e.message).split('\n')[0]);
      return;
    }
  }
  shared.set({ pushed: local, pushedAt: Date.now() });
  log('pushed', folder, local.slice(0, 8), dest);
}

function modeTrack(input) {
  const ti = input.tool_input || {};
  const files = [ti.file_path, ti.notebook_path, ti.path].filter(Boolean);
  const wts = new Set(files.map(worktreeOf).filter(Boolean));
  // shell edits (sed, heredocs, Set-Content…): the cwd worktree and every worktree the command names
  if (/^(Bash|PowerShell)$/.test(input.tool_name || '')) {
    const cwdWt = worktreeOf(`${input.cwd || ''}/x`);
    if (cwdWt) wts.add(cwdWt);
    const cmd = String(ti.command || '').replace(/\\+/g, '/');
    const esc = ROOT.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const m of cmd.matchAll(new RegExp(`${esc}/([\\w.-]+)`, 'gi'))) {
      const wt = worktreeOf(`${ROOT}/${m[1]}/x`);
      if (wt) wts.add(wt);
    }
  }
  if (!wts.size) return;
  const st = loadState(input.session_id);
  for (const wt of wts) st.worktrees[wt] = st.worktrees[wt] || { since: Date.now() };
  saveState(input.session_id, st);
}

// Stop / SessionEnd: never make Claude wait. Show notes left by the last background run,
// then do this run's saving in a detached process (about 2 s on a full ERP worktree).
function modeStop(input, pushAll) {
  const sid = input.session_id;
  if (SYNC) return work(sid, pushAll, true);
  const st = loadState(sid);
  const notes = st.pendingNotes || [];
  if (notes.length) {
    st.pendingNotes = [];
    saveState(sid, st);
    process.stdout.write(JSON.stringify({ systemMessage: `Work save-point:\n- ${notes.join('\n- ')}` }));
  }
  if (!Object.keys(st.worktrees).length) return;
  try {
    spawn(process.execPath, [SELF, 'bg', String(sid || ''), pushAll ? '1' : '0', ...(LOCAL_ONLY ? ['--local'] : [])], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref();
  } catch {}
}

// One run per session at a time (atomic lock file). A normal turn that finds the lock held
// gives up — the next turn catches up. The session-end run (pushAll) has no next turn, so it
// waits up to 60 s for the lock instead.
function takeLock(lock, wait) {
  fs.mkdirSync(STATE, { recursive: true });
  const until = Date.now() + (wait ? 60e3 : 0);
  for (;;) {
    try {
      fs.closeSync(fs.openSync(lock, 'wx'));
      return true;
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > 120e3) {
          fs.rmSync(lock, { force: true }); // left by a crashed run
          continue;
        }
      } catch {
        continue; // released between our two calls
      }
      if (Date.now() >= until) return false;
      execFileSync(process.execPath, ['-e', 'setTimeout(()=>{},500)'], { windowsHide: true });
    }
  }
}

function work(sid, pushAll, print) {
  const lock = stateFile(sid) + '.lock';
  if (!takeLock(lock, pushAll)) return;
  try {
    workLocked(sid, pushAll, print);
  } finally {
    try {
      fs.rmSync(lock, { force: true });
    } catch {}
  }
}

function workLocked(sid, pushAll, print) {
  const st = loadState(sid);
  const notes = [];
  for (const wt of Object.keys(st.worktrees)) {
    if (!fs.existsSync(`${wt}/.git`)) {
      delete st.worktrees[wt];
      continue;
    }
    const folder = path.basename(wt);
    try {
      if (protectedReason(wt)) continue;
      const other = claimedByOther(wt, sid);
      if (other) {
        if (!st.worktrees[wt].warnedClaim) notes.push(`${folder}: not saved — another terminal (${other.slice(0, 8)}) claims this folder.`);
        st.worktrees[wt].warnedClaim = true;
        continue;
      }
      let r;
      try {
        r = snapshot(wt);
      } catch {
        r = snapshot(wt); // the save-point moved under us (another session): redo on top of it
      }
      if (r.sha) log('saved', folder, r.sha.slice(0, 8), sid || '');
      const warnKey = [...r.skippedSecret, ...r.skippedBig].sort().join('|');
      if (warnKey && st.worktrees[wt].warned !== warnKey) {
        if (r.skippedSecret.length) notes.push(`${folder}: not saved (secret file) — ${r.skippedSecret.join(', ')}`);
        if (r.skippedBig.length) notes.push(`${folder}: not saved (over 5 MB) — ${r.skippedBig.join(', ')}`);
        st.worktrees[wt].warned = warnKey;
      }
      const sh = wtShared(wt).get();
      if (sh.lastError && sh.errorAt > (sh.pushedAt || 0) && st.worktrees[wt].warnedPush !== sh.errorAt) {
        notes.push(`${folder}: save-point not on GitHub yet (${sh.lastError}) — kept on this PC, retrying.`);
        st.worktrees[wt].warnedPush = sh.errorAt;
      }
      const due = pushAll || !sh.pushedAt || Date.now() - sh.pushedAt >= PUSH_EVERY_MIN * 60e3;
      if (due && !LOCAL_ONLY) pushNow(wt);
    } catch (e) {
      log('error', folder, String(e.message).split('\n')[0]);
    }
  }
  if (print) {
    saveState(sid, st);
    if (notes.length) process.stdout.write(JSON.stringify({ systemMessage: `Work save-point:\n- ${notes.join('\n- ')}` }));
  } else {
    // re-read: the foreground may have changed the file while we worked
    const fresh = loadState(sid);
    for (const [wt, v] of Object.entries(st.worktrees)) if (fresh.worktrees[wt]) fresh.worktrees[wt] = { ...fresh.worktrees[wt], ...v };
    fresh.pendingNotes = [...(fresh.pendingNotes || []), ...notes];
    saveState(sid, fresh);
  }
}

try {
  const mode = process.argv[2];
  if (mode === 'push') pushNow(norm(process.argv[3]));
  else if (mode === 'bg') work(process.argv[3], process.argv[4] === '1', false);
  else {
    const input = readStdin();
    if (mode === 'track') modeTrack(input);
    else if (mode === 'stop') modeStop(input, false);
    else if (mode === 'end') modeStop(input, true);
  }
} catch (e) {
  log('crash', process.argv[2] || '', String(e && e.message).split('\n')[0]);
}
process.exit(0);
