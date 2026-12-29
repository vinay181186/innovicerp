// The checks of the rules gate. Started by rules-gate.mjs, which says what it does.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = os.homedir();
const STATE = process.env.RULES_GATE_STATE || path.join(HOME, '.claude', 'hooks', 'state');
const LOG = process.env.RULES_GATE_LOG || path.join(HOME, '.claude', 'rules-gate-log.tsv');
const MAPS = process.env.CODE_MAP_LOG || path.join(HOME, '.claude', 'code-map.tsv');
const READS = process.env.RULES_READ_LOG || path.join(HOME, '.claude', 'rules-read.tsv');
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

// Splits a command into words per part, keeping quoted text whole. '>' and '>>' are words of their own.
function parts(cmd) {
  const out = [[]];
  let word = '', has = false, q = '';
  const end = () => { if (has) out.at(-1).push(word); word = ''; has = false; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    if (q) { if (c === q) q = ''; else word += c; continue; }
    if (c === '"' || c === "'") { q = c; has = true; }
    else if (c === '\\' && cmd[i + 1] === '\n') i++;
    else if (/[ \t\r]/.test(c)) end();
    else if (c === '>') {
      if (/^[0-9&*]$/.test(word)) { word = ''; has = false; }
      end();
      if (cmd[i + 1] === '>') i++;
      if (cmd[i + 1] === '|') i++;
      if (cmd[i + 1] === '&') { i++; while (/\d/.test(cmd[i + 1] || '')) i++; } else out.at(-1).push('>');
    } else if (/[;|\n(){}&]/.test(c) && !(c === '{' && cmd[i + 1] === '}') && !(c === '}' && cmd[i - 1] === '{') && !(/[{}]/.test(c) && has)) { end(); out.push(/[()]/.test(c) ? [c] : [], []); }
    else { word += c; has = true; }
  }
  end();
  return out.filter((w) => w.length);
}

