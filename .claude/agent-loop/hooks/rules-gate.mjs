// Rules gate (owner 2026-12-29): no ERP code is changed before the rules of that document were read.
//   edit   PreToolUse  Edit|Write|MultiEdit  -> were docs/DECISIONS.md and the feature file read?
//               It also tells when test has newer rules than this folder (merge first).
//   read   PostToolUse Read|Bash|PowerShell  -> remember what was read (by content, so a rule file
//                                               that changed must be read again)
//   reset  SessionStart after a compaction   -> the text is gone from memory: read again
// Which folder belongs to which feature file: docs/features/map.json in the same worktree.
// Switch: C:/Innovic_projects/innovic-erp/release/rules-mode.txt = off | warn | block (missing = warn).
// Any internal error -> allow (a broken gate must never stop real work).
// Log: ~/.claude/rules-gate-log.tsv. Master copy: .claude/agent-loop/hooks/ in the repo.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const STATE = process.env.RULES_GATE_STATE || path.join(HOME, '.claude', 'hooks', 'state');
const LOG = process.env.RULES_GATE_LOG || path.join(HOME, '.claude', 'rules-gate-log.tsv');
const MODE_FILE = process.env.RULES_GATE_MODE_FILE || 'C:/Innovic_projects/innovic-erp/release/rules-mode.txt';
const slash = (p) => String(p || '').replace(/\\/g, '/').replace(/^\/([a-zA-Z])\//, '$1:/');
const hash = (p) => crypto.createHash('sha1').update(fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);

function rootOf(file) {
  let d = path.dirname(file);
  while (true) {
    if (fs.existsSync(path.join(d, '.git'))) return slash(d);
    const up = path.dirname(d);
    if (up === d) return '';
    d = up;
  }
}

try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const kind = process.argv[2];
  // A helper agent has its own memory, so it reads for itself.
  const who = String(input.agent_id || input.session_id || 'none').replace(/[^\w-]/g, '');
  const statePath = path.join(STATE, `rules-${who}.json`);
  const load = () => { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return []; } };
  const abs = (p) => slash(path.isAbsolute(slash(p)) ? slash(p) : path.join(input.cwd || '.', slash(p)));
  const save = (l) => { fs.mkdirSync(STATE, { recursive: true }); fs.writeFileSync(statePath, JSON.stringify([...new Set(l)])); };

  if (kind === 'reset') save([]);

  if (kind === 'read') {
    const t = input.tool_input || {};
    const seen = [];
    if (input.tool_name === 'Read') {
      const p = abs(t.file_path);
      if (/\/docs\/(DECISIONS\.md|features\/[\w-]+\.md)$/i.test(p) && !(t.offset > 1)) {
        const lines = fs.readFileSync(p, 'utf8').split('\n').length;
        if (!t.limit || t.limit >= lines) seen.push(p);
      }
    } else {
      // cat / Get-Content of the whole file only; head, sed -n, grep and pipes do not count as reading it
      const cmd = String(t.command || '');
      let base = input.cwd || '.';
      for (const part of cmd.split(/&&|;|\n/)) {
        const cd = /^\s*(?:cd|Set-Location)\s+["']?([^"'\s]+)/.exec(part);
        if (cd) { base = path.isAbsolute(slash(cd[1])) ? slash(cd[1]) : path.join(base, cd[1]); continue; }
        if (!/^\s*(?:cat|Get-Content|gc)\s/.test(part) || /[|>]|-TotalCount|-Tail|-First/.test(part)) continue;
        for (const m of part.matchAll(/[^\s"']*docs[\\/](?:DECISIONS\.md|features[\\/][\w-]+\.md)/gi)) {
          const p = path.isAbsolute(slash(m[0])) ? slash(m[0]) : slash(path.join(base, m[0]));
          if (fs.existsSync(p)) seen.push(p);
        }
      }
    }
    if (seen.length) save([...load(), ...seen.map(hash)]);
  }

  if (kind === 'edit') {
    let mode = 'warn';
    try { mode = fs.readFileSync(MODE_FILE, 'utf8').trim().toLowerCase() || 'warn'; } catch { /* warn */ }
    const file = abs((input.tool_input || {}).file_path);
    const root = mode === 'off' || !file ? '' : rootOf(file);
    const mapFile = root && `${root}/docs/features/map.json`;
    const rel = root && file.slice(root.length + 1);
    const say = (text, what) => {
      try { fs.appendFileSync(LOG, [new Date().toISOString(), mode, input.agent_type || 'main', rel, what, who].join('\t') + '\n'); } catch { /* no log */ }
      const out = { hookEventName: 'PreToolUse' };
      if (mode === 'block') { out.permissionDecision = 'deny'; out.permissionDecisionReason = text; } else out.additionalContext = text;
      process.stdout.write(JSON.stringify({ hookSpecificOutput: out }));
    };
    if (mapFile && !fs.existsSync(mapFile) && /^apps\/(api|web)\//.test(rel) && fs.existsSync(`${root}/apps/api/src/modules`)) {
      say('Rules gate: this folder is from before the rules files. Merge origin/test into it first, then read docs/DECISIONS.md and the feature file.', 'NO-RULES-FOLDER');
    } else if (mapFile && fs.existsSync(mapFile) && /^(apps|packages)\//.test(rel)) {
      const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
      const features = Object.keys(map).filter((f) => map[f].some((p) => rel.startsWith(p)));
      const need = ['DECISIONS.md', ...features.map((f) => `features/${f}.md`)].map((f) => `${root}/docs/${f}`);
      const read = new Set(load());
      const missing = need.filter((p) => fs.existsSync(p) && !read.has(hash(p)));
      let behind = '';
      try {
        behind = execFileSync('git', ['-C', root, 'log', '--oneline', '-1', 'HEAD..origin/test', '--', ...need], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch { /* no git, no opinion */ }
      if (missing.length || behind) {
        const old = behind ? 'Rules gate: the rules in this folder are older than on test. Merge origin/test first, then read them. ' : '';
        const text = old + `Rules gate: read ${(missing.length ? missing : need).join(' and ')} in full first, then make this change. ` +
          'They hold the rules of today. If the job goes against a rule, or no rule covers it, stop and ask the owner. ' +
          'Do not rely on memory or on old code. Every feature change also needs a change note (docs/changes/README.md).';
        say(text, (behind ? 'OLD-FOLDER ' : '') + missing.map((m) => path.basename(m)).join(','));
      }
    }
  }
} catch { /* allow */ }