const CODE = /[^\s"'`=(,]*(?:apps|packages)[\\/][^\s"'`),;]*/g;
const SCRIPT_WRITE = /(writeFile(?:Sync)?|appendFile(?:Sync)?|createWriteStream|unlink(?:Sync)?|rmSync|renameSync|copyFileSync|WriteAll\w+)\s*\(|\.write_(?:text|bytes)\s*\(|\bopen\s*\([^)\n]*,\s*(?:mode\s*=\s*)?["'][rwax]b?\+?b?["']/;

// The code files a command changes (never the ones it only reads).
export function shellTargets(cmd, cwd) {
  const found = [];
  let base = cwd;
  const at = (p, b = base) => (path.isAbsolute(slash(p)) ? slash(p) : slash(path.join(b, slash(p))));
  const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
  // A script's text: which code files does it name, if it writes at all?
  const script = (text) => {
    const w = [...text.matchAll(new RegExp(SCRIPT_WRITE, 'g'))].filter((m) => !/["']rb?["']$/.test(m[0]));
    if (!w.length) return;
    // every write goes to a fixed file that is no code file (a report, a temp file) -> it only reads code
    const fixed = w.every((m) => {
      const lit = /^[^(]*\(\s*["']([^"']+)["']/.exec(text.slice(m.index));
      return lit && !m[0].startsWith('.write_') && !/(?:apps|packages)[\\/]/.test(lit[1]);
    });
    if (fixed) return;
    const roots = [...text.matchAll(/["']([A-Za-z]:[\\/][^"'\n]*|\/[a-z]\/[^"'\n]*)["']/g)].map((m) => slash(m[1].replace(/\\\\/g, '\\'))).filter(isDir);
    for (const m of text.matchAll(/(["'`])([^"'`\s]*(?:apps|packages)[\\/][^"'`\s]*)\1/g)) {
      if (/(?:require|import|readFile(?:Sync)?|existsSync|readdirSync|statSync)\s*\(\s*$|\bfrom\s*$/i.test(text.slice(0, m.index))) continue;
      const f = m[2].replace(/\\\\/g, '\\').replace(/^[\\/](?=apps|packages)/, '');
      for (const b of [base, ...roots]) found.push(at(f, b));
    }
  };
  // Heredoc text is data (or a script), not commands.
  const bodies = [];
  const head = cmd.replace(/<<-?\s*(["']?)([\w-]+)\1([^\n]*)\n([\s\S]*?)\n\s*\2(?=\s|$)/g, (_, _q, _t, rest, body) => { bodies.push(body); return rest; })
    .replace(/@(['"])\r?\n([\s\S]*?)\n\1@/g, (_, _q, body) => { bodies.push(body); return 'x'; });
  const vars = {};
  const many = {}; // a loop or $(...) variable: every value it can have
  const stack = [];
  const segs = parts(head);
  const named = () => [...head.matchAll(CODE)].map((m) => m[0]);
  for (const [i, seg] of segs.entries()) {
    if (seg[0] === '(') { stack.push(base); continue; }
    if (seg[0] === ')') { base = stack.pop() ?? base; continue; }
    let w = seg.map((x) => x.replace(/\$\{?(?:env:)?(\w+)\}?/gi, (all, n) => vars[n.toLowerCase()] ?? process.env[n.toUpperCase()] ?? all));
    if ((w[0] === 'for' || w[0] === 'foreach') && w[2] === 'in') { many[w[1].replace('$', '').toLowerCase()] = w.slice(3); continue; }
    if (w[0] === 'while' && w[1] === 'read') { many[w.at(-1).toLowerCase()] = named(); continue; }
    const set = /^\$?(\w+)=(.*)$/s.exec(w[0]);
    if (set && set[2] === '$' && segs[i + 1]?.[0] === '(') { many[set[1].toLowerCase()] = segs.slice(i + 2, segs.findIndex((x, k) => k > i && x[0] === ')')).flat().filter((x) => x.match(CODE)); continue; }
    if (set) { vars[set[1].toLowerCase()] = set[2]; w = w.slice(1); }
    else if (/^\$\w+$/.test(seg[0]) && w[1] === '=') { vars[seg[0].slice(1).toLowerCase()] = w[2] || ''; continue; }
    while (/^(do|then|else|sudo|env|time|xargs|command|!|&)$/.test(w[0] || '')) w = w.slice(w[0] === 'xargs' ? 1 + w.slice(1).findIndex((x) => !x.startsWith('-')) : 1);
    if (w[0] === 'find') { const x = w.findIndex((t) => /^-exec(dir)?$/.test(t)); if (w.includes('-delete')) found.push(...named().map((f) => at(f))); if (x > 0) w = w.slice(x + 1); }
    if (!w.length) continue;
    const c = path.basename(slash(w[0])).toLowerCase().replace(/\.exe$/, '');
    let hit = [];
    w = w.filter((x, i) => { if (w[i - 1] === '>') hit.push(x); return x !== '>' && w[i - 1] !== '>'; });
    const args = w.slice(1).filter((x) => !x.startsWith('-'));
    // sed and perl: the edit text itself is not a file
    const texts = (a) => { const e = w.map((x, k) => (/^(-\w*e|--expression)$/.test(x) ? k + 1 : -1)).filter((k) => k > 0); return e.length ? w.filter((x, k) => k && !x.startsWith('-') && !e.includes(k)) : a.slice(1); };
    const flag = (re) => w.slice(1).some((x) => re.test(x));
    if (/^(cd|set-location|sl|pushd)$/.test(c)) { if (args[0]) base = at(args[0]); continue; }
    if (c === 'git') {
      const ci = w.indexOf('-C');
      if (w.includes('apply') && !flag(/^--(check|stat|numstat|summary)$/)) {
        const texts = [...bodies];
        for (const f of w.slice(w.indexOf('apply') + 1)) { try { texts.push(fs.readFileSync(at(f), 'utf8')); } catch { /* not a file */ } }
        const b = ci > 0 ? at(w[ci + 1]) : base;
        for (const t of texts) for (const m of t.matchAll(/^(?:\+\+\+ b|--- a)\/(\S+)/gm)) found.push(at(m[1], b));
      }
      continue; // merge, checkout and restore bring back saved work: free
    }
    if (c === 'patch') for (const t of bodies) for (const m of t.matchAll(/^\+\+\+ (?:b\/)?(\S+)/gm)) hit.push(m[1]);
    if (c === 'sed' && flag(/^(-[a-zA-Z]*i|--in-place)/)) hit.push(...texts(args));
    if (c === 'perl' && flag(/^-\w*i/)) hit.push(...texts(args));
    if (/^(tee|touch|truncate|rm|del|mv|move|move-item|remove-item|rename-item|set-content|add-content|clear-content|out-file|new-item|tee-object|patch)$/.test(c)) hit.push(...args);
    if (/^(cp|copy|copy-item|install)$/.test(c)) {
      const to = w.findIndex((x) => /^-Destination$/i.test(x));
      hit.push(to > 0 ? w[to + 1] : args.at(-1));
    }
    if (/^(python[\d.]*|py|node|bun|deno|tsx|pwsh|powershell)$/.test(c) || (c === 'npx' && args[0] === 'tsx')) {
      const inline = w.findIndex((x) => /^(-[pic]*[ec]|--eval|-Command)$/i.test(x));
      if (inline > 0) script(w[inline + 1] || '');
      else {
        bodies.forEach(script);
        // a throwaway script in a temp folder; the repo's and the release scripts are free
        const f = args.map((x) => at(x)).find((x) => /\.(py|[cm]?js|ts|ps1)$/.test(x));
        if (f && /\/(te?mp|scratchpad|gate-out-[^/]*)\//i.test(f) && !rootOf(f)) { try { script(fs.readFileSync(f, 'utf8')); } catch { /* cannot read it */ } }
      }
    }
    if (/WriteAll(Text|Lines|Bytes)/i.test(w.join(' '))) hit.push(...named());
    hit = hit.filter(Boolean).flatMap((x) => {
      const v = /\$\{?(\w+)\}?/.exec(x);
      return !v ? [x] : (many[v[1].toLowerCase()] || []).map((y) => x.replace(v[0], y)); // unknown variable: no opinion
    });
    // files that come from a pipe, a loop or find: every code path the command names
    if (hit.includes('{}') || (seg[0] === 'xargs' && /^(sed|perl|rm|tee|touch)$/.test(c) && (c !== 'sed' || flag(/^(-[a-zA-Z]*i|--in-place)/))) || (/-content$|^out-file$/.test(c) && head.includes('|'))) hit.push(...named());
    found.push(...hit.map((x) => at(x)));
  }
  return [...new Set(found)];
}

export function run(kind, input, mode) {
  // A helper agent has its own memory, so it reads for itself.
  const who = String(input.agent_id || input.session_id || 'none').replace(/[^\w-]/g, '');
  const statePath = path.join(STATE, `rules-${who}.json`);
  const load = () => { try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch { return []; } };
  const abs = (p) => slash(path.isAbsolute(slash(p)) ? slash(p) : path.join(input.cwd || '.', slash(p)));
  const save = (l) => { fs.mkdirSync(STATE, { recursive: true }); fs.writeFileSync(statePath, JSON.stringify([...new Set(l)])); };

  // The reading record: who read which version of which rules file, for which work folder.
  // scripts/rules.mjs asks for it before a push to TEST.
  const record = (root, files) => {
    const state = load();
    const keys = files.map((p) => [p.slice(p.lastIndexOf('/docs/') + 6), hash(p)]).filter(([n, h]) => !state.includes(`${root}|${n}|${h}`));
    if (!keys.length) return;
    fs.appendFileSync(READS, keys.map(([n, h]) => [new Date().toISOString(), root, n, h, who].join('\t') + '\n').join(''));
    save([...load(), ...keys.map(([n, h]) => `${root}|${n}|${h}`)]);
  };
  const remember = (seen) => {
    if (!seen.length) return;
    save([...load(), ...seen.map(hash)]);
    for (const p of seen) record(rootOf(p), [p]);
  };

  if (kind === 'reset') save([]);

  // Rules files this call reads in full.
  const readBy = () => {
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
    // a longer answer is cut before it reaches the AI: then it was not read in full
    if (input.tool_name !== 'Read' && seen.reduce((n, p) => n + fs.statSync(p).size, 0) > 28000) return [];
    return seen;
  };
  if (kind === 'read') remember(readBy());

  if (kind === 'edit') {
    const ti = input.tool_input || {};
    const files = mode === 'off' ? [] : ti.command ? shellTargets(String(ti.command), slash(input.cwd || '.')) : ti.file_path ? [abs(ti.file_path)] : [];
    const jobs = files.map((f) => { const r = rootOf(f); return { root: r, rel: r && f.slice(r.length + 1).replace(/\/$/, '') }; })
      .filter((j) => /^(apps|packages)(\/|$)/.test(j.rel) && !/(^|\/)(node_modules|dist|\.turbo|coverage|test-results|playwright-report)(\/|$)/.test(j.rel));
    // one answer for the whole command: the first folder, with every code file in it
    const root = jobs.length ? jobs[0].root : '';
    const rels = [...new Set(jobs.filter((j) => j.root === root).map((j) => j.rel))];
    const mapFile = root && `${root}/docs/features/map.json`;
    const rel = rels.slice(0, 5).join(' ');
    const say = (text, what) => {
      try { fs.appendFileSync(LOG, [new Date().toISOString(), mode, input.agent_type || 'main', rel, what, who].join('\t') + '\n'); } catch { /* no log */ }
      const out = { hookEventName: 'PreToolUse' };
      if (mode === 'block') { out.permissionDecision = 'deny'; out.permissionDecisionReason = text; } else out.additionalContext = text;
      process.stdout.write(JSON.stringify({ hookSpecificOutput: out }));
    };
    if (mapFile && !fs.existsSync(mapFile) && rels.some((r) => /^apps\/(api|web)(\/|$)/.test(r)) && fs.existsSync(`${root}/apps/api/src/modules`)) {
      return say('Rules gate: this folder is from before the rules files. Merge origin/test into it first, then read docs/DECISIONS.md and the feature file.', 'NO-RULES-FOLDER');
    } else if (mapFile && fs.existsSync(mapFile)) {
      const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
      const features = Object.keys(map).filter((f) => map[f].some((p) => rels.some((r) => `${r}/`.startsWith(p) || r.startsWith(p))));
      const need = ['DECISIONS.md', ...features.map((f) => `features/${f}.md`)].map((f) => `${root}/docs/${f}`);
      const read = new Set(load());
      const missing = need.filter((p) => fs.existsSync(p) && !read.has(hash(p)));
      let behind = '';
      try {
        behind = execFileSync('git', ['-C', root, 'log', '--oneline', '-1', 'HEAD..origin/test', '--', ...need], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      } catch { /* no git, no opinion */ }
      if (missing.length || behind) {
        const old = behind ? 'Rules gate: the rules in this folder are older than on test. Merge origin/test first, then read them. ' : '';
        const text = old + `Rules gate: read ${(missing.length ? missing : need).join(' and ')} in full first (Read tool), then make this change. ` +
          'They hold the rules of today. If the job goes against a rule, or no rule covers it, stop and ask the owner. ' +
          'Do not rely on memory or on old code. Every feature change also needs a change note (docs/changes/README.md).';
        return say(text, (behind ? 'OLD-FOLDER ' : '') + missing.map((m) => path.basename(m)).join(','));
      }
      record(root, need.filter((p) => fs.existsSync(p)));
      // the code map of this folder, asked in the last day for these documents
      if (features.length && fs.existsSync(`${root}/scripts/code-map.mjs`)) {
        const since = new Date(Date.now() - 864e5).toISOString();
        let notes = [];
        try {
          notes = fs.readFileSync(MAPS, 'utf8').split('\n').map((l) => l.split('\t')).filter((l) => l[0] > since && slash(l[1]).toLowerCase() === root.toLowerCase());
        } catch { /* nobody asked yet */ }
        const known = new Set(notes.flatMap((l) => l[2].split(',')));
        const open = features.filter((f) => !known.has(f));
        // asked in this session, but no answer was noted: the map itself is broken, go on without it
        const tried = load().filter((x) => x.startsWith('map|')).at(-1)?.slice(4);
        const broken = tried && !notes.some((l) => l[0] >= tried);
        if (open.length && !broken) {
          return say(`Rules gate: ask the code map first, so no related file is missed: cd ${root} && node scripts/code-map.mjs "<screen words, page address, function or table.field>" (or this file: node scripts/code-map.mjs ${rels[0]}). Read the lines it names, then make this change. Needed for: ${open.join(', ')}.`, `NO-MAP ${open.join(',')}`);
        }
      }
    }
    // cat of a rules file counts from here on (one program per command instead of two)
    if (ti.command) remember(readBy());
    if (/code-map\.mjs/.test(ti.command || '')) save([...load().filter((x) => !x.startsWith('map|')), `map|${new Date().toISOString()}`]);
  }
}
